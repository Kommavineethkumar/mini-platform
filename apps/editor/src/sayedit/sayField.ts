// Change code by saying so (Labs, `labsSayEdit`), the CodeMirror half: the place a question is about, the panel over it (SayPanel.tsx
// draws into its element), and the proposal in the text: lines that would go in the diff's red, lines that would come under them in its
// green, each change with a button to leave it out. The document is not touched before `keepEdits`. The place moves with the text
// around it. Nothing of this is in a buffer without an open question (`saySlot` is empty).
import { isolateHistory } from "@codemirror/commands";
import { highlightingFor, language } from "@codemirror/language";
import { type EditorState, type Extension, Prec, RangeSet, type Range as At, StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, GutterMarker, gutterLineClass, keymap, lineNumberWidgetMarker, ViewPlugin, WidgetType } from "@codemirror/view";
import { highlightTree } from "@lezer/highlight";
import { changedParts, type DiffRow } from "../diff";
import { type Edit, type Hunk, countOf } from "./change";
import { saySlot } from "./slot";

/** What is drawn over the place now. `out`: the changes left out. `still`: it is still being written. */
export interface Drawn { hunks: readonly Hunk[]; out: ReadonlySet<number>; still: boolean }
export interface SayCalls {
  /** Enter with the platform key, and Escape, while the caret is in the lines that are meant. */
  onKeep(): boolean;
  onLeave(): boolean;
  onToggle(hunk: number): void;
  /** The lines that are meant became others, or are as they were again. */
  onTouched(): void;
}
export interface Opened { host: HTMLElement; calls: SayCalls; /** The lines meant, from 1. */ first: number; last: number; write: boolean; /** The panel goes under the lines: what is asked for comes after them. */ under?: boolean }
export interface Here { from: number; to: number; first: number; last: number; /** The lines are not what they were when they were asked about. */ stale: boolean }
interface Shown extends Opened { from: number; to: number; base: string; stale: boolean; tall: number; drawn: Drawn | null; marks: DecorationSet; numbers: RangeSet<GutterMarker> }

const opened = StateEffect.define<Opened>();
const drawnNow = StateEffect.define<Drawn | null>();
/** Asked again: the lines as they are now are what the next answer is about. */
const based = StateEffect.define<null>();
const sized = StateEffect.define<number>();

// ------------------------------------------------------------------ what is drawn

/** `tall`: how high the panel is now. Said anew when it grows or shrinks, or the line numbers beside it stay where they were. */
class PanelWidget extends WidgetType {
  constructor(readonly host: HTMLElement, readonly tall: number) { super(); }
  override eq(o: PanelWidget): boolean { return o.host === this.host && o.tall === this.tall; }
  toDOM(): HTMLElement { return this.host; }
  // The same element, so the field in it keeps the keyboard.
  override updateDOM(dom: HTMLElement): boolean { return dom === this.host; }
  override get estimatedHeight(): number { return this.tall; }
  override ignoreEvent(): boolean { return true; }
}

type Parts = readonly ([number, number] | undefined)[];
/** Lines of code in the colours of the file, with the part that changed marked. */
function codeLines(state: EditorState, lines: readonly string[], parts: Parts, into: HTMLElement): void {
  const text = lines.join("\n"), lang = state.facet(language), spans: { from: number; to: number; cls: string }[] = [];
  if (lang && text.length < 40_000) highlightTree(lang.parser.parse(text), { style: (tags) => highlightingFor(state, tags) }, (from, to, cls) => { spans.push({ from, to, cls }); });
  let at = 0, s = 0;
  lines.forEach((line, i) => {
    const el = into.appendChild(document.createElement("div")), end = at + line.length, part = parts[i];
    el.className = "cm-say-line";
    const cuts = part ? [at + part[0], at + part[1]] : [];
    const put = (from: number, to: number, cls: string) => {
      for (let a = from; a < to;) {
        const b = Math.min(to, ...cuts.filter((c) => c > a)), marked = !!part && a >= at + part[0] && a < at + part[1], span = document.createElement("span");
        span.className = `${cls}${marked ? " cm-say-part" : ""}`.trim();
        span.textContent = text.slice(a, b);
        el.append(span);
        a = b;
      }
    };
    let pos = at;
    while (s < spans.length && (spans[s]?.to ?? 0) <= at) s++;
    for (let k = s; k < spans.length; k++) {
      const sp = spans[k];
      if (!sp || sp.from >= end) break;
      const from = Math.max(sp.from, at), to = Math.min(sp.to, end);
      if (from > pos) put(pos, from, "");
      put(from, to, sp.cls);
      pos = to;
    }
    if (pos < end) put(pos, end, "");
    if (!line) el.append(document.createElement("br"));
    at = end + 1;
  });
}

class AddedWidget extends WidgetType {
  constructor(readonly lines: readonly string[], readonly parts: Parts, readonly state: EditorState) { super(); }
  override eq(o: AddedWidget): boolean { return o.lines.length === this.lines.length && o.lines.every((l, i) => l === this.lines[i]) && String(o.parts) === String(this.parts); }
  private fill(el: HTMLElement): void {
    el.replaceChildren();
    el.setAttribute("aria-label", this.lines.length === 1 ? "1 line to add" : `${this.lines.length} lines to add`);
    codeLines(this.state, this.lines, this.parts, el);
  }
  toDOM(): HTMLElement { const el = document.createElement("div"); el.className = "cm-say-add"; el.setAttribute("role", "group"); this.fill(el); return el; }
  override updateDOM(dom: HTMLElement): boolean { if (!dom.classList.contains("cm-say-add")) return false; this.fill(dom); return true; }
  override get estimatedHeight(): number { return this.lines.length * 21; }
  override ignoreEvent(): boolean { return false; }
}

/** The button at the right of a change, over its first line. */
class ToggleWidget extends WidgetType {
  constructor(readonly i: number, readonly of: number, readonly out: boolean, readonly words: string) { super(); }
  override eq(o: ToggleWidget): boolean { return o.i === this.i && o.of === this.of && o.out === this.out && o.words === this.words; }
  private fill(el: HTMLElement): void {
    const b = el.querySelector("button");
    if (!b) return;
    b.textContent = this.out ? "Put back in" : "Leave out";
    b.setAttribute("aria-label", `Change ${this.i + 1} of ${this.of}, ${this.words}: ${this.out ? "left out, put it back in" : "leave it out"}`);
    b.dataset.hunk = String(this.i);
    el.classList.toggle("out", this.out);
  }
  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement("div"), b = el.appendChild(document.createElement("button"));
    el.className = "cm-say-acts"; b.type = "button"; b.className = "btn sm";
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", () => { shown(view.state)?.calls.onToggle(Number(b.dataset.hunk)); });
    this.fill(el);
    return el;
  }
  override updateDOM(dom: HTMLElement): boolean { if (!dom.classList.contains("cm-say-acts")) return false; this.fill(dom); return true; }
  override get estimatedHeight(): number { return 0; }
  override ignoreEvent(): boolean { return true; }
}

class Mark extends GutterMarker {
  constructor(override readonly elementClass: string, readonly sign = "") { super(); }
  override eq(o: Mark): boolean { return o.elementClass === this.elementClass; }
  override toDOM(): Node { return document.createTextNode(this.sign); }
}
const GOES = new Mark("cm-say-goes"), COMES = new Mark("cm-say-comes", "+");
const HERE = Decoration.line({ class: "cm-say-here" }), GONE = Decoration.line({ class: "cm-say-del" }), PART = Decoration.mark({ class: "cm-say-part" });

function draw(state: EditorState, s: Omit<Shown, "marks" | "numbers">): Pick<Shown, "marks" | "numbers"> {
  const { doc } = state, first = doc.lineAt(s.from).number, last = doc.lineAt(s.to).number, d = s.stale ? null : s.drawn;
  const out: At<Decoration>[] = [Decoration.widget({ widget: new PanelWidget(s.host, s.tall), block: true, side: s.under ? 1 : -3 }).range(s.under ? s.to : s.from)], numbers: At<GutterMarker>[] = [];
  const line = (i: number) => doc.line(Math.min(first + i, last));
  if (!d?.hunks.length) { if (!s.write && !s.under) for (let n = first; n <= last; n++) out.push(HERE.range(doc.line(n).from)); }
  else d.hunks.forEach((h, i) => {
    const left = d.out.has(i), top = h.runs[0];
    // What is asked about is put where its first line is, a line that goes or the place a new one comes to.
    if (top && d.hunks.length > 1 && !d.still) {
      const goes = top.end > top.at, c = countOf([h]), words = [c.removed ? `${c.removed} removed` : "", c.added ? `${c.added} added` : ""].filter(Boolean).join(", ");
      const w = new ToggleWidget(i, d.hunks.length, left, words);
      if (goes || !top.end) out.push(Decoration.widget({ widget: w, block: true, side: -2 }).range(line(top.at).from));
      else out.push(Decoration.widget({ widget: w, block: true, side: 1 }).range(line(top.end - 1).to));
    }
    if (left) return;
    for (const r of h.runs) {
      const rows: DiffRow[] = [...Array.from({ length: r.end - r.at }, (_, k) => ({ kind: "del" as const, text: line(r.at + k).text })), ...r.add.map((text) => ({ kind: "add" as const, text }))];
      const parts = changedParts(rows), goes = r.end - r.at;
      for (let k = 0; k < goes; k++) {
        const l = line(r.at + k), p = parts.get(k);
        out.push(GONE.range(l.from));
        numbers.push(GOES.range(l.from));
        if (p && p[1] > p[0]) out.push(PART.range(l.from + p[0], l.from + p[1]));
      }
      if (!r.add.length) continue;
      const w = new AddedWidget(r.add, r.add.map((_, k) => parts.get(goes + k)), state);
      if (r.end || s.write) out.push(Decoration.widget({ widget: w, block: true, side: 2 }).range(s.write ? line(0).to : line(r.end - 1).to));
      else out.push(Decoration.widget({ widget: w, block: true, side: -1 }).range(line(0).from));
    }
  });
  return { marks: Decoration.set(out, true), numbers: RangeSet.of(numbers, true) };
}

/** Where these whole lines stand in the new text: nearest to where they were, counted from the end or the start. */
function findAgain(was: Text, from: number, base: string, doc: Text): number | null {
  if (!base.trim()) return null;
  const text = doc.toString(), wish = [from, doc.length - (was.length - from)];
  let best: number | null = null, least = Number.POSITIVE_INFINITY;
  for (let i = text.indexOf(base), n = 0; i >= 0 && n < 1_000; i = text.indexOf(base, i + 1), n++) {
    if ((i > 0 && text[i - 1] !== "\n") || (i + base.length < text.length && text[i + base.length] !== "\n")) continue;
    const far = Math.min(...wish.map((w) => Math.abs(w - i)));
    if (far < least) { best = i; least = far; }
  }
  return best;
}

const field = StateField.define<Shown | null>({
  create: () => null,
  update(value, tr) {
    let next = value, redraw = false;
    if (next && tr.docChanged) {
      const { doc } = tr.state, a = Math.min(tr.changes.mapPos(next.from, 1), doc.length), b = Math.max(a, tr.changes.mapPos(next.to, -1)), from = doc.lineAt(a).from, to = doc.lineAt(b).to;
      const over = tr.changes.touchesRange(next.from, next.to), touched = next.stale || !!over;
      // The whole text was put in anew (read again from the disk): the same lines are looked for where they are now.
      const again = over === "cover" ? findAgain(tr.startState.doc, next.from, next.base, doc) : null;
      if (again !== null) { next = { ...next, from: again, to: again + next.base.length, stale: false }; redraw = true; }
      else if (touched) { next = { ...next, from, to, stale: to - from !== next.base.length || doc.sliceString(from, to) !== next.base }; redraw = true; }
      else next = { ...next, from, to, marks: next.marks.map(tr.changes), numbers: next.numbers.map(tr.changes) };
    }
    for (const e of tr.effects) {
      if (e.is(opened)) {
        const { doc } = tr.state, from = doc.line(Math.min(e.value.first, doc.lines)).from, to = doc.line(Math.min(Math.max(e.value.first, e.value.last), doc.lines)).to;
        next = { ...e.value, from, to, base: doc.sliceString(from, to), stale: false, tall: 96, drawn: null, marks: Decoration.none, numbers: RangeSet.empty }; redraw = true;
      } else if (e.is(drawnNow) && next) { next = { ...next, drawn: e.value }; redraw = true; }
      else if (e.is(sized) && next && next.tall !== e.value) { next = { ...next, tall: e.value }; redraw = true; }
      else if (e.is(based) && next) { next = { ...next, base: tr.state.sliceDoc(next.from, next.to), stale: false, drawn: null }; redraw = true; }
    }
    return next && redraw ? { ...next, ...draw(tr.state, next) } : next;
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v?.marks ?? Decoration.none),
    gutterLineClass.from(f, (v) => v?.numbers ?? RangeSet.empty),
  ],
});
const shown = (state: EditorState): Shown | null => state.field(field, false) ?? null;

/** The width that is in sight, so the panel and the buttons stay in it when the code is scrolled sideways. */
const sizes = ViewPlugin.define((view) => {
  let was = "";
  const look = () => view.requestMeasure({
    key: sizes,
    read: () => { const box = view.scrollDOM, numbers = box.querySelector<HTMLElement>(".cm-gutters")?.offsetWidth ?? 0; return { x: numbers, w: box.clientWidth - numbers }; },
    write: ({ x, w }) => { const now = `${x}/${w}`; if (now === was || w <= 0) return; was = now; view.dom.style.setProperty("--say-x", `${x}px`); view.dom.style.setProperty("--say-w", `${w}px`); },
  });
  const seen = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
    look();
    const s = shown(view.state), tall = s?.host.isConnected ? s.host.offsetHeight : 0;
    if (!s || !tall || tall === s.tall) return;
    view.dispatch({ effects: sized.of(tall) });
    view.coordsAtPos(s.from); // laid out before this is painted, so nothing jumps
  });
  let host: HTMLElement | undefined;
  const follow = () => { const next = shown(view.state)?.host; if (next === host) return; if (host) seen?.unobserve(host); host = next; if (host) seen?.observe(host); };
  seen?.observe(view.scrollDOM);
  follow();
  look();
  return { update: (u) => { follow(); if (u.geometryChanged) look(); }, destroy: () => { seen?.disconnect(); view.dom.style.removeProperty("--say-x"); view.dom.style.removeProperty("--say-w"); } };
});

const inLines = (state: EditorState): Shown | null => { const s = shown(state), { head } = state.selection.main; return s && head >= s.from && head <= s.to ? s : null; };
const extension: Extension = [
  field, sizes,
  lineNumberWidgetMarker.of((_view, widget) => (widget instanceof AddedWidget ? COMES : null)),
  Prec.highest(keymap.of([
    { key: "Mod-Enter", run: (v) => inLines(v.state)?.calls.onKeep() ?? false },
    { key: "Escape", run: (v) => inLines(v.state)?.calls.onLeave() ?? false },
  ])),
  EditorView.updateListener.of((u) => { const now = shown(u.state); if (now && now.stale !== shown(u.startState)?.stale && u.docChanged) now.calls.onTouched(); }),
];

// ------------------------------------------------------------------ what the rest of the feature uses

export const sayHere = (state: EditorState): Here | null => {
  const s = shown(state);
  return s && { from: s.from, to: s.to, first: state.doc.lineAt(s.from).number, last: state.doc.lineAt(s.to).number, stale: s.stale };
};
export const sayHost = (state: EditorState): HTMLElement | null => shown(state)?.host ?? null;

/** Open the panel over some lines, and bring its place into sight at once: what is typed next is for it. */
export function openSay(view: EditorView, o: Opened): void {
  if (!shown(view.state)) view.dispatch({ effects: saySlot.reconfigure(extension) });
    view.dispatch({ effects: opened.of(o) });
  sayInSight(view);
}
/** The panel where it can be seen, with the lines under it. */
export function sayInSight(view: EditorView): void {
  const from = shown(view.state)?.from ?? 0;
  const box = view.scrollDOM, block = view.lineBlockAt(from), top = block.top + view.documentPadding.top;
  if (box.clientHeight && (top < box.scrollTop || top + 180 > box.scrollTop + box.clientHeight)) box.scrollTop = Math.max(0, top - Math.min(60, box.clientHeight / 6));
  view.coordsAtPos(from); // laid out now, not with the next frame
}
export function drawSay(view: EditorView, d: Drawn | null): void { if (shown(view.state)) view.dispatch({ effects: drawnNow.of(d) }); }
/** The lines as they are now are the ones meant from here on. */
export function baseSay(view: EditorView): void { if (shown(view.state)) view.dispatch({ effects: based.of(null) }); }
export function closeSay(view: EditorView): void { if (shown(view.state)) view.dispatch({ effects: saySlot.reconfigure([]) }); }

/** Put the edits into the text as one Undo step of their own, and take the question away with them. */
export function keepEdits(view: EditorView, edits: readonly Edit[]): void {
  const first = edits[0];
  if (!first) { closeSay(view); return; }
  const at = first.from + (first.insert.startsWith("\n") ? 1 : 0), lead = /^[ \t]*/.exec(first.insert.slice(at - first.from))?.[0].length ?? 0;
  view.dispatch({
    changes: edits.map((e) => ({ ...e })), selection: { anchor: Math.min(at + lead, view.state.doc.length + edits.reduce((n, e) => n + e.insert.length - (e.to - e.from), 0)) },
    effects: saySlot.reconfigure([]), annotations: isolateHistory.of("full"), userEvent: "input.say", scrollIntoView: true,
  });
}
