import { LibsqlBatchError, LibsqlError } from "@libsql/client";
import {
  ConflictError,
  isApplicationError,
  SystemError,
  SystemErrorCode,
} from "@repo/core/application/errors";
import { OCC_GUARD_CHECK_NAME } from "../schema";

// Drizzle wraps the driver error, so the LibsqlError can live anywhere
// in the `cause` chain.
function findLibsqlError(error: unknown): LibsqlError | null {
  let current: unknown = error;
  const seen = new Set<unknown>();
  while (current instanceof Error && !seen.has(current)) {
    seen.add(current);
    if (current instanceof LibsqlError) return current;
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

/**
 * Batch index of the `_occ_guard` statement whose CHECK aborted the
 * batch, or `null` for any other error. Matches the constraint name so
 * unrelated CHECKs fall through to a generic `CONSTRAINT_VIOLATION`.
 */
export function occGuardViolationIndex(error: unknown): number | null {
  const libsql = findLibsqlError(error);
  if (!(libsql instanceof LibsqlBatchError)) return null;
  const code = libsql.extendedCode ?? libsql.code;
  if (!code.startsWith("SQLITE_CONSTRAINT")) return null;
  if (!libsql.message.includes(OCC_GUARD_CHECK_NAME)) return null;
  return libsql.statementIndex;
}

// Reads the kind from SQLite's message: a remote database sends no
// `extendedCode`, only the generic `SQLITE_CONSTRAINT`.
function constraintViolationCode(message: string): string {
  if (message.includes("UNIQUE constraint failed")) return "UNIQUE_VIOLATION";
  if (message.includes("FOREIGN KEY constraint failed")) {
    return "FOREIGN_KEY_VIOLATION";
  }
  return "CONSTRAINT_VIOLATION";
}

export async function mapDbError<T>(
  message: string,
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (isApplicationError(error)) throw error;
    const libsql = findLibsqlError(error);
    if (libsql?.code.startsWith("SQLITE_CONSTRAINT")) {
      throw new ConflictError(
        constraintViolationCode(libsql.message),
        message,
        error,
      );
    }
    throw new SystemError(SystemErrorCode.DatabaseError, message, error);
  }
}
