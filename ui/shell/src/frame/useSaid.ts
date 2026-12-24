// What a widget's button just did, said in the card that holds the button (the top bar's card, Widgets at a glance), with its Undo.
// Closing the card soon after leaves the Undo in a notice, so it is not lost with the card.
import { useEffect, useRef, useState } from "preact/hooks";
import { sayInNotice, type SayDone } from "../state/widgetButton";

/** Closing the card this soon after a button that can be taken back leaves its Undo in a notice. */
const UNDO_MS = 7000;

export function useSaid(): { said: { text: string; undo?: () => void } | null; say: SayDone; clear: () => void } {
  const [said, setSaid] = useState<{ text: string; undo?: () => void; at: number } | null>(null);
  const last = useRef(said);
  last.current = said;
  const shut = useRef(false);
  useEffect(() => () => {
    shut.current = true;
    const s = last.current;
    if (s?.undo && Date.now() - s.at < UNDO_MS) sayInNotice(s.text, s.undo);
  }, []);
  return {
    said,
    say: (text, undo) => { if (shut.current) sayInNotice(text, undo); else setSaid({ text, undo, at: Date.now() }); },
    clear: () => setSaid(null),
  };
}
