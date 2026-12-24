// A text file too large to edit here, to read: its own view of the text with find and go to line, and nothing that listens to
// edits, keeps drafts or counts changes. It is read in pieces as the host hands them out, once, when its tab is in front.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { Button, Empty, IconButton, Spinner } from "@mini/kit";
import { loadEditorCore } from "../editorCoreLazy";
import { explain, fsx } from "../files";
import { loadLang } from "../lang";
import { langOf, looksBinary, toHostPath, wrapsLines } from "../paths";
import { wrapLinesOn } from "../settings";
import { largeNote, longestLine, MAX_COLOURED_LINE, MAX_READ_BYTES, readInParts, tooLargeNote } from "./large";
import "./show.css";

type State = { kind: "reading" } | { kind: "shown" } | { kind: "failed"; title: string; sub: string; again: boolean };

export function LargeFile({ path, name, size, action }: { path: string; name: string; size: number; action: ComponentChildren }) {
  const host = useRef<HTMLDivElement>(null), [state, setState] = useState<State>({ kind: "reading" }), [turn, setTurn] = useState(0);
  useEffect(() => {
    let gone = false, view: EditorView | undefined, off = () => {};
    setState({ kind: "reading" });
    void (async () => {
      // Read again: it may have grown, or shrunk, since it was opened.
      const now = turn ? (await fsx.stat(path)).size : size;
      if (now > MAX_READ_BYTES) { if (!gone) setState({ kind: "failed", title: name, sub: tooLargeNote(now), again: true }); return; }
      const text = await readInParts(now, async (start, end) => {
        const r = await mini.fs.fetchBlobRange(toHostPath(path), { start, end });
        if (!r.ok) throw new Error(r.status === 404 ? "It is no longer in this folder." : "Mini could not read it.");
        return r.arrayBuffer();
      }, () => gone);
      if (gone || text === null) return;
      if (looksBinary(text)) { setState({ kind: "failed", title: name, sub: "This looks like a binary file, so it is not shown.", again: false }); return; }
      const core = await loadEditorCore(), el = host.current;
      if (gone || !el) return;
      const lang = langOf(name, text.slice(0, 200)), wrap = longestLine(text) > MAX_COLOURED_LINE;
      const v = new core.EditorView({ parent: el, state: core.EditorState.create({ doc: text, extensions: core.readExtensions(`${name}, read only`, { wrap: wrap || wrapLinesOn() || wrapsLines(path) }) }) });
      view = v;
      off = mini.on("settings", (next) => v.dispatch({ effects: core.wrapCompartment.reconfigure(core.wrapExtension(wrap || wrapLinesOn(next) || wrapsLines(path))) }));
      setState({ kind: "shown" });
      // One endless line is data: colouring it would hold up every scroll.
      if (!wrap) void loadLang(lang).then((colours) => { if (colours && !gone) v.dispatch({ effects: core.langCompartment.reconfigure(colours) }); }, () => {});
    })().catch((e: unknown) => { if (!gone) setState({ kind: "failed", title: `${name} can't be read now`, sub: explain(e), again: true }); });
    return () => { gone = true; off(); view?.destroy(); };
  }, [path, size, turn]);
  return <div class="ed-pane ed-large">
    <div class="ed-large-note"><p>{largeNote(size)}</p>
      <IconButton icon="refresh" size={12} label={`Read ${name} again`} onClick={() => setTurn(turn + 1)} />{action}</div>
    <div ref={host} class="ed-large-text" hidden={state.kind !== "shown"} />
    {state.kind === "reading" && <div class="center" role="status"><Spinner label={`Reading ${name}`} /></div>}
    {state.kind === "failed" && <div class="center"><Empty icon="file" title={state.title} sub={state.sub} action={state.again ? <Button size="sm" icon="refresh" onClick={() => setTurn(turn + 1)}>Try again</Button> : undefined} /></div>}
  </div>;
}
