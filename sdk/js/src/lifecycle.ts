// Frame lifecycle (CONTRACT § 5, "Frame lifecycle"): the shell keeps hidden views alive and tells them
// `lifecycle {state: "active" | "hidden" | "discarding"}`. On "hidden", stop timers and animations; on
// "discarding", save now: the frame goes about 300 ms later and the view reloads from its own storage when the
// person comes back.
//
//   mini.on("lifecycle", ({ state }) => { if (state === "discarding") void saveDraft(); });
import { isEnvelope } from "./protocol";

export type LifecycleState = "active" | "hidden" | "discarding";
export interface LifecycleInfo { state: LifecycleState }

const STATES = new Set<string>(["active", "hidden", "discarding"]);

/** Minimal window surface (a fake in tests). */
export interface LifecycleWindow {
  parent: unknown;
  addEventListener(type: "message", cb: (e: { data: unknown; source: unknown }) => void): void;
  removeEventListener(type: "message", cb: (e: { data: unknown; source: unknown }) => void): void;
}

let latest: LifecycleState = "active";

/** The last state the shell sent ("active" until it says otherwise). */
export const lifecycleState = (): LifecycleState => latest;

/** Listen for the shell's `lifecycle` messages. Returns an unsubscribe function. */
export function onLifecycle(cb: (info: LifecycleInfo) => void, win: LifecycleWindow | undefined = (globalThis as { window?: LifecycleWindow }).window): () => void {
  if (!win || win.parent === win) return () => {};
  const h = (e: { data: unknown; source: unknown }) => {
    if (e.source !== win.parent || !isEnvelope(e.data) || e.data.type !== "lifecycle") return;
    const state = (e.data as { state?: unknown }).state;
    if (typeof state !== "string" || !STATES.has(state)) return;
    latest = state as LifecycleState;
    try { cb({ state: latest }); } catch (err) { console.error("[mini] lifecycle listener failed", err); }
  };
  win.addEventListener("message", h);
  return () => win.removeEventListener("message", h);
}

type LifecycleOn = (event: "lifecycle", cb: (info: LifecycleInfo) => void) => () => void;

/** Adds `on("lifecycle", cb)` to a mini instance (used for the `mini` singleton). */
export function withLifecycle<M extends { on: (...args: any[]) => () => void }>(m: M, win?: LifecycleWindow): Omit<M, "on"> & { on: LifecycleOn & M["on"] } {
  const base = m.on.bind(m) as (...args: any[]) => () => void;
  (m as { on: unknown }).on = (event: string, cb: (v: any) => void) => (event === "lifecycle" ? onLifecycle(cb, win) : base(event, cb));
  return m as unknown as Omit<M, "on"> & { on: LifecycleOn & M["on"] };
}
