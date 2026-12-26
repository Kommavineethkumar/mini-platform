// What tells a dialog that it holds something to lose (the kit's `typed`): then Escape, a press beside it and the ✕ ask first.
import { useRef } from "preact/hooks";

/** Whether the form that is open now differs from how it was when it opened. `null`: no form is open. */
export function useChanged(form: object | null): boolean {
  const first = useRef<string | null>(null), now = form && JSON.stringify(form);
  if (now === null) first.current = null;
  else first.current ??= now;
  return now !== first.current;
}
