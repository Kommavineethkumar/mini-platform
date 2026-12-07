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

/** One entry per attached listener: tells it the current state. */
const attached = new Set<() => void>();

/** The last state the shell sent ("active" until it says otherwise). */
export const lifecycleState = (): LifecycleState => latest;

/** Take the state a 1-shot `init` carries in place of a `lifecycle` message. Returns false, and changes nothing, for anything that is not a state. */
export function setLifecycle(state: unknown): boolean {
  if (typeof state !== "string" || !STATES.has(state)) return false;
  latest = state as LifecycleState;
  return true;
}

/** Tell every attached listener the current state, as a `lifecycle` message would. */
export function notifyLifecycle(): void {
  for (const tell of [...attached]) tell();
}

/** Listen for the shell's `lifecycle` messages. Returns an unsubscribe function. */
export function onLifecycle(cb: (info: LifecycleInfo) => void, win: LifecycleWindow | undefined = (globalThis as { window?: LifecycleWindow }).window): () => void {
  if (!win || win.parent === win) return () => {};
  const tell = () => { try { cb({ state: latest }); } catch (err) { console.error("[mini] lifecycle listener failed", err); } };
  const h = (e: { data: unknown; source: unknown }) => {
    if (e.source !== win.parent || !isEnvelope(e.data) || e.data.type !== "lifecycle") return;
    if (setLifecycle((e.data as { state?: unknown }).state)) tell();
  };
  win.addEventListener("message", h);
  attached.add(tell);
  return () => { attached.delete(tell); win.removeEventListener("message", h); };
}

type LifecycleOn = (event: "lifecycle", cb: (info: LifecycleInfo) => void) => () => void;

/** Adds `on("lifecycle", cb)` to a mini instance (used for the `mini` singleton). */
export function withLifecycle<M extends { on: (...args: any[]) => () => void }>(m: M, win?: LifecycleWindow): Omit<M, "on"> & { on: LifecycleOn & M["on"] } {
  const base = m.on.bind(m) as (...args: any[]) => () => void;
  (m as { on: unknown }).on = (event: string, cb: (v: any) => void) => (event === "lifecycle" ? onLifecycle(cb, win) : base(event, cb));
  return m as unknown as Omit<M, "on"> & { on: LifecycleOn & M["on"] };
}
