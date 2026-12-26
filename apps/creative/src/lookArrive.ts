// A session opened from the inbox or a teammate's link (App.tsx `useSharedSession`) lands where the row of the list would: on the
// first card that waits for this person's look, or, for the one who asked, on the newest answer since they last had it open. Once,
// and only for a person who has not started doing something here: a press, a key, a scroll or words in a field keep them there.
import { useEffect, useRef } from "preact/hooks";
import { answersSince, type Looks, type LookView } from "./askLook";

/** An ask made just now can still be on its way when the board shows. After this, the person has settled where they are. */
export const ARRIVE_MS = 5000;

/** What to show first; null when nothing of this person's asks is new. `since`: when they last had the session open, or null. */
export const arriveAt = (l: Looks, me: string, since: number | null): LookView | null =>
  l.mine[0] ?? answersSince(l, me, since ?? 0).filter((v) => v.value.card !== undefined).at(-1) ?? null;

/** A dialog is open, or a field with words in it has the keyboard. */
function busy(): boolean {
  const has = document.activeElement as (HTMLElement & { value?: unknown }) | null;
  const words = has?.matches("input, textarea") ? String(has.value ?? "") : has?.isContentEditable ? has.textContent ?? "" : "";
  return words.trim() !== "" || document.querySelector('[role="dialog"]') !== null;
}

/** `arrived`: a new object for each such opening; `done` is called once it was used, or is of no use any more. */
export function useLookArrival(o: { arrived: object | undefined; done?: (() => void) | undefined; ready: boolean; looks: Looks; me: string; looked: () => number | null; go: (v: LookView) => void }): void {
  const now = useRef(o); now.current = o;
  /** When they last had it open, read as the board is there and before this visit is kept. */
  const since = useRef<{ of: object; at: number | null } | null>(null), over = useRef<object | null>(null);
  const end = () => { over.current = now.current.arrived ?? null; now.current.done?.(); };
  useEffect(() => {
    if (!o.arrived) return;
    const EVENTS = ["pointerdown", "keydown", "wheel"] as const;
    for (const e of EVENTS) document.addEventListener(e, end, { capture: true, passive: true });
    return () => { for (const e of EVENTS) document.removeEventListener(e, end, { capture: true }); };
  }, [o.arrived]);
  useEffect(() => {
    if (!o.arrived || !o.ready) return;
    const t = setTimeout(end, ARRIVE_MS);
    return () => clearTimeout(t);
  }, [o.arrived, o.ready]);
  useEffect(() => {
    if (!o.arrived || !o.ready || over.current === o.arrived) return;
    if (since.current?.of !== o.arrived) since.current = { of: o.arrived, at: o.looked() };
    const to = arriveAt(o.looks, o.me, since.current.at);
    if (!to) return;
    const stay = busy();
    end();
    if (!stay) o.go(to);
  }, [o.arrived, o.ready, o.looks]);
}
