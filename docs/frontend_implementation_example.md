# Frontend Implementation Example

Implementation example assuming TanStack Start (with React Server Components enabled).

Basic design principles:

- **Choose RSC with an awareness of its "owner".** An RSC is nothing more than a React Flight payload returned from `createServerFn`. Decide first where you call it from = who holds that payload.
- **Keep data fetching, authorization, and usecase invocation entirely inside server components.** Treat the loader as "a thin proxy for pulling a server component in as an RSC payload".
- **`throw` errors.** There is no need to convert them to status codes and return them via `data()`. Throwing `redirect({ to })` / `notFound()` lets the router pick them up, and any other exception falls back to the route's `errorComponent`.
- **Carve out only the parts that need client state with `"use client"`.** Make only the parts that hold forms or interactions into client components.
- **When calling a server function from the client, wrap it with `useServerFn(fn)`.** This way, even when the usecase does `throw redirect({ to })`, the router navigates automatically.

## RSC owner patterns

There are 4 ways to handle an RSC, distinguished by **who holds and invalidates the Flight payload**. The route loader is not the only correct answer.

### 1. Held by the route loader (the default in this template)

A fragment tied 1:1 to the URL. The router cache owns it and refetches it via `router.invalidate()`.

```tsx
// apps/web/app/routes/index.tsx
import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { renderServerComponent } from "@tanstack/react-start/rsc";
import { sanitizeRouteError } from "@/presentation/errorDisplay";

const loadTodoListRouteData = createServerFn({ method: "GET" }).handler(
  async () => {
    const { TodoList } = await import("@/components/todo/TodoList");
    const Rendered = await renderServerComponent(<TodoList />);
    return { TodoList: Rendered };
  },
);

export const Route = createFileRoute("/")({
  // Cache the resolved RSC in prod so a revisit reuses it; keep `0` in DEV for HMR.
  // Freshness after a mutation is driven by an explicit `useRouter().invalidate()`,
  // not by re-running the loader on every navigation. (See the streaming variant
  // below for why `staleTime: 0` is actively harmful once the payload is deferred.)
  staleTime: import.meta.env.DEV ? 0 : Number.POSITIVE_INFINITY,
  loader: () => loadTodoListRouteData(),
  component: HomePage,
  errorComponent: ({ error }) => (
    <div role="alert">
      <h1>An error occurred</h1>
      <pre>{sanitizeRouteError(error)}</pre>
    </div>
  ),
});

function HomePage() {
  const { TodoList } = Route.useLoaderData();
  return <>{TodoList}</>;
}
```

Since the route file also enters the client graph, do not statically import server-only DI or server components. Confine them to the `createServerFn` / `.server.ts` side, and have the loader merely call that bridge.

**When to choose**: fragments uniquely determined by URL parameters, such as list and detail pages.

#### Streaming variant: defer the payload and show a skeleton

The example above `await`s the RSC payload in the loader, so navigation blocks until the data is fully resolved (no fallback is ever shown). To make the shell appear instantly and stream the fragment in, have the bridge **return the unresolved promise** and let a client-side `<Suspense>` boundary render a skeleton until the React Flight payload arrives. This is the recommended default for list/detail fragments.

```tsx
// bridge — return the UNRESOLVED promise (do not await renderServerComponent)
export const renderTodoList = createServerFn({ method: "GET" })
  .middleware([errorResponseMiddleware])
  .validator(validateInput(paginationSchema))
  .handler(async ({ data }) => {
    const { TodoList } = await import("@/components/todo/TodoList");
    return { TodoList: renderServerComponent(<TodoList pagination={data} />) };
  });

// route — forward the inner promise, resolve it under <Deferred>
export const Route = createFileRoute("/todo/")({
  // MANDATORY for the streaming variant. The loaderData holds an unresolved
  // promise; under `staleTime: 0` a revisit re-runs the loader, produces a fresh
  // promise, and the remounted boundary suspends on it — so the cached list flashes
  // back to the skeleton on every back-navigation / in-app link. Caching the
  // settled promise (Infinity in prod) keeps the resolved list on screen; mutation
  // freshness comes from the explicit `useReconcile()`, not from re-fetching.
  staleTime: import.meta.env.DEV ? 0 : Number.POSITIVE_INFINITY,
  loader: async ({ deps }) => {
    const { TodoList } = await renderTodoList({ data: deps });
    return { TodoList }; // TodoList is still a Promise<ReactNode>
  },
  component: TodoPage,
});

function TodoPage() {
  const { TodoList } = Route.useLoaderData();
  return <Deferred promise={TodoList} fallback={<TodoListSkeleton />} />;
}
```

`apps/web/app/components/ui/Deferred` is the generic client resolver. It owns three rules that are easy to get wrong by hand, so routes should not re-implement it with a bare `<Suspense>` + `use()`:

- **A new promise is adopted inside a transition (from a layout effect), never rendered directly.** `useDeferredValue` is not a substitute — its deferred render is not entangled with the pending mutation, so the optimistic revert would commit first. Every reconcile yields a fresh, unresolved promise. Fed straight to `use()` it re-suspends the boundary: the skeleton flashes and the client islands inside remount, discarding their optimistic state.
- **Mutations reconcile through `useReconcile()` (`apps/web/app/presentation/reconcile.ts`), which is `router.invalidate({ sync: true })`.** A plain `router.invalidate()` treats a route that already has data as stale-while-revalidate: it resolves at once and refreshes in the background. The mutation's transition then ends before the fresh data exists, `useOptimistic` reverts to stale data, and the change blinks off until the refresh lands. With `sync` the promise resolves only after the fresh loader data is committed and rendered — and because `Deferred` adopts that new promise in a transition scheduled while the mutation is still pending, React commits the optimistic revert and the fresh payload together. Navigation keeps stale-while-revalidate; only the explicit reconcile blocks.
- **Only the fallback → content reveal is wrapped in `<ViewTransition>`** (`update="none"` on the content). `useOptimistic` commits are urgent, so React never animates them, and a transition around mutating content only holds the reconciling commit back until the animation ends.

The skeleton (`apps/web/app/components/ui/Skeleton` for the generic block, `apps/web/app/components/todo/TodoListSkeleton` shaped to `TodoBoard`'s DOM) carries one `role="status"` announcement; the individual bars are `aria-hidden` and respect `prefers-reduced-motion` via `motion-reduce:animate-none`.

This is the **per-fragment** loading mechanism. For navigation pending UI on routes whose loader genuinely *blocks*, use the router's `defaultPendingComponent` (+ `defaultPendingMs` / `defaultPendingMinMs`) in `apps/web/app/router.tsx` instead — a streaming route like `/todo` settles its loader immediately and never triggers it.

### 2. Held by TanStack Query

For widgets that are not route-shaped, or when you want to invalidate independently. `structuralSharing: false` is mandatory when putting RSC values into Query.

```tsx
// apps/web/app/routes/posts/$postId.tsx
import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import {
  CompositeComponent,
  createCompositeComponent,
} from "@tanstack/react-start/rsc";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { z } from "zod";

const getPostRsc = createServerFn({ method: "GET" })
  .validator(z.object({ postId: z.string() }))
  .handler(async ({ data }) => {
    const post = await loadPost(data.postId);
    const src = await createCompositeComponent<{
      renderActions?: (args: { postId: string }) => ReactNode;
    }>((props) => (
      <article>
        <h1>{post.title}</h1>
        <footer>{props.renderActions?.({ postId: post.id })}</footer>
      </article>
    ));
    return { src };
  });

const postQueryOptions = (postId: string) => ({
  queryKey: ["post-rsc", postId],
  structuralSharing: false, // mandatory when putting RSC values into Query
  queryFn: () => getPostRsc({ data: { postId } }),
  staleTime: 5 * 60 * 1000,
});

export const Route = createFileRoute("/posts/$postId")({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(postQueryOptions(params.postId)),
  component: PostPage,
});

function PostPage() {
  const { postId } = Route.useParams();
  const { data } = useSuspenseQuery(postQueryOptions(postId));
  return <CompositeComponent src={data.src} />;
}
```

**When to choose**: widgets you want to reuse across multiple routes, refetch in the background, or keep alive across routes.

### 3. Call directly from an event handler

Load an RSC triggered by a user action and push it into state.

```tsx
"use client";

import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { getActivityFragment } from "./actions";

export function LoadMoreButton({ userId }: { userId: string }) {
  const loadFragment = useServerFn(getActivityFragment);
  const [fragment, setFragment] = useState<ReactNode>(null);

  return (
    <>
      <button
        type="button"
        onClick={async () => {
          const { Rendered } = await loadFragment({ data: { userId } });
          setFragment(Rendered);
        }}
      >
        Load more
      </button>
      {fragment}
    </>
  );
}
```

**When to choose**: when you don't want it included in the initial load and want to fetch it incrementally on user action.

### 4. Composite Component (embedding client slots)

> **Current status**: not adopted in this template. The Todo UI is complete with a loader + ordinary `"use client"` components, so it is unnecessary. It is kept as a reference pattern for when you eventually need to inject client interactivity into server-rendered markup.

Use this when you want to inject client interactivity into server-rendered markup. Three kinds of slots are available: `children`, a render prop, and a component prop.

```tsx
// server side
import { createCompositeComponent } from "@tanstack/react-start/rsc";

const getPostCard = createServerFn({ method: "GET" })
  .validator(z.object({ postId: z.string() }))
  .handler(async ({ data }) => {
    const post = await loadPost(data.postId);
    const src = await createCompositeComponent<{
      renderActions?: (args: { postId: string }) => ReactNode;
    }>((props) => (
      <article>
        <h1>{post.title}</h1>
        <p>{post.body}</p>
        <footer>{props.renderActions?.({ postId: post.id })}</footer>
      </article>
    ));
    return { src };
  });
```

```tsx
// client side
import { CompositeComponent } from "@tanstack/react-start/rsc";

<CompositeComponent
  src={src}
  renderActions={({ postId }) => <LikeButton postId={postId} />}
/>;
```

**When to choose**: when you want to inject a client UI such as a "like button" into server-rendered output. When you find yourself wanting to peek into a server slot with `Children.map` / `cloneElement`, convert it to a render prop.

### Selection flow

| Condition | What to choose |
|---|---|
| Tied 1:1 to the URL | **loader** |
| Used across routes / independent invalidate | **Query** |
| Don't want it in the initial load, triggered by user action | **Direct call from an event handler** |
| Want to mix a client UI into server markup | **Composite Component** |
| Want immediate add/remove of list elements | **Client-owned** (below) |

**Bad pattern**: "dual ownership" where the same RSC is fetched by both the loader and Query and only one is invalidated.

### Held by the client (optimistic list updates)

A loader-owned RSC list can reflect within-element state (checkboxes, etc.) immediately via `useOptimistic`, but **operations that change membership, such as add/remove, are changes to parent state**, so an item-local `useOptimistic` cannot reach them. Carve the list out into a `"use client"` island and own the entire list array with `useOptimistic(todos, reducer)`, seeded by the server value the loader returns.

**Who calls the server function is determined by "the kind of operation"**:

- In-item operations (toggle / inline rename) have the leaf call the server function itself. Since membership doesn't change and the leaf survives, the item-local `useOptimistic` and error display can also live in the leaf.
- Operations that change membership (add / remove) have the owner (the island) call the server function. In particular, **delete must be called by the owner**: with optimistic deletion the leaf unmounts before the request settles, so the error UI placed in the leaf would be discarded. Add is dispatched from the form's action (the form lives outside the list and survives the round trip).

Every operation awaits `useReconcile()` (from `presentation/reconcile`) once it settles, and the optimistic list gives way to the refetched value in the same commit (it reverts automatically on failure). Example: `apps/web/app/components/todo/TodoBoard`.

**When to choose**: when you want to reflect additions/removals to a list within the page immediately. Keeping it loader-owned forces add/remove to always wait on a server round trip, making it feel sluggish.

## Canonical form of the server-only entry point

The template standard is to access usecase invocation on the server **via the helpers in `apps/web/app/presentation/serverAction.ts`**. Calling `getContainer()` directly does technically work, but in this template we consolidate on the helpers.

### The 2 helpers provided

| helper | Purpose |
|---|---|
| `serverData(loadModule, run)` | **Reads** from server components / loaders |
| `loadServerDeps(loadModule)` | Loads the DI + usecase module in parallel inside a server function handler |

Both run `getContainer()` and the **dynamic import** of the usecase module (see the JSDoc in `serverAction.ts` for the reason) in parallel.

### Server functions called only from client components

No registration step is needed: `apps/web/vite/serverFnDiscovery.ts` (wired into every `vite.config.*.ts`) handles it. In RSC mode the production server-fn manifest is frozen while the `rsc` environment builds, before the build has seen modules reachable only through a `"use client"` component — so a server function imported solely from a client component would be missing in production and fail with `Server function info not found`, while dev (which resolves ids lazily) keeps working ([TanStack/router#7943](https://github.com/TanStack/router/issues/7943)). The plugin feeds every `createServerFn` module to the compiler in time, and a second plugin fails the build if the client bundle still references an id the manifest lacks. Remove both once the upstream issue is fixed.

### Declare the server function itself **inline** at the call site

A server function (mutation / GET loader bridge) must **always have the chain from `createServerFn(...)` through `.handler(...)` written directly at the call site**. Pre-applying common middleware in a separate module and exporting it is **NG**.

```ts
// ✅ correct — complete the chain at the call site
export const createTodoFn = createServerFn({ method: "POST" })
  .middleware([errorResponseMiddleware])
  .validator(validateInput(createTodoSchema))
  .handler(async ({ data }) => {
    const { container, module } = await loadServerDeps(
      () => import("@repo/core/application/todo/createTodo"),
    );
    return module.createTodo({ container, input: data });
  });

// ❌ NG — importing a pre-built builder from a separate module
// breaks the build because TanStack Start's RSC plugin can't trace the chain root.
import { defineServerFn } from "@/presentation/serverFn";
export const createTodoFn = defineServerFn
  .validator(validateInput(createTodoSchema))
  .handler(/* ... */);
```

TanStack Start's RSC plugin separates the handler body into the RSC environment on the premise that **a literal `createServerFn(...)` call exists within the same module**. If you start the chain through a re-export, static analysis fails and the build falls over with `Errored while resolving ... Got Plugin driver is already dropped` (verified on real hardware). A bit of duplication (writing `.middleware([...])` with `errorResponseMiddleware` every time) is acceptable.

### Division of transport-validation responsibility (serverData vs serverAction)

The fact that `serverData` **does not take a schema** is a deliberate design choice: it declares in the type signature "the precondition that the caller has already passed the transport boundary". In other words, the following usage split is the convention in this template:

| Input source | Validation point | wrapper |
|---|---|---|
| URL search params | route's `validateSearch: schema.parse` | `serverData` (receives the value trusting the type) |
| Forwarding from a parent server fn | parent fn's `validator(schema)` | `serverData` (receives the value trusting the type) |
| Direct POST from the client | `serverAction`'s `validator(schema)` | `serverAction` |

> **Convention**: `serverData` is **for internal calls only**. Any place that handles external input (URL / form / fetch) must **always finish transport validation with either `validateSearch` or `serverAction` before** passing arguments to a loader via `serverData`. Do not run Zod again right before the usecase (the VO factory re-validates the same constraints, so it would be a duplicate and would diverge from AGENTS.md's "validate at the boundaries").

Example: `apps/web/app/routes/todo/index.tsx` normalizes the URL into the Pagination type with `validateSearch: paginationSearchSchema.parse`, then `renderTodoList` (a server fn) re-validates the transport with `validator(paginationSchema)` → passes a typed value to the server component `TodoList`, and `loadTodos(pagination)` (wrapped with `serverData`) **merely trusts** that type. Of the three stages, validation is confined to **the first two transport boundaries**, and the internal `serverData` is a noop.

### Exception where calling `getContainer()` directly is allowed

A helper function that **just hits a specific port in one line**, like `container.authProvider`, and needs no usecase module may call `getContainer()` directly without going through a wrapper (see `getCurrentUser` below). Always place `import "@tanstack/react-start/server-only";` at the top of the file.

## Server component (with data fetching)

The server component itself is an `async` function that calls a loader wrapped with `serverData`. React's `cache()` suppresses duplicate data fetching within the same request.

```tsx
// apps/web/app/components/post/PostDetail.tsx (server component)

import { cache } from "react";
import { notFound } from "@tanstack/react-router";
import { getRequestHeaders } from "@tanstack/react-start/server";

import { isNotFoundError } from "@repo/core/application/errors";
import { serverData } from "@/presentation/serverAction";
import { RelatedPosts } from "./RelatedPosts";

const loadPost = cache(
  serverData(
    () => import("@repo/core/application/post/getPost"),
    async ({ container }, { getPost }, postId: string) => {
      try {
        return await getPost({
          container,
          headers: getRequestHeaders(),
          input: { postId },
        });
      } catch (e) {
        if (isNotFoundError(e)) throw notFound();
        throw e;
      }
    },
  ),
);

export async function PostDetail({ postId }: { postId: string }) {
  const { post } = await loadPost(postId);

  return (
    <article>
      <h1>{post.title}</h1>
      <p className="text-muted">by {post.authorName}</p>
      <div>{post.content}</div>

      <RelatedPosts postId={postId} />
    </article>
  );
}
```

### Points

- Because we `await` inside the server component, there is no need to assemble the data in the loader.
- For exception mapping after authentication/existence checks, `try/catch` + `throw redirect/notFound` is sufficient.
- **The dedupe scope of `cache()` is the same request + the same arguments**. Calling `loadPost(id)` multiple times within the same RSC tree executes only once, and a different `id` is evaluated independently with a separate cache. A loader that takes no arguments should be wrapped with `cache(serverData(...))` and called via **the same function reference** (e.g. `loadTodos` in `apps/web/app/components/todo/TodoList/action.ts`).
- Consolidate the DI / module loading for usecase invocation on the `serverData` wrapper. Calling `getContainer()` directly requires writing `import "@tanstack/react-start/server-only";` every time, and the moment someone adds a single static import line, the server graph risks leaking into the client; the wrapper's dynamic import structurally blocks this.

## Route definition (a thin proxy that pulls in an RSC)

The route's only responsibility is "pass URL parameters to the server component and send the rendered result to the client as an RSC payload".

```tsx
// apps/web/app/routes/posts/$postId.tsx

import { createFileRoute } from "@tanstack/react-router";
import { renderServerComponent } from "@tanstack/react-start/rsc";
import { z } from "zod";

import { createServerFn } from "@tanstack/react-start";

import { errorResponseMiddleware } from "@/presentation/errorResponseMiddleware";

const renderPostDetail = createServerFn({ method: "GET" })
  .middleware([errorResponseMiddleware])
  .validator(z.object({ postId: z.string() }))
  .handler(async ({ data }) => {
    const { PostDetail, getPostTitle } = await import(
      "@/components/post/PostDetail"
    );
    return {
      Detail: await renderServerComponent(<PostDetail postId={data.postId} />),
      title: await getPostTitle(data.postId),
    };
  });

export const Route = createFileRoute("/posts/$postId")({
  staleTime: 10_000,
  loader: ({ params }) => renderPostDetail({ data: { postId: params.postId } }),
  head: ({ loaderData }) =>
    loaderData ? { meta: [{ title: loaderData.title }] } : {},
  component: PostPage,
  errorComponent: ({ error }) => <div role="alert">Error: {error.message}</div>,
  notFoundComponent: () => <div>Post not found</div>,
});

function PostPage() {
  const { Detail } = Route.useLoaderData();
  return Detail;
}
```

### Points

- The loader merely calls the server function bridge. Confine `renderServerComponent(<RSC />)` and server-only imports to the bridge's handler side.
- **Place the shared shell (Header / Sidebar / Dialog mount, etc.) in the parent route's `component`. Do not include the shell in the arguments to the leaf's `renderServerComponent(...)`.** If you do, the shell gets swapped out along with the entire RSC tree and remounted on every transition, and client state such as sidebar open/close is lost and flickers. Pass only leaf-specific content into the RSC payload. Reference implementations: `apps/web/app/components/todo/TodoShell/` and `apps/web/app/routes/todo/{route,about,index}.tsx`.
- Since `staleTime` remains in effect even after navigation, the cache can be reused when you return to the same URL.
- When you want to force a refetch, use `useRouter().invalidate()` on the client.
- Input validation uses `.validator(...)`.

## Shared server logic (authentication helper)

Authentication retrieval used by multiple server components / server functions is carved out as a function and memoized with `cache()`. Since it is a **one-line port access** with no usecase module, this falls under the escape-hatch pattern of calling `getContainer()` directly rather than `serverData`.

```typescript
// packages/core/src/lib/server/currentUser.ts

import "@tanstack/react-start/server-only";

import { cache } from "react";
import { redirect } from "@tanstack/react-router";
import { getRequestHeaders } from "@tanstack/react-start/server";

import { getContainer } from "@repo/core/application/di/containerStore";
import type { User } from "@repo/core/domain/user/entity";

export const getCurrentUser = cache(async (): Promise<User | null> => {
  const container = await getContainer();
  return container.authProvider.getCurrentUser(getRequestHeaders());
});

export async function requireCurrentUser(): Promise<User> {
  const user = await getCurrentUser();
  if (!user) throw redirect({ to: "/login" });
  return user;
}
```

Just calling `await requireCurrentUser()` from a server component or server function completes the authentication check. Instead of using `createMiddleware`, aligning on a simple helper pairs better with RSC.

The `import "@tanstack/react-start/server-only";` at the top of the file is a mandatory guard when taking the escape hatch. Where usecase invocation enters, switch over to going through `serverData` / `serverAction` and graduate from this.

## Server Function (mutation)

Consolidate state-changing operations into `createServerFn({ method: "POST" })`. For reads, use `createServerFn({ method: "GET" })`, expressing whether there are side effects via the method. For both, always prepend `.middleware([errorResponseMiddleware])`, and have the same middleware catch throws from **both** `validator` and the handler and convert them into the `AppServerError` envelope and an HTTP status. The client wraps it with `useServerFn(fn)` and then passes it directly to React 19's **`useActionState` / `useTransition` / `useOptimistic`**. A generic hook (a `useServerAction`-style wrapper) is intentionally not provided — abstract only when a second concrete pattern appears.

### Division of input-validation responsibility

Input validation happens in **only 2 places**. The usecase is not involved.

| Layer | Responsibility |
|---|---|
| Transport boundary (`validator`) | shape / DoS check. Only whether the JSON matches the expected signature |
| Domain VO factory (`TodoTitle.create`, etc.) | The final gate for business invariants |

The usecase **trusts the static type of the input and focuses on applying domain logic**. When the VO factory throws a `BusinessRuleError`, it reaches the client as-is in the envelope (`{ kind: "business" }`).

Why not run Zod in the usecase:

- The VO factory re-validates the same constraints, so it would be a duplicate.
- Placing validation in the usecase mixes Zod / domain modules into the application layer, creating friction with AGENTS.md's dependency direction (application → domain).
- Shape checking is the transport's responsibility. Once it arrives as a type, the usecase may trust it.

Because `createServerFn`'s `validator` runs on both client and server, the schema statically imported from it **must not pull in `@repo/core/domain/*` or `@repo/core/application/*` at all**. Keep the schema presentation-independent in `apps/web/app/components/${domain}/schema.ts`.

```typescript
// apps/web/app/components/todo/schema.ts
import { z } from "zod";

export const TODO_TITLE_MAX_LENGTH = 140;

export const createTodoSchema = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(1).max(TODO_TITLE_MAX_LENGTH),
});
```

```typescript
// apps/web/app/presentation/validator.ts
import { type z, type ZodType } from "zod";
import { CodedError, type FieldErrors } from "@repo/core/lib/error";
import {
  AppServerError,
  type SerializedValidationError,
} from "./errorResponse";

class InputValidationError extends CodedError {
  override readonly name = "InputValidationError";

  constructor(public readonly fieldErrors: FieldErrors) {
    super("INVALID_INPUT", "Invalid input");
  }

  override toSerialized(): SerializedValidationError {
    return {
      kind: "validation",
      code: this.code,
      message: this.message,
      retryable: false,
      fieldErrors: this.fieldErrors,
    };
  }
}

export function validateInput<T extends ZodType>(schema: T) {
  return (input: unknown): z.infer<T> => {
    const parsed = schema.safeParse(input);
    if (parsed.success) return parsed.data;
    const error = new InputValidationError(
      zodIssuesToFieldErrors(parsed.error.issues),
    );
    throw new AppServerError(error.toSerialized());
  };
}
```

```typescript
// apps/web/app/components/todo/CreateTodoForm/action.ts
import { createServerFn } from "@tanstack/react-start";

import { errorResponseMiddleware } from "@/presentation/errorResponseMiddleware";
import { loadServerDeps } from "@/presentation/serverAction";
import { parseGeneratedId, validateInput } from "@/presentation/validator";
import { createTodoSchema } from "../schema";

export const createTodoFn = createServerFn({ method: "POST" })
  .middleware([errorResponseMiddleware])
  .validator(validateInput(createTodoSchema))
  .handler(async ({ data }) => {
    const { container, module } = await loadServerDeps(
      () => import("@repo/core/application/todo/createTodo"),
    );
    const id = parseGeneratedId(container.idGenerator, "id", data.id);
    return module.createTodo({ container, input: { id, title: data.title } });
  });
```

The schema checks only that `id` is a non-empty string. Its format belongs to the `IdGenerator` the container wires, which exists server-side only, so the handler parses it once it holds the container. `parseGeneratedId` returns the `GeneratedId` brand `createTodo` requires and rejects anything else as a `validation` error on the `id` field — the same kind a schema failure produces.

### Keep the UI operable while a mutation is pending

- **Don't disable a control because a request is in flight.** Disabling drops the keyboard focus and the user's next operation. Say that work is in flight with `aria-busy`. The exception is an operation that must not run twice (a payment, a submit that navigates away): disable its button while it is pending.
- **Send every mutation of the same target through one `useActionState`.** It runs them one at a time in dispatch order; `useTransition` guarantees no order. Mutations of different targets may run in parallel, so deleting list items uses `useTransition`.
- **Apply the optimistic update beside `dispatch`, in the same transition — not inside the action.** The action of a queued mutation doesn't start until the earlier ones settle, and neither would its optimistic update.
- **Return the error from the action** instead of calling `setError`. React doesn't treat an update after an `await` as part of the transition, so wrap any that remains in `startTransition`.
- **On success, clear only the error that was on screen at dispatch.** React commits overlapping async transitions together, so an unconditional `return null` would hide the failure of an earlier mutation in the queue.
- **Move the focus when the focused element goes away**: closing an inline editor returns it to the edit button, and deleting an item moves it to the next item or the heading.

### Form submission uses `useActionState`

`<form action={formAction}>` + `useActionState` is the canonical React 19 approach. Keep the `SerializedError` in the state (here with the title it belongs to, so the input can be restored), and for a `validation` error, output `fieldErrors` as-is on a per-field basis.

```tsx
// apps/web/app/components/todo/CreateTodoForm/index.tsx
"use client";

import { useServerFn } from "@tanstack/react-start";
import type { TodoView } from "@repo/core/application/todo/view";
import { startTransition, useActionState, useRef, useState } from "react";
import { newId } from "@/presentation/newId";
import { useReconcile } from "@/presentation/reconcile";
import { displayError } from "@/presentation/errorDisplay";
import {
  extractSerializedError,
  type SerializedError,
} from "@/presentation/errorResponse";
import { createTodoFn } from "./action";
import { TODO_TITLE_MAX_LENGTH } from "../schema";

type Failure = { title: string; error: SerializedError };
type Submission = { id: string; title: string; shownFailure: Failure | null };
type Props = { onOptimisticAdd: (todo: TodoView) => void };

export function CreateTodoForm({ onOptimisticAdd }: Props) {
  const reconcile = useReconcile();
  const createTodo = useServerFn(createTodoFn);
  const [title, setTitle] = useState("");
  const failedIds = useRef(new Map<string, string>());

  const create = async (
    previous: Failure | null,
    { shownFailure, ...todo }: Submission,
  ): Promise<Failure | null> => {
    let unseenFailure = previous === shownFailure ? null : previous;
    try {
      await createTodo({ data: todo });
      await reconcile();
    } catch (e) {
      const error = extractSerializedError(e);
      unseenFailure = { title: todo.title, error };
      if (error.kind !== "conflict" || error.code !== "TODO_ID_CONFLICT") {
        failedIds.current.set(todo.title, todo.id);
      }
    }
    if (unseenFailure !== null) {
      const failedTitle = unseenFailure.title;
      startTransition(() => {
        setTitle((current) => (current === "" ? failedTitle : current));
      });
    }
    return unseenFailure;
  };
  const [failure, dispatch, isPending] = useActionState(create, null);

  const formAction = (formData: FormData) => {
    const submitted = String(formData.get("title") ?? "").trim();
    if (submitted === "") return;
    const id = failedIds.current.get(submitted) ?? newId();
    failedIds.current.delete(submitted);
    const now = new Date().toISOString();
    onOptimisticAdd({
      id,
      title: submitted,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    dispatch({ id, title: submitted, shownFailure: failure });
  };

  const error = failure?.error ?? null;
  const titleFieldErrors =
    error?.kind === "validation" ? error.fieldErrors?.title : undefined;
  const summary =
    error !== null && titleFieldErrors === undefined
      ? displayError(error)
      : null;

  return (
    <form
      action={formAction}
      onSubmit={() => setTitle("")}
      aria-busy={isPending}
    >
      <label>
        Title
        <input
          name="title"
          type="text"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={TODO_TITLE_MAX_LENGTH}
          required
          aria-invalid={titleFieldErrors !== undefined}
        />
      </label>
      {titleFieldErrors?.[0] ? (
        <p role="alert">{titleFieldErrors[0]}</p>
      ) : null}
      <button type="submit">Add</button>
      {summary ? <p role="alert">{summary}</p> : null}
    </form>
  );
}
```

- `onSubmit` empties the input, because an update inside `formAction` belongs to the transition and only shows once the request settles.
- `formAction` reads the title from `formData`, not from the state. React replays a submit made before hydration, and the state never saw what was typed then. For the same reason the button is not disabled while the title is empty: the server-rendered button would block that submit.
- The input stays controlled. React resets an uncontrolled form when the action settles, which would erase what was typed in the meantime.

The client mints the id (`newId()`, `apps/web/app/presentation/newId.ts` — the same generator the DI containers wire) and **keeps it across a failed attempt**. A failure the client observes may be a success server-side with only the response lost, so resubmitting the same title resends the same id and `createTodo` answers it as a replay instead of adding a second todo. Minting a fresh id per submit would make the server's idempotency unreachable. The ids of failed attempts are kept per title, so adding another todo in between doesn't lose them; an id is dropped once it is resent, and on `TODO_ID_CONFLICT` (that id can never succeed). Only failed attempts are recorded: adding the same title twice on purpose creates two todos. The optimistic row carries this same id, so the row keeps its `key` when `reconcile()` brings the server's record and is not remounted.

### Inline actions use `useActionState` + `useOptimistic`

For **immediate actions outside a form**, such as a checkbox toggle or an inline rename, call `dispatch` in a `startTransition` and overlay `useOptimistic` on the state that should be reflected immediately. The `useOptimistic` setter must be called **from within a transition**.

```tsx
// apps/web/app/components/todo/TodoItem/index.tsx (inline editor omitted)
"use client";

import type { TodoStatus, TodoView } from "@repo/core/application/todo/view";
import { useServerFn } from "@tanstack/react-start";
import { startTransition, useActionState, useOptimistic } from "react";
import { useReconcile } from "@/presentation/reconcile";
import { displayError } from "@/presentation/errorDisplay";
import {
  extractSerializedError,
  type SerializedError,
} from "@/presentation/errorResponse";
import { changeTodoStatusFn, renameTodoFn } from "./action";

type Command =
  | { type: "changeStatus"; status: TodoStatus }
  | { type: "rename"; title: string };

function todoErrorMessage(error: SerializedError): string {
  if (error.kind === "notFound") return "This Todo has already been deleted";
  return displayError(error);
}

export function TodoItem({ todo }: { todo: TodoView }) {
  const reconcile = useReconcile();
  const changeStatus = useServerFn(changeTodoStatusFn);
  const rename = useServerFn(renameTodoFn);

  const runCommand = async (
    previous: SerializedError | null,
    command: Command,
  ): Promise<SerializedError | null> => {
    const unseenError = previous === error ? null : previous;
    try {
      if (command.type === "changeStatus") {
        await changeStatus({ data: { id: todo.id, status: command.status } });
      } else {
        await rename({ data: { id: todo.id, title: command.title } });
      }
      await reconcile();
    } catch (e) {
      return extractSerializedError(e);
    }
    return unseenError;
  };
  const [error, dispatch, isPending] = useActionState(runCommand, null);
  const [optimisticCompleted, setOptimisticCompleted] = useOptimistic(
    todo.status === "completed",
    (_current, next: boolean) => next,
  );

  const onToggle = (checked: boolean) => {
    startTransition(() => {
      setOptimisticCompleted(checked);
      dispatch({
        type: "changeStatus",
        status: checked ? "completed" : "active",
      });
    });
  };

  return (
    <li aria-busy={isPending}>
      <label>
        <input
          type="checkbox"
          checked={optimisticCompleted}
          onChange={(e) => onToggle(e.target.checked)}
        />
        <span style={{ textDecoration: optimisticCompleted ? "line-through" : "none" }}>
          {todo.title}
        </span>
      </label>
      {error !== null ? <span role="alert">{todoErrorMessage(error)}</span> : null}
    </li>
  );
}
```

### Deleting list items uses `useTransition`

Deletes of different items are independent, so the list owner runs them in parallel. The error lives in a `useState`, and its updates after the `await` are wrapped in `startTransition`:

```tsx
// apps/web/app/components/todo/TodoBoard/index.tsx (excerpt)
const onDelete = (id: string, index: number) => {
  const nextItem = listRef.current?.querySelectorAll("li")[index + 1];
  (nextItem ?? headingRef.current)?.focus();
  startTransition(async () => {
    applyOptimistic({ type: "remove", id });
    try {
      await remove({ data: { id } });
      await reconcile();
      startTransition(() => {
        setError((current) => (current === error ? null : current));
      });
    } catch (e) {
      const failure = extractSerializedError(e);
      startTransition(() => setError(failure));
    }
  });
};
```

### Failures such as Conflict

Failures such as `ConflictError` also ride the envelope and propagate to the client. On the UI side, return `extractSerializedError(e)` from the action's `catch`, and switch on `error.kind` where the message is rendered:

```tsx
function todoErrorMessage(error: SerializedError): string {
  if (error.kind === "notFound") return "This Todo has already been deleted";
  if (error.kind === "conflict") return "Conflicted with another operation. Please try again";
  return displayError(error);
}
```

### Points

- `useServerFn(fn)` auto-detects `isRedirect` and converts it into a router.navigate. This avoids falling through the client's try/catch when the usecase does `throw redirect({ to: "/login" })`.
- A `useActionState` action may be async. Return the next state; wrap any other state update after an `await` in `startTransition`. Passing it to `<form action={formAction}>` lets React replay a submit made before hydration.
- When you want to update a loader-owned RSC on success, explicitly do `await reconcile()` (`useReconcile()`) inside the action / transition — it is `router.invalidate({ sync: true })`, which resolves only once the fresh loader data is committed (a plain `invalidate()` refreshes in the background and resolves too early). Since the generic hook was abandoned, "when to invalidate" is the caller's responsibility.
- When you want to display `fieldErrors` **on a per-field basis**, just branch on `error?.kind === "validation"`. This form suffices without separately introducing Conform + `parseWithZod`. Since validation is consolidated on the server-side Zod, it arrives in the same `ValidationError` envelope no matter which entry point (server function / route loader / test) calls it.
- An item-local `useOptimistic` only works on **state that the item owns**. `TodoItem`'s `completed` toggle and `title` inline edit are both item-owned, so they are complete within the leaf with `useOptimistic` + server function (editing closes the editor immediately and optimistically displays the new title, and reverts automatically if the rename throws). On the other hand, operations that **change the list's membership**, such as add/remove, are parent state changes, so item-local cannot reach them. Carve the list out into a client island, hold the entire list array with `useOptimistic` seeded by the server value, and **have the owner call the server function** (the "Held by the client" section above / `apps/web/app/components/todo/TodoBoard`). Add optimistically prepends, remove filters, and `reconcile()` swaps in the settled value. Delete cannot be placed in the leaf because optimistic deletion unmounts the leaf before settlement, erasing the error UI along with it.

## Client validation with Conform

An example combining Conform's client validation + `useServerFn`.

```tsx
// apps/web/app/routes/posts/new.tsx
"use client";

import { useTransition } from "react";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  getFormProps,
  getInputProps,
  getTextareaProps,
  useForm,
} from "@conform-to/react";
import { getZodConstraint, parseWithZod } from "@conform-to/zod/v4";
import { toast } from "sonner";
import { createPostFn, createPostSchema } from "./actions";

export const Route = createFileRoute("/posts/new")({
  component: NewPostPage,
});

function NewPostPage() {
  const router = useRouter();
  const createPost = useServerFn(createPostFn);
  const [isPending, startTransition] = useTransition();

  const [form, fields] = useForm({
    id: "create-post",
    constraint: getZodConstraint(createPostSchema),
    shouldValidate: "onSubmit",
    shouldRevalidate: "onBlur",
    onValidate: ({ formData }) =>
      parseWithZod(formData, { schema: createPostSchema }),
    onSubmit: (event, { submission }) => {
      event.preventDefault();
      if (submission?.status !== "success") return;
      startTransition(async () => {
        try {
          const { postId } = await createPost({ data: submission.value });
          toast.success("Post created");
          await router.navigate({
            to: "/posts/$postId",
            params: { postId },
          });
        } catch (e) {
          toast.error(e instanceof Error ? e.message : "Failed to create");
        }
      });
    },
  });

  return (
    <form {...getFormProps(form)}>
      <div>
        <label htmlFor={fields.title.id}>Title</label>
        <input {...getInputProps(fields.title, { type: "text" })} />
        <div className="text-destructive">{fields.title.errors}</div>
      </div>

      <div>
        <label htmlFor={fields.content.id}>Body</label>
        <textarea {...getTextareaProps(fields.content)} />
        <div className="text-destructive">{fields.content.errors}</div>
      </div>

      <button type="submit" disabled={isPending}>
        {isPending ? "Creating..." : "Create"}
      </button>
    </form>
  );
}
```

## Error / Not Found

Define `errorComponent` / `notFoundComponent` per route. Exceptions thrown inside a server component bubble up here.

```tsx
// apps/web/app/routes/index.tsx
export const Route = createFileRoute("/")({
  loader: async () => { /* ... */ },
  component: HomePage,
  errorComponent: ({ error }) => (
    <div role="alert">
      <h1>An error occurred</h1>
      <pre>{sanitizeRouteError(error)}</pre>
    </div>
  ),
});
```

The site-wide final fallback is the `errorComponent` / `notFoundComponent` in `apps/web/app/routes/__root.tsx`. The hierarchy is as follows:

```
Exception source (loader / server component / server function)
    ↓ throw
Matched child route .errorComponent  ←  stops here if defined
    ↓ if undefined, bubble up
__root.tsx .errorComponent          ←  final fallback (sanitizeRouteError)
```

`redirect()` / `notFound()` are caught by the router itself rather than the errorComponent, and are routed to navigation / `notFoundComponent` respectively.

### Propagating server function exceptions in structured form

An exception thrown by `createServerFn`'s `handler` reaches the client, but if it stays a plain `Error`, the `cause` chain and stack trace break during serialization, and branching by `kind` becomes impossible. So, in the presentation layer, we provide

- `AppServerError` — an exception class dedicated to propagation (holds `serialized` as an enumerable own property and survives a JSON round trip)
- `appServerErrorAdapter` (registered with `createStart` in `apps/web/app/start.ts`) — a serialization adapter that preserves the class identity of `AppServerError` across a Seroval roundtrip. **It runs only at boundaries via `createServerFn(...).middleware([errorResponseMiddleware])`**. Via direct `fetch` / an RSC error frame / a custom transport, the adapter does not run, and the client receives a plain Error/object (a remnant) that holds `serialized` as an own property
- `serializeError(error)` — folds Business / NotFound / Validation, etc. into a `SerializedError` (`{ kind, code, message, retryable?, fieldErrors? }`)
- `extractSerializedError(error)` — extracts the `SerializedError` on the client side. Three-stage detection: (1) `isAppServerError` (the adapter-passed path) → (2) structural `serialized` remnant detection (the adapter-not-passed path) → (3) `serializeError` fallback. **UI code must always go through this function. Using `isAppServerError` for branching becomes false on the adapter-not-passed path and breaks silently**
- `errorResponseMiddleware` (`apps/web/app/presentation/errorResponseMiddleware.ts`) — wraps the entire server function (both `validator` and the handler) to apply the above and set the HTTP status from `SerializedErrorKind`. TanStack Router's `redirect()` / `notFound()` sentinels are rethrown as-is. **Write `createServerFn(...).middleware([errorResponseMiddleware])` directly at the call site** (pre-applying via a separate module is not allowed because it breaks the RSC plugin's static rewrite)

(`apps/web/app/presentation/errorResponse.ts`).

The side that raw-`await`s in a client action / transition / loader, etc. branches by kind with `extractSerializedError`:

```tsx
import { startTransition } from "react";
import { extractSerializedError } from "@/presentation/errorResponse";

try {
  await deleteTodo({ data: { id } });
} catch (e) {
  const { kind, message } = extractSerializedError(e);
  startTransition(() => {
    setErrorMessage(kind === "notFound" ? "This Todo has already been deleted" : message);
  });
}
```

`displayError` / `sanitizeRouteError` dispatch through a `Record<SerializedErrorKind, handler>`-typed table, so adding a new variant to `SerializedError.kind` produces a compile error. The aim is to guarantee exhaustiveness at the type level.

## React 19.3 conventions

### Leave memoization to React Compiler

React Compiler memoizes components and hooks in the browser code; every `vite.config.*.ts` enables it. Don't write `useMemo`, `useCallback`, or `memo` in new code. Use `useMemo` or `useCallback` only where you have to control the memoization yourself, such as for a value in an Effect's dependencies.

A component the Compiler can't handle still works, but is left unmemoized without a build error. React DevTools shows a "Memo ✨" badge on the compiled ones. `babel-plugin-react-compiler` 1.0 skips a component that contains one of these:

- A conditional (`? :`), logical (`&&`, `||`, `??`), or optional chaining (`?.`) expression inside `try`. Compute the value before the `try`.
- A nested function that uses the `catch` parameter. Assign what it needs to a `const` in the `catch` first, as `TodoBoard` does.
- A `useActionState` action that writes to a ref and reads the state it returns. Pass that state in the `dispatch` payload, as `CreateTodoForm` does.

Keep `@babel/core` on version 7. Under version 8, the same plugin also skips components that give a prop a default value.

### Render browser-only parts with `use(browser())`

A part that needs a browser API, such as `localStorage`, calls `use(browser())` inside `<Suspense>`. The server sends the fallback, and the browser renders the part. Don't use a mounted flag set in `useEffect`, or `typeof window`.

```tsx
"use client";

import { Suspense, use, useState } from "react";
import { browser } from "react-dom";

function Draft() {
  use(browser());
  const [draft] = useState(() => localStorage.getItem("draft") ?? "");
  return <p>{draft}</p>;
}

export function SavedDraft() {
  return (
    <Suspense fallback={<p>Loading...</p>}>
      <Draft />
    </Suspense>
  );
}
```

`browser` works only in a client component. The server HTML loses everything inside the closest `<Suspense>`, so put one right around the part.

### Render a Context directly from a server component

A server component can render a Context exported from a `"use client"` module. Don't write a Provider component that only passes its props on.

```tsx
// viewerContext.ts
"use client";

import { createContext } from "react";

export const ViewerContext = createContext<{ name: string } | null>(null);
```

```tsx
// server component
<ViewerContext value={await getViewer()}>
  <ViewerName />
</ViewerContext>
```

### Choose an animation by direction with `addTransitionType`

When going forward and back animate differently, name the direction next to the state update and map it to a class in `<ViewTransition>`:

```tsx
const goTo = (next: number) => {
  startTransition(() => {
    addTransitionType(next > page ? "forward" : "back");
    setPage(next);
  });
};

<ViewTransition
  key={page}
  enter={{ forward: "from-right", back: "from-left", default: "auto" }}
  exit={{ forward: "to-left", back: "to-right", default: "auto" }}
>
  <Page number={page} />
</ViewTransition>
```

- An optimistic update is urgent, so `<ViewTransition>` doesn't animate it.
- `<ViewTransition>` doesn't animate a route navigation either: TanStack Router keeps its state in an external store, whose updates React always treats as urgent. To animate navigations, including the browser's back and forward, set [`defaultViewTransition`](https://tanstack.com/router/latest/docs/framework/react/api/router/RouterOptionsType#defaultviewtransition-property) in `router.tsx` and return the direction from its `types` function.

## Not adopted: deferred hydration and `ssr.streaming`

The template uses neither. Both are experimental and their APIs may change, and none of its screens gains enough to justify maintaining them. Add one in a derived project when a condition below applies.

### Deferred hydration (`<Hydrate>`)

[`<Hydrate>`](https://tanstack.com/start/latest/docs/framework/react/guide/deferred-hydration) keeps the server-rendered HTML of the initial page and delays both the hydration and the JavaScript of that part until a condition such as `visible()` is met. `visible()` is met when the part comes within `rootMargin` of the viewport, 600px by default. Use `<Hydrate>` for a heavy widget well outside the first screen, such as a map or an editor. `/todo` has no such part: its list and form are used immediately.

- Put `<Hydrate>` in a `"use client"` component and render that component from the server component. It then works in content delivered by `renderServerComponent`, awaited or streamed under `Deferred`. Calling `visible()` in a server component throws.
- Do not import the heavy widget in that server component as well. Client components referenced from the same server chunk are loaded together, so its JavaScript can then load up front.
- Do not wrap `Deferred` in `<Hydrate>`. Hydration waits, but the JavaScript of the client components in the streamed content is still loaded up front.
- Pass `fallback` with `visible()`. After a client-side navigation there is no server HTML to keep, and the part stays empty until `visible()` is met.

### `ssr.streaming`

By default, browsers receive the page shell first and the rest as it becomes ready, and detected bots receive the page once it is fully rendered. That covers the template's screens. To wait for the full render, [pass the option](https://tanstack.com/start/latest/docs/framework/react/guide/server-entry-point#choosing-when-to-stream-the-page) for that request where `server.*.ts` calls the default server entry:

```ts
entry.fetch(request, { ssr: { streaming: { render: false } } });
```

Consider it in these cases:

- A client that runs no JavaScript and is not detected as a bot has to show the content. With the default, the content is in the HTML but stays hidden and the skeleton remains.
- The app runs on AWS and the skeleton flash matters. `server.aws.ts` buffers the whole response, so the shell never arrives early and the skeleton only flashes before the content.

## Summary: must-haves for the current `@tanstack/react-start`

- Vite: `tanstackStart({ srcDirectory: "app", rsc: { enabled: true } })` + `rsc()` (`@vitejs/plugin-rsc`) + `viteReact()` + `babel({ presets: [reactCompilerPreset()] })` (React Compiler)
- Server function validation: **`.validator(...)`**
- CSRF: `apps/web/app/start.ts` rejects cross-site server function requests with a 403. Keep `createCsrfMiddleware` there — defining `start.ts` turns off the one TanStack Start adds by default — and set `APP_URL` to the URL the browser sees
- RSC high-level APIs: `renderServerComponent` / `createCompositeComponent` / `CompositeComponent`
- server-only boundary: place `import "@tanstack/react-start/server-only";` at the top of the DI container and server helpers. Do not place it in server function definition files that client components import; enter the server-only side via a dynamic import inside the handler
- Calling a server function from the client: **wrap it with `useServerFn(fn)`** (with automatic redirect handling)
- Consolidate the server-side entry points that call usecases on the **`serverData` / `serverAction` wrappers**. Only one-line port-access helpers call `getContainer()` directly (escape hatch)
- `structuralSharing: false` is mandatory when putting RSC values into Query
- Low-level APIs (`renderToReadableStream` / `createFromReadableStream` / `createFromFetch`) only when a custom transport is needed
