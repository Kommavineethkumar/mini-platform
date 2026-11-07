// Types for `src/worker.ts` (headless actions, run by the host's QuickJS runtime). Type-only apart from `defineWorker`,
// an identity function that the bundler inlines — the built worker.js has no imports.
import type { Actor, Context, InvokeResponse } from "@mini/types";

export interface WorkerCtx {
  actor: Actor;
  context: Context;
  /** Agent/run id when called by an agent. */
  task?: string;
  /** Call a capability you declared in the manifest: `ctx.cap("storage.kv", "get", { key })`. */
  cap<T = any>(capability: string, op: string, args?: unknown): Promise<T>;
  /** Invoke another action (yours or another app's) through the dispatcher. */
  invoke(action: string, input?: unknown): Promise<InvokeResponse>;
  log(...args: unknown[]): void;
  settings: Record<string, unknown>;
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
