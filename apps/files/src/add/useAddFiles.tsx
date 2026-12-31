// Add files from this computer: "Add files…" and "Add a folder…" in the folder's More, and files dropped anywhere on Files. A drop on a
// folder's row goes into that folder, any other into the folder on screen.
import { useEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { mini } from "@mini/sdk";
import { dragPresence, edgeScroll, nearList, type EdgeScroll } from "@mini/sdk/dragging";
import { api, explain } from "../api";
import { awayNote } from "../awayNote";
import { wrote } from "../newhere/own";
import { WORKSPACE } from "../policy";
import { noteAdded } from "../story/note";
import { addedWords, addFiles, folderOf, leaf, MAX_ADD_FILES, notAddedWords, type Added, type AddSteps, type Incoming } from "./addFiles";
import "./add.css";

/** Without a new `dragover` for this long the files are no longer over Files (they are repeated a few times a second). */
const DRAG_GONE_MS = 700;

export const addSteps: AddSteps = {
  names: async (to) => (await api.list(to, true)).entries.map((entry) => entry.name),
  create: async (path, content) => { await mini.cap("host.fs", "create", { path: `${WORKSPACE}/${path}`, content, encoding: "base64" }); wrote(path); },
  folder: async (path) => { const made = await api.createFreeFolder(path); wrote(made.path); return made.path; },
  words: explain,
};

export interface AddHost {
  folder: string;
  /** The list, which goes on while files are held near its edge. */
  list: { current: HTMLElement | null };
  available: () => boolean;
  run: (work: (current: () => boolean) => Promise<void>) => Promise<void>;
  /** The folder's rows on screen, for a drop on one of them. */
  isFolder: (path: string) => boolean;
  added: (files: Added[], words: string) => void;
  failed: (words: string) => void;
}

const incoming = (file: File): Incoming => ({ name: file.name, size: file.size, bytes: () => file.arrayBuffer() });
/** The browser answers a folder a hundred names at a time, and none at the end. */
async function childrenOf(entry: FileSystemDirectoryEntry): Promise<Incoming[]> {
  const reader = entry.createReader(), out: Incoming[] = [];
  for (;;) {
    const some = await new Promise<FileSystemEntry[]>((yes, no) => reader.readEntries(yes, no));
    if (!some.length) return out.sort((a, b) => a.name.localeCompare(b.name));
    for (const one of some) out.push(await dropped(one));
  }
}
async function dropped(entry: FileSystemEntry): Promise<Incoming> {
  if (entry.isDirectory) return { name: entry.name, size: 0, folder: true, bytes: async () => new ArrayBuffer(0), inside: () => childrenOf(entry as FileSystemDirectoryEntry) };
  try { return incoming(await new Promise<File>((yes, no) => (entry as FileSystemFileEntry).file(yes, no))); }
  catch { return { name: entry.name, size: 0, bytes: () => Promise.reject(new Error("It could not be read.")) }; }
}
const holdsFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");

export function useAddFiles(host: AddHost): { choose: () => void; chooseFolder: () => void; /** Files that were pasted. */ paste: (files: readonly File[]) => void; /** The hidden file field, and the line that says where a drop goes. */ layer: JSX.Element; progress: string; /** Ends it after the file that is on its way. */ stop: () => void; /** The row files are held over. */ over: string | undefined; on: { onDragEnter: (e: DragEvent) => void; onDragOver: (e: DragEvent) => void; onDragLeave: (e: DragEvent) => void; onDrop: (e: DragEvent) => void } } {
  const [held, setHeld] = useState<{ row?: string }>();
  const [progress, setProgress] = useState("");
  const now = useRef(host); now.current = host;
  const page = useRef(dragPresence()), edge = useRef<EdgeScroll>(), at = useRef({ x: 0, y: 0 });
  const field = useRef<HTMLInputElement>(null), folderField = useRef<HTMLInputElement>(null);
  const gone = useRef<ReturnType<typeof setTimeout>>();
  const stopped = useRef(false);
  const letGo = () => { clearTimeout(gone.current); edge.current?.stop(); setHeld(undefined); };
  useEffect(() => () => { clearTimeout(gone.current); edge.current?.stop(); }, []);

  const add = (files: Incoming[], folder: string) => {
    if (!files.length) return;
    if (!host.available()) { mini.ui.toast("Files is still busy with another change. Try again in a moment."); return; }
    if (files.length > MAX_ADD_FILES) { host.failed(`That is ${files.length.toLocaleString("en-US")} files. Files can add ${MAX_ADD_FILES.toLocaleString("en-US")} at a time.`); return; }
    stopped.current = false;
    void host.run(async (current) => {
      const began = Date.now();
      try {
        if (files.some((file) => file.folder)) setProgress("Looking through the folder…");
        const result = await addFiles(files, folder, addSteps, () => current() && !stopped.current, (done, of) => { if (of > 1 && current()) setProgress(`Adding ${Math.min(done + 1, of).toLocaleString("en-US")} of ${of.toLocaleString("en-US")}…`); });
        const note = awayNote({ kind: "add", done: result.every.length, total: result.every.length + result.failed.length, ...(result.stopped ? { stopped: true } : {}) }, mini.visible === false, Date.now() - began);
        if (note) void mini.activities.trigger(note.name, note.data, note.fallback).catch(() => {});
        if (!current()) return;
        void noteAdded(result.every);
        const said = addedWords(result.added);
        if (result.added.length) host.added(result.added, result.stopped ? `Stopped. ${said}` : said);
        else if (result.stopped) mini.ui.toast("Stopped. Nothing was added.");
        if (result.failed.length) host.failed(notAddedWords(result.failed));
      } catch (error) { if (current()) host.failed(explain(error));
      } finally { setProgress(""); }
    });
  };
  /** The folder's row at a place of the window: the list may have moved under a pointer that rests. */
  const rowAt = (x: number, y: number, told?: EventTarget | null): string | undefined => {
    const el = document.elementFromPoint?.(x, y) ?? told, path = el instanceof Element ? el.closest<HTMLElement>("[data-flip-key]")?.dataset.flipKey : undefined;
    return path && now.current.isFolder(path) ? path : undefined;
  };
  const to = held?.row ?? host.folder;
  return {
    choose: () => field.current?.click(), chooseFolder: () => folderField.current?.click(), paste: (files) => add(files.map(incoming), host.folder),
    progress, stop: () => { stopped.current = true; }, over: held?.row,
    layer: <>
      <input ref={field} type="file" multiple hidden aria-hidden="true" tabIndex={-1} onChange={(e) => {
        const files = [...e.currentTarget.files ?? []].map((file) => incoming(file));
        e.currentTarget.value = "";
        add(files, host.folder);
      }} />
      <input ref={folderField} type="file" hidden aria-hidden="true" tabIndex={-1} {...{ webkitdirectory: true }} data-add-folder onChange={(e) => {
        const files = [...e.currentTarget.files ?? []].map((file) => ({ at: file.webkitRelativePath, file: incoming(file) }));
        e.currentTarget.value = "";
        if (files.length) add(folderOf(files), host.folder); else mini.ui.toast("That folder holds no files.");
      }} />
      {held && <div class="add-drop" aria-hidden="true"><span>Add to {to ? leaf(to) : "the workspace folder"}</span></div>}
    </>,
    on: {
      onDragEnter: (e) => page.current.enter(e),
      onDragOver: (e) => {
        if (!holdsFiles(e)) return;
        // Taken even while Files is busy: a file let go over a page that does not take it opens in place of Files.
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
        clearTimeout(gone.current);
        gone.current = setTimeout(letGo, DRAG_GONE_MS);
        const row = rowAt(e.clientX, e.clientY, e.target);
        if (!held || held.row !== row) setHeld({ row });
        at.current = { x: e.clientX, y: e.clientY };
        const list = host.list.current;
        edge.current ??= edgeScroll(() => setHeld((h) => { const row = rowAt(at.current.x, at.current.y); return !h || h.row === row ? h : { row }; }));
        edge.current.over(e.clientX, e.clientY, nearList(list, e.clientX, e.clientY) ? [{ el: list, axis: "y" }] : []);
      },
      onDragLeave: (e) => { if (page.current.left(e) && held) letGo(); },
      onDrop: (e) => {
        if (!holdsFiles(e)) return;
        e.preventDefault();
        const row = rowAt(e.clientX, e.clientY, e.target);
        letGo();
        const items = [...e.dataTransfer?.items ?? []].filter((item) => item.kind === "file");
        const files = items.length
          ? items.flatMap((item) => {
            // Asked for now: after this event the browser says nothing of it any more.
            const entry = item.webkitGetAsEntry?.(), file = item.getAsFile();
            if (entry?.isDirectory) return [{ name: entry.name, size: 0, folder: true, bytes: async () => new ArrayBuffer(0), inside: () => childrenOf(entry as FileSystemDirectoryEntry) }];
            return file ? [incoming(file)] : [];
          })
          : [...e.dataTransfer?.files ?? []].map((file) => incoming(file));
        add(files, row ?? host.folder);
      },
    },
  };
}
