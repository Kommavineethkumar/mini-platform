// A text box that shows what it understood: behind the words lies the same text again, unseen, with a soft underlay under
// every piece that was read as something. Both sit in one grid cell with the same type and padding, and the unseen one gives
// the box its height, so the marks are always exactly under the words, at any text size, width or language.
import type { RefObject } from "preact";
import { useFieldId } from "@mini/kit";
import type { Piece } from "./typedFix";

export function TypedText({ value, onInput, pieces, lit, onSave, boxRef, label, hint, placeholder, maxLength }: {
  value: string; onInput: (v: string) => void; pieces: Piece[]; /** The piece under the pointer or the keyboard on the card. */ lit: string | null;
  onSave: () => void; boxRef: RefObject<HTMLTextAreaElement>; label: string; hint: string; placeholder: string; maxLength: number;
}) {
  const id = useFieldId("typed");
  const runs: { text: string; piece?: Piece }[] = [];
  let at = 0;
  for (const p of pieces) {
    if (p.from < at || p.to > value.length) continue;
    if (p.from > at) runs.push({ text: value.slice(at, p.from) });
    runs.push({ text: value.slice(p.from, p.to), piece: p });
    at = p.to;
  }
  runs.push({ text: value.slice(at) });
  return (
    <div class="pp-typed">
      <label class="lbl" for={id}>{label}</label>
      <div class="pp-typed-box">
        {/* The space at the end keeps the last line's height when the text ends in a new line. */}
        <div class="pp-typed-under" aria-hidden="true" dir="auto">
          {runs.map((r, i) => r.piece
            ? <mark key={i} data-kind={r.piece.kind} data-lit={lit === r.piece.key ? "" : undefined}>{r.text}</mark>
            : <span key={i}>{r.text}</span>)}{" "}
        </div>
        <textarea id={id} ref={boxRef} dir="auto" value={value} placeholder={placeholder} maxLength={maxLength} spellcheck={false} autocapitalize="off" aria-describedby={`${id}-d`}
          onInput={(e) => onInput(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onSave(); } }} />
      </div>
      <div class="hint" id={`${id}-d`}>{hint}</div>
    </div>
  );
}
