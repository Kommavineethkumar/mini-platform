// The way from the widget to what waits. It opens Check-ins at the very line, with the focus on its first answer, so that the next
// press is the answer. Where there is nothing to answer any more, the page says so: the widget goes by a copy (waits.ts).
import { useEffect, useRef, useState, type MutableRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { waitAsked } from "./waits";

/** How long after its rooms were read a line may still take to show: who is in a round is heard a moment later. */
const SHOW_MS = 2500, LOOK_MS = 60;
type Asked = NonNullable<ReturnType<typeof waitAsked>>;
export const GONE = "That does not wait for you any more. It was answered, or it is over.";

/** `ready`: what the line would be in has been read. `raise`: puts the line where it is seen. `at`: what holds its answers, or null when nothing does. */
export function useWaitLink({ view, ready, open, raise, at, onGone }: { view: MutableRef<HTMLElement | null>; ready: boolean; open(a: Asked): void; raise(a: Asked): void; at(a: Asked): string | null; onGone(): void }): void {
  const [asked, setAsked] = useState<Asked | null>(null), now = useRef({ open, raise, at, onGone });
  now.current = { open, raise, at, onGone };
  useEffect(() => {
    try {
      return mini.onViewParams((p, handoff) => {
        const a = waitAsked(p);
        // A window that is put back was at this line once. That is no press.
        if (!a || handoff?.resume) return;
        now.current.open(a);
        setAsked(a);
      });
    } catch { return undefined; }
  }, []);
  useEffect(() => {
    if (!asked || !ready) return;
    now.current.raise(asked);
    // The line is there once it has moved, its card has opened or a presence has come, none of which this page is told of.
    const until = Date.now() + SHOW_MS;
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      const where = now.current.at(asked), box = where === null ? null : view.current?.querySelector<HTMLElement>(where);
      if (!box) {
        if (Date.now() < until && Date.now() > until - 2 * SHOW_MS) { timer = setTimeout(look, LOOK_MS); return; }
        now.current.onGone();
      } else {
        // Whoever may only read has nothing to press there, and is still taken to the line.
        const to = box.matches("textarea") ? box : box.querySelector<HTMLElement>(".way-acts button:not(:disabled), .way-acts input, .need-box input, .mini-linkbtn");
        if (to) to.focus(); else box.scrollIntoView?.({ block: "nearest" });
      }
      setAsked(null);
    };
    timer = setTimeout(look, 0);
    return () => clearTimeout(timer);
  }, [asked, ready]);
}
