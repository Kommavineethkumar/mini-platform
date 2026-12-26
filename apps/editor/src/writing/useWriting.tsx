// Markdown writing tools, the Editor's half: puts them in the buffer in front while it is a Markdown file, keeps pictures
// beside it, and draws the formatting bar over the text. Nothing of it loads until a Markdown file is open.
import type { ComponentChildren, JSX, RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { EditorState, TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { MenuItem } from "@mini/kit";
import { mini } from "@mini/sdk";
import { loadedEditorCore } from "../editorCoreLazy";
import { explain, fsx } from "../files";
import { lazyModule } from "../lazy";
import { dirname, isMarkdownPath, join } from "../paths";
import { markdownBarOn } from "../settings";
import type { WritingHost } from "./host";
import { linkTo, pictureFolder, pictureKind, pictureName } from "./names";
import { pageFile } from "./pageFile";

export type Tools = typeof import("./field");
export type LookNow = Parameters<WritingHost["look"]>[0];
/** What the bar draws, kept outside the Editor's own state: it changes with every move of the caret. */
export interface Looks { now(): LookNow | null; subscribe(fn: () => void): () => void }

const LazyBar = lazyModule(() => import("./FormatBar").then((m) => m.FormatBar));
/** The most `host.fs` writes at once (crates/mini-caps/src/fs.rs). */
const PICTURE_MAX = 10 * 1024 * 1024;
const FILES_WAIT_MS = 10_000;

const base64Of = (file: File): Promise<string> => new Promise((done, fail) => {
  const reader = new FileReader();
  reader.onload = () => { const s = String(reader.result); done(s.slice(s.indexOf(",") + 1)); };
  reader.onerror = () => { fail(new Error("The picture could not be read.")); };
  reader.readAsDataURL(file);
});

async function keepPicture(file: File, path: string, text: string): Promise<{ path: string; link: string }> {
  if (file.size > PICTURE_MAX) throw new Error(`It is ${(file.size / 1048576).toFixed(1)} MB, and the most here is ${PICTURE_MAX / 1048576} MB.`);
  if (!file.size) throw new Error("It is empty.");
  try {
    const bytes = await base64Of(file), beside = await fsx.list(dirname(path));
    const folder = pictureFolder(path, text, beside.filter((e) => e.kind === "dir").map((e) => e.name));
    // A folder that is not there yet has nothing in it.
    const taken = new Set((await fsx.list(folder).catch(() => [])).map((e) => e.name.toLowerCase()));
    for (let tries = 0; ; tries++) {
      const name = pictureName(file.name, pictureKind(file) ?? "png", path, taken), to = join(folder, name);
      try { await fsx.createBytes(to, bytes); return { path: to, link: linkTo(path, to) }; }
      catch (e) { if ((e as { code?: string })?.code !== "conflict" || tries > 50) throw e; taken.add(name.toLowerCase()); }
    }
  } catch (e) { throw new Error(explain(e)); }
}

export interface WritingTab { path: string; name: string; draft?: boolean; live?: boolean }
interface Props {
  view: RefObject<EditorView>; active: RefObject<string | null>;
  /** The Markdown file in front, or undefined for any other. */
  tab: WritingTab | undefined;
  /** The text shows, and not a page, a table or a comparison in its place. */
  shown: boolean;
  /** Every file of the workspace folder (Quick open's list), and what lists them. */
  index: { files: string[]; loading: boolean; error?: string }; loadIndex: () => Promise<void>;
  state(path: string): EditorState | undefined; change(path: string, spec: TransactionSpec): void;
  /** A file was made: the list of files is read again. */
  made(): void;
}

export function useWriting(props: Props): { bar: JSX.Element | null; /** For More, while the bar is put away. */ row: (close: () => void) => ComponentChildren } {
  const now = useRef(props);
  now.current = props;
  const { view, active, tab, shown, index } = props;
  const [on, setOn] = useState(() => markdownBarOn());
  useEffect(() => mini.on("settings", (next) => setOn(markdownBarOn(next))), []);
  const hide = (hidden: boolean) => {
    setOn(!hidden);
    void mini.updateSettings({ markdownBar: !hidden }).catch((e: unknown) => console.warn("[editor] could not keep whether the formatting bar shows", e));
    if (hidden) mini.ui.toast("The formatting bar is put away. More brings it back, and its keys still work.");
  };

  const [tools, setTools] = useState<Tools | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const kept = useMemo(() => {
    let look: LookNow | null = null;
    const heard = new Set<() => void>(), waits = new Set<(files: readonly string[]) => void>();
    const looks: Looks = { now: () => look, subscribe: (fn) => { heard.add(fn); return () => { heard.delete(fn); }; } };
    const host: WritingHost = {
      path: () => { const t = now.current.tab; return t && !t.draft && !t.live ? t.path : ""; },
      files: () => {
        const { index: list, loadIndex } = now.current;
        if (list.files.length && !list.loading) return Promise.resolve(list.files);
        return new Promise((done) => {
          const give = (files: readonly string[]) => { waits.delete(give); clearTimeout(timer); done(files); };
          const timer = setTimeout(() => give(now.current.index.files), FILES_WAIT_MS);
          waits.add(give);
          void loadIndex();
        });
      },
      read: (path) => fsx.read(path),
      keepPicture: async (file, path, text) => { const saved = await keepPicture(file, path, text); now.current.made(); return saved; },
      state: (path) => now.current.state(path), change: (path, spec) => now.current.change(path, spec),
      say: (text, wrong) => { if (wrong) mini.ui.toastError(text); else mini.ui.toast(text); },
      look: (next) => { if (JSON.stringify(next) === JSON.stringify(look)) return; look = next; for (const fn of heard) fn(); },
      toBar: () => { const to = bar.current?.querySelector<HTMLElement>('[data-tb-item][tabindex="0"]'); to?.focus(); return !!to; },
    };
    return { looks, host, listed: (files: readonly string[]) => { for (const give of [...waits]) give(files); } };
  }, []);
  useEffect(() => { if (!index.loading && (index.files.length || index.error)) kept.listed(index.files); }, [index, kept]);
  pageFile.path = tab && !tab.draft && !tab.live ? tab.path : null;

  // Looked at after every draw: a file read again from disk, or one with another name, comes as a buffer without it.
  const front = tab?.path ?? null;
  useEffect(() => {
    const core = loadedEditorCore(), v = view.current;
    if (!core || !v) return;
    const has = () => { const x = core.writingSlot.get(v.state); return Array.isArray(x) ? x.length > 0 : !!x; };
    if (front === null || !isMarkdownPath(tab?.name ?? "")) { if (has()) v.dispatch({ effects: core.writingSlot.reconfigure([]) }); return; }
    if (has()) return;
    void import("./field").then((field) => {
      setTools(field);
      if (view.current !== v || active.current !== front || has()) return;
      v.dispatch({ effects: core.writingSlot.reconfigure(field.writing(kept.host)) });
    }, () => { /* the next file tries again */ });
  });

  return {
    bar: tab && shown && on && tools ? <LazyBar tools={tools} view={view} looks={kept.looks} barRef={bar} onHide={() => hide(true)} /> : null,
    row: (close) => tab && shown && !on && <MenuItem icon="text" onClick={() => { close(); hide(false); view.current?.focus(); }}>Show the formatting bar</MenuItem>,
  };
}
