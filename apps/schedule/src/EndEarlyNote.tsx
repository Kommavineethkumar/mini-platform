// "End a little early" (Labs, endEarly.ts) in the event form: the small note under the times, and the press that gives the event
// its full length. It is only about a length the form chose: once the person sets a start or an end, it is gone.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { earlySaid, endAfter, lengthOf, type EndEarly } from "./endEarly";
import type { Draft } from "./form";

/**
 * `offered` is what the form was opened with, and undefined while the lab is off. Switched off with the form open, an end that
 * is still the shortened one goes back to where it would have been (`undo`).
 */
export function useEndEarly(offered: EndEarly | undefined, draft: Draft, setEnd: (end: string) => void, undo: (end: string) => void): { note: ComponentChildren; settle: () => void } {
  const [early, setEarly] = useState(offered);
  const length = lengthOf(draft);
  const short = !!early && length === early.full - early.cut;
  const latest = useRef<() => void>(() => {});
  latest.current = () => {
    if (!early) return;
    if (short) undo(endAfter(draft.start, early.full));
    setEarly(undefined);
  };
  const on = !!offered;
  useEffect(() => { if (!on) latest.current(); }, [on]);
  const settle = () => setEarly(undefined);
  if (!on || !early || (!short && length !== early.full)) return { note: null, settle };
  const said = earlySaid(early, short);
  return {
    settle,
    note: (
      <p class="early-note">
        <span role="status">{said.note}</span>
        <Button size="sm" kind="ghost" onClick={() => setEnd(endAfter(draft.start, short ? early.full : early.full - early.cut))}>{said.press}</Button>
      </p>
    ),
  };
}
