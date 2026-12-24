// One press that sends something to another app, for a slip (Labs: `labsPassOn`, `labsReviewWork`): waiting for the answer, for the
// person's approval in Mini, or giving up on an answer that is late; and what is said when the other app did not do it.
import { useEffect, useRef, useState } from "preact/hooks";
import { APP_NAME } from "./apps";
import type { Kind } from "./model";
import { oneClean } from "./text";

/** After this long with no answer the person is told, and may close the slip. What was sent may still be done. */
export const LATE_MS = 15_000;

export interface Hooks { signal: AbortSignal; /** Mini asks the person first. */ waiting(): void }
export const lateWords = (kind: Kind): string => `${APP_NAME[kind]} has not answered yet. Look there before you add it again.`;

export function useSending(kind: Kind) {
  const [busy, setBusy] = useState<"" | "sending" | "waiting">("");
  const [problem, setProblem] = useState("");
  const sent = useRef<{ stop: AbortController; waiting: boolean } | null>(null), live = useRef(true);
  useEffect(() => {
    live.current = true;
    // Closed while Mini still asks the person: the question goes with it, and nothing is added. Once sent, it is sent.
    return () => { live.current = false; if (sent.current?.waiting) sent.current.stop.abort(); };
  }, []);
  /** `go` sends it. It answers "" when the thing was made (the slip is then gone), else why not. */
  const send = async (go: (hooks: Hooks) => Promise<string>): Promise<void> => {
    if (busy) return;
    const mine = { stop: new AbortController(), waiting: false };
    sent.current = mine;
    setProblem("");
    setBusy("sending");
    const timer = setTimeout(() => {
      if (!live.current || sent.current !== mine || mine.waiting) return;
      sent.current = null;
      setBusy("");
      setProblem(lateWords(kind));
    }, LATE_MS);
    const why = await go({ signal: mine.stop.signal, waiting: () => { mine.waiting = true; if (live.current) setBusy("waiting"); } });
    clearTimeout(timer);
    mine.waiting = false;
    if (!live.current || sent.current !== mine) return;
    sent.current = null;
    setBusy("");
    setProblem(why);
  };
  return { busy, problem, setProblem, send };
}

/** Why nothing was made, for the person. Another app's own sentence is shown as it is, cut and as text. */
export function refusal(e: unknown, kind: Kind): string {
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown }, app = APP_NAME[kind];
  if (code === "denied" || code === "capability_not_granted" || code === "capability_not_declared") return `Reader was not allowed to add this to ${app}. Nothing was added.`;
  if (code === "timeout") return lateWords(kind);
  const said = oneClean(message).slice(0, 200);
  return said && /\s/.test(said) ? `${app} did not add it. ${said}` : `${app} did not add it. Try again.`;
}
