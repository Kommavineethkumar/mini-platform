// The last result beside each test, the CodeMirror half: a small check or cross at the end of the line that names the test, with the
// words for it. It moves with its test, and goes once a line of the test is edited: what ran is not what stands there now.
import { type EditorState, StateEffect, StateField, type Text, type Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, WidgetType } from "@codemirror/view";
import { CHANGED_SINCE, resultWords, type TestNames, type TestResult, type TestResults } from "./results";
import "./testresults.css";

/** A test in the text, as ../scripts reads it. */
export interface TestLine { line: number; end?: number; what: string; name: string; path?: readonly string[] }
interface Item { key: string; from: number; to: number; result: TestResult; changed: boolean }
interface Value { items: readonly Item[]; newest: string; deco: DecorationSet }

const PATHS = { passed: "M4 12.5l5 5L20 6.5", failed: "M6 6l12 12M18 6L6 18", changed: "M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9Z" };
class ResultMark extends WidgetType {
  constructor(readonly result: TestResult, readonly changed: boolean, readonly newest: string) { super(); }
  override eq(o: ResultMark): boolean { return o.result === this.result && o.changed === this.changed && o.newest === this.newest; }
  words(): string { return this.changed ? CHANGED_SINCE : resultWords(this.result, this.newest, Date.now()); }
  override toDOM(): HTMLElement {
    const el = document.createElement("span"), kind = this.changed ? "changed" : this.result.passed ? "passed" : "failed";
    el.className = "cm-test-result";
    el.dataset.result = kind;
    el.setAttribute("role", "img");
    el.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${PATHS[kind]}"/></svg>`;
    said.set(el, this);
    say(el);
    el.addEventListener("pointerenter", () => say(el));
    return el;
  }
  override ignoreEvent(): boolean { return true; }
}
const said = new WeakMap<Element, ResultMark>();
function say(el: Element): void {
  const m = said.get(el), words = m?.words();
  if (!m || !words) return;
  if (el.getAttribute("aria-label") !== words) el.setAttribute("aria-label", words);
  (el as HTMLElement).title = m.result.words && !m.changed ? `${words}\n${m.result.words}` : words;
}

const draw = (state: EditorState, items: readonly Item[], newest: string): DecorationSet =>
  Decoration.set(items.map((i) => Decoration.widget({ widget: new ResultMark(i.result, i.changed, newest), side: 0.5 }).range(state.doc.lineAt(i.from).to)), true);

/** Whether an edit was inside the test: a line put before it or after it is not. */
function touched(tr: Transaction, i: Item): boolean {
  let yes = false;
  tr.changes.iterChangedRanges((from, to) => { if (from < i.to && to > i.from) yes = true; });
  return yes;
}
const put = StateEffect.define<{ items: readonly Item[]; newest: string }>();
const field = StateField.define<Value>({
  create: () => ({ items: [], newest: "", deco: Decoration.none }),
  update(v, tr) {
    let next = v;
    if (tr.docChanged && v.items.length) {
      const items = v.items.map((i) => ({ ...i, from: tr.changes.mapPos(i.from, 1), to: tr.changes.mapPos(i.to, -1), changed: i.changed || touched(tr, i) })).filter((i) => i.from < i.to);
      next = { ...v, items, deco: draw(tr.state, items, v.newest) };
    }
    for (const e of tr.effects) if (e.is(put)) next = { ...e.value, deco: draw(tr.state, e.value.items, e.value.newest) };
    return next;
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});
/** "2 minutes ago" is true for a minute. */
const clock = ViewPlugin.fromClass(class {
  readonly timer: ReturnType<typeof setInterval>;
  constructor(view: EditorView) { this.timer = setInterval(() => { for (const el of view.contentDOM.querySelectorAll(".cm-test-result")) say(el); }, 60_000); }
  destroy() { clearInterval(this.timer); }
});

const namesOf = (t: TestLine): TestNames => ({ path: t.path ?? [], name: t.name });
const keyOf = (t: TestLine) => JSON.stringify([...(t.path ?? []), t.name]);
const textOf = (doc: Text, t: TestLine) => doc.sliceString(doc.line(t.line).from, doc.line(Math.min(doc.lines, t.end ?? t.line)).to);

/** Bring the marks of the file in `view` up to what is known. `read`: the tests in a text; null takes the marks away. */
export function showTestResults(view: EditorView, file: string, read: ((text: string) => readonly TestLine[]) | null, results: TestResults): void {
  const was = view.state.field(field, false), disk = read && results.disk(file), items: Item[] = [];
  if (read && disk) {
    const doc = view.state.doc, only = (all: readonly TestLine[]) => all.filter((t) => t.what === "test"), now = only(read(doc.toString()));
    const before = disk.text.eq(doc) ? null : new Map(only(read(disk.text.toString())).map((t) => [keyOf(t), t]));
    const said = results.of(file, now.map(namesOf)), twice = new Set(now.map(keyOf).filter((k, i, all) => all.indexOf(k) !== i));
    now.forEach((t, i) => {
      const result = said[i], key = keyOf(t);
      // Written after the run began: which text it read is not known. Two tests of one name: neither is whose result it is.
      if (!result || disk.mtime > result.startedAt || twice.has(key) || t.line > doc.lines) return;
      const then = before?.get(key), old = was?.items.find((x) => x.key === key && x.result === result);
      const changed = !!old?.changed || (!!before && !(then && textOf(disk.text, then) === textOf(doc, t)));
      items.push({ key, from: doc.line(t.line).from, to: doc.line(Math.min(doc.lines, t.end ?? t.line)).to, result, changed });
    });
  }
  if (!items.length && !was?.items.length) return;
  const effect = put.of({ items, newest: results.newest });
  view.dispatch({ effects: was ? effect : [StateEffect.appendConfig.of([field.init((state) => ({ items, newest: results.newest, deco: draw(state, items, results.newest) })), clock])] });
}
