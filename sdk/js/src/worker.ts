// Types for `src/worker.ts` (headless actions, run by the host's QuickJS runtime). Type-only apart from `defineWorker`,
// an identity function that the bundler inlines — the built worker.js has no imports.
import type { Actor, Context } from "@mini/types";

export interface WorkerCtx {
  actor: Actor;
  context: Context;
  /** Agent/run id when called by an agent. */
  task?: string;
  /** Absolute wall-clock deadline of this invocation, in milliseconds since epoch. */
  deadlineAt?: number;
  /** Call a capability you declared in the manifest: `ctx.cap("storage.kv", "get", { key })`. */
  cap<T = any>(capability: string, op: string, args?: unknown): Promise<T>;
  /**
   * The same call as `cap`, read as it comes: `for await (const chunk of ctx.capStream("model", "complete", req))`. `cap` waits for
   * the whole stream. Leaving the loop stops the host's side. An op that answers one value gives that one value. At most 8 at once. Absent on a Mini from before it.
   */
  capStream?<T = any>(capability: string, op: string, args?: unknown): AsyncIterableIterator<T>;
  /**
   * Invoke another action (yours or another app's) through the dispatcher. Resolves to the action's **output**
   * (`const { id } = await ctx.invoke<{ id: string }>("notes.create.v1", { text })`); a denial rejects with an `Error`
   * whose `code` is the contract error code, and a decision that does not come in time rejects with `code: "timeout"` and
   * `detail.request` (CONTRACT § 6). Pass the output type as the type argument; it is `unknown` otherwise.
   */
  invoke<T = unknown>(action: string, input?: unknown): Promise<T>;
  log(...args: unknown[]): void;
  settings: Record<string, unknown>;
  /** Widgets (AK19). Always present in the host; optional here so test doubles of a `ctx` need not provide it. */
  widgets?: {
    /**
     * Push new `WidgetData` for one of this app's own widgets, for example when something changes. Checked like a pulled result
     * (at most 50 KB); accepted at most once per 5 s per widget; dropped while no placement shows the widget.
     */
    update(widget: string, data: unknown, input?: Record<string, unknown>): Promise<{ accepted: boolean; reason?: "hidden" | "rate_limited" }>;
  };
}

/** `{ "notes.create.v1": { input: {...}; output: {...} } }` */
export type ActionMap = Record<string, { input: any; output: any }>;

export type WorkerActions<M extends ActionMap> = {
  [K in keyof M]: (input: M[K]["input"], ctx: WorkerCtx) => M[K]["output"] | Promise<M[K]["output"]>;
};

/** Type-check a worker's action table against an ActionMap. Returns the table unchanged. */
export function defineWorker<M extends ActionMap>(actions: WorkerActions<M>): WorkerActions<M> {
  return actions;
}

export type { Actor, Context };
export { indexedDocumentList, indexedSearchKeys, type DocumentFacet, type DocumentOrder } from "./docs";
