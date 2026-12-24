// Go to where a name is defined (Labs, `labsGoTo`), the CodeMirror half: ⌘ or Ctrl held over a name underlines it, a press goes
// there, F12 and its two companions from the keyboard, and a card with the first lines of the definition beside the name.
// Nothing is in a buffer's setup while the lab is off (`gotoSlot` is empty). Part of the lazy editor chunk.
import { syntaxTree } from "@codemirror/language";
import { Compartment, type EditorState, type Extension, Prec, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, keymap, showTooltip, ViewPlugin } from "@codemirror/view";
import { pointedAt } from "./kinds";

export interface GoToCallbacks {
  /** The path of the file in the view: its ending says what a name is. */
  path(): string | null;
  /** ⌘ is the key on a Mac, Ctrl elsewhere. */
  held(e: MouseEvent | KeyboardEvent): boolean;
  go(pos: number): void;
  uses(pos: number): void;
  /** `hover`: the pointer rests on the name, so say nothing when there is nothing to show. */
  peek(pos: number, hover: boolean): void;
  onClosed(): void;
}
/** What the card shows. */
export interface Card {
  from: number;
  to: number;
  /** "src/price.ts, line 2", and "Best guess" when it was not followed there. */
  where: string;
  guess: boolean;
  /** The first lines, the line numbers they have. */
  first: number;
  lines: string[];
  more: boolean;
  /** Opened from the keyboard: Enter goes there. */
  keys: boolean;
  open(): void;
}

export const gotoSlot = new Compartment();
const setLit = StateEffect.define<{ from: number; to: number } | null>();
const setCard = StateEffect.define<Card | null>();
const LIT = Decoration.mark({ class: "cm-goto" });
/** How long the pointer rests on a name, with the key held, before its card shows; and how long it may leave them both. */
const REST_MS = 450, LEAVE_MS = 260;

const lit = StateField.define<{ from: number; to: number } | null>({
  create: () => null,
  update(v, tr) { for (const e of tr.effects) if (e.is(setLit)) return e.value; return tr.docChanged || tr.selection ? null : v; },
  provide: (f) => EditorView.decorations.from(f, (v) => (v ? Decoration.set(LIT.range(v.from, v.to)) : Decoration.none)),
});
const card = StateField.define<Card | null>({
  create: () => null,
  update(v, tr) { for (const e of tr.effects) if (e.is(setCard)) return e.value; return tr.docChanged || tr.selection ? null : v; },
  provide: (f) => showTooltip.from(f, (v) => (v ? { pos: v.from, end: v.to, above: false, strictSide: false, arrow: false, create: (view) => ({ dom: draw(view, v), overlap: true }) } : null)),
});

function draw(view: EditorView, c: Card): HTMLElement {
  const el = document.createElement("div");
  el.className = "ed-peek";
  el.setAttribute("role", "group");
  el.setAttribute("aria-label", `Defined in ${c.where}`);
  const add = (to: HTMLElement, tag: string, cls: string, text?: string) => { const x = to.appendChild(document.createElement(tag)); x.className = cls; if (text !== undefined) x.textContent = text; return x; };
  const head = add(el, "div", "ed-peek-h");
  add(head, "span", "ed-peek-w", c.where).title = c.where;
  if (c.guess) add(head, "span", "ed-peek-g", "Best guess");
  const pre = add(el, "div", "ed-peek-t");
  const line = (n: string, text: string) => { const row = add(pre, "div", "l"); add(row, "span", "n", n); add(row, "span", "x", text || " "); };
  c.lines.forEach((l, i) => { line(String(c.first + i), l); });
  if (c.more) line("", "…");
  const go = add(el, "button", "btn sm ed-peek-go", "Go there") as HTMLButtonElement;
  go.type = "button";
  if (c.keys) add(go, "span", "kbd", "↵");
  el.addEventListener("mousedown", (e) => e.preventDefault()); // the caret, and with it the card, stay until the press is done
  go.addEventListener("click", () => { view.dispatch({ effects: setCard.of(null) }); c.open(); });
  return el;
}

/** The name at `pos` of the text, or null. A name in a comment, or in the words of a text, is not one to underline. */
function nameAt(state: EditorState, pos: number, path: string | null, plain: boolean): { from: number; to: number } | null {
  const line = state.doc.lineAt(pos);
  if (!path || line.length > 2000) return null;
  const at = pointedAt(line.text, pos - line.from, path);
  if (!at) return null;
  if (plain && at.kind === "name" && /comment|string$/i.test(syntaxTree(state).resolveInner(line.from + at.from, 1).name)) return null;
  return { from: line.from + at.from, to: line.from + at.to };
}

const pointer = (cb: GoToCallbacks) => ViewPlugin.define((view) => {
  let at: { x: number; y: number } | null = null, rest: ReturnType<typeof setTimeout> | undefined, away: ReturnType<typeof setTimeout> | undefined;
  let frame = 0, pressed: number | null = null;
  const none = () => { clearTimeout(rest); rest = undefined; if (view.state.field(lit)) view.dispatch({ effects: setLit.of(null) }); };
  const look = () => {
    frame = 0;
    if (!at) return;
    const pos = view.posAtCoords(at), name = pos === null ? null : nameAt(view.state, pos, cb.path(), true), was = view.state.field(lit);
    if (!name || pos === null || pos >= name.to) { none(); return; }
    if (was?.from === name.from && was.to === name.to) return;
    clearTimeout(rest);
    view.dispatch({ effects: setLit.of(name) });
    rest = setTimeout(() => { if (view.state.field(lit)?.from === name.from) cb.peek(name.from, true); }, REST_MS);
  };
  const move = (e: MouseEvent) => {
    at = { x: e.clientX, y: e.clientY };
    const shown = view.state.field(card);
    if (shown && !shown.keys) {
      // A card the pointer opened goes when the pointer has left both the name and the card.
      const pos = view.posAtCoords(at), on = (e.target as Element | null)?.closest?.(".ed-peek") || (pos !== null && pos >= shown.from && pos <= shown.to);
      if (on) { clearTimeout(away); away = undefined; } else away ??= setTimeout(() => { away = undefined; if (view.state.field(card) === shown) view.dispatch({ effects: setCard.of(null) }); }, LEAVE_MS);
    }
    if (!cb.held(e) || e.buttons) { if (view.state.field(lit)) none(); return; }
    if (!frame) frame = requestAnimationFrame(look);
  };
  const key = (e: KeyboardEvent) => { if (cb.held(e) && e.type === "keydown" && !e.repeat && !e.shiftKey && !e.altKey) { if (at && !frame) frame = requestAnimationFrame(look); } else if (e.type === "keyup") none(); };
  const out = () => { at = null; none(); };
  // On the press: CodeMirror would add a second caret there. The going waits for the button to come up, so no text is dragged.
  const down = (e: MouseEvent) => {
    pressed = null;
    if (e.button !== 0 || !cb.held(e) || e.shiftKey || e.altKey) return;
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }), name = pos === null ? null : nameAt(view.state, pos, cb.path(), false);
    if (!name || pos === null || pos > name.to) return;
    e.preventDefault(); e.stopPropagation();
    pressed = name.from;
    view.focus();
  };
  const up = () => { const pos = pressed; pressed = null; if (pos !== null) { none(); cb.go(pos); } };
  const dom = view.contentDOM;
  view.dom.addEventListener("mousemove", move);
  view.dom.addEventListener("mouseleave", out);
  dom.addEventListener("mousedown", down, true);
  dom.addEventListener("mouseup", up);
  window.addEventListener("keydown", key);
  window.addEventListener("keyup", key);
  window.addEventListener("blur", out);
  return { destroy: () => {
    clearTimeout(rest); clearTimeout(away); cancelAnimationFrame(frame);
    view.dom.removeEventListener("mousemove", move); view.dom.removeEventListener("mouseleave", out);
    dom.removeEventListener("mousedown", down, true); dom.removeEventListener("mouseup", up);
    window.removeEventListener("keydown", key); window.removeEventListener("keyup", key); window.removeEventListener("blur", out);
  } };
});

const head = (v: EditorView): number => v.state.selection.main.head;
const extension = (cb: GoToCallbacks): Extension => [
  lit, card, pointer(cb),
  Prec.highest(keymap.of([
    { key: "F12", run: (v) => { cb.go(head(v)); return true; }, shift: (v) => { cb.uses(head(v)); return true; } },
    { key: "Alt-F12", run: (v) => { cb.peek(head(v), false); return true; } },
    { key: "Escape", run: (v) => { if (!v.state.field(card, false)) return false; v.dispatch({ effects: setCard.of(null) }); return true; } },
    { key: "Enter", run: (v) => { const c = v.state.field(card, false); if (!c?.keys) return false; v.dispatch({ effects: setCard.of(null) }); c.open(); return true; } },
  ])),
  EditorView.updateListener.of((u) => { if (u.startState.field(card, false) && !u.state.field(card, false)) cb.onClosed(); }),
];

/** Put this in the buffer in front, or (null) take all of it out. */
export function setGoTo(view: EditorView, cb: GoToCallbacks | null): void {
  const on = view.state.field(card, false) !== undefined;
  if (on !== !!cb) view.dispatch({ effects: gotoSlot.reconfigure(cb ? extension(cb) : []) });
}
export function showCard(view: EditorView, c: Card | null): void {
  if (view.state.field(card, false) !== undefined) view.dispatch({ effects: setCard.of(c) });
}
/** What the caret is on, for the menu: a name, or (`path`) the file an import or a link names. */
export function nameHere(state: EditorState, path: string): { text: string; path: boolean } | null {
  const at = state.selection.main.head, line = state.doc.lineAt(at), p = line.length > 2000 ? null : pointedAt(line.text, at - line.from, path);
  return p && { text: p.text, path: p.kind === "path" || p.kind === "heading" };
}
