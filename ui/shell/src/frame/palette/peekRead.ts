// Asks an app for the thing the launcher previews (palette/peekKinds.ts) and keeps the last few answers in memory, only while the
// launcher is open: `forgetPeeks` drops them, and whatever is still on its way, when it closes, the workspace changes or Mini locks.
import type { ActionInfo, Context, InvokeRequest, InvokeResponse } from "@mini/types";
import type { CrossHit } from "../../state/crossSearch";
import { peekAsk } from "./peekKinds";

/** How long the selection rests on a row before its thing is asked for. */
export const PEEK_REST_MS = 120;
/** An app that has not answered by now leaves the row as it is. */
export const PEEK_TIMEOUT_MS = 2500;
const KEEP = 12;

/** Answers, the oldest first. A held promise is one still on its way, so going back to its row does not ask twice. */
const kept = new Map<string, { out: unknown } | Promise<unknown>>();
let opening = 0;

export function forgetPeeks(): void {
  kept.clear();
  opening++;
}

type Invoke = (r: InvokeRequest) => Promise<InvokeResponse>;

export interface PeekReading {
  /** The answer that is already here. */
  now?: { out: unknown };
  /** Ask for it. Null when there is no answer: refused, failed, too slow, or the launcher has moved on since. */
  ask: () => Promise<unknown>;
}

/** How to read `h`, or null when it has no preview here. Nothing is asked until `ask`. */
export function peekReading(h: CrossHit, actions: readonly ActionInfo[], invoke: Invoke, context?: Context): PeekReading | null {
  if (h.workspace !== undefined && h.workspace !== (context?.workspace ?? "")) return null;
  const want = peekAsk(h, actions);
  if (!want) return null;
  const key = JSON.stringify([context?.workspace ?? "", want.action, want.input]);
  const have = kept.get(key);
  const ask = async (): Promise<unknown> => {
    const mine = opening;
    let on = kept.get(key);
    if (on && !(on instanceof Promise)) return on.out;
    if (!on) {
      on = invoke({ ...want, ...(context ? { context } : {}) }).then((r) => (r.status === "ok" ? r.output ?? null : null), () => null);
      kept.set(key, on);
      void on.then((out) => {
        if (mine !== opening) return;
        kept.delete(key);
        // No answer is not kept: the next look asks again.
        if (out !== null) kept.set(key, { out });
        for (const k of kept.keys()) { if (kept.size <= KEEP) break; kept.delete(k); }
      });
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((done) => { timer = setTimeout(() => done(null), PEEK_TIMEOUT_MS); });
    const out = await Promise.race([on, late]);
    clearTimeout(timer);
    return mine === opening ? out : null;
  };
  return { ...(have && !(have instanceof Promise) ? { now: have } : {}), ask };
}
