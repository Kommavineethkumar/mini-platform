// The place a row of a list means, in its file: read only, in the colours of its language, with the name marked.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { type EditorCore, loadEditorCore } from "../editorCoreLazy";
import { loadLang } from "../lang";
import { basename, langOf, wrapsLines } from "../paths";
import { wrapLinesOn } from "../settings";
import { posOf } from "./model";

export interface Shown { path: string; line: number; col: number; length: number }
/** Held arrow keys go through many rows: only one that is rested on is shown. */
const REST_MS = 70;

export function Preview({ at, read }: { at: Shown | null; read(path: string): Promise<string | null> }) {
  const host = useRef<HTMLDivElement>(null), view = useRef<EditorView | null>(null), path = useRef<string | null>(null);
  const [gone, setGone] = useState(false);
  const key = at ? `${at.path}:${at.line}:${at.col}` : "", latest = useRef(key); latest.current = key;
  const mark = (core: EditorCore, v: EditorView, s: Shown) => {
    const from = posOf(v.state.doc.toString(), s.line, s.col), to = Math.min(v.state.doc.length, from + s.length);
    v.dispatch({ selection: { anchor: from, head: to }, effects: core.EditorView.scrollIntoView(core.EditorSelection.range(from, to), { y: "center", x: "nearest", xMargin: 32 }) });
  };
  useEffect(() => {
    if (!at) return;
    const timer = setTimeout(async () => {
      const core = await loadEditorCore().catch(() => null), el = host.current, here = () => latest.current === key && host.current === el;
      if (!core || !el || !here()) return;
      if (view.current && path.current === at.path) { mark(core, view.current, at); return; }
      const text = await read(at.path);
      if (!here()) return;
      setGone(text === null);
      if (text === null) return;
      const name = basename(at.path), state = core.EditorState.create({ doc: text, extensions: core.readExtensions(`${name}, read only`, { wrap: wrapLinesOn() || wrapsLines(at.path) }) });
      if (view.current) view.current.setState(state); else view.current = new core.EditorView({ parent: el, state });
      path.current = at.path;
      const v = view.current;
      v.contentDOM.tabIndex = -1; // the list keeps the keyboard
      mark(core, v, at);
      void loadLang(langOf(name)).then((lang) => { if (lang && view.current === v && path.current === at.path) v.dispatch({ effects: core.langCompartment.reconfigure(lang) }); });
    }, view.current ? REST_MS : 0);
    return () => clearTimeout(timer);
  }, [key]);
  useEffect(() => mini.on("settings", (next) => { const v = view.current, p = path.current; if (v && p) void loadEditorCore().then((core) => v.dispatch({ effects: core.wrapCompartment.reconfigure(core.wrapExtension(wrapLinesOn(next) || wrapsLines(p))) })); }), []);
  useLayoutEffect(() => () => { view.current?.destroy(); view.current = null; }, []);
  return <div class="names-look" aria-hidden="true">
    <div ref={host} class="names-text" hidden={gone} />
    {gone && <p class="names-gone">This file can’t be read now.</p>}
  </div>;
}
