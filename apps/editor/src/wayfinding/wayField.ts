// Finding your way in a long file, the CodeMirror half: what the text is made of (./sections), kept up as it is edited; the
// lines of what the first line in sight is inside of, kept at the top; the bookmarks, which move with their lines; and the
// overview beside the scrollbar (./strip). Its own chunk, fetched once a file is open.
import { invertedEffects } from "@codemirror/commands";
import { ensureSyntaxTree, highlightingFor, language, syntaxTree } from "@codemirror/language";
import { type ChangeDesc, type EditorState, type Extension, Facet, MapMode, RangeSet, StateEffect, StateField, type Text, type Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, GutterMarker, gutter, gutterLineClass, type PluginValue, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { highlightTree } from "@lezer/highlight";
import { reading } from "../codelook/reading";
import { shapeNow } from "../indent/indentField";
import { partRule } from "../parts/parts";
import { chainAt, KIND_NAME, type Kept, keptAt, type Section, sectionsOf } from "./sections";
import { Strip } from "./strip";
import "./wayfinding.css";

export interface MarkNow { id: string; line: number; name?: string; text: string }
/** Where the person is: what is around the caret, or around the first line in sight once the caret has been scrolled away. */
export interface Place { list: readonly Section[]; chain: readonly number[]; line: number; reading: boolean }
export interface WayCallbacks {
  /** The name of the file, which says how its parts are found. */
  name(): string;
  /** The text as it is on disk, for a file whose changes nothing else follows. */
  saved(): Text | undefined;
  onPlace(place: Place): void;
  /** The bookmarks moved, came or went here. */
  onMarks(marks: MarkNow[]): void;
  /** A line's bookmark was pressed on or off in the margin. */
  onToggle(on: boolean): void;
}
export interface WayOptions { keep: boolean; overview: boolean }

// ---------------------------------------------------------------- what the text is made of

interface Way { list: readonly Section[]; doc: Text | null }
const read = StateEffect.define<Way>();
const wayField = StateField.define<Way>({
  create: () => ({ list: [], doc: null }),
  update(value, tr) {
    for (const e of tr.effects) if (e.is(read)) return e.value;
    if (!tr.docChanged || !value.list.length) return value;
    // Until it is read again, each one moves with its text.
    const { changes } = tr, { doc } = tr.state, lines = doc.lines !== tr.startState.doc.lines;
    return { doc: value.doc, list: value.list.map((s) => { const from = changes.mapPos(s.from, 1); return { ...s, from, start: changes.mapPos(s.start, 1), end: changes.mapPos(s.end, -1), line: lines ? doc.lineAt(from).number : s.line }; }) };
  },
});
export const sectionsNow = (state: EditorState): readonly Section[] => state.field(wayField, false)?.list ?? [];

const READ_MS = 220, TREE_MS = 60, AGAIN_MS = 260, AGAIN = 60;
const reader = (cb: WayCallbacks) => ViewPlugin.fromClass(class implements PluginValue {
  timer: ReturnType<typeof setTimeout> | undefined;
  cost = 0;
  tries = 0;
  constructor(readonly view: EditorView) { if (view.state.field(wayField).doc !== view.state.doc) this.later(0); }
  update(u: ViewUpdate) {
    if (u.docChanged) { this.tries = 0; this.later(Math.max(READ_MS, this.cost * 6)); }
    else if (u.startState.facet(language) !== u.state.facet(language) || shapeNow(u.startState) !== shapeNow(u.state)) { this.tries = 0; this.later(0); }
  }
  later(ms: number) { clearTimeout(this.timer); this.timer = setTimeout(() => this.look(), ms); }
  look() {
    const { view } = this, { state } = view, name = cb.name(), needs = !!partRule(name)?.tree;
    if (view.composing) { this.later(READ_MS); return; }
    // Its language is still on its way: looked at again when it comes.
    if (needs && !state.facet(language)) return;
    const t = performance.now(), tree = needs ? ensureSyntaxTree(state, state.doc.length, TREE_MS) ?? syntaxTree(state) : null;
    const list = sectionsOf(state.doc.toString(), name, tree, shapeNow(state));
    this.cost = performance.now() - t;
    view.dispatch({ effects: read.of({ list, doc: state.doc }) });
    if (tree && tree.length < state.doc.length && this.tries++ < AGAIN) this.later(AGAIN_MS);
  }
  destroy() { clearTimeout(this.timer); }
});

// ---------------------------------------------------------------- bookmarks

interface Mark { id: string; pos: number; name?: string }
const setMarks = StateEffect.define<readonly Mark[]>();
const addMark = StateEffect.define<Mark>({ map: (m, ch) => ({ ...m, pos: ch.mapPos(m.pos, 1) }) });
const dropMark = StateEffect.define<string>();
const nameMark = StateEffect.define<{ id: string; name: string }>();
/** How far a line that was swallowed by a bigger change is looked for in what took its place. */
const FIND_NEAR = 4_000;

/** The words of a line whatever the space between them: a table set in line, or code formatted, still reads the same. */
const bare = (text: string): string => text.replace(/\s+/g, "");
/** Where the bookmarks are after `tr`: a line that was taken out takes its bookmark along, unless it stands somewhere in what replaced it. */
function carry(marks: readonly Mark[], old: Text, changes: ChangeDesc, doc: Text): { kept: Mark[]; lost: Mark[] } {
  const kept: Mark[] = [], lost: Mark[] = [];
  for (const m of marks) {
    const line = old.lineAt(Math.min(m.pos, old.length));
    let gone = false, held = false, at = { was: 0, end: 0, from: 0, to: 0 };
    changes.iterChangedRanges((fromA, toA, fromB, toB) => {
      // All of it, with the break before or after it: cleared to an empty line it is still there.
      if (fromA > line.from || toA < line.to || (toA === line.to && fromA === line.from)) return;
      gone = true; at = { was: fromA, end: toA, from: fromB, to: toB };
      // Written over from its own start: the bookmark stays with what is written there.
      held = fromA === line.from && toB > fromB;
    });
    if (gone) {
      const said = bare(line.text), first = doc.lineAt(at.from).number, last = doc.lineAt(at.to).number;
      let found = 0;
      if (said.length > 1 && at.to > at.from) {
        // As far down in the new lines as it was in the old ones, and out from there.
        const guess = Math.max(first, Math.min(last, first + Math.max(0, line.number - old.lineAt(at.was).number)));
        for (let d = 0; d <= FIND_NEAR && (guess - d >= first || guess + d <= last); d++) {
          if (guess - d >= first && bare(doc.line(guess - d).text) === said) { found = guess - d; break; }
          if (guess + d <= last && bare(doc.line(guess + d).text) === said) { found = guess + d; break; }
        }
      }
      // As many lines as before, each written anew (sorted out, renamed all over): it stays as far down.
      if (!found && at.to > at.from && last - first === old.lineAt(at.end).number - old.lineAt(at.was).number) found = first + line.number - old.lineAt(at.was).number;
      if (found) kept.push({ ...m, pos: doc.line(found).from });
      else if (held) kept.push({ ...m, pos: doc.lineAt(at.from).from });
      else lost.push(m);
      continue;
    }
    const after = changes.mapPos(line.from, 1, MapMode.TrackAfter);
    kept.push({ ...m, pos: doc.lineAt(after ?? changes.mapPos(line.from, -1)).from });
  }
  return { kept: once(kept), lost };
}
function once(marks: readonly Mark[]): Mark[] {
  const by = new Map<number, Mark>();
  for (const m of marks) { const had = by.get(m.pos); if (!had || (!had.name && m.name)) by.set(m.pos, m); }
  return [...by.values()].sort((a, b) => a.pos - b.pos);
}
const marksField = StateField.define<readonly Mark[]>({
  create: () => [],
  update(value, tr) {
    let next = tr.docChanged && value.length ? carry(value, tr.startState.doc, tr.changes, tr.newDoc).kept : value;
    for (const e of tr.effects) {
      if (e.is(setMarks)) next = once(e.value);
      else if (e.is(addMark)) next = once([...next.filter((m) => m.id !== e.value.id), { ...e.value, pos: tr.newDoc.lineAt(Math.min(e.value.pos, tr.newDoc.length)).from }]);
      else if (e.is(dropMark)) next = next.filter((m) => m.id !== e.value);
      else if (e.is(nameMark)) next = next.map((m) => (m.id === e.value.id ? { id: m.id, pos: m.pos, ...(e.value.name ? { name: e.value.name } : {}) } : m));
    }
    return next;
  },
});
/** Undo brings a deleted line back with its bookmark. */
const undoes = invertedEffects.of((tr: Transaction) => {
  if (!tr.docChanged) return [];
  const had = tr.startState.field(marksField, false);
  return had?.length ? carry(had, tr.startState.doc, tr.changes, tr.newDoc).lost.map((m) => addMark.of(m)) : [];
});

class Flag extends GutterMarker {
  constructor(readonly name: string) { super(); }
  override eq(o: Flag) { return o.name === this.name; }
  override toDOM() { const el = document.createElement("span"); el.className = "cm-bm-flag"; el.title = this.name ? `Bookmark: ${this.name}` : "Bookmark. Press to take it off."; return el; }
}
const BAND = new (class extends GutterMarker { override elementClass = "cm-bm-line"; })();
class NameTag extends WidgetType {
  constructor(readonly name: string) { super(); }
  override eq(o: NameTag) { return o.name === this.name; }
  override toDOM() { const el = document.createElement("span"); el.className = "cm-bm-name"; el.textContent = this.name; el.setAttribute("aria-label", `Bookmark: ${this.name}`); return el; }
}
const tags = (state: EditorState): DecorationSet => Decoration.set(state.field(marksField).flatMap((m) => (m.name ? [Decoration.widget({ widget: new NameTag(m.name), side: 2 }).range(state.doc.lineAt(m.pos).to)] : [])));
const newId = () => Math.random().toString(36).slice(2, 10);
const markOn = (state: EditorState, from: number, to = from): Mark | undefined => state.field(marksField, false)?.find((m) => m.pos >= from && m.pos <= to);

const bookmarks = (cb: WayCallbacks): Extension => [
  marksField, undoes,
  gutter({
    class: "cm-bookmarks", renderEmptyElements: true,
    lineMarker: (view, line) => { const m = markOn(view.state, line.from, line.to); return m ? new Flag(m.name ?? "") : null; },
    lineMarkerChange: (u) => u.startState.field(marksField) !== u.state.field(marksField),
    domEventHandlers: { mousedown: (view, line, e) => {
      if ((e as MouseEvent).button !== 0) return false;
      e.preventDefault();
      cb.onToggle(toggleBookmark(view, line.from));
      return true;
    } },
  }),
  gutterLineClass.compute([marksField], (state) => RangeSet.of(state.field(marksField).map((m) => BAND.range(m.pos)))),
  EditorView.decorations.compute([marksField, "doc"], tags),
  EditorView.updateListener.of((u) => {
    const now = u.state.field(marksField), before = u.startState.field(marksField, false);
    // Just put in: there is nothing here yet, which is not that they were taken off.
    if (!before || now === before || u.transactions.some((tr) => tr.effects.some((e) => e.is(setMarks)))) return;
    cb.onMarks(marksNow(u.state));
  }),
];
export const marksNow = (state: EditorState): MarkNow[] => (state.field(marksField, false) ?? []).map((m) => { const l = state.doc.lineAt(m.pos); return { id: m.id, line: l.number, text: l.text, ...(m.name ? { name: m.name } : {}) }; });
/** Mark the line at `pos` (the caret's), or take its bookmark off. Whether it is on now. */
export function toggleBookmark(view: EditorView, pos = view.state.selection.main.head): boolean {
  const line = view.state.doc.lineAt(pos), had = markOn(view.state, line.from);
  view.dispatch({ effects: had ? dropMark.of(had.id) : addMark.of({ id: newId(), pos: line.from }) });
  return !had;
}
export function showBookmarks(view: EditorView, marks: readonly { id: string; line: number; name?: string }[]): void {
  const { doc } = view.state;
  if (view.state.field(marksField, false) === undefined) return;
  view.dispatch({ effects: setMarks.of(marks.map((m) => ({ id: m.id, pos: doc.line(Math.min(m.line, doc.lines)).from, ...(m.name ? { name: m.name } : {}) }))) });
}
export function renameBookmark(view: EditorView, id: string, name: string): void { view.dispatch({ effects: nameMark.of({ id, name }) }); }
export function removeBookmark(view: EditorView, id: string): void { view.dispatch({ effects: dropMark.of(id) }); }

// ---------------------------------------------------------------- a line in the file's colours

/** Draw one line of the text into `into`, in the colours it has in the editor. */
export function drawLine(state: EditorState, from: number, to: number, into: HTMLElement): void {
  let at = from;
  highlightTree(syntaxTree(state), { style: (t) => highlightingFor(state, t) }, (a, b, cls) => {
    const s = Math.max(a, at), e = Math.min(b, to);
    if (e <= s) return;
    if (s > at) into.append(state.sliceDoc(at, s));
    const span = into.appendChild(document.createElement("span"));
    span.className = cls; span.textContent = state.sliceDoc(s, e);
    at = e;
  }, from, to);
  if (at < to) into.append(state.sliceDoc(at, to));
}

// ---------------------------------------------------------------- the lines that stay

const MAX_KEPT = 5;
class Keeper implements PluginValue {
  private bar = document.createElement("div");
  private rows: HTMLButtonElement[] = [];
  private shown = "";
  height = 0;
  private scrolled = () => { this.view.requestMeasure(this.measure); };
  private measure = { read: () => this.read(), write: (r: ReturnType<Keeper["read"]>) => { this.write(r); }, key: this };
  constructor(private view: EditorView) {
    this.bar.className = "cm-kept";
    this.bar.setAttribute("role", "navigation");
    this.bar.setAttribute("aria-label", "What these lines are inside of");
    this.bar.hidden = true;
    view.dom.appendChild(this.bar);
    view.scrollDOM.addEventListener("scroll", this.scrolled, { passive: true });
    this.scrolled();
  }
  update(u: ViewUpdate) { if (u.docChanged || u.geometryChanged || u.viewportChanged || u.startState.field(wayField) !== u.state.field(wayField) || syntaxTree(u.startState) !== syntaxTree(u.state)) this.scrolled(); }
  destroy() { this.view.scrollDOM.removeEventListener("scroll", this.scrolled); this.bar.remove(); }

  private read() {
    const { view } = this, box = view.scrollDOM, { state } = view, list = sectionsNow(state), h = view.defaultLineHeight;
    const y = box.scrollTop - view.documentPadding.top, nums = view.dom.querySelector<HTMLElement>(".cm-lineNumbers");
    const at = { kept: [] as Kept[], h, top: box.offsetTop, gutters: view.contentDOM.offsetLeft, numbers: nums ? nums.offsetLeft + nums.offsetWidth : 0, left: box.scrollLeft, right: view.dom.clientWidth - box.offsetLeft - box.clientWidth };
    if (y <= 0 || !list.length || box.clientHeight < h * 8) return at;
    const len = state.doc.length, max = Math.min(MAX_KEPT, Math.floor(box.clientHeight / (h * 4)));
    at.kept = keptAt(list, y, h, max, {
      at: (py) => view.lineBlockAtHeight(py).from,
      top: (pos) => view.lineBlockAt(Math.min(pos, len)).top,
      bottom: (pos) => view.lineBlockAt(Math.min(pos, len)).bottom,
    });
    return at;
  }
  private write(r: ReturnType<Keeper["read"]>) {
    const { view } = this, { state } = view, list = sectionsNow(state), n = r.kept.length, push = r.kept.at(-1)?.push ?? 0;
    this.height = n ? n * r.h + push : 0;
    const lines = r.kept.map((k) => { const s = list[k.at]; return s ? state.doc.lineAt(Math.min(s.from, state.doc.length)) : null; });
    const key = `${r.h} ${r.gutters} ${r.numbers} ${r.top} ${r.right} ${syntaxTree(state).length} ${lines.map((l) => `${l?.number}:${l?.text}`).join("\n")}`;
    if (key !== this.shown) {
      this.shown = key;
      const held = this.bar.contains(document.activeElement);
      this.bar.hidden = !n;
      Object.assign(this.bar.style, { top: `${r.top}px`, right: `${r.right}px`, tabSize: String(state.tabSize) });
      this.bar.textContent = "";
      this.rows = lines.flatMap((line, i) => {
        const s = list[r.kept[i]?.at ?? -1];
        if (!line || !s) return [];
        const row = this.bar.appendChild(document.createElement("button"));
        row.type = "button"; row.className = "cm-kept-line"; row.style.height = `${r.h}px`; row.style.zIndex = String(MAX_KEPT - i);
        row.title = `Go to line ${line.number}`;
        row.setAttribute("aria-label", `${KIND_NAME[s.kind]} ${s.name}, line ${line.number}`);
        const num = row.appendChild(document.createElement("span")), code = row.appendChild(document.createElement("span"));
        num.className = "n"; num.textContent = String(line.number); num.style.width = `${r.numbers}px`; num.style.marginRight = `${Math.max(0, r.gutters - r.numbers)}px`;
        code.className = "c";
        const words = code.appendChild(document.createElement("span"));
        drawLine(state, line.from, Math.min(line.to, line.from + 400), words);
        row.addEventListener("mousedown", (e) => e.preventDefault());
        row.addEventListener("click", () => this.go(s, i));
        return [row];
      });
      if (held) view.focus();
    }
    this.rows.forEach((row, i) => {
      const words = row.lastElementChild?.firstElementChild as HTMLElement | null;
      if (words) words.style.transform = r.left ? `translateX(${-r.left}px)` : "";
      row.style.transform = i === n - 1 && push ? `translateY(${push}px)` : "";
    });
    // Its lower edge goes up with the line that is being pushed out.
    this.bar.style.height = n ? `${n * r.h + push}px` : "";
  }
  private go(s: Section, i: number) {
    const { view } = this, line = view.state.doc.lineAt(Math.min(s.from, view.state.doc.length));
    view.dispatch({ selection: { anchor: Math.min(s.from, view.state.doc.length) }, effects: EditorView.scrollIntoView(line.from, { y: "start", yMargin: Math.max(0, (i - this.rows.length) * view.defaultLineHeight) + view.defaultLineHeight * 1.5 }) });
    view.focus();
  }
}
const keeper = ViewPlugin.fromClass(Keeper);

// ---------------------------------------------------------------- where the person is

const placer = (cb: WayCallbacks) => ViewPlugin.fromClass(class implements PluginValue {
  told = "";
  list: readonly Section[] | null = null;
  private alive = true;
  private measured = 0;
  scrolled = () => { this.view.requestMeasure(this.measure); };
  measure = { read: () => this.look(), key: {} };
  constructor(readonly view: EditorView) { view.scrollDOM.addEventListener("scroll", this.scrolled, { passive: true }); this.scrolled(); }
  update(u: ViewUpdate) { if (u.docChanged || u.selectionSet || u.geometryChanged || u.startState.field(wayField) !== u.state.field(wayField)) this.scrolled(); }
  destroy() { this.alive = false; this.view.scrollDOM.removeEventListener("scroll", this.scrolled); }
  look() {
    if (!this.alive) return;
    const measured = ++this.measured;
    const { view } = this, { state } = view, here = state.field(wayField, false), box = view.scrollDOM, head = state.selection.main.head;
    if (!here) return; // asked for in the file before this one
    const { list, doc } = here;
    let pos = head;
    if (box.clientHeight) {
      const top = box.scrollTop - view.documentPadding.top, line = view.lineBlockAt(head), kept = view.plugin(keeper)?.height ?? 0;
      if (line.bottom <= top + kept || line.top >= top + box.clientHeight) pos = view.lineBlockAtHeight(top + kept + 1).from;
    }
    const chain = chainAt(list, pos), line = state.doc.lineAt(pos).number, key = `${chain.join()} ${doc === null}`;
    if (list === this.list && key === this.told) return;
    // Out of CodeMirror's own turn: what is told draws a part of the Editor. The old buffer (or an older look) may be gone now.
    queueMicrotask(() => {
      if (!this.alive || measured !== this.measured) return;
      // A state change can happen without another measure yet. Ask again rather than remembering an untold place.
      if (view.state !== state) { this.scrolled(); return; }
      this.told = key; this.list = list;
      cb.onPlace({ list, chain, line, reading: doc === null });
    });
  }
});
/** Go to a section: its name under the caret, near the top, clear of the lines that stay there. */
export function goToSection(view: EditorView, s: Pick<Section, "from">): void {
  const at = Math.min(s.from, view.state.doc.length);
  view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "start", yMargin: view.defaultLineHeight * 3 }) });
  view.focus();
}
/** Show a section without moving the caret, while a list of them is walked. */
export function lookAt(view: EditorView, pos: number): void { view.dispatch({ effects: EditorView.scrollIntoView(Math.min(pos, view.state.doc.length), { y: "start", yMargin: view.defaultLineHeight * 3 }) }); }

// ---------------------------------------------------------------- all of it

const setUp = Facet.define<string, string>({ combine: (v) => v[0] ?? "" });
/** What a buffer was set up with (`as`), to tell whether the settings changed since. */
export const setUpAs = (state: EditorState): string => state.facet(setUp);
export function wayfinding(cb: WayCallbacks, options: WayOptions, as = ""): Extension {
  return [
    setUp.of(as),
    wayField, reader(cb), bookmarks(cb),
    ...(options.keep ? [keeper, EditorView.scrollMargins.of((view) => ({ top: view.plugin(keeper)?.height ?? 0 }))] : []),
    placer(cb), reading(sectionsNow),
    ...(options.overview ? [ViewPlugin.define((view) => new Strip(view, { saved: cb.saved, sections: sectionsNow, marks: marksNow, draw: drawLine }))] : []),
  ];
}
