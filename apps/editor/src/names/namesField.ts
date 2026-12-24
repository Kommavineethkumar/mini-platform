// "Go to where a name is defined" (Labs, `labsNames`), the CodeMirror half: the line under a name while ⌘ or Ctrl is held over
// it, the press that goes there, and one small card at a name: what its definition says, that there is none, or its new name.
// Nothing is in a buffer's setup while the lab is off (`namesSlot` is empty). Part of the lazy editor chunk, so it stays small:
// what a name means is worked out elsewhere (engine.ts).
import { ensureSyntaxTree, highlightingFor, language, syntaxTree } from "@codemirror/language";
import { Compartment, type EditorState, type Extension, Prec, StateEffect, StateField } from "@codemirror/state";
import { closeHoverTooltips, Decoration, type DecorationSet, EditorView, showTooltip, type Tooltip } from "@codemirror/view";
import { highlightTree } from "@lezer/highlight";

export interface NamesCallbacks {
  /** The key that is held: ⌘ on a Mac, Ctrl elsewhere. */
  held(e: { metaKey: boolean; ctrlKey: boolean }): boolean;
  onGo(pos: number): void;
  /** Rested on a name with the key held. */
  onPeek(pos: number): void;
  /** The card went away by itself: the caret moved on, the text changed, Escape. */
  onPutAway(): void;
}
export interface NamesCard { pos: number; end: number; /** Made once, for as long as the card is up. */ dom(view: EditorView): HTMLElement; /** Shown under the pointer, so it goes when the pointer leaves the name. */ hover?: boolean }

export const namesSlot = new Compartment();
const linked = StateEffect.define<{ from: number; to: number } | null>();
/** The card at a name, or null when it goes; Code help puts its own away when one comes (code/codeField.ts). */
export const namesCarded = StateEffect.define<NamesCard | null>();
const carded = namesCarded;
const LINK = Decoration.mark({ class: "cm-name-link" });
const PEEK_MS = 420;

const linkField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = tr.docChanged ? Decoration.none : value;
    for (const e of tr.effects) if (e.is(linked)) next = e.value ? Decoration.set([LINK.range(e.value.from, e.value.to)]) : Decoration.none;
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});
const cardField = StateField.define<{ card: NamesCard; tip: Tooltip } | null>({
  create: () => null,
  update(value, tr) {
    let next = value;
    for (const e of tr.effects) if (e.is(carded)) next = e.value ? { card: e.value, tip: tipOf(e.value) } : null;
    if (next === value && next && (tr.docChanged || (tr.selection && !next.card.hover && !holds(next.card, tr.state.selection.main.head)))) next = null;
    return next;
  },
  provide: (f) => showTooltip.from(f, (v) => v?.tip ?? null),
});
const holds = (c: NamesCard, at: number): boolean => at >= c.pos && at <= c.end;
const tipOf = (c: NamesCard): Tooltip => ({ pos: c.pos, end: c.end, above: false, strictSide: false, arrow: false, create: (view) => ({ dom: c.dom(view) }) });

const WORD = /[\p{L}\p{N}_$-]/u;
/** The word, or the path in quotes, at a position; null where there is nothing to go to. */
export function nameSpan(state: EditorState, pos: number): { from: number; to: number } | null {
  const line = state.doc.lineAt(pos), at = pos - line.from, s = line.text;
  if (line.length > 5_000) return null;
  let from = at, to = at;
  while (from > 0 && WORD.test(s[from - 1] ?? "")) from--;
  while (to < s.length && WORD.test(s[to] ?? "")) to++;
  // An import's path is one thing to press.
  const q = [...s.matchAll(/(["'])((?:[^"'\\\s])+)\1/g)].find((m) => at > m.index && at < m.index + m[0].length && /[./]/.test(m[2] ?? ""));
  if (q) { from = q.index + 1; to = q.index + q[0].length - 1; }
  if (to <= from || !/[\p{L}_$]/u.test(s.slice(from, to))) return null;
  if (!q) { while (from < to && s[from] === "-" && s[from + 1] !== "-") from++; if (/Comment/.test(syntaxTree(state).resolveInner(line.from + from, 1).name)) return null; }
  return { from: line.from + from, to: line.from + to };
}

const extension = (cb: NamesCallbacks): Extension => {
  let over: { x: number; y: number } | null = null, link: { from: number; to: number } | null = null, rest: ReturnType<typeof setTimeout> | undefined, down = false;
  const under = (view: EditorView, on: boolean) => {
    const pos = on && over ? view.posAtCoords(over) : null, next = pos === null ? null : nameSpan(view.state, pos);
    // Past the end of a line the nearest letter is not what is pointed at.
    const real = next && over && within(view, next, over) ? next : null;
    if (real?.from === link?.from && real?.to === link?.to) return;
    clearTimeout(rest);
    link = real;
    view.dispatch({ effects: linked.of(real) });
    if (view.state.field(cardField, false)?.card.hover) view.dispatch({ effects: carded.of(null) });
    if (real) rest = setTimeout(() => { if (link === real) cb.onPeek(real.from); }, PEEK_MS);
  };
  const within = (view: EditorView, s: { from: number; to: number }, at: { x: number; y: number }): boolean => { const a = view.coordsAtPos(s.from, 1), b = view.coordsAtPos(s.to, -1); return !a || !b || b.top > a.top || (at.x >= a.left - 2 && at.x <= b.right + 2); };
  return [
    linkField, cardField,
    EditorView.updateListener.of((u) => { if (u.startState.field(cardField, false) && !u.state.field(cardField, false) && !u.transactions.some((t) => t.effects.some((e) => e.is(carded)))) cb.onPutAway(); }),
    Prec.highest(EditorView.domEventHandlers({
      mousemove(e, view) { over = { x: e.clientX, y: e.clientY }; if (cb.held(e) || link) under(view, cb.held(e)); },
      mouseleave(e, view) { if (e.relatedTarget instanceof Element && e.relatedTarget.closest(".ed-name-card")) return; over = null; under(view, false); },
      keydown(e, view) {
        if (e.key === "Escape" && view.state.field(cardField, false)) { view.dispatch({ effects: carded.of(null) }); cb.onPutAway(); return true; }
        if (e.key === "Meta" || e.key === "Control") under(view, cb.held(e)); else if (link) under(view, false);
        return false;
      },
      keyup(e, view) { if (link && !cb.held(e)) under(view, false); },
      blur(_e, view) { if (link) { over = null; under(view, false); } },
      mousedown(e, view) {
        down = false;
        if (e.button !== 0 || !cb.held(e) || e.shiftKey || e.altKey) return false;
        over = { x: e.clientX, y: e.clientY }; under(view, true);
        if (!link) return false; // beside a name the press still adds a caret, as before
        down = true;
        e.preventDefault();
        return true;
      },
      click(e, view) {
        if (!down || !link) return false;
        down = false;
        const at = link.from;
        over = null; under(view, false);
        e.preventDefault();
        cb.onGo(at);
        return true;
      },
    })),
    EditorView.domEventObservers({ scroll(_e, view) { if (view.state.field(cardField, false)?.card.hover) view.dispatch({ effects: carded.of(null) }); } }),
  ];
};

/** Put this feature into the buffer in front, or (null) take all of it out. */
export function namesIn(view: EditorView, cb: NamesCallbacks | null): void {
  const now = view.state.field(cardField, false) !== undefined;
  if (cb ? now : !now) return;
  view.dispatch({ effects: namesSlot.reconfigure(cb ? extension(cb) : []) });
}
export function showNamesCard(view: EditorView, card: NamesCard | null): void { if (view.state.field(cardField, false) !== undefined) view.dispatch({ effects: card && !card.hover ? [carded.of(card), closeHoverTooltips] : carded.of(card) }); }
export const namesCardUp = (view: EditorView): boolean => !!view.state.field(cardField, false);

/** Code in the colours of the open file, for a card: the same language read by the same parser. */
export function colored(state: EditorState, code: string, into: HTMLElement): void {
  const lang = state.facet(language);
  let at = 0;
  if (lang) highlightTree(lang.parser.parse(code), { style: (tags) => highlightingFor(state, tags) }, (from, to, cls) => {
    if (from > at) into.append(code.slice(at, from));
    const span = into.appendChild(document.createElement("span"));
    span.className = cls; span.textContent = code.slice(from, to);
    at = to;
  });
  if (at < code.length) into.append(code.slice(at));
}

/** How long a tree still being read may be waited for. */
const TREE_MS = 500;
/** The file's syntax tree, as far as it could be read; null while its language is still on its way. */
export const treeOf = (state: EditorState) => (state.facet(language) ? ensureSyntaxTree(state, state.doc.length, TREE_MS) ?? syntaxTree(state) : null);
