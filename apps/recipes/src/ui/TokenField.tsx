// A text field that says its `{{templates}}` in words: "[Page address]" with a quiet tint behind it, while what it hands back is
// the template (../stepWords.ts). It is an ordinary textarea, so typing, IME, spelling and a screen reader work as in any
// other; the tint is drawn by a copy of the text underneath, which also gives the field its height. A template acts as one
// letter: the arrow keys step over it, and deleting takes all of it.
import { Button, MenuItem, MenuSep, Popover, useFieldId } from "@mini/kit";
import { insertAtCaret } from "@mini/types/textInsert";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Offer, Offers } from "../stepFields";
import type { FoundList } from "../stepEach";
import { type WordsFor, editShown, keptSlice, pathProblem, pathWords, pieceAt, piecesOf, shownOf } from "../stepWords";

/** The place of the step whose text this is, and what its templates are called. */
export interface Place {
  at: number; words: WordsFor;
  /** The lists the steps before it find, for a field that takes one. */
  lists?: readonly FoundList[];
  /** Puts a step before this one that writes a list as text, and says where its text is. None: there is no room for one. */
  asText?: ((list: string) => string) | undefined;
  /** Puts a question to the person in "What it asks you", and says where its answer is. None: there is no room for one. */
  ask?: ((question: string, type: "text" | "day" | "url") => string) | undefined;
}

const MOST_ROWS = 10;
/** Written in lower case: Preact asks the element whether it knows the event, and not every engine says so for this one. */
const BEFORE = (fn: () => void) => ({ onbeforeinput: fn });

export function TokenField({ label, name, value, onInput, place, offers, long, numeric, required, hint, error, trailing, placeholder, disabled }: {
  /** Shown above the field, with Insert beside it. Without one, `name` is said and Insert is at its end. */
  label?: string; name: string; value: string; onInput: (kept: string) => void; place: Place;
  /** What Insert offers. None: no Insert (a number). */
  offers?: () => Offers;
  long?: boolean; numeric?: boolean; required?: boolean; hint?: ComponentChildren; error?: string; trailing?: ComponentChildren; placeholder?: string; disabled?: boolean;
}) {
  const id = useFieldId();
  const box = useRef<HTMLTextAreaElement>(null);
  // What the field holds right now: several edits can come before the next paint.
  const now = useRef(value);
  now.current = value;
  const { words, at } = place;
  const pieces = useMemo(() => piecesOf(value, words), [value, words]);
  const shown = shownOf(pieces);
  /** What each text on screen stood for, so that undo brings a template back and not only its words. */
  const seen = useRef(new Map<string, string>());
  if (seen.current.size > 300) seen.current.clear();
  seen.current.set(shown, value);
  const was = useRef<{ start: number; end: number }>();
  const inserting = useRef<string>();
  const used = useRef(false);
  const caret = useRef<number>();
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (caret.current !== undefined && el && document.activeElement === el) el.setSelectionRange(caret.current, caret.current);
    caret.current = undefined;
  });

  const edited = (el: HTMLTextAreaElement, history: boolean) => {
    const before = piecesOf(now.current, words);
    const back = history ? seen.current.get(el.value) : undefined;
    const next = back !== undefined ? { kept: back, caret: el.selectionStart } : editShown(before, el.value, words, { caret: el.selectionStart, was: was.current, as: inserting.current });
    was.current = undefined;
    now.current = next.kept;
    // The words on screen are already right for most edits; only a template that went or came changes them.
    const say = shownOf(piecesOf(next.kept, words));
    if (say !== el.value) { el.value = say; el.setSelectionRange(next.caret, next.caret); caret.current = next.caret; }
    onInput(next.kept);
  };

  const keys = (e: KeyboardEvent) => {
    const el = box.current;
    if (!el || e.isComposing) return;
    if (e.key === "Enter" && !long) { e.preventDefault(); return; }
    if (el.selectionStart !== el.selectionEnd || e.metaKey || e.ctrlKey || e.altKey) return;
    const p = piecesOf(now.current, words);
    const back = e.key === "ArrowLeft" || e.key === "Backspace";
    const piece = back || e.key === "ArrowRight" || e.key === "Delete" ? pieceAt(p, el.selectionStart, back ? "before" : "after") : null;
    if (!piece) return;
    // Selected first, the browser's own delete takes all of it, and its undo gives all of it back.
    if (e.key === "Backspace" || e.key === "Delete") el.setSelectionRange(piece.start, piece.end);
    else if (!e.shiftKey) { e.preventDefault(); const to = back ? piece.start : piece.end; el.setSelectionRange(to, to); }
  };
  /** A caret put inside a template goes to its nearer end. */
  const settle = () => {
    const el = box.current;
    if (!el || el.selectionStart !== el.selectionEnd) return;
    const c = el.selectionStart, piece = pieceAt(piecesOf(now.current, words), c, "in");
    if (piece) { const to = c - piece.start < piece.end - c ? piece.start : piece.end; el.setSelectionRange(to, to); }
  };
  /** Copying takes the templates, not their words, so they are still templates where they are pasted. */
  const copy = (e: ClipboardEvent, cut: boolean) => {
    const el = box.current;
    if (!el || !e.clipboardData || el.selectionStart === el.selectionEnd) return;
    const { selectionStart: a, selectionEnd: b } = el;
    e.clipboardData.setData("text/plain", keptSlice(piecesOf(now.current, words), a, b));
    e.preventDefault();
    if (!cut) return;
    was.current = { start: a, end: b };
    let done = false;
    try { done = document.execCommand("delete"); } catch { /* not in this engine */ }
    if (!done) { el.setRangeText("", a, b, "end"); edited(el, false); }
  };

  const insert = ({ path: given, list }: Offer) => {
    setMenu(null);
    const path = list && place.asText ? place.asText(list) : given;
    // After the menu has gone and given focus back to its button.
    setTimeout(() => {
      const el = box.current;
      if (!el?.isConnected) return;
      const end = el.value.length;
      const [a, b] = used.current ? [el.selectionStart, el.selectionEnd] : [end, end];
      inserting.current = `{{${path}}}`;
      was.current = { start: a, end: b };
      insertAtCaret(el, `[${pathWords(path, words)}]`, { start: a, end: b });
      inserting.current = undefined;
      used.current = true;
    }, 0);
  };
  const open = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement | null)?.getBoundingClientRect();
    if (r) setMenu({ x: r.left, y: r.bottom + 4 });
  };
  const said = `Insert into ${name}`;
  const button = offers && <Button size="sm" kind="ghost" icon="plus" label={said} haspopup="menu" expanded={!!menu} disabled={disabled} onClick={open}>Insert</Button>;

  return (
    <div class="rc-tok-field">
      {label && (
        <div class="rc-tok-head">
          <label class="lbl" for={id}>{label}{required && <span class="rc-need"> (required)</span>}</label>
          {button}
        </div>
      )}
      <div class="rc-tok-row">
        <div class="rc-tok inp" data-long={long ? "" : undefined} data-bad={error ? "" : undefined}>
          <div class="rc-tok-back" aria-hidden="true">
            {pieces.map((p, i) => ("text" in p ? p.text : <mark key={i} data-off={pathProblem(p.path, at, words) ? "" : undefined}>{p.shown}</mark>))}{"\u200b"}
          </div>
          <textarea ref={box} id={id} rows={1} value={shown} placeholder={placeholder} disabled={disabled} inputMode={numeric ? "decimal" : undefined} spellcheck={!numeric}
            aria-label={label ? undefined : name} aria-required={required || undefined} aria-invalid={error ? true : undefined} aria-describedby={error || hint ? `${id}-d` : undefined}
            onFocus={() => { used.current = true; }} onKeyDown={keys} onKeyUp={settle} onClick={settle}
            {...BEFORE(() => { const el = box.current; if (el && !inserting.current) was.current = { start: el.selectionStart, end: el.selectionEnd }; })}
            onInput={(e) => edited(e.currentTarget, String((e as unknown as InputEvent).inputType ?? "").startsWith("history"))}
            onCompositionEnd={(e) => edited(e.currentTarget, false)} onCopy={(e) => copy(e, false)} onCut={(e) => copy(e, true)} />
        </div>
        {!label && button}
        {trailing}
      </div>
      {error ? <div id={`${id}-d`} class="hint rc-err">{error}</div> : hint && <div id={`${id}-d`} class="hint">{hint}</div>}
      {menu && offers && <InsertMenu {...menu} label={said} offers={offers()} onPick={insert} onAsk={place.ask && (() => insert({ path: place.ask?.(label ?? name, /\b(url|link|web address)\b/i.test(label ?? name) ? "url" : "text") ?? "", label: "" }))} onClose={() => setMenu(null)} />}
    </div>
  );
}

export function InsertMenu({ x, y, label, offers, onPick, onAsk, onClose }: { x: number; y: number; label: string; offers: Offers; onPick: (o: Offer) => void; /** Ask the person for this at each run. */ onAsk?: (() => void) | undefined; onClose: () => void }) {
  const [all, setAll] = useState(false);
  // "More…" makes way for the rows it was hiding, so focus goes to the first of them.
  const rest = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (all) rest.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus(); }, [all]);
  const { item, inputs, date, results, more } = offers;
  // The newest results are the ones most often used, so they stay when the rows run out.
  const room = Math.max(1, MOST_ROWS - 2 - inputs.length - Math.min(item.length, 5));
  const older = results.slice(0, Math.max(0, results.length - room)), near = results.slice(older.length);
  const row = (o: Offer, icon: string) => <MenuItem key={o.path + (o.list ?? "")} icon={icon} onClick={() => onPick(o)}>{o.label}</MenuItem>;
  return (
    <Popover x={x} y={y} width={300} label={label} onClose={onClose}>
      {item.slice(0, 5).map((o) => row(o, "tag"))}
      {item.length > 0 && <MenuSep />}
      {onAsk && <MenuItem icon="hand" onClick={onAsk}>Ask me each time</MenuItem>}
      {inputs.map((o) => row(o, "edit"))}
      {(inputs.length > 0 || onAsk) && <MenuSep />}
      {near.map((o) => row(o, "history"))}
      {row(date, "cal")}
      {!all ? <MenuItem icon="more" onClick={() => setAll(true)}>More…</MenuItem> : <div ref={rest} role="none"><MenuSep />{[...item.slice(5), ...older, ...more].map((o) => row(o, o.path.startsWith("item") ? "tag" : o.path.startsWith("steps.") ? "history" : "cal"))}</div>}
    </Popover>
  );
}
