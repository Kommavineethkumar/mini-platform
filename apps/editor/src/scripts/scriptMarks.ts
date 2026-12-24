// A project's scripts in its own files, the CodeMirror half: a quiet "Run" at the end of each line that names one, seen only on the
// line under the pointer or the caret (styles in scripts.css). It is for the pointer; from the keyboard the same is in More. Loaded with
// the first file that can hold scripts, and in no buffer's setup before that.
import { Compartment, type EditorState, type Extension, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { scriptsIn, type NodeManager, type ProjectScript, type Quote } from "@mini/kit/src/projectScripts";
import "./scripts.css";

export interface MarkOptions {
  /** The file's name, which says how it is read. */
  file: string;
  manager?: NodeManager;
  quote?: Quote;
  onRun(script: ProjectScript): void;
}

/** Quiet time after an edit before the marks are worked out again; until then they move with their lines. */
const QUIET_MS = 300;
const slot = new Compartment();
const again = StateEffect.define<null>();

/** The first script each line names. */
export function scriptsByLine(state: EditorState, o: MarkOptions): Map<number, ProjectScript> {
  const out = new Map<number, ProjectScript>();
  for (const s of scriptsIn(o.file, state.doc.toString(), undefined, { manager: o.manager, quote: o.quote })) if (!out.has(s.line) && s.line <= state.doc.lines) out.set(s.line, s);
  return out;
}

export const markTitle = (s: ProjectScript): string =>
  `Puts “${s.command}” at the prompt of a new terminal in this folder. ${s.needs ? `Add ${s.needs} there, then press Enter to run it.` : "Press Enter there to run it."}`;

class RunMark extends WidgetType {
  constructor(readonly script: ProjectScript, readonly onRun: (s: ProjectScript) => void) { super(); }
  override eq(other: RunMark): boolean { return other.script.command === this.script.command && other.script.needs === this.script.needs && other.onRun === this.onRun; }
  override toDOM(): HTMLElement {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "cm-run";
    // Part of the text's own line to a screen reader, on every line that has one: it reads the code, and More has the same thing.
    el.tabIndex = -1;
    el.setAttribute("aria-hidden", "true");
    el.title = markTitle(this.script);
    el.innerHTML = '<svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 3.5v17a1 1 0 0 0 1.5.9l14-8.5a1 1 0 0 0 0-1.8l-14-8.5A1 1 0 0 0 6 3.5Z"/></svg>Run';
    el.addEventListener("mousedown", (e) => e.preventDefault()); // the caret and the selection stay where they are
    el.addEventListener("click", (e) => { e.preventDefault(); this.onRun(this.script); });
    return el;
  }
  override ignoreEvent(): boolean { return true; }
}

function extension(o: MarkOptions): Extension {
  const onRun = (s: ProjectScript) => o.onRun(s);
  const marks = (state: EditorState): DecorationSet =>
    Decoration.set([...scriptsByLine(state, o)].map(([line, s]) => Decoration.widget({ widget: new RunMark(s, onRun), side: 1 }).range(state.doc.line(line).to)), true);
  const field = StateField.define<DecorationSet>({
    create: marks,
    update: (value, tr) => (tr.effects.some((e) => e.is(again)) ? marks(tr.state) : tr.docChanged ? value.map(tr.changes) : value),
    provide: (f) => EditorView.decorations.from(f),
  });
  const follow = ViewPlugin.fromClass(class {
    timer: ReturnType<typeof setTimeout> | undefined;
    constructor(readonly view: EditorView) {}
    update(u: ViewUpdate) { if (u.docChanged) this.soon(); }
    soon() {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => { if (this.view.composing) this.soon(); else this.view.dispatch({ effects: again.of(null) }); }, QUIET_MS);
    }
    destroy() { clearTimeout(this.timer); }
  });
  return [field, follow];
}

/** Mark the scripts of the file in `view`, or (null) take the marks out again. */
export function markScripts(view: EditorView, o: MarkOptions | null): void {
  const there = slot.get(view.state) !== undefined;
  if (!o && !there) return;
  const next = o ? extension(o) : [];
  view.dispatch({ effects: there ? slot.reconfigure(next) : StateEffect.appendConfig.of(slot.of(next)) });
}

/** The script the caret's line names. */
export const scriptAtCaret = (view: EditorView, o: MarkOptions): ProjectScript | undefined =>
  scriptsByLine(view.state, o).get(view.state.doc.lineAt(view.state.selection.main.head).number);
