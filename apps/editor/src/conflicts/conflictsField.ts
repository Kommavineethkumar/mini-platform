// Settle conflicts, the CodeMirror half: each conflict is drawn as two named sides with buttons over them, in place of git's
// marked lines. The text itself keeps the marks until a choice is made, so what is saved is always what git expects. The marked
// lines can't be typed into; the sides can. A text without a conflict never loads this (useConflicts.ts).
import { isolateHistory, redo, undo } from "@codemirror/commands";
import { type ChangeSet, EditorState, type Extension, Facet, type Range, RangeSet, StateEffect, StateField, type Text, Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, gutterLineClass, GutterMarker, ViewPlugin, WidgetType } from "@codemirror/view";
import { basesOf, type Choice, type Conflict, type Did, findConflicts, holds, kept, type Knows, MARK, sameSides, type Sides, sidesOf, type Versions, whatItDid } from "./find";
import { keepWord, neutral, type SideNames, UNSURE_NAME, UNSURE_WORDS } from "./words";
import "./sides.css";

export interface Told { left: number; same: number; stray: number | null; /** The first marked line, for how long the marks are. */ labels: { first: string; second: string } }
/** What is known of the file from outside its text. */
export interface Known {
  names: (labels: { first: string; second: string }) => SideNames;
  versions: Versions | null;
  size: number;
  /** Show the marks as they are. */
  raw: boolean;
  /** Offer the marks beside each conflict: where no bar over the file does (ConflictBar.tsx). */
  marks: boolean;
}
export interface ConflictCalls {
  /** `byHand`: after an edit of the person's own, not the file read again from the disk. */
  onTold(t: Told, byHand: boolean): void;
  /** Asked to see git's marks. */
  onMarks(): void;
  /** A choice was made; `keys` when it came from the keyboard. */
  onChosen(keys: boolean): void;
}
export const conflictCalls = Facet.define<ConflictCalls, ConflictCalls | undefined>({ combine: (v) => v[0] });

const know = StateEffect.define<Known>();
const PLAIN: Known = { names: () => ({ first: { who: "Current", where: "" }, second: { who: "Incoming", where: "" } }), versions: null, size: MARK, raw: false, marks: false };

interface One {
  c: Conflict; sides: Sides; base: string[] | undefined; same: boolean; did: { first: Did; second: Did };
  from: number; to: number;
  /** Where its marked lines begin: the start, the original's (or -1), the middle, the end. */
  marks: readonly [number, number, number, number];
}
const oneOf = (doc: Text, c: Conflict, sides: Sides, base: string[] | undefined): One => ({
  c, sides, base, same: sameSides(sides), did: { first: whatItDid(base, sides.first), second: whatItDid(base, sides.second) }, from: doc.line(c.start).from, to: doc.line(c.end).to,
  marks: [doc.line(c.start).from, c.base === null ? -1 : doc.line(c.base).from, doc.line(c.mid).from, doc.line(c.end).from],
});
interface Shown { known: Known; list: readonly One[]; stray: readonly number[]; deco: DecorationSet; atoms: DecorationSet; gutter: RangeSet<GutterMarker>; /** The marked lines, which are not typed into: [from, to, the conflict's from, its to]. */ held: readonly (readonly [number, number, number, number])[] }

const knowsOf = (v: Versions | null): Knows | undefined => (v ? { first: holds(v.first), second: holds(v.second) } : undefined);

function read(doc: Text, known: Known): Shown {
  let found = findConflicts(doc.iterLines(), known.size);
  if (!found.conflicts.length && !found.stray.length) return { known, list: [], stray: [], deco: Decoration.none, atoms: Decoration.none, gutter: RangeSet.empty, held: [] };
  // Only a text with more marks than its conflicts need is read against the whole versions.
  const line = (n: number) => doc.line(n).text;
  if (known.versions) found = findConflicts(doc.iterLines(), known.size, knowsOf(known.versions));
  const bases = known.versions ? basesOf(found.conflicts, doc.lines, line, known.versions) : [];
  const list = found.conflicts.map((c, i) => { const sides = sidesOf(c, line); return oneOf(doc, c, sides, sides.base ?? bases[i]); });
  return { known, list, stray: found.stray, ...draw(doc, list, known) };
}

class SideMark extends GutterMarker { override elementClass: string; constructor(side: string) { super(); this.elementClass = `cm-cf-gut ${side}`; } }
const GUT = { mine: new SideMark("mine"), other: new SideMark("other") };
const LINE = { mine: Decoration.line({ class: "cm-cf-line mine" }), other: Decoration.line({ class: "cm-cf-line other" }), mineNew: Decoration.line({ class: "cm-cf-line mine new" }), otherNew: Decoration.line({ class: "cm-cf-line other new" }) };
/** The person's own side has one colour wherever it stands: in a rebase it is the second. */
const toneOf = (names: SideNames, which: "first" | "second"): "mine" | "other" => ((which === "second") === (names.second.who === "Yours") ? "mine" : "other");
const WORDS = Decoration.mark({ class: "cm-cf-words" });

function draw(doc: Text, list: readonly One[], known: Known): Pick<Shown, "deco" | "atoms" | "gutter" | "held"> {
  if (known.raw || !list.length) return { deco: Decoration.none, atoms: Decoration.none, gutter: RangeSet.empty, held: [] };
  const deco: Range<Decoration>[] = [], atoms: Range<Decoration>[] = [], gutter: Range<GutterMarker>[] = [], held: Shown["held"][number][] = [];
  list.forEach((o, i) => {
    const { c, did } = o, names = known.names({ first: c.first, second: c.second });
    const put = (fromLine: number, toLine: number, widget: WidgetType) => {
      const from = doc.line(fromLine).from, to = doc.line(toLine).to, r = Decoration.replace({ widget, block: true }).range(from, to);
      deco.push(r); atoms.push(r); held.push([from, to, o.from, o.to]);
    };
    const side = (which: "first" | "second", from: number, d: Did) => {
      const tone = toneOf(names, which);
      for (let k = 0; k < o.sides[which].length; k++) {
        const line = doc.line(from + k), part = d.lines.get(k), whole = part === null;
        deco.push((whole ? LINE[`${tone}New`] : LINE[tone]).range(line.from));
        gutter.push(GUT[tone].range(line.from));
        if (part) deco.push(WORDS.range(line.from + part[0], line.from + Math.min(part[1], line.length)));
      }
    };
    put(c.start, c.start, new Top(names, did.first.words, i, list.length, o.same, !o.sides.first.length, !!c.unsure, known.marks || !!c.unsure));
    side("first", c.start + 1, did.first);
    put(c.base ?? c.mid, c.mid, new Middle(names, o.same ? "" : did.second.words, o.base ? o.base.join("\n") : null, !o.sides.second.length));
    side("second", c.mid + 1, did.second);
    put(c.end, c.end, END[toneOf(names, "second")]);
  });
  return { deco: Decoration.set(deco, true), atoms: Decoration.set(atoms, true), gutter: RangeSet.of(gutter, true), held };
}

const el = (tag: string, cls: string, text?: string): HTMLElement => { const e = document.createElement(tag); e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const title = (n: { who: string; where: string }, did: string): HTMLElement => {
  const t = el("span", "cm-cf-who"), b = el("b", "", n.who);
  t.append(b, !n.where ? "" : neutral(n as SideNames["first"]) ? ` (${n.where})` : `, ${n.where}`);
  const w = el("span", "cm-cf-t");
  w.append(t);
  if (did) w.append(el("span", "cm-cf-did", did));
  return w;
};
const button = (words: string, says: string, run: (e: MouseEvent) => void): HTMLButtonElement => {
  const b = el("button", "btn sm", words) as HTMLButtonElement;
  b.type = "button";
  b.setAttribute("aria-label", says);
  b.addEventListener("mousedown", (e) => e.preventDefault()); // the caret stays until the press is done
  b.addEventListener("click", run);
  return b;
};
/** Undo, or Redo, pressed on a button: the keyboard goes to the conflict that is back, or to the text. */
export function undoIn(view: EditorView, again: boolean): void {
  (again ? redo : undo)(view);
  const { from, to } = view.state.selection.main, i = conflictsIn(view.state)?.list.findIndex((o) => to >= o.from && from <= o.to) ?? -1;
  if (i < 0 || !goToConflict(view, i)) view.focus();
}
/** Which it is, when the keys are pressed on a button. */
export const undoKey = (e: KeyboardEvent): "undo" | "redo" | null => ((e.metaKey || e.ctrlKey) && !e.altKey ? (e.key.toLowerCase() === "z" ? (e.shiftKey ? "redo" : "undo") : e.key.toLowerCase() === "y" && e.ctrlKey ? "redo" : null) : null);

/** Left and Right step between a conflict's buttons, Escape goes back to the text, and Undo undoes the last choice. */
function rowKeys(view: EditorView, row: HTMLElement): void {
  row.addEventListener("keydown", (e) => {
    const all = [...row.querySelectorAll<HTMLButtonElement>("button:not([hidden])")], at = all.indexOf(e.target as HTMLButtonElement);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: all.length - 1 }[e.key];
    if (to !== undefined && at >= 0) { e.preventDefault(); e.stopPropagation(); all[Math.max(0, Math.min(all.length - 1, to))]?.focus(); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); view.focus(); }
    else { const back = undoKey(e); if (back) { e.preventDefault(); e.stopPropagation(); undoIn(view, back === "redo"); } }
  });
}

class Top extends WidgetType {
  constructor(readonly names: SideNames, readonly did: string, readonly index: number, readonly of: number, readonly same: boolean, readonly empty: boolean, readonly unsure: boolean, readonly marks: boolean) { super(); }
  override eq(o: Top): boolean { return o.unsure === this.unsure && o.marks === this.marks && o.did === this.did && o.index === this.index && o.of === this.of && o.same === this.same && o.empty === this.empty && JSON.stringify(o.names) === JSON.stringify(this.names); }
  override get estimatedHeight(): number { return this.empty ? 54 : 32; }
  override ignoreEvent(): boolean { return true; }
  toDOM(view: EditorView): HTMLElement {
    const root = el("div", ""), head = el("div", "cm-cf-row"), acts = el("span", "cm-cf-acts");
    root.setAttribute("role", "group");
    const pick = (e: MouseEvent) => { const i = indexAt(view, view.posAtDOM(root)), choice = (e.currentTarget as HTMLElement).dataset.keep as Choice; if (i >= 0) choose(view, i, choice, e.detail === 0); };
    for (let k = 0; k < 3; k++) acts.append(button("", "", pick));
    const marks = button("Show the marks", "Show the marks", () => view.state.facet(conflictCalls)?.onMarks());
    marks.classList.add("ghost");
    marks.title = "See the lines git put around the two versions, and settle this by hand";
    acts.append(marks);
    rowKeys(view, acts);
    head.append(el("span", "cm-cf-t"), acts);
    root.append(head, el("div", "cm-cf-none", "No lines on this side"));
    this.updateDOM(root);
    return root;
  }
  /** Kept in place while what is known of the sides comes in, so a button that has the keyboard keeps it. */
  override updateDOM(root: HTMLElement): boolean {
    const { names } = this, none = root.lastElementChild as HTMLElement;
    if (!root.querySelector(".cm-cf-acts") || !none?.classList.contains("cm-cf-none")) return false;
    root.className = `cm-cf cm-cf-top ${toneOf(names, "first")}`;
    root.setAttribute("aria-label", `Conflict ${this.index + 1} of ${this.of}. ${[names.first.who, names.first.where].filter(Boolean).join(" ")}${this.did ? `, ${this.did}` : ""}. ${[names.second.who, names.second.where].filter(Boolean).join(" ")}.`);
    root.querySelector(".cm-cf-t")?.replaceWith(this.unsure ? title({ who: UNSURE_NAME, where: "" }, UNSURE_WORDS) : title(names.first, this.same ? "the same words on both sides" : this.did));
    // The person's own side is the first button, also in a rebase, where git has it second.
    const keep: Choice[] = names.second.who === "Yours" ? ["second", "first", "both"] : ["first", "second", "both"], b = root.querySelectorAll("button");
    keep.forEach((c, k) => {
      const words = c === "both" ? "Keep both" : keepWord(names[c]), at = b[k];
      if (!at) return;
      at.dataset.keep = c;
      at.hidden = this.unsure;
      at.textContent = words;
      at.setAttribute("aria-label", c === "both" ? `Keep both, ${names.first.who === "Yours" ? "yours" : names.first.who === "Theirs" ? "theirs" : "these lines"} first` : [words, names[c].where].filter(Boolean).join(", "));
    });
    (b[3] as HTMLElement).hidden = !this.marks;
    none.hidden = !this.empty;
    return true;
  }
}
class Middle extends WidgetType {
  constructor(readonly names: SideNames, readonly did: string, readonly base: string | null, readonly empty: boolean) { super(); }
  override eq(o: Middle): boolean { return o.did === this.did && o.base === this.base && o.empty === this.empty && JSON.stringify(o.names) === JSON.stringify(this.names); }
  override get estimatedHeight(): number { return this.empty ? 50 : 28; }
  override ignoreEvent(): boolean { return true; }
  toDOM(view: EditorView): HTMLElement {
    const root = el("div", `cm-cf cm-cf-mid ${toneOf(this.names, "second")}`), head = el("div", "cm-cf-row");
    head.append(title(this.names.second, this.did));
    if (this.base !== null) {
      const acts = el("span", "cm-cf-acts"), was = el("pre", "cm-cf-was", this.base || "Nothing was here.");
      was.hidden = true;
      const b = button("How it was before", "How it was before both changed it", () => { was.hidden = !was.hidden; b.setAttribute("aria-expanded", String(!was.hidden)); view.requestMeasure(); });
      b.classList.add("ghost");
      b.setAttribute("aria-expanded", "false");
      acts.append(b);
      rowKeys(view, acts);
      head.append(acts);
      root.append(was);
    }
    root.append(head);
    if (this.empty) root.append(el("div", "cm-cf-none", "No lines on this side"));
    return root;
  }
}
class End extends WidgetType {
  constructor(readonly tone: string) { super(); }
  override eq(o: End): boolean { return o.tone === this.tone; }
  override get estimatedHeight(): number { return 8; }
  toDOM(): HTMLElement { const e = el("div", `cm-cf cm-cf-end ${this.tone}`); e.setAttribute("aria-hidden", "true"); return e; }
}
const END = { mine: new End("mine"), other: new End("other") };

type Tr = { changes: ChangeSet; startState: EditorState; state: EditorState };
/** Whether what was put in may have made a mark: typed one by one, joined by a deletion, or pasted. */
function mayMark({ changes, state: { doc } }: Tr): boolean {
  let yes = false;
  changes.iterChanges((_a, _b, from, to, inserted) => {
    if (yes) return;
    if (inserted.length >= MARK && /[<>|=]{7}/.test(inserted.sliceString(0, inserted.length, "\n"))) { yes = true; return; }
    for (const at of [from, to]) if (/^[<>|=]{7}/.test(doc.lineAt(at).text)) yes = true;
  });
  return yes;
}
const touched = (s: Shown, { changes, startState: { doc } }: Tr): boolean => {
  let yes = false;
  changes.iterChanges((from, to) => {
    if (yes) return;
    for (const o of s.list) if (to >= o.from && from <= o.to) for (const at of o.marks) if (at >= 0 && to >= at && from <= doc.lineAt(at).to) { yes = true; return; }
  });
  return yes;
};
/** The conflicts after an edit beside or inside them: only what was typed in is looked at again. */
function follow(s: Shown, tr: Tr): Shown {
  const { doc } = tr.state, at = (pos: number) => doc.lineAt(tr.changes.mapPos(pos, 1)).number;
  const list = s.list.map((o): One => {
    const [a, b, m, e] = o.marks, c: Conflict = { ...o.c, start: at(a), base: b < 0 ? null : at(b), mid: at(m), end: at(e) };
    if (!tr.changes.touchesRange(o.from, o.to)) return { ...o, c, from: doc.line(c.start).from, to: doc.line(c.end).to, marks: [doc.line(c.start).from, c.base === null ? -1 : doc.line(c.base).from, doc.line(c.mid).from, doc.line(c.end).from] };
    const sides = sidesOf(c, (n) => doc.line(n).text);
    return oneOf(doc, c, sides, sides.base ?? o.base);
  });
  return { known: s.known, list, stray: [], ...draw(doc, list, s.known) };
}

const field = StateField.define<Shown>({
  create: (s) => read(s.doc, PLAIN),
  update(value, tr) {
    let known = value.known, again = false;
    for (const e of tr.effects) if (e.is(know)) { known = e.value; again = true; }
    if (again) return read(tr.state.doc, known);
    if (!tr.docChanged) return value;
    if (value.stray.length || mayMark(tr) || touched(value, tr)) return read(tr.state.doc, known);
    return value.list.length ? follow(value, tr) : value;
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v.deco),
    EditorView.atomicRanges.of((view) => view.state.field(f, false)?.atoms ?? Decoration.none),
    gutterLineClass.from(f, (v) => v.gutter),
  ],
});
export const conflictsIn = (state: EditorState): Shown | undefined => state.field(field, false);

/** What is typed or deleted never joins or breaks a marked line, unless it takes a whole conflict with it. */
const hold = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || (!tr.isUserEvent("input") && !tr.isUserEvent("delete") && !tr.isUserEvent("move"))) return tr;
  const held = conflictsIn(tr.startState)?.held;
  if (!held?.length) return tr;
  let ok = true;
  tr.changes.iterChanges((from, to) => {
    for (const [a, b, all, end] of held) {
      if (from <= all && to >= end) continue;
      if (from === to ? from >= a && from <= b : from <= b && to >= a) { ok = false; return; }
    }
  });
  return ok ? tr : []; // the caret does not move either
});

const told = (s: Shown | undefined): Told => ({ left: s?.list.length ?? 0, same: s?.list.filter((o) => o.same).length ?? 0, stray: s?.stray[0] ?? null, labels: { first: s?.list[0]?.c.first ?? "", second: s?.list[0]?.c.second ?? "" } });
export const conflictsTold = (state: EditorState): Told => told(conflictsIn(state));

/** How wide the text shows, for the lines over the sides: a long line makes the text wider than that, and the buttons stay in sight. */
const width = ViewPlugin.define((view) => {
  const look = () => view.requestMeasure({
    key: "conflicts-width",
    read: () => { const gutters = view.scrollDOM.querySelector<HTMLElement>(".cm-gutters")?.offsetWidth ?? 0; return [gutters, view.scrollDOM.clientWidth - gutters]; },
    write: ([gutters = 0, wide = 0]) => { if (wide > 0) { view.dom.style.setProperty("--cf-left", `${gutters}px`); view.dom.style.setProperty("--cf-wide", `${wide}px`); } },
  });
  look();
  return { update: (u) => { if (u.geometryChanged) look(); }, destroy: () => { view.dom.style.removeProperty("--cf-left"); view.dom.style.removeProperty("--cf-wide"); } };
});

export const conflictsExtension = (calls: ConflictCalls): Extension => [
  conflictCalls.of(calls), field, hold, width,
  EditorView.updateListener.of((u) => { const now = conflictsIn(u.state); if (now !== conflictsIn(u.startState)) u.view.state.facet(conflictCalls)?.onTold(told(now), u.transactions.some((tr) => tr.docChanged && tr.annotation(Transaction.addToHistory) !== false)); }),
];
export function tellConflicts(view: EditorView, known: Known): void { if (conflictsIn(view.state)) view.dispatch({ effects: know.of(known) }); }

// ------------------------------------------------------------------ the presses

const indexAt = (view: EditorView, pos: number): number => conflictsIn(view.state)?.list.findIndex((o) => pos >= o.from && pos <= o.to) ?? -1;

/** The change that puts `lines` in place of a conflict: with nothing left, its line goes too. */
function change(doc: Text, o: One, lines: readonly string[]): { from: number; to: number; insert: string } {
  if (lines.length) return { from: o.from, to: o.to, insert: lines.join("\n") };
  return o.to < doc.length ? { from: o.from, to: o.to + 1, insert: "" } : { from: Math.max(0, o.from - 1), to: o.to, insert: "" };
}

/** Keep one side, or both: one Undo of its own. */
export function choose(view: EditorView, index: number, choice: Choice, keys = false): void {
  const o = conflictsIn(view.state)?.list[index];
  if (!o || o.c.unsure || view.state.readOnly) return;
  const c = change(view.state.doc, o, kept(o.sides, choice));
  view.dispatch({ changes: c, selection: { anchor: c.from }, annotations: isolateHistory.of("full"), userEvent: "settle", filter: false });
  view.state.facet(conflictCalls)?.onChosen(keys);
  const left = conflictsIn(view.state)?.list.length ?? 0;
  if (keys && left) goToConflict(view, Math.min(index, left - 1)); else if (keys) view.focus();
}

/** Every conflict that is the same on both sides, in one step. Where only spaces differ, the person's own are kept. */
export function chooseSame(view: EditorView): number {
  const s = conflictsIn(view.state), list = s?.list.filter((o) => o.same) ?? [];
  if (!s || !list.length || view.state.readOnly) return 0;
  view.dispatch({
    changes: list.map((o) => change(view.state.doc, o, kept(o.sides, s.known.names({ first: o.c.first, second: o.c.second }).second.who === "Yours" ? "second" : "first"))),
    annotations: isolateHistory.of("full"), userEvent: "settle", filter: false,
  });
  view.state.facet(conflictCalls)?.onChosen(false);
  return list.length;
}

/** To a conflict by its place in the text, with the keyboard on its first button; with the marks shown, to its line. */
export function goToConflict(view: EditorView, index: number): boolean {
  const s = conflictsIn(view.state), o = s?.list[index];
  if (!s || !o) return false;
  view.dispatch({ selection: { anchor: Math.min(o.to, view.state.doc.line(Math.min(view.state.doc.lines, o.c.start + 1)).from) }, effects: EditorView.scrollIntoView(o.from, { y: "start", yMargin: 60 }) });
  view.focus();
  if (s.known.raw) return true;
  // The place is drawn with the next measure.
  const seek = (tries: number) => {
    const at = [...view.contentDOM.querySelectorAll<HTMLElement>(".cm-cf-top")].find((x) => indexAt(view, view.posAtDOM(x)) === index), b = at?.querySelector<HTMLElement>("button:not([hidden])");
    if (b) b.focus({ preventScroll: true }); else if (tries) requestAnimationFrame(() => seek(tries - 1));
  };
  requestAnimationFrame(() => seek(5));
  return true;
}
/** The next one after the caret, or the one before; round at the ends. */
export function stepConflict(view: EditorView, dir: 1 | -1): boolean {
  const list = conflictsIn(view.state)?.list ?? [], head = view.state.selection.main.head;
  if (!list.length) return false;
  const inside = list.findIndex((o) => head >= o.from && head <= o.to);
  const to = inside >= 0 && list.length === 1 ? 0 : inside >= 0 ? inside + dir : dir > 0 ? list.findIndex((o) => o.from > head) : list.filter((o) => o.to < head).length - 1;
  return goToConflict(view, to < 0 ? (dir > 0 ? 0 : list.length - 1) : to >= list.length ? 0 : to);
}
/** To a line that only looks like a mark. */
export function goToLine(view: EditorView, line: number): void {
  if (line < 1 || line > view.state.doc.lines) return;
  view.dispatch({ selection: { anchor: view.state.doc.line(line).from }, effects: EditorView.scrollIntoView(view.state.doc.line(line).from, { y: "center" }) });
  view.focus();
}
