// Line up (Labs): the note at the foot of the board after a line-up. It says what moved, offers the other ways to line
// the same shapes up (Grid, By colour, By votes) as one small row with the way in use pressed, Put back, and a close
// button. Ways that do not apply (one colour only, or no dots on these shapes) are left out rather than greyed.
import { frameHidden, Icon } from "@mini/kit";
import { useLayoutEffect, useRef } from "preact/hooks";
import { LINE_UP_WAYS, type LineUpWay } from "./lineup";

export interface LineUpNoteProps {
  words: string;
  way: LineUpWay | "back";
  /** Which ways apply to these shapes now. */
  ways: ReadonlySet<LineUpWay>;
  onWay(way: LineUpWay): void;
  onBack(): void;
  onDismiss(): void;
}

export function LineUpNote({ words, way, ways, onWay, onBack, onDismiss }: LineUpNoteProps) {
  const note = useRef<HTMLDivElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const before = note.current, doc = before?.ownerDocument;
  const active = doc?.hasFocus() && !frameHidden(doc) ? doc.activeElement : null;
  // A teammate can end a vote and remove its way while the note itself remains open.
  const retiring = active?.matches(".lineup-way") && before?.contains(active) ? active : null;
  useLayoutEffect(() => {
    const button = dismiss.current;
    if (!retiring || retiring.isConnected || !doc?.hasFocus() || frameHidden(doc) || doc.activeElement !== doc.body ||
        !before?.isConnected || note.current !== before || before.closest("[inert]") ||
        !button?.isConnected || !before.contains(button)) return;
    button.focus({ preventScroll: true });
  });
  const shown = LINE_UP_WAYS.filter((w) => ways.has(w.way));
  return (
    <div ref={note} role="status" class="mini-toast lineup-note">
      <span class="ti"><Icon name="grid" size={15} /></span>
      <span class="tt">{words}</span>
      {shown.length > 1 && (
        <fieldset class="lineup-ways" aria-label="Line up">
          {shown.map((w) => (
            <button key={w.way} type="button" class="lineup-way" aria-pressed={way === w.way} onClick={() => onWay(w.way)}>{w.label}</button>
          ))}
        </fieldset>
      )}
      {way !== "back" && <button type="button" class="lineup-back" onClick={onBack}>Put back</button>}
      <button ref={dismiss} type="button" class="ib tx" aria-label="Dismiss" title="Dismiss" onClick={onDismiss}><Icon name="x" size={13} /></button>
    </div>
  );
}
