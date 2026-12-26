// Add files from this computer, two ways: "Add files…" in the folder's More, and files dropped anywhere on Files. A drop on a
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
import { addedWords, addFiles, leaf, MAX_ADD_FILES, notAddedWords, type Added, type AddSteps, type Incoming } from "./addFiles";
import "./add.css";

/** Without a new `dragover` for this long the files are no longer over Files (they are repeated a few times a second). */
const DRAG_GONE_MS = 700;

export const addSteps: AddSteps = {
  names: async (to) => (await api.list(to, true)).entries.map((entry) => entry.name),
  create: async (path, content) => { await mini.cap("host.fs", "create", { path: `${WORKSPACE}/${path}`, content, encoding: "base64" }); wrote(path); },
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

const incoming = (file: File, folder = false): Incoming => ({ name: file.name, size: file.size, folder, bytes: () => file.arrayBuffer() });
const holdsFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");

export function useAddFiles(host: AddHost): { choose: () => void; /** The hidden file field, and the line that says where a drop goes. */ layer: JSX.Element; progress: string; /** The row files are held over. */ over: string | undefined; on: { onDragEnter: (e: DragEvent) => void; onDragOver: (e: DragEvent) => void; onDragLeave: (e: DragEvent) => void; onDrop: (e: DragEvent) => void } } {
  const [held, setHeld] = useState<{ row?: string }>();
  const [progress, setProgress] = useState("");
  const now = useRef(host); now.current = host;
  const page = useRef(dragPresence()), edge = useRef<EdgeScroll>(), at = useRef({ x: 0, y: 0 });
  const field = useRef<HTMLInputElement>(null);
  const gone = useRef<ReturnType<typeof setTimeout>>();
  const letGo = () => { clearTimeout(gone.current); edge.current?.stop(); setHeld(undefined); };
  useEffect(() => () => { clearTimeout(gone.current); edge.current?.stop(); }, []);

  const add = (files: Incoming[], folder: string) => {
    if (!files.length) return;
    if (!host.available()) { mini.ui.toast("Files is still busy with another change. Try again in a moment."); return; }
    if (files.length > MAX_ADD_FILES) { host.failed(`That is ${files.length} files. Files can add ${MAX_ADD_FILES} at a time.`); return; }
    void host.run(async (current) => {
      const began = Date.now();
      try {
        const result = await addFiles(files, folder, addSteps, current, (done) => { if (files.length > 1 && current()) setProgress(`Adding ${Math.min(done + 1, files.length)} of ${files.length}…`); });
        const note = awayNote({ kind: "add", done: result.added.length, total: files.length }, mini.visible === false, Date.now() - began);
        if (note) void mini.activities.trigger(note.name, note.data, note.fallback).catch(() => {});
        if (!current()) return;
        void noteAdded(result.added.map((file) => file.path));
        if (result.added.length) host.added(result.added, addedWords(result.added));
        if (result.failed.length) host.failed(notAddedWords(result.failed));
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
    choose: () => field.current?.click(),
    progress, over: held?.row,
    layer: <>
      <input ref={field} type="file" multiple hidden aria-hidden="true" tabIndex={-1} onChange={(e) => {
        const files = [...e.currentTarget.files ?? []].map((file) => incoming(file));
        e.currentTarget.value = "";
        add(files, host.folder);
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
          ? items.flatMap((item) => { const file = item.getAsFile(); return file ? [incoming(file, item.webkitGetAsEntry?.()?.isDirectory === true)] : []; })
          : [...e.dataTransfer?.files ?? []].map((file) => incoming(file));
        add(files, row ?? host.folder);
      },
    },
  };
}
