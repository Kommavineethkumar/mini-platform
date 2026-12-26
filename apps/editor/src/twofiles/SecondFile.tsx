// Keep a second file in view (Labs, `labsTwoFiles`): the right side. The kept file in a CodeMirror of its own that takes no
// edits, with its own scroll, find and syntax colours, under a bar with its name, Swap and Close.
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { Button, Empty, Icon, IconButton, Spinner, arrive, personActed } from "@mini/kit";
import { Divider } from "../beside/Divider";
import { type EditorCore, loadEditorCore } from "../editorCoreLazy";
import { fileIcon } from "../fileIcon";
import { loadLang } from "../lang";
import { dirname, langOf, wrapsLines } from "../paths";
import { wrapLinesOn } from "../settings";
import { difference, isDraft, troubleWords } from "./model";
import { type SecondFile as Shown, topOf, type TwoFiles } from "./useTwoFiles";
import "./twofiles.css";

/** The kept side follows edits to the same file at most this often. */
const FOLLOW_MS = 80;

function KeptText({ path, name, two }: { path: string; name: string; two: TwoFiles }) {
  const host = useRef<HTMLDivElement>(null), view = useRef<EditorView | null>(null);
  const latest = useRef<Text>();
  /** Put the newest text in place, keeping the scroll and what is selected. */
  const follow = (core: EditorCore) => {
    const doc = two.text() ?? latest.current, v = view.current;
    if (!doc) return;
    latest.current = doc;
    if (!v) return;
    if (v.state.doc.eq(doc)) return;
    const change = difference(v.state.doc.toString(), doc.toString());
    if (change) v.dispatch({ changes: change, annotations: core.Transaction.addToHistory.of(false) });
  };

  useLayoutEffect(() => {
    let gone = false, timer: ReturnType<typeof setTimeout> | undefined, off = () => {};
    void loadEditorCore().then((core) => {
      const el = host.current, doc = two.text() ?? latest.current;
      if (gone || !el || !doc) return;
      latest.current = doc;
      const lang = langOf(name, doc.line(1).text);
      const v = new core.EditorView({ parent: el, state: core.EditorState.create({ doc, extensions: core.readExtensions(`${name}, read only`, { wrap: wrapLinesOn() || wrapsLines(path), indent: core.indentExtension({ indent: core.detectIndent(doc.toString(), lang) ?? core.defaultIndent(lang), lang }) }) }) });
      view.current = v;
      const top = two.tops.get(path);
      if (top) v.dispatch({ effects: core.EditorView.scrollIntoView(Math.min(top, v.state.doc.length), { y: "start", yMargin: 0 }) });
      void loadLang(lang).then((colours) => { if (colours && view.current === v) v.dispatch({ effects: core.langCompartment.reconfigure(colours) }); });
      const offEdit = two.onEdit(() => { timer ??= setTimeout(() => { timer = undefined; follow(core); }, FOLLOW_MS); });
      const offWrap = mini.on("settings", (next) => v.dispatch({ effects: core.wrapCompartment.reconfigure(core.wrapExtension(wrapLinesOn(next) || wrapsLines(path))) }));
      // Where it was scrolled to goes with the file: to the editor by Swap, and back here when it is kept again.
      v.scrollDOM.addEventListener("scroll", () => { if (view.current === v) two.tops.set(path, topOf(v)); }, { passive: true });
      off = () => { offEdit(); offWrap(); };
    }).catch(() => {});
    return () => {
      gone = true; off(); clearTimeout(timer);
      const v = view.current;
      view.current = null;
      v?.destroy();
    };
  }, [path, name]);
  // Every draw may bring a newer text: the tab was saved or read again, the file changed on disk, its tab opened or closed.
  useEffect(() => { void loadEditorCore().then(follow, () => {}); });
  return <div ref={host} class="two-text" />;
}

export function SecondFile({ file, two, front, onSwap, onClose }: { file: Shown; two: TwoFiles; /** The file being edited. */ front: string | null; onSwap: () => void; onClose: () => void }) {
  const { path, name, trouble } = file, same = front === path, dir = isDraft(path) ? "" : dirname(path);
  const has = !!two.text();
  const words = trouble ? troubleWords(trouble, name, has, file.why) : null;
  // Kept here by a press, or traded with the file in front: it fades in where it stands, as every text in the Editor does.
  const page = useRef<HTMLElement>(null);
  useLayoutEffect(() => { if (page.current && personActed()) arrive(page.current); }, [path]);
  return <>
    <Divider beside={two} label="Width of the file you edit" sides={["Editing", "kept file"]} />
    <section ref={page} class="ed-pane beside-page two-page" aria-label={`Kept beside: ${name}, read only`}>
      <div class="pane-bar two-bar">
        <Icon name={fileIcon(name)} size={14} />
        <span class="two-name" title={isDraft(path) ? name : path}><b>{name}</b>{dir && <span class="two-dir">{dir}</span>}</span>
        {file.unsaved && <span class="two-unsaved" title="Shown with its edits that are not saved yet">unsaved</span>}
        <span class="grow" />
        <span class="two-ro">{same ? "Same file, read only" : "Read only"}</span>
        {!same && (!trouble || trouble === "unread") && <Button size="sm" kind="ghost" icon="sync" onClick={onSwap} title={`Edit ${name} and keep the other file here`}>Swap</Button>}
        <IconButton icon="x" size={14} label={`Close ${name} beside`} onClick={onClose} />
      </div>
      {words && has && <p class="two-note" role="status"><b>{words.title}.</b> {words.body}</p>}
      {words && !has ? <div class="two-empty" role="status"><Empty icon={trouble === "gone" ? "file" : trouble === "taken" ? "lock" : trouble === "binary" || trouble === "large" ? "file" : "warn"} title={words.title} sub={words.body} /></div>
        : has ? <KeptText key={path} path={path} name={name} two={two} />
        : <div class="two-empty"><Spinner /></div>}
    </section>
  </>;
}
