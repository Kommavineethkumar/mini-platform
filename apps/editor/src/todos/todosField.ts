// To-dos in your code (Labs, `labsCodeTodos`), the CodeMirror half: a soft tint on the word that marks one, and at the end of its line
// "Make a task" (on the caret's line only) or where its task stands. The marks move with their lines while the person types; desk.ts
// looks again a moment later. In no buffer's setup while the lab is off.
import { syntaxTree } from "@codemirror/language";
import { Compartment, type EditorState, type Extension, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";

/** A to-do of the text in front. `task`: the one that holds it, with where it stands in words. */
export interface Shown { from: number; to: number; words: string; /** Where a new task goes, in words. */ where: string; task?: { id: string; title: string; hue: number; stands: string; done: boolean; fresh: boolean } }
export interface TodosCallbacks { onMake(view: EditorView, from: number): void; onCard(view: EditorView, task: string, at: DOMRect): void; onChange(): void }

const slot = new Compartment();
let calls: TodosCallbacks | null = null;
const put = StateEffect.define<readonly Shown[]>();
const TINT = Decoration.mark({ class: "cm-todo" });

class End extends WidgetType {
  constructor(readonly s: Shown) { super(); }
  override eq(o: End): boolean { return JSON.stringify({ ...o.s, from: 0, to: 0 }) === JSON.stringify({ ...this.s, from: 0, to: 0 }); }
  override toDOM(view: EditorView): HTMLElement {
    const el = document.createElement("button"), { task, where } = this.s;
    el.type = "button";
    // From the keyboard the same is in More, for the caret's line (as "Run", ../scripts/scriptMarks.ts).
    el.tabIndex = -1;
    if (task) {
      el.className = `cm-todo-task${task.fresh ? " fresh" : ""}`;
      el.title = `“${task.title}”\nPress to see the task.`;
      el.setAttribute("aria-label", `On your board: ${task.title}. ${task.stands}`);
      const dot = document.createElement("span");
      dot.className = "tk-dot"; dot.dataset.peerHue = String(task.hue);
      el.append(dot, task.stands);
    } else {
      el.className = "cm-todo-make";
      el.title = `Makes a task of this comment.\n${where}`;
      el.setAttribute("aria-label", `Make a task: ${this.s.words}`);
      el.append("Make a task");
    }
    el.addEventListener("mousedown", (e) => e.preventDefault()); // the caret and the selection stay where they are
    el.addEventListener("click", (e) => {
      e.preventDefault();
      if (task) { calls?.onCard(view, task.id, el.getBoundingClientRect()); return; }
      const at = view.state.doc.lineAt(view.posAtDOM(el)), s = view.state.field(field, false)?.list.find((x) => x.from >= at.from && x.from <= at.to);
      if (s) calls?.onMake(view, s.from);
    });
    return el;
  }
  override ignoreEvent(): boolean { return true; }
}

interface Now { list: readonly Shown[]; marks: DecorationSet }
const drawn = (state: EditorState, list: readonly Shown[]): Now => {
  const ends = new Set<number>();
  return { list, marks: Decoration.set(list.flatMap((s) => {
    const { to } = state.doc.lineAt(s.from), first = !ends.has(to);
    ends.add(to);
    return [TINT.range(s.from, s.to), ...(first ? [Decoration.widget({ widget: new End(s), side: 1 }).range(to)] : [])];
  }), true) };
};
const field = StateField.define<Now>({
  create: () => ({ list: [], marks: Decoration.none }),
  update(value, tr) {
    for (const e of tr.effects) if (e.is(put)) return drawn(tr.state, e.value);
    if (!tr.docChanged || !value.list.length) return value;
    const list = value.list.map((s) => ({ ...s, from: tr.changes.mapPos(s.from, 1), to: tr.changes.mapPos(s.to, -1) })).filter((s) => s.from < s.to);
    return drawn(tr.state, list);
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.marks),
});
const all: Extension = [field, EditorView.updateListener.of((u) => { if (u.docChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) calls?.onChange(); })];

/** Show these in `view`, or (null) take all of it out again. */
export function showTodos(view: EditorView, list: readonly Shown[] | null, cb: TodosCallbacks | null): void {
  calls = list ? cb : null;
  const has = view.state.field(field, false);
  if (!list) { if (has) view.dispatch({ effects: slot.reconfigure([]) }); return; }
  if (!has) view.dispatch({ effects: slot.get(view.state) === undefined ? StateEffect.appendConfig.of(slot.of(all)) : slot.reconfigure(all) });
  if (JSON.stringify(view.state.field(field).list) !== JSON.stringify(list)) view.dispatch({ effects: put.of(list) });
}
export const todosNow = (state: EditorState): readonly Shown[] => state.field(field, false)?.list ?? [];
