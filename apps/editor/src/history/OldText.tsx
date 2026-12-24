// See how a file got here (Labs, `labsHistory`): a file as it was, in the Editor's own colours. It takes no edits; it scrolls,
// finds, selects and copies as the text does.
import { useLayoutEffect, useRef } from "preact/hooks";
import type { EditorView } from "@codemirror/view";
import { loadEditorCore } from "../editorCoreLazy";
import { loadLang } from "../lang";
import { basename, langOf, wrapsLines } from "../paths";
import { wrapLinesOn } from "../settings";

/** `line`: the one to begin at, from 1. */
export function OldText({ path, text, line }: { path: string; text: string; line: number }) {
  const host = useRef<HTMLDivElement>(null), at = useRef(line);
  at.current = line;
  useLayoutEffect(() => {
    let gone = false, view: EditorView | undefined;
    void loadEditorCore().then((core) => {
      const el = host.current, name = basename(path);
      if (gone || !el) return;
      const lang = langOf(name, text.slice(0, 200).split("\n")[0] ?? ""), wrap = wrapLinesOn() || wrapsLines(path);
      const v = new core.EditorView({ parent: el, state: core.EditorState.create({ doc: text, extensions: core.readExtensions(`${name} as it was, read only`, { wrap, indent: core.indentExtension({ indent: core.detectIndent(text, lang) ?? core.defaultIndent(lang), lang }) }) }) });
      view = v;
      const from = v.state.doc.line(Math.max(1, Math.min(v.state.doc.lines, at.current))).from;
      v.dispatch({ selection: { anchor: from }, effects: core.EditorView.scrollIntoView(from, { y: "center" }) });
      void loadLang(lang).then((colours) => { if (colours && view === v && !gone) v.dispatch({ effects: core.langCompartment.reconfigure(colours) }); }, () => {});
    }, () => {});
    return () => { gone = true; view?.destroy(); view = undefined; };
  }, [path, text]);
  return <div ref={host} class="hi-text" />;
}
