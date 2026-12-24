// The box of a quick add: the line, a short list that completes "@", "#" and "!" from the keyboard, and what was understood as
// chips. A chip's x puts its words back into the title. With nothing understood it is a plain box.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { RefObject } from "preact";
import { Chip, ChipGroup, Icon, useFieldId, useFocusScope } from "@mini/kit";
import { complete, completionAt, partsSaid } from "./quickLine";
import type { LineOption, LinePart, PartKind, QuickLine } from "./quickLine";
import type { Line } from "./useLine";
import "./quickLine.css";

const ICONS: Record<PartKind, string> = { due: "cal", who: "user", label: "tag", priority: "flag" };
/** "Plan Mon" on the way to "Plan Money" is not a Monday: what is new is shown once the typing pauses, and what is gone goes at once. */
const SHOW_AFTER_MS = 180;
/** A name half typed is nobody's yet. */
const HINT_AFTER_MS = 700;
const partKey = (p: LinePart): string => `${p.kind}:${p.value}`;

function useShown(read: QuickLine): { parts: readonly LinePart[]; hint: string | null } {
  const [shown, setShown] = useState<readonly LinePart[]>(read.parts);
  const [hint, setHint] = useState<string | null>(null);
  const now = read.parts.map((p) => `${partKey(p)}${p.words}`).join("\n");
  useEffect(() => {
    const had = new Set(shown.map(partKey));
    if (read.parts.every((p) => had.has(partKey(p)))) { setShown(read.parts); return; }
    const t = window.setTimeout(() => setShown(read.parts), SHOW_AFTER_MS);
    return () => window.clearTimeout(t);
  }, [now]);
  useEffect(() => {
    if (!read.hint) { setHint(null); return; }
    const t = window.setTimeout(() => setHint(read.hint), HINT_AFTER_MS);
    return () => window.clearTimeout(t);
  }, [read.hint]);
  const still = new Set(read.parts.map(partKey));
  return { parts: shown.filter((p) => still.has(partKey(p))), hint: read.hint ? hint : null };
}

/** The list under the box. Escape closes it and nothing around it: the form or the dialog waits for the next one. */
function Options({ id, options, active, onPick, onClose }: { id: string; options: LineOption[]; active: number; onPick: (o: LineOption) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null), close = useRef(onClose);
  close.current = onClose;
  useFocusScope(ref, { onEscape: () => close.current(), autofocus: false, restore: false });
  useEffect(() => { ref.current?.scrollIntoView?.({ block: "nearest" }); }, [options.length]);
  const kind = options[0]?.kind;
  return (
    <div ref={ref} id={id} class="ln-list" role="listbox" aria-label={kind === "who" ? "People on this board" : kind === "label" ? "Labels on this board" : "Priorities"}>
      {options.map((o, i) => (
        // The box keeps the keyboard (aria-activedescendant); a press must not take it away.
        <div key={o.key} id={`${id}-${i}`} class="ln-option" role="option" tabIndex={-1} aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); onPick(o); }}>
          <Icon name={o.fresh ? "plus" : ICONS[o.kind]} size={12} /><span class="ell">{o.label}</span>{o.fresh && <span class="ln-new">New label</span>}
        </div>
      ))}
    </div>
  );
}

export interface LineInputProps {
  line: Line; input: RefObject<HTMLInputElement>;
  label: string; placeholder: string; busy: boolean;
  onEnter: () => void; onEscape?: () => void;
  /** The words changed, before they are drawn. */
  onChange?: () => void;
  /** Composing that ended by leaving the box keeps the words that were there. */
  onBlur?: () => void;
  /** Said under an empty box. */
  help?: string | undefined;
}

export function LineInput({ line, input, label, placeholder, busy, onEnter, onEscape, onChange, onBlur, help }: LineInputProps) {
  const id = useFieldId("ln");
  const [caret, setCaret] = useState<number | null>(null);
  const [moved, setMoved] = useState<number | null>(null);
  /** Where the sign is whose list was closed: it stays closed until another one is typed. */
  const [closed, setClosed] = useState<number | null>(null);
  const shown = useShown(line.read);
  const found = caret !== null && !busy && !line.isComposing ? completionAt(line.text, caret, line.context) : null;
  const list = found && found.from !== closed ? found : null;
  const active = list ? Math.min(moved ?? list.active, list.options.length - 1) : -1;

  const place = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (place.current === null) return;
    input.current?.setSelectionRange(place.current, place.current);
    place.current = null;
  });
  const look = (el: HTMLInputElement) => {
    const at = line.composing.current ? null : el.selectionStart;
    if (at === caret) return;
    setCaret(at);
    if (closed !== null && (at === null || completionAt(el.value, at, line.context)?.from !== closed)) setClosed(null);
  };
  const typed = (el: HTMLInputElement) => { onChange?.(); line.write(el.value); setMoved(null); look(el); };
  const pick = (o: LineOption) => {
    const { text } = line.now();
    if (busy || caret === null || !list || text !== line.text) return;
    const next = complete(text, caret, list, o);
    onChange?.();
    if (o.person) line.pickPerson(o.insert.slice(1), o.person);
    line.write(next.text);
    place.current = next.caret;
    setCaret(next.caret); setMoved(null);
    input.current?.focus();
  };
  /** The keyboard goes on in the line, not on the next chip. */
  const putBack = (p: LinePart) => {
    onChange?.();
    line.putBack(p);
    window.setTimeout(() => { const el = input.current; if (el && !el.readOnly) { el.focus({ preventScroll: true }); el.setSelectionRange(el.value.length, el.value.length); } }, 20);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (line.composing.current || e.isComposing || e.keyCode === 229) return;
    const chosen = list?.options[active];
    if (list && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      const n = list.options.length;
      e.preventDefault();
      setMoved(e.key === "ArrowDown" ? (active + 1) % n : active <= 0 ? n - 1 : active - 1);
    } else if (chosen && (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey))) {
      e.preventDefault();
      if (!e.repeat) pick(chosen);
    } else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) onEnter(); }
    else if (e.key === "Escape" && onEscape) { e.stopPropagation(); onEscape(); }
  };
  const words = partsSaid(shown.parts);
  return (
    <div class="ln">
      <input ref={input} class="inp" value={line.text} aria-label={label} aria-describedby={`${id}-read`} placeholder={placeholder} maxLength={200} readOnly={busy} aria-busy={busy} autocomplete="off"
        role="combobox" aria-autocomplete="list" aria-haspopup="listbox" aria-expanded={!!list} aria-controls={list ? id : undefined} aria-activedescendant={list && active >= 0 ? `${id}-${active}` : undefined}
        onInput={(e) => { if (!busy) typed(e.currentTarget); }}
        onCompositionStart={() => { line.setComposing(true); setCaret(null); }}
        onCompositionEnd={(e) => { line.setComposing(false); if (!busy) typed(e.currentTarget); }}
        onKeyDown={onKeyDown} onKeyUp={(e) => look(e.currentTarget)} onClick={(e) => look(e.currentTarget)} onBlur={() => { setCaret(null); onBlur?.(); }} />
      {list && <Options id={id} options={list.options} active={active} onPick={pick} onClose={() => setClosed(list.from)} />}
      {!list && shown.parts.length > 0 && (
        <ChipGroup label="Taken from the line" class="ln-chips">
          {shown.parts.map((p) => (
            <Chip key={partKey(p)} size="sm" icon={ICONS[p.kind]} disabled={busy} onRemove={() => putBack(p)} removeLabel={`Keep “${p.words.replace(/^[\s,;:(–—|-]+/, "")}” in the title`} class="ln-chip mini-settle-sm">
              {p.label}{p.fresh && <span class="ln-new"> · new label</span>}
            </Chip>
          ))}
        </ChipGroup>
      )}
      {!list && shown.hint && !shown.parts.length && <p class="ln-say">{shown.hint}</p>}
      {!list && help && !line.text && <p class="ln-say">{help}</p>}
      {/* There before it has words, so a screen reader hears them come. */}
      <span id={`${id}-read`} class="sr-only" aria-live="polite">{words || (shown.hint ?? "")}</span>
    </div>
  );
}
