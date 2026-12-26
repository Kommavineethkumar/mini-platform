// Flow AGT-04: the choice put at the composer when a message is sent while a run is going and the setting asks each time.
// Two buttons, "Steer now" and "Queue for next", each with one line of help under it. The keyboard starts on the first;
// the arrow keys move between them, Enter or Space picks, Escape steps back to the message box with the words still there.
import { Button } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import type { FollowUp } from "../core/session";
import { STEER_ASK_FOOTER, STEER_ASK_OPTIONS, quoteOf } from "./steerAskModel";

let seq = 0;

export function SteerAsk({ text, onPick, onCancel }: { text: string; onPick: (how: FollowUp) => void; onCancel: () => void }) {
  const box = useRef<HTMLFieldSetElement>(null);
  const answered = useRef(false);
  useLayoutEffect(() => () => { answered.current = true; }, []);
  const finish = (answer: () => void) => {
    if (answered.current) return;
    answered.current = true;
    answer();
  };
  // Ids for the descriptions, one set per choice shown (a pane and a full page may each show one).
  const uid = useRef(`ag-steer-ask-${++seq}`).current;
  const buttons = () => Array.from(box.current?.querySelectorAll<HTMLButtonElement>("button.ag-steer-ask-pick") ?? []);
  useEffect(() => { buttons()[0]?.focus(); }, []);
  const onKeyDown = (e: KeyboardEvent) => {
    // Finishing an IME composition is not a choice to send or cancel a message.
    // Prevent Enter/Space from activating a focused button while the IME owns the key.
    if (e.isComposing || e.keyCode === 229) {
      if (e.key === "Enter" || e.key === " ") e.preventDefault();
      return;
    }
    // The Enter that opened this choice may still be held: a repeat never picks for the person.
    if (e.repeat && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); return; }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(onCancel); return; }
    // Alt+Enter is the direct shortcut here too: it steers, whichever answer has the keyboard.
    if (e.key === "Enter" && e.altKey) { e.preventDefault(); finish(() => onPick("steer")); return; }
    if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "Home" || e.key === "End") {
      const all = buttons();
      if (!all.length) return;
      e.preventDefault();
      const at = all.indexOf(document.activeElement as HTMLButtonElement);
      const next = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1
        : (Math.max(0, at) + (e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1) + all.length) % all.length;
      all[next]?.focus();
    }
  };
  return (
    <fieldset ref={box} class="ag-steer-ask" aria-describedby={`${uid}-q`} onKeyDown={onKeyDown}>
      <legend class="ag-steer-ask-h">The agent is still working. When should it read this?</legend>
      {/* The message itself stays in the box right below: it is said here for a screen reader only, not shown twice. */}
      <div class="visually-hidden" id={`${uid}-q`}>“{quoteOf(text)}”</div>
      <div class="ag-steer-ask-opts">
        {STEER_ASK_OPTIONS.map((o, i) => (
          <div class="ag-steer-ask-opt" key={o.how}>
            <Button size="sm" kind={i === 0 ? "primary" : undefined} class="ag-steer-ask-pick" describedBy={`${uid}-${o.how}`} onClick={() => finish(() => onPick(o.how))}>{o.label}</Button>
            <span class="ag-steer-ask-help" id={`${uid}-${o.how}`}>{o.help}</span>
          </div>
        ))}
      </div>
      <div class="ag-steer-ask-foot">{STEER_ASK_FOOTER}</div>
    </fieldset>
  );
}
