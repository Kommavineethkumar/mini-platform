import { type MutableRef, useEffect, useRef, useState } from "preact/hooks";

/**
 * For a box whose words a press can replace (an idea, an earlier ask, Clear). The browser's own undo does not reach a change
 * made from outside the field, so the words that were there are held until the new ones are touched. `undo` is there only then.
 */
export function useReplace(text: string, setText: (text: string) => void, box: MutableRef<HTMLElement | null>, worth: (was: string) => boolean = () => true) {
  const [swap, setSwap] = useState<{ was: string; now: string } | null>(null);
  const live = swap && swap.now === text ? swap : null;
  // Once the new words are changed or sent, the old ones are done with: they must not come back when the box is next the same.
  useEffect(() => { if (swap && swap.now !== text) setSwap(null); }, [text, swap]);
  const focus = () => { box.current?.querySelector("textarea")?.focus(); };
  const replace = (next: string) => {
    // One idea after another keeps what the person typed before the first.
    const was = live ? live.was : text;
    setSwap(was.trim() && was !== next && (!next || worth(was)) ? { was, now: next } : null);
    setText(next);
    focus();
  };
  const undo = live ? () => { setSwap(null); setText(live.was); focus(); } : undefined;
  // ⌘Z (Ctrl+Z) in the box does the same while there is something to put back; at any other time the key is the browser's. The
  // kit's TextArea takes no key handler, so the field is listened to directly, as in useEnterSend.
  const latest = useRef(undo);
  latest.current = undo;
  useEffect(() => {
    const area = box.current?.querySelector("textarea");
    if (!area) return;
    const onKey = (e: KeyboardEvent) => {
      if (!latest.current || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z") return;
      e.preventDefault();
      latest.current();
    };
    area.addEventListener("keydown", onKey);
    return () => area.removeEventListener("keydown", onKey);
  }, [box]);
  return { replace, undo };
}
