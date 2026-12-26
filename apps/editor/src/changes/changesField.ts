// See what you changed (Labs, `labsChanges`), the CodeMirror half: marks in the margin for the parts of the file in front that
// differ from its starting text (model.ts). The marks move with their lines at once as the person types and are worked out
// again a moment later, never more often than their own cost allows. Nothing is in a buffer's setup while the lab is off
// (`changesSlot` is empty). Part of the lazy editor chunk (editorCore.ts).
import { isolateHistory } from "@codemirror/commands";
import { Compartment, type EditorState, type Extension, Facet, StateEffect, StateField, type Text } from "@codemirror/state";
import { type BlockInfo, EditorView, GutterMarker, gutter, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { type Change, type ChangeKind, changesBetween } from "./model";

/** A change and where it stands in the text now: its lines, or for removed lines the end of the line they stood after. */
export interface Placed { change: Change; from: number; to: number }
interface Marks { list: readonly Placed[]; start: Text | null; doc: Text }
export interface ChangesCallbacks {
  /** A mark was pressed: the change it stands for, and the drawn line it is on. */
  onPress(view: EditorView, placed: Placed, line: BlockInfo): void;
  onCount(count: number): void;
}

const FOLLOW_MS = 120;
/** How long the last comparison took, so a very long file is compared less often. */
let cost = 0;

export const changesSlot = new Compartment();
const startOf = Facet.define<Text, Text | null>({ combine: (v) => v[0] ?? null });
const again = StateEffect.define<null>();

function work(start: Text | null, doc: Text): Marks {
  if (!start || start.eq(doc)) return { list: [], start, doc };
  const t = performance.now();
  const list = changesBetween(start.toJSON(), doc.toJSON()).map((change): Placed => {
    if (change.kind === "removed") { const at = change.now > 1 ? doc.line(change.now - 1).to : 0; return { change, from: at, to: at }; }
    return { change, from: doc.line(change.now).from, to: doc.line(change.nowTo).to };
  });
  cost = performance.now() - t;
  return { list, start, doc };
}

const marks = StateField.define<Marks>({
  create: (state) => work(state.facet(startOf), state.doc),
  update(value, tr) {
    const start = tr.state.facet(startOf);
    if (start !== value.start || tr.effects.some((e) => e.is(again))) return work(start, tr.state.doc);
    if (!tr.docChanged || !value.list.length) return value;
    return { ...value, list: value.list.map((p) => {
      const from = tr.changes.mapPos(p.from, -1);
      return { ...p, from, to: p.change.kind === "removed" ? from : tr.changes.mapPos(p.to, 1) };
    }) };
  },
});

const follow = ViewPlugin.fromClass(class {
  timer: ReturnType<typeof setTimeout> | undefined;
  constructor(readonly view: EditorView) { this.look(view.state); }
  update(u: ViewUpdate) { if (u.docChanged) this.look(u.state); }
  look(state: EditorState) {
    if (state.field(marks).doc === state.doc) return;
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      // Half-composed text is left alone; the marks catch up with the next look.
      if (this.view.composing) { this.look(this.view.state); return; }
      if (this.view.state.field(marks).doc !== this.view.state.doc) this.view.dispatch({ effects: again.of(null) });
    }, Math.max(FOLLOW_MS, cost * 4));
  }
  destroy() { clearTimeout(this.timer); }
});

const TITLES: Record<ChangeKind, string> = {
  added: "Added. Press to see what you can do.",
  changed: "Changed. Press to see what it said before.",
  removed: "Lines removed here. Press to see them.",
};
class Mark extends GutterMarker {
  constructor(readonly kind: ChangeKind, readonly top: boolean) { super(); }
  override eq(other: Mark): boolean { return other.kind === this.kind && other.top === this.top; }
  override toDOM(): Node {
    const el = document.createElement("div");
    el.className = `cm-change cm-change-${this.kind}${this.top ? " cm-change-top" : ""}`;
    el.title = TITLES[this.kind];
    return el;
  }
}
const MARKS = { added: new Mark("added", false), changed: new Mark("changed", false), removed: new Mark("removed", false), top: new Mark("removed", true) };

/** The change a drawn line shows: the first of those it holds (a folded line can hold several). */
function on(state: EditorState, line: BlockInfo): Placed | undefined {
  const { list } = state.field(marks);
  let lo = 0, hi = list.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if ((list[mid]?.to ?? 0) < line.from) lo = mid + 1; else hi = mid; }
  const p = list[lo];
  return p && p.from <= line.to ? p : undefined;
}

const margin = (cb: ChangesCallbacks): Extension => gutter({
  class: "cm-changes",
  lineMarker: (view, line) => { const p = on(view.state, line); return p ? (p.change.kind === "removed" && p.change.now === 1 ? MARKS.top : MARKS[p.change.kind]) : null; },
  lineMarkerChange: (u) => u.startState.field(marks) !== u.state.field(marks),
  domEventHandlers: {
    click: (view, line) => { const p = on(view.state, line); if (!p) return false; cb.onPress(view, p, line); return true; },
  },
});

/** Mark what differs from `start` in `view`, or (null) take all of it out again. */
export function markChangesFrom(view: EditorView, start: Text | null, cb: ChangesCallbacks): void {
  const now = view.state.field(marks, false);
  if (start ? now?.start !== start : now) {
    view.dispatch({ effects: changesSlot.reconfigure(start ? [
      startOf.of(start), marks, follow, margin(cb),
      EditorView.updateListener.of((u) => { const n = u.state.field(marks, false)?.list.length ?? 0; if (n !== (u.startState.field(marks, false)?.list.length ?? 0)) cb.onCount(n); }),
    ] : []) });
  }
  cb.onCount(view.state.field(marks, false)?.list.length ?? 0);
}

/** The changes as of this instant, compared again first when the text moved on. */
export function changesNow(view: EditorView): readonly Placed[] {
  const m = view.state.field(marks, false);
  if (m && m.doc !== view.state.doc) view.dispatch({ effects: again.of(null) });
  return view.state.field(marks, false)?.list ?? [];
}

/** The changes as they are drawn, asked of nobody again; null while nothing is compared (./wayfinding draws them beside the scrollbar). */
export const changesShown = (state: EditorState): readonly Placed[] | null => { const m = state.field(marks, false); return m?.start ? m.list : null; };

/** The lines `change` replaced, as they were at the start. */
export function linesBefore(view: EditorView, change: Change): string[] {
  const start = view.state.field(marks, false)?.start, out: string[] = [];
  if (start) for (let n = change.was; n <= change.wasTo && n <= start.lines; n++) out.push(start.line(n).text);
  return out;
}

/**
 * Put `change` back to how it was, as one Undo step of its own. False, with nothing touched, when that part is no longer as
 * it was shown.
 */
export function putChangeBack(view: EditorView, change: Change): boolean {
  const same = (c: Change) => c.kind === change.kind && c.was === change.was && c.wasTo === change.wasTo && c.now === change.now && c.nowTo === change.nowTo;
  if (!changesNow(view).some((p) => same(p.change))) return false;
  const doc = view.state.doc, before = linesBefore(view, change), text = before.join("\n");
  let from: number, to: number, insert = text;
  if (change.kind === "removed") {
    from = to = change.now > 1 ? doc.line(change.now - 1).to : 0;
    insert = change.now > 1 ? `\n${text}` : `${text}\n`;
  } else {
    from = doc.line(change.now).from; to = doc.line(change.nowTo).to;
    // Added lines go with the line break that came with them.
    if (change.kind === "added") { if (to < doc.length) to++; else if (from > 0) from--; }
  }
  const caret = change.kind === "removed" && change.now > 1 ? from + 1 : Math.min(from, doc.length - (to - from) + insert.length);
  view.dispatch({
    changes: { from, to, insert }, selection: { anchor: caret }, scrollIntoView: true,
    annotations: isolateHistory.of("full"), userEvent: "input.putback", effects: again.of(null),
  });
  return true;
}
