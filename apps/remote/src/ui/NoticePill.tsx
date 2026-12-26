// The line that says what a press did ("Allowed once", "Timer set for 5 min"). It keeps its words and its colour until it has faded:
// without them it shrank to an empty pill on its way out. Then it is empty, so nothing is read there later.
import { useEffect, useState } from "preact/hooks";
import type { Notice } from "./state";

/** Past the end of its fade (--dur-base). */
export const NOTICE_GONE_MS = 250;

export function NoticePill({ notice }: { notice: Notice | null }) {
  const [last, setLast] = useState(notice);
  useEffect(() => {
    if (notice) { setLast(notice); return; }
    const t = setTimeout(() => setLast(null), NOTICE_GONE_MS);
    return () => clearTimeout(t);
  }, [notice]);
  const said = notice ?? last;
  return (
    <div class={`notice${said ? ` ${said.kind}` : ""}${notice ? " show" : ""}`} role="status" aria-live="polite">
      {/* Keyed, so words that take the place of others while it is on screen fade in and do not switch in one frame. */}
      {said && <span key={said.text} class="notice-t">{said.text}</span>}
    </div>
  );
}
