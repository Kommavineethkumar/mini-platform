// Run and fix (Labs, `labsRun`), the CodeMirror half of the run marks: a small one beside the number of each line that can be run by
// itself. They live in the column of the line numbers, where the errors of a run are marked too, so nothing moves when they come.
// They are quiet until the pointer is over the margin or the caret is in what they run; how the last run went stays in sight until
// that part of the text is edited. Resting on one shows the whole command, before a press runs exactly that.
import { type EditorState, type Extension, RangeSet, StateEffect, StateField, type Transaction } from "@codemirror/state";
import { EditorView, GutterMarker, lineNumberMarkers, showTooltip, type Tooltip, ViewPlugin } from "@codemirror/view";
import type { Target } from "./find";
import type { Runnable } from "./model";
import { runMarksSlot } from "./marksSlot";

export type How = "running" | "passed" | "failed";
export interface RunMark {
  id: string; what: Target["what"]; run: Runnable;
  /** The start of its line, and the end of its code. */
  from: number; to: number;
  /** How its last run went, and the same in words. */
  how: How | null; words: string;
}
export interface MarkCallbacks {
  /** A mark was pressed. `shown`: its command was on screen. */
  onPress(id: string, shown: boolean): void;
  onEdited(): void;
  /** How the test on the caret's line went, for a screen reader; null when there is nothing to say. */
  onSay(words: string | null): void;
  /** The key that runs what the caret is in, as it is written. */
  key: string;
}
interface Shown { list: readonly RunMark[]; /** The innermost one the caret is in. */ here: RunMark | undefined; drawn: RangeSet<GutterMarker>; tip: { id: string; card: Tooltip } | null }

const laid = StateEffect.define<readonly RunMark[]>();
const tipped = StateEffect.define<string | null>();
/** The callbacks of the Editor that is up now, as in runField.ts. */
let calls: MarkCallbacks = { onPress: () => {}, onEdited: () => {}, onSay: () => {}, key: "" };

const svg = (body: string, width = 2.25) => `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
/** The kit's play, clock, check and cross: a shape for each, so the colour only repeats it. */
const SHAPES: Record<How | "ready", string> = {
  ready: svg('<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>'),
  running: svg('<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>'),
  passed: svg('<path d="M20 6 9 17l-5-5"/>', 3.5),
  failed: svg('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>', 3.5),
};
const VERBS: Record<Target["what"], string> = { test: "Run this test", group: "Run these tests", script: "Run this command", program: "Run this program" };

/** The line's own number with the mark before it: a marker with something to draw takes the place of the number. */
class Mark extends GutterMarker {
  constructor(readonly id: string, readonly how: How | null, readonly here: boolean, readonly line: number) { super(); }
  override eq(o: Mark): boolean { return o.id === this.id && o.how === this.how && o.here === this.here && o.line === this.line; }
  override toDOM(): Node {
    const el = document.createElement("span"), mark = el.appendChild(document.createElement("span"));
    mark.className = "cm-run-mark";
    mark.dataset.run = this.id;
    mark.dataset.how = this.how ?? "ready";
    if (this.here) mark.dataset.here = "";
    mark.innerHTML = SHAPES[this.how ?? "ready"];
    el.append(String(this.line));
    return el;
  }
}

function card(m: RunMark, here: boolean): HTMLElement {
  const el = document.createElement("div");
  el.className = "ed-problem ed-run-card";
  const add = (tag: string, cls: string, words: string, into: HTMLElement = el) => { const x = into.appendChild(document.createElement(tag)); x.className = cls; x.textContent = words; return x; };
  if (m.words) add("p", "how", m.words).dataset.how = m.how ?? "";
  if (m.how !== "running") { const p = add("p", "verb", VERBS[m.what]); if (here && calls.key) add("span", "kbd", calls.key, p); }
  add("code", "cmd", m.run.command);
  if (m.run.folder) add("p", "in", `in ${m.run.folder}`);
  return el;
}
const elementOf = (view: EditorView, id: string): HTMLElement | undefined => [...view.dom.querySelectorAll<HTMLElement>(".cm-run-mark")].find((e) => e.dataset.run === id);
/** Over the mark itself, not over the text its line starts with. `clip`: the margin counts as outside of the text, where cards are hidden. */
const tipOf = (m: RunMark, here: boolean): Tooltip => ({
  pos: m.from, above: true, strictSide: false, arrow: false, clip: false,
  create: (view) => ({ dom: card(m, here), getCoords: (pos) => elementOf(view, m.id)?.getBoundingClientRect() ?? view.coordsAtPos(pos) ?? view.dom.getBoundingClientRect() }),
});

function hereIn(state: EditorState, list: readonly RunMark[]): RunMark | undefined {
  const at = state.selection.main.head;
  for (let i = list.length - 1; i >= 0; i--) { const m = list[i]; if (m && m.from <= at && at <= state.doc.lineAt(Math.min(m.to, state.doc.length)).to) return m; }
  return undefined;
}
const draw = (state: EditorState, list: readonly RunMark[], here: RunMark | undefined): RangeSet<GutterMarker> => RangeSet.of(list.map((m) => new Mark(m.id, m.how, m === here, state.doc.lineAt(m.from).number).range(m.from)), true);

/** The marks after an edit: each stays with its line, and how a run went goes with the first change inside of what ran. */
function follow(list: readonly RunMark[], tr: Transaction): RunMark[] {
  const { changes, state } = tr, lines = new Set<number>();
  return list.flatMap((m) => {
    let touched = false;
    changes.iterChangedRanges((a, b) => { if (a < m.to && b > m.from) touched = true; });
    const from = state.doc.lineAt(changes.mapPos(m.from, 1)).from, to = changes.mapPos(m.to, -1);
    if (to <= from || lines.has(from)) return [];
    lines.add(from);
    return [{ ...m, from, to, ...(touched && m.how !== "running" ? { how: null, words: "" } : {}) }];
  });
}

const field = StateField.define<Shown>({
  create: () => ({ list: [], here: undefined, drawn: RangeSet.empty, tip: null }),
  update(value, tr) {
    let { list, tip } = value;
    if (tr.docChanged) { list = follow(list, tr); tip = null; }
    for (const e of tr.effects) if (e.is(laid)) { list = e.value; const id = tip?.id, m = list.find((x) => x.id === id); tip = m ? { id: m.id, card: tipOf(m, false) } : null; }
    const here = tr.selection || list !== value.list ? hereIn(tr.state, list) : value.here;
    for (const e of tr.effects) if (e.is(tipped)) { const m = list.find((x) => x.id === e.value); tip = m ? { id: m.id, card: tipOf(m, m === here) } : null; }
    if (list === value.list && here === value.here && tip === value.tip) return value;
    return { list, here, tip, drawn: list === value.list && here === value.here ? value.drawn : draw(tr.state, list, here) };
  },
  provide: (f) => [lineNumberMarkers.from(f, (v) => v.drawn), showTooltip.from(f, (v) => v.tip?.card ?? null)],
});

/** A moment, so a pointer that only passes over the margin leaves no trail of cards. */
const REST_MS = 60;
const pointer = ViewPlugin.define((view) => {
  let rest: ReturnType<typeof setTimeout> | undefined;
  const idOf = (e: Event) => (e.target instanceof Element ? e.target.closest<HTMLElement>(".cm-run-mark")?.dataset.run : undefined);
  const now = () => view.state.field(field, false)?.tip?.id;
  const away = () => { clearTimeout(rest); if (now() !== undefined) view.dispatch({ effects: tipped.of(null) }); };
  const over = (e: Event) => {
    const id = idOf(e);
    if (id === undefined) { away(); return; }
    clearTimeout(rest);
    if (id !== now()) rest = setTimeout(() => { view.dispatch({ effects: tipped.of(id) }); }, REST_MS);
  };
  /** Whether the card of `id` can really be read: CodeMirror keeps one it has no place for far outside of the window. */
  const readable = (id: string) => { const el = now() === id ? view.dom.ownerDocument.querySelector(".ed-run-card") : null; return !!el && el.getBoundingClientRect().bottom >= 0; };
  // The caret and the keyboard stay in the text.
  const down = (e: Event) => { if (idOf(e) !== undefined) e.preventDefault(); };
  const press = (e: Event) => { const id = idOf(e); if (id === undefined) return; e.preventDefault(); const shown = readable(id); away(); calls.onPress(id, shown); };
  const on: [keyof HTMLElementEventMap, (e: Event) => void][] = [["mouseover", over], ["mouseleave", away], ["mousedown", down], ["click", press]];
  for (const [name, fn] of on) view.dom.addEventListener(name, fn);
  view.scrollDOM.addEventListener("scroll", away, { passive: true });
  return { destroy: () => { clearTimeout(rest); for (const [name, fn] of on) view.dom.removeEventListener(name, fn); view.scrollDOM.removeEventListener("scroll", away); } };
});

const extension: Extension = [
  field,
  pointer,
  EditorView.updateListener.of((u) => {
    if (u.docChanged) calls.onEdited();
    if (!u.selectionSet && !u.docChanged) return;
    const line = u.state.doc.lineAt(u.state.selection.main.head).from, m = u.state.field(field).list.find((x) => x.from === line);
    calls.onSay(m?.words ? `“${m.run.name}”: ${m.words}` : null);
  }),
];

/** Put `list` into the margin of `view`. */
export function showMarks(view: EditorView, list: readonly RunMark[], cb: MarkCallbacks): void {
  calls = cb;
  const has = view.state.field(field, false) !== undefined;
  if (!has) view.dispatch({ effects: runMarksSlot.reconfigure(extension) });
  view.dispatch({ effects: laid.of(list) });
}
/** What the caret is in, of what can be run. */
export const markHere = (state: EditorState): RunMark | undefined => state.field(field, false)?.here;
