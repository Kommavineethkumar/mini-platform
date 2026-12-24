// See how code is nested (Labs, `labsGuides`), the CodeMirror half: faint lines down each step of indentation, the one of the
// block the caret is in a little stronger; the names of the functions and classes around the first line in sight, on top of
// it; and stray white space, only where somebody is writing or has written. Its own chunk, fetched when the switch is on.
// Only the lines in sight are ever looked at, but for the names, which read upwards to the edge of the outermost block.
import { type EditorState, type Extension, RangeSetBuilder, StateField, Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, type PluginValue, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { shapeNow } from "../indent/indentField";
import { leadOf } from "../indent/convert";
import { type Around, around, blockAt, fewer, hasNames, levels, strays } from "./model";
import "./guides.css";

// ---------------------------------------------------------------- the lines somebody wrote

const TOUCHED = Decoration.line({});
/** More lines at once than anybody types: a file read again, a big paste. They are not marked. */
const TOUCHED_MAX = 2_000;
const touched = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    if (!tr.docChanged) return set;
    let next = set.map(tr.changes);
    if (tr.annotation(Transaction.addToHistory) === false) return next;
    const at = new Set<number>(), { doc } = tr.state;
    tr.changes.iterChangedRanges((_a, _b, from, to) => {
      for (let pos = from; pos <= to && at.size <= TOUCHED_MAX;) { const line = doc.lineAt(pos); at.add(line.from); pos = line.to + 1; }
    });
    if (at.size > TOUCHED_MAX) return next;
    next = next.update({ filter: (f) => !at.has(f), add: [...at].sort((a, b) => a - b).map((p) => TOUCHED.range(p)) });
    return next;
  },
});
const wasTouched = (state: EditorState, from: number, to: number): boolean => { let hit = false; state.field(touched).between(from, to, () => { hit = true; return false; }); return hit; };

// ---------------------------------------------------------------- guides and stray white space

const END = Decoration.mark({ class: "cm-stray-end", attributes: { title: "Spaces at the end of the line" } });
const TAB_IN_SPACES = Decoration.mark({ class: "cm-stray-mixed", attributes: { title: "A tab, in a file indented with spaces" } });
const SPACE_IN_TABS = Decoration.mark({ class: "cm-stray-mixed", attributes: { title: "Spaces, in a file indented with tabs" } });
const STEPS_MAX = 24;

class Guides implements PluginValue {
  decorations: DecorationSet;
  private looks = new Map<string, Decoration>();
  private at = "";
  constructor(view: EditorView) { this.decorations = this.draw(view); }
  update(u: ViewUpdate) {
    const line = u.state.doc.lineAt(u.state.selection.main.head).number, at = `${line}:${u.state.selection.ranges.length}`;
    // A caret that moves along a line changes nothing but where a trailing space may be on show.
    if (u.docChanged || u.viewportChanged || u.selectionSet || at !== this.at || shapeNow(u.state) !== shapeNow(u.startState)) this.decorations = this.draw(u.view);
    this.at = at;
  }
  /** One line's look: a hairline at each step, measured in the width of a letter, so it follows the font and its size. */
  private look(steps: number, on: number, size: number, height: string): Decoration {
    const key = `${steps} ${on} ${size} ${height}`;
    let deco = this.looks.get(key);
    if (!deco) {
      const ink = (i: number) => { const c = `var(--guide${i === on ? "-on" : ""})`; return `linear-gradient(${c},${c})`; };
      const all = Array.from({ length: Math.min(steps, STEPS_MAX) }, (_, i) => i);
      deco = Decoration.line({ attributes: { style: `background-image:${all.map(ink).join()};background-position:${all.map((i) => `calc(6px + ${i * size}ch) 0`).join()};background-size:1px ${height};background-repeat:no-repeat` } });
      if (this.looks.size > 500) this.looks.clear();
      this.looks.set(key, deco);
    }
    return deco;
  }
  private draw(view: EditorView): DecorationSet {
    const { state } = view, { doc } = state, { indent } = shapeNow(state), out = new RangeSetBuilder<Decoration>();
    const lineAt = (n: number): string => doc.line(n).text, height = view.lineWrapping ? "1lh" : "100%";
    const first = doc.lineAt(view.viewport.from).number, last = doc.lineAt(view.viewport.to).number;
    const block = blockAt(lineAt, doc.lineAt(state.selection.main.head).number, doc.lines, indent, { from: first, to: last });
    const carets = new Map<number, number[]>();
    for (const r of state.selection.ranges) { const l = doc.lineAt(r.head); carets.set(l.number, [...(carets.get(l.number) ?? []), r.head]); }
    let from = first;
    for (const range of view.visibleRanges) {
      const a = Math.max(from, doc.lineAt(range.from).number), b = doc.lineAt(range.to).number;
      if (b < a) continue;
      const steps = levels(lineAt, a, b, doc.lines, indent);
      for (let n = a; n <= b; n++) {
        const line = doc.line(n), count = steps[n - a] ?? 0;
        if (count > 0) out.add(line.from, line.from, this.look(count, block && n >= block.from && n <= block.to ? block.step : -1, indent.size, height));
        const here = carets.get(n);
        if (!here && !wasTouched(state, line.from, line.to)) continue;
        for (const s of strays(line.text, indent)) {
          // Not the space that was just typed.
          if (s.kind === "end" && here?.includes(line.to)) continue;
          out.add(line.from + s.from, line.from + s.to, s.kind === "end" ? END : indent.tabs ? SPACE_IN_TABS : TAB_IN_SPACES);
        }
      }
      from = b + 1;
    }
    return out.finish();
  }
}

// ---------------------------------------------------------------- the names on top

class Names implements PluginValue {
  private bar = document.createElement("div");
  private shown = "";
  private up = new Upwards();
  height = 0;
  private scrolled = () => { this.view.requestMeasure(this.measure); };
  private measure = { read: () => this.read(), write: (r: ReturnType<Names["read"]>) => { this.write(r); }, key: this };
  constructor(private view: EditorView) {
    this.bar.className = "cm-around";
    this.bar.setAttribute("role", "navigation");
    this.bar.setAttribute("aria-label", "Where these lines are");
    this.bar.hidden = true;
    view.dom.appendChild(this.bar);
    view.scrollDOM.addEventListener("scroll", this.scrolled, { passive: true });
    this.scrolled();
  }
  update(u: ViewUpdate) {
    if (u.docChanged) { let from = u.state.doc.length; u.changes.iterChangedRanges((_a, _b, f) => { from = Math.min(from, f); }); this.up.cut(u.state.doc.lineAt(from).number); }
    if (u.docChanged || u.geometryChanged || shapeNow(u.state) !== shapeNow(u.startState)) this.scrolled();
  }
  destroy() { this.view.scrollDOM.removeEventListener("scroll", this.scrolled); this.bar.remove(); }

  private read(): { all: Around[]; top: number; left: number; tall: number } {
    const { view } = this, { state } = view, { doc } = state, { indent, lang } = shapeNow(state);
    const at = { all: [] as Around[], top: view.scrollDOM.offsetTop, left: view.contentDOM.offsetLeft, tall: this.bar.offsetHeight };
    // How far the first line has gone over the top; nothing has while the text is at its start.
    const y = view.scrollDOM.scrollTop - view.documentPadding.top;
    if (y <= 0 || !hasNames(lang) || !view.scrollDOM.clientHeight) return at;
    const top = view.lineBlockAtHeight(y), whole = y > top.top + 1;
    // The first line under the bar's own height, so a block that ends behind it is no longer named.
    let line = doc.lineAt(view.lineBlockAtHeight(y + view.defaultLineHeight).from);
    for (let left = 50; !line.text.trim() && line.number < doc.lines && left > 0; left--) line = doc.line(line.number + 1);
    const above = doc.lineAt(top.from).number - (whole ? 0 : 1);
    at.all = around((n, cols) => this.up.less(state, n, cols), line.number, leadOf(line.text, indent.size).cols, indent.size).filter((a) => a.line <= above);
    return at;
  }
  private write({ all, top, left, tall }: { all: Around[]; top: number; left: number; tall: number }) {
    // As tall as it was drawn last: asking again here would lay the page out twice for every line scrolled.
    this.height = tall;
    const key = `${top} ${left} ${all.map((a) => `${a.line}:${a.name}`).join("\n")}`;
    if (key === this.shown) return;
    this.shown = key;
    const held = this.bar.contains(document.activeElement);
    this.bar.hidden = !all.length;
    this.bar.style.top = `${top}px`;
    this.bar.style.paddingLeft = `${left + 6}px`;
    this.bar.textContent = "";
    fewer(all).forEach((a, i) => {
      if (i) { const s = this.bar.appendChild(document.createElement("span")); s.className = "cm-around-sep"; s.textContent = "›"; s.setAttribute("aria-hidden", "true"); }
      if (!a) { this.bar.appendChild(document.createElement("span")).textContent = "…"; return; }
      const b = this.bar.appendChild(document.createElement("button"));
      b.type = "button"; b.textContent = a.name; b.title = `Go to line ${a.line}`;
      b.addEventListener("click", () => this.go(a.line));
    });
    if (this.bar.hidden === tall > 0) this.scrolled();
    // The pressed name can be gone with the scroll: the keyboard goes back to the text, not to nothing.
    if (held) this.view.focus();
  }
  private go(n: number) {
    const { view } = this, line = view.state.doc.line(Math.min(n, view.state.doc.lines));
    view.dispatch({ selection: { anchor: line.from + leadOf(line.text, 1).chars }, effects: EditorView.scrollIntoView(line.from, { y: "center" }) });
    view.focus();
  }
}

/**
 * Finds the nearest line above that is less far in, and remembers the stretch it read over, by how far in was asked: scrolling
 * and typing deep inside a long block then read the few lines that are new, not the way back to its start each time.
 */
export class Upwards {
  private gaps = new Map<number, { from: number; to: number }>();
  private tabSize = 0;
  /** The text changed from line `n` on: nothing at or below it is known any more. */
  cut(n: number) { for (const [cols, g] of this.gaps) if (n <= g.from) this.gaps.delete(cols); else if (n <= g.to) g.to = n - 1; }
  less(state: EditorState, start: number, cols: number): { n: number; text: string } | null {
    const { doc, tabSize } = state;
    if (tabSize !== this.tabSize) { this.gaps.clear(); this.tabSize = tabSize; }
    const gap = this.gaps.get(cols);
    let n = start - 1, text = "";
    if (n < 1) return null;
    const found = (at: number) => { this.gaps.set(cols, { from: at, to: Math.max(start - 1, gap && gap.from === at ? gap.to : 0) }); return at ? { n: at, text: doc.line(at).text } : null; };
    // A line can come in pieces; a break ends it.
    for (const it = doc.iterRange(doc.line(n).to, 0).next(); ; it.next()) {
      if (!it.done && !it.lineBreak) { text = text ? it.value + text : it.value; continue; }
      if (gap && n > gap.from && n <= gap.to) return found(gap.from);
      const lead = leadOf(text, tabSize);
      if (lead.chars < text.length && lead.cols < cols) return found(n);
      if (it.done) return found(0);
      n--; text = "";
    }
  }
}

const names = ViewPlugin.fromClass(Names);
export const guides: Extension = [
  touched,
  ViewPlugin.fromClass(Guides, { decorations: (p) => p.decorations }),
  names,
  // The caret never comes to rest under the names.
  EditorView.scrollMargins.of((view) => ({ top: view.plugin(names)?.height ?? 0 })),
];
