// What can be run from the text, the CodeMirror half: a quiet "Run" at the end of each line that names a script or a test, seen only on
// the line under the pointer or the caret (styles in scripts.css). It is for the pointer; from the keyboard the same is in More. Loaded
// with the first file that can hold one, and in no buffer's setup before that.
import { Compartment, type EditorState, type Extension, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import "./scripts.css";

/** One thing a line can run. */
export interface RunLine {
  /** From 1. */
  line: number;
  /** The last line it covers: with the caret in there, More offers it. */
  end?: number;
  what: "script" | "test" | "group" | "file";
  name: string;
  /** The groups around a test. */
  path?: readonly string[];
  /** The exact line for the shell, and the folder it is for, inside the workspace folder. */
  command: string;
  folder: string;
  /** What has to be typed after the command before it can run ("target version"). */
  needs?: string;
}
export interface MarkOptions {
  /** What the text can run now. */
  read(text: string): readonly RunLine[];
  /** A press runs it and shows what failed (Run and fix); else it is put at Terminal's prompt. */
  runs: boolean;
  onRun(what: RunLine): void;
}

/** Quiet time after an edit before the marks are worked out again; until then they move with their lines. */
const QUIET_MS = 300;
const slot = new Compartment();
const again = StateEffect.define<null>();

/** The first thing each line names. */
export function runsByLine(state: EditorState, o: MarkOptions): Map<number, RunLine> {
  const out = new Map<number, RunLine>();
  for (const r of o.read(state.doc.toString())) if (!out.has(r.line) && r.line <= state.doc.lines) out.set(r.line, r);
  return out;
}

const WHAT = { test: "this test", group: "the tests in this group", file: "the tests in this file" };
export function markTitle(r: RunLine, runs: boolean): string {
  if (r.needs) return `Puts “${r.command}” at the prompt of a new terminal in this folder. Add ${r.needs} there, then press Enter to run it.`;
  if (r.what === "script") return runs ? `Runs “${r.command}” in Terminal and marks what failed here.` : `Puts “${r.command}” at the prompt of a new terminal in this folder. Press Enter there to run it.`;
  return `${runs ? `Runs ${WHAT[r.what]} in Terminal and marks what failed here.` : `Puts the command for ${WHAT[r.what]} at the prompt of a new terminal. Press Enter there to run it.`}\n${r.command}`;
}

class RunMark extends WidgetType {
  private readonly title: string;
  constructor(readonly what: RunLine, readonly o: MarkOptions) { super(); this.title = markTitle(what, o.runs); }
  override eq(other: RunMark): boolean { return other.title === this.title && other.what.folder === this.what.folder && other.what.name === this.what.name && other.o === this.o; }
  override toDOM(): HTMLElement {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "cm-run";
    if (this.what.what !== "file" && !this.what.needs) el.dataset.one = ""; // Run and fix has a mark of its own for these (scripts.css)
    // Part of the text's own line to a screen reader, on every line that has one: it reads the code, and More has the same thing.
    el.tabIndex = -1;
    el.setAttribute("aria-hidden", "true");
    el.title = this.title;
    el.innerHTML = '<svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 3.5v17a1 1 0 0 0 1.5.9l14-8.5a1 1 0 0 0 0-1.8l-14-8.5A1 1 0 0 0 6 3.5Z"/></svg>';
    el.append(this.what.what === "file" ? "Run file" : "Run");
    el.addEventListener("mousedown", (e) => e.preventDefault()); // the caret and the selection stay where they are
    el.addEventListener("click", (e) => { e.preventDefault(); this.o.onRun(this.what); });
    return el;
  }
  override ignoreEvent(): boolean { return true; }
}

function extension(o: MarkOptions): Extension {
  const marks = (state: EditorState): DecorationSet =>
    Decoration.set([...runsByLine(state, o)].map(([line, r]) => Decoration.widget({ widget: new RunMark(r, o), side: 1 }).range(state.doc.line(line).to)), true);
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

/** Mark what the file in `view` can run, or (null) take the marks out again. */
export function markScripts(view: EditorView, o: MarkOptions | null): void {
  const there = slot.get(view.state) !== undefined;
  if (!o && !there) return;
  const next = o ? extension(o) : [];
  view.dispatch({ effects: there ? slot.reconfigure(next) : StateEffect.appendConfig.of(slot.of(next)) });
}

/** What the caret is on: what its line names, else the test it is in, else the whole file of tests. */
export function runAtCaret(view: EditorView, o: MarkOptions): RunLine | undefined {
  const all = runsByLine(view.state, o), at = view.state.doc.lineAt(view.state.selection.main.head).number, on = all.get(at);
  if (on && on.what !== "file") return on;
  let near: RunLine | undefined;
  for (const r of all.values()) if (r.end !== undefined && r.line <= at && at <= r.end && r.what !== "file" && (!near || r.line > near.line)) near = r;
  return near ?? [...all.values()].find((r) => r.what === "file");
}
