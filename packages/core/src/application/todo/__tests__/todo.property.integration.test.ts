import * as schema from "@repo/core/adapters/d1/schema";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  setupTestContainer,
  type TestContainer,
} from "../../__tests__/helpers";
import { ConflictError, NotFoundError } from "../../errors";
import type { GeneratedId } from "../../ports/idGenerator";
import { changeTodoStatus, type TodoStatusInput } from "../changeTodoStatus";
import { createTodo } from "../createTodo";
import { deleteTodo } from "../deleteTodo";
import { renameTodo } from "../renameTodo";

type Operation = Readonly<{ slot: number }> &
  (
    | Readonly<{ type: "create"; title: string }>
    | Readonly<{ type: "rename"; title: string }>
    | Readonly<{ type: "changeStatus"; status: TodoStatusInput }>
    | Readonly<{ type: "delete" }>
  );

type TodoModel = Readonly<{
  title: string;
  status: TodoStatusInput;
  version: number;
}>;

// Two ids and few titles, so that a sequence keeps hitting replayed creates,
// updates that change nothing, and deleted todos.
const slot = fc.nat({ max: 1 });
const title = fc.constantFrom("a", "b", " a ");
const status = fc.constantFrom<TodoStatusInput[]>("active", "completed");

const operation: fc.Arbitrary<Operation> = fc.oneof(
  fc.record({ type: fc.constant("create"), slot, title }),
  fc.record({ type: fc.constant("rename"), slot, title }),
  fc.record({ type: fc.constant("changeStatus"), slot, status }),
  fc.record({ type: fc.constant("delete"), slot }),
);

const eventTypes = {
  create: "todo.created",
  rename: "todo.renamed",
  changeStatus: "todo.toggled",
  delete: "todo.deleted",
};

const numRuns = Number(process.env.FC_NUM_RUNS);

function execute(
  container: TestContainer,
  id: GeneratedId,
  op: Operation,
): Promise<unknown> {
  switch (op.type) {
    case "create":
      return createTodo({ container, input: { id, title: op.title } });
    case "rename":
      return renameTodo({ container, input: { id, title: op.title } });
    case "changeStatus":
      return changeTodoStatus({ container, input: { id, status: op.status } });
    case "delete":
      return deleteTodo({ container, input: { id } });
  }
}

/** The todo after `op` (`undefined` once deleted), or the error it raises. */
function predict(
  todo: TodoModel | undefined,
  op: Operation,
): TodoModel | undefined | typeof NotFoundError | typeof ConflictError {
  if (op.type === "create") {
    const title = op.title.trim();
    if (!todo) return { title, status: "active", version: 0 };
    return todo.title === title ? todo : ConflictError;
  }
  if (!todo) return NotFoundError;
  if (op.type === "delete") return undefined;

  const next =
    op.type === "rename"
      ? { ...todo, title: op.title.trim() }
      : { ...todo, status: op.status };
  const changed = next.title !== todo.title || next.status !== todo.status;
  return changed ? { ...next, version: todo.version + 1 } : todo;
}

// `size: "max"`: fast-check's default size generates shorter sequences, which
// miss a repeated update more often.
const operations = fc.array(operation, { maxLength: 12, size: "max" });

describe("todo usecases (property)", () => {
  const getContainer = setupTestContainer();

  it("any sequence of operations leaves the rows and events the model predicts", async () => {
    const container = getContainer();
    const ids = [container.idGenerator.next(), container.idGenerator.next()];

    const matchesModel = fc
      .asyncProperty(operations, async (ops) => {
        const model = new Map<string, TodoModel>();
        const events: string[] = [];

        for (const op of ops) {
          const id = ids[op.slot];
          const before = model.get(id);
          const after = predict(before, op);
          const result = execute(container, id, op);

          if (typeof after === "function") {
            await expect(result).rejects.toBeInstanceOf(after);
            continue;
          }
          await result;
          if (after === before) continue;
          if (after) model.set(id, after);
          else model.delete(id);
          events.push(`${eventTypes[op.type]} ${id}`);
        }

        const todos = await container.db.select().from(schema.todos);
        expect(
          new Map(
            todos.map(({ id, title, status, version }) => [
              id,
              { title, status, version },
            ]),
          ),
        ).toEqual(model);

        const outbox = await container.db.select().from(schema.outboxEvents);
        expect(
          outbox.map((row) => `${row.eventType} ${row.aggregateId}`).sort(),
        ).toEqual(events.sort());
      })
      .beforeEach(async () => {
        await container.db.delete(schema.todos);
        await container.db.delete(schema.outboxEvents);
      });

    await fc.assert(matchesModel, { numRuns });
  });
});
