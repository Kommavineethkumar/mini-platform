// "Your own templates" (labs): filling in a note that has blanks left. Tab goes to the next one and Shift+Tab back, typing
// takes a blank's place, and what is typed for one is put in the others of the same name. Every change goes in as typing does
// (insert/textEdit.ts), so saving, History and the text box's own Undo see nothing unusual.
//
// Tab is a list's key and a table's too. At a blank, or in what was just typed over one, it goes on to the next blank; anywhere
// else lists and tables have it first. With no blank left, or after Escape, it is not touched at all.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, IconButton, Kbd } from "@mini/kit";
import { reveal } from "../insert/QuickInsert";
import { applyEdit } from "../insert/textEdit";
import type { Ref } from "../ui/types";
import { beginFilling, fillOthers, follow, leftIn, nextStop, sameBlank, type Blank, type Filling } from "./model";

/** After this pause what was typed goes to the other blanks of that name, so each letter is not a change in two places. */
const PAUSE = 500;

export interface Filler { select: (b: Blank) => void }

export function FillBlanks({ taRef, filler, text, known, visit, shown, blocked, onInput }: {
  taRef: Ref<HTMLTextAreaElement | null>;
  /** How a note just started from a template has its first blank selected. */
  filler: Ref<Filler | null>;
  text: string; known: ReadonlySet<string>;
  /** Which opening of a note this is: Escape puts the blanks away for that one. */
  visit: number;
  /** The text box is there (not in Preview, nor while an earlier version is shown). */
  shown: boolean;
  blocked: boolean;
  onInput: (text: string) => void;
}) {
  const [stopped, setStopped] = useState(-1);
  const [said, setSaid] = useState("");
  /** The opening of a note for which the way out was said: Tab goes round the blanks, so it is told once. */
  const told = useRef(-1);
  const left = useMemo(() => leftIn(text, known), [text, known]);
  const names = useMemo(() => left.filter((b, i) => left.findIndex((o) => sameBlank(o.name, b.name)) === i).map((b) => b.name), [left]);
  const on = shown && !blocked && stopped !== visit;
  const live = useRef({ on, known, visit, onInput, next: (_back: boolean): boolean => false });
  live.current = { ...live.current, on, known, visit, onInput };

  useEffect(() => {
    const ta = taRef.current;
    if (!ta || !shown) return;
    let filling: Filling | null = null, composing = false, own = false, timer = 0;
    /** Put what was typed in the others. */
    const settle = () => {
      window.clearTimeout(timer);
      if (!filling || composing || !live.current.on || ta.readOnly || ta.disabled || filling.text !== ta.value) return;
      const put = fillOthers(filling);
      if (!put) return;
      const by = put.after.from - filling.from, a = ta.selectionStart, b = ta.selectionEnd, start = filling.from, end = filling.to;
      const at = (pos: number) => (pos >= start && pos <= end ? pos + by : pos < start ? pos : pos + put.after.text.length - (filling?.text.length ?? 0));
      const { name } = filling;
      filling = put.after;
      if (document.activeElement === ta) {
        const top = ta.scrollTop;
        own = true;
        applyEdit(ta, { from: put.from, to: put.to, insert: put.insert, selFrom: at(a), selTo: at(b) });
        own = false;
        ta.scrollTop = top;
      } else live.current.onInput(put.after.text); // The keyboard has just left: the words go in, without a step of their own in Undo.
      const n = put.after.others.length + 1;
      setSaid(`${name} filled in ${n} places.`);
    };
    const select = (b: Blank) => {
      settle();
      // The places may have moved a little as the others were filled in.
      const here = b.name ? leftIn(ta.value, live.current.known).find((x) => sameBlank(x.name, b.name) && x.from >= b.from) ?? leftIn(ta.value, live.current.known).find((x) => sameBlank(x.name, b.name)) : b;
      if (!here) return;
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(here.from, here.to);
      reveal(ta);
      filling = here.name ? beginFilling(ta.value, here, live.current.known) : null;
      const n = leftIn(ta.value, live.current.known).length;
      setSaid(`${here.name ? `${here.name}. ${n} ${n === 1 ? "blank" : "blanks"} left.` : "An empty to-do."}${told.current === live.current.visit ? "" : " Escape, then Tab, leaves the text."}`);
      told.current = live.current.visit;
    };
    const next = (back: boolean): boolean => {
      settle();
      const { known: names } = live.current, a = ta.selectionStart, b = ta.selectionEnd;
      const atOne = filling && a >= filling.from && b <= filling.to ? filling : null;
      const done = !!atOne && ta.value.slice(atOne.from, atOne.to) !== `{${atOne.name}}`;
      const stop = nextStop(ta.value, atOne ? (back ? atOne.from : atOne.to) : back ? a : b, names, back, done);
      if (!stop) { filling = null; return false; }
      select(stop);
      return true;
    };
    live.current.next = next;
    filler.current = { select };

    /** The selection is one blank and nothing else: what is typed now is typed for it. */
    const take = () => {
      const { value, selectionStart: a, selectionEnd: b } = ta;
      if (b - a < 3 || value[a] !== "{" || value[b - 1] !== "}" || (filling && filling.from === a && filling.to === b)) return;
      const blank = leftIn(value, live.current.known).find((x) => x.from === a && x.to === b);
      if (blank) { settle(); filling = beginFilling(ta.value, blank, live.current.known); }
    };
    const onSelection = () => {
      if (own || !live.current.on || document.activeElement !== ta) return;
      if (filling && (ta.selectionStart < filling.from || ta.selectionEnd > filling.to) && filling.text === ta.value) { settle(); filling = null; }
      take();
    };
    /** A press inside a blank takes all of it, so nobody types between its braces. */
    const onClick = () => {
      if (!live.current.on || !ta.value.includes("{")) return;
      const { selectionStart: a, selectionEnd: b } = ta, blank = leftIn(ta.value, live.current.known).find((x) => a > x.from && b < x.to);
      if (blank) { ta.setSelectionRange(blank.from, blank.to); take(); }
    };
    const onType = (e: Event) => {
      if (own) return;
      const { inputType } = e as InputEvent;
      // Taken back or put back: the person is undoing, and is not to be filled in again behind.
      if (inputType === "historyUndo" || inputType === "historyRedo") { window.clearTimeout(timer); filling = null; return; }
      filling = filling && follow(filling, ta.value);
      window.clearTimeout(timer);
      if (!filling || composing) return;
      if (ta.value.slice(filling.from, filling.to).includes("\n")) timer = window.setTimeout(() => { settle(); filling = null; }, 0);
      else timer = window.setTimeout(settle, PAUSE);
    };
    const onStart = () => { composing = true; };
    const onEnd = () => { composing = false; filling = filling && follow(filling, ta.value); window.clearTimeout(timer); timer = window.setTimeout(settle, PAUSE); };
    const plainKey = (e: KeyboardEvent) => e.target === ta && live.current.on && !composing && !e.defaultPrevented && !e.isComposing && e.keyCode !== 229 && !e.metaKey && !e.ctrlKey && !e.altKey && !ta.readOnly && !ta.disabled && !ta.hasAttribute("aria-activedescendant");
    // Before lists and tables: only at a blank, or in what was typed for one.
    const first = (e: KeyboardEvent) => {
      if (!plainKey(e)) return;
      const left = leftIn(ta.value, live.current.known).length;
      if (e.key === "Escape" && !e.shiftKey && left) {
        settle(); filling = null; e.preventDefault();
        setStopped(live.current.visit);
        setSaid("Tab works as usual again. The blanks stay in the text.");
        return;
      }
      if (e.key !== "Tab") return;
      take();
      if (!filling || ta.selectionStart < filling.from || ta.selectionEnd > filling.to) return;
      if (next(e.shiftKey)) e.preventDefault();
    };
    // After them: anywhere else, where nothing had a use for the key.
    const last = (e: KeyboardEvent) => {
      if (e.key === "Tab" && plainKey(e) && leftIn(ta.value, live.current.known).length && next(e.shiftKey)) e.preventDefault();
    };
    document.addEventListener("keydown", first, true);
    document.addEventListener("keydown", last);
    document.addEventListener("selectionchange", onSelection);
    ta.addEventListener("click", onClick);
    ta.addEventListener("input", onType);
    ta.addEventListener("compositionstart", onStart);
    ta.addEventListener("compositionend", onEnd);
    ta.addEventListener("blur", settle);
    return () => {
      window.clearTimeout(timer);
      filler.current = null;
      document.removeEventListener("keydown", first, true);
      document.removeEventListener("keydown", last);
      document.removeEventListener("selectionchange", onSelection);
      ta.removeEventListener("click", onClick);
      ta.removeEventListener("input", onType);
      ta.removeEventListener("compositionstart", onStart);
      ta.removeEventListener("compositionend", onEnd);
      ta.removeEventListener("blur", settle);
    };
  }, [taRef, filler, shown, visit]);
  useEffect(() => { setSaid(""); }, [visit]);
  // A blank is selected to be typed over, not to be asked about: Mini's card for selected text does not stand over the note then.
  useEffect(() => mini.ui?.selectionFrom?.(() => {
    const ta = taRef.current;
    if (!ta || !live.current.on || document.activeElement !== ta) return null;
    return leftIn(ta.value, live.current.known).some((b) => b.name && b.from === ta.selectionStart && b.to === ta.selectionEnd) ? { private: true } : null;
  }), []);

  return (
    <>
      <div class="sr-only" role="status">{said}</div>
      {on && names.length > 0 && (
        <section class="fill-strip" aria-label="Blanks to fill in" data-mini-region="editor/blanks" data-mini-region-label="Blanks to fill in">
          <span class="fill-words"><b>{names.length} left to fill in</b><span class="fill-names" title={names.join(", ")}>{names.join(", ")}</span></span>
          <Button size="sm" onClick={() => live.current.next(false)}>Next<Kbd silent>Tab</Kbd></Button>
          <IconButton icon="x" label="Stop filling in" title="Stop filling in. The blanks stay in the text." onClick={() => { setStopped(visit); taRef.current?.focus({ preventScroll: true }); }} />
        </section>
      )}
    </>
  );
}
