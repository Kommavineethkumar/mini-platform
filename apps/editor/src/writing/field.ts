// The writing tools of a Markdown file, the CodeMirror half: what Enter, Tab and the formatting keys do, links by name,
// pictures, the cell the caret is in, and what the bar above the text shows. Its own chunk, fetched with the first Markdown file.
import { startCompletion } from "@codemirror/autocomplete";
import { EditorState, type Extension, Prec, RangeSetBuilder, type StateCommand } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap, type PluginValue, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { buildContents, insertBlock, insertTable, listDelete, lookAt, makeKind, onDown, onEnter, onShiftTab, onTab, onUp, tableHere, tableStep, tickHere, toggleCode } from "./commands";
import { contentsState } from "./contents";
import { type WritingHost, writingHost } from "./host";
import { linkFile, linkSource, pasteAddress } from "./links";
import { addPictures, pictures } from "./pictures";
import { cellSpan } from "./table";

export { addPictures, buildContents, insertBlock, insertTable, linkFile, makeKind, startCompletion, tableStep, tickHere, toggleCode };

/** Tells the bar what the caret is in, once an update; whether the contents are out of date, once typing rests. */
class Looks implements PluginValue {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private contents: ReturnType<typeof contentsState>;
  constructor(private view: EditorView) { this.contents = contentsState(view.state.doc); this.tell(); }
  update(u: ViewUpdate) {
    if (!u.docChanged && !u.selectionSet) return;
    this.tell();
    if (!u.docChanged) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { const now = contentsState(this.view.state.doc); if (now !== this.contents) { this.contents = now; this.tell(); } }, 350);
  }
  destroy() { clearTimeout(this.timer); }
  private tell() { this.view.state.facet(writingHost)?.look({ ...lookAt(this.view.state), contents: this.contents }); }
}

const CELL = Decoration.mark({ class: "cm-md-cell" }), LINE = Decoration.line({ class: "cm-md-table" }), HEAD = Decoration.line({ class: "cm-md-table cm-md-table-head" });
/** The table the caret is in stands out a little, and the cell a little more. */
class Cells implements PluginValue {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = this.draw(view); }
  update(u: ViewUpdate) { if (u.docChanged || u.selectionSet || u.viewportChanged) this.decorations = this.draw(u.view); }
  private draw({ state, viewport }: EditorView): DecorationSet {
    const here = tableHere(state), out = new RangeSetBuilder<Decoration>(), { doc } = state;
    if (!here) return Decoration.none;
    const at = doc.lineAt(state.selection.main.head), first = Math.max(here.from, doc.lineAt(viewport.from).number), last = Math.min(here.to, doc.lineAt(viewport.to).number);
    for (let n = first; n <= last; n++) {
      const l = doc.line(n);
      out.add(l.from, l.from, n === here.from ? HEAD : LINE);
      if (n !== at.number || here.rule) continue;
      const span = cellSpan(l.text, here.col), from = Math.max(0, span.from - (l.text[span.from - 1] === " " ? 1 : 0)), to = Math.min(l.length, span.to + (l.text[span.to] === " " ? 1 : 0));
      if (to > from) out.add(l.from + from, l.from + to, CELL);
    }
    return out.finish();
  }
}

/** The keys, by the names keys/list.ts lists them under. */
const kinds: [string, StateCommand][] = [
  ["Shift-Alt-0", makeKind("text")], ["Shift-Alt-1", makeKind("h1")], ["Shift-Alt-2", makeKind("h2")], ["Shift-Alt-3", makeKind("h3")], ["Shift-Alt-4", makeKind("h4")],
  ["Shift-Alt-7", makeKind("number")], ["Shift-Alt-8", makeKind("bullet")], ["Shift-Alt-9", makeKind("task")],
  ["Shift-Alt-q", makeKind("quote")], ["Shift-Alt-k", toggleCode], ["Shift-Alt-x", tickHere],
];

export const writing = (host: WritingHost): Extension => [
  writingHost.of(host),
  EditorState.languageData.of(() => [{ autocomplete: linkSource }]),
  Prec.highest(keymap.of([
    { key: "Enter", run: onEnter },
    { key: "Tab", run: onTab, shift: onShiftTab },
    { key: "Alt-ArrowUp", run: onUp },
    { key: "Alt-ArrowDown", run: onDown },
    { key: "Mod-Shift-k", run: listDelete },
    ...kinds.map(([key, run]) => ({ key, run: (v: EditorView) => { run(v); return true; }, preventDefault: true })),
    { key: "Shift-Alt-l", run: linkFile, preventDefault: true },
    { key: "Alt-F10", run: () => host.toBar(), preventDefault: true },
  ])),
  Prec.high(EditorView.domEventHandlers({
    paste(e, view) {
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!text || !pasteAddress(text)(view)) return false;
      e.preventDefault();
      return true;
    },
  })),
  Prec.high(pictures),
  ViewPlugin.fromClass(Looks),
  ViewPlugin.fromClass(Cells, { decorations: (p) => p.decorations }),
];
