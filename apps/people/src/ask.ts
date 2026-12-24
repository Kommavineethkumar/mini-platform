// Asks other apps for what they hold about a person, for the page that is on screen (together-client.ts, keepintouch-client.ts).
// Read by the person's own view through the read-only actions the manifest names, only while the view is on screen, and kept in
// this frame's memory for a minute at most: nothing is written anywhere.
import { mini } from "@mini/sdk";
import type { Answer, Why } from "./core/together";

export const KEEP_MS = 60_000;

interface Kept { at: number; action: string; answer: Promise<Answer>; refused?: boolean }
const kept = new Map<string, Kept>();

export const place = (): string => { const c = mini.context; return JSON.stringify([c?.account, c?.org, c?.workspace, c?.project]); };
export const stopped = (): DOMException => new DOMException("This page has moved on.", "AbortError");
export const check = (signal: AbortSignal | undefined): void => { if (signal?.aborted) throw stopped(); };

const REFUSED = new Set(["forbidden", "denied_by_rule", "request_denied", "request_expired", "capability_not_granted", "capability_not_declared"]);
export function whyOf(e: unknown): Why {
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown };
  if (code === "not_found" && /installed/i.test(String(message))) return "absent";
  return REFUSED.has(String(code)) ? "refused" : "failed";
}

/** One action, now. A question that waits for the person's word in Requests is not waited for. */
export const askNow = (action: string, input: Record<string, unknown>): Promise<Answer> =>
  Promise.resolve().then(() => mini.invoke(action, input)).then((r): Answer => {
    if (r.status === "ok") return { ok: true, value: r.output };
    if (r.status === "denied") throw r.error;
    return { ok: false, why: "refused" };
  });

/** One action, once a minute for the same question. `instead`: the answer that a failure stands for, when it is no failure. */
export function ask(action: string, input: Record<string, unknown>, instead?: (e: unknown) => Answer | undefined): Promise<Answer> {
  const key = `${place()} ${action} ${JSON.stringify(input)}`, had = kept.get(key);
  if (had) return had.answer;
  const entry: Kept = { at: Date.now(), action, answer: askNow(action, input).catch((e: unknown): Answer => instead?.(e) ?? { ok: false, why: whyOf(e) }) };
  kept.set(key, entry);
  void entry.answer.then((a) => {
    if (a.ok) return;
    // Refused is kept, so that a rule that asks does not ask again each time the page is shown. Anything else may be tried again.
    if (a.why === "refused") entry.refused = true;
    else if (kept.get(key) === entry) kept.delete(key);
  });
  return entry.answer;
}

/** Forgets what these actions answered, refusals too: "Try again", or something was just changed there. */
export const forget = (actions: readonly string[]): void => { for (const [key, k] of kept) if (actions.includes(k.action)) kept.delete(key); };
/** Lets go of answers that are too old, and with `fresh` of all but the refused. */
export function sweep(actions: readonly string[], fresh: boolean | undefined): void {
  const now = Date.now();
  for (const [key, k] of kept) if (now - k.at > KEEP_MS || (fresh && !k.refused && actions.includes(k.action))) kept.delete(key);
}

/** Resolves once the view is on screen. */
export function onScreen(signal: AbortSignal | undefined): Promise<void> {
  if (mini.visible) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let off = (): void => {};
    const end = (then: () => void) => { off(); signal?.removeEventListener("abort", stop); then(); };
    const stop = () => end(() => reject(stopped()));
    signal?.addEventListener("abort", stop);
    let now = false;
    off = mini.onActive((on) => { if (on) { now = true; end(resolve); } });
    if (now) off();
  });
}

export interface LoadOptions {
  /** Stops it: the promise rejects with an AbortError and nothing more is asked. */
  signal?: AbortSignal;
  /** Ask again, for a view that is shown once more. What was refused a moment ago is not. */
  fresh?: boolean;
}
