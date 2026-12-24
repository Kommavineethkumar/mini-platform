// Add files from this computer, two ways: "Add files…" in the folder's More, and files dropped anywhere on Files. A drop on a
// folder's row goes into that folder, any other into the folder on screen.
import { useEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { useBrought } from "@mini/bring/brought";
import { Button, Dialog } from "@mini/kit";
import { mini } from "@mini/sdk";
import { api, explain } from "../api";
import { awayNote } from "../awayNote";
import { WORKSPACE } from "../policy";
import { addedWords, addFiles, leaf, MAX_ADD_FILES, notAddedWords, type Added, type AddSteps, type Incoming } from "./addFiles";
import "./add.css";

/** Without a new `dragover` for this long the files are no longer over Files (they are repeated a few times a second). */
const DRAG_GONE_MS = 700;

export const addSteps: AddSteps = {
  names: async (to) => (await api.list(to, true)).entries.map((entry) => entry.name),
  create: async (path, content) => { await mini.cap("host.fs", "create", { path: `${WORKSPACE}/${path}`, content, encoding: "base64" }); },
  words: explain,
};

export interface AddHost {
  folder: string;
  available: () => boolean;
  run: (work: (current: () => boolean) => Promise<void>) => Promise<void>;
  /** The folder's rows on screen, for a drop on one of them. */
  isFolder: (path: string) => boolean;
  added: (files: Added[], words: string) => void;
  failed: (words: string) => void;
}

const incoming = (file: File, folder = false): Incoming => ({ name: file.name, size: file.size, folder, bytes: () => file.arrayBuffer() });
const holdsFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");

export function useAddFiles(host: AddHost): { choose: () => void; /** The hidden file field, and the line that says where a drop goes. */ layer: JSX.Element; progress: string; /** The row files are held over. */ over: string | undefined; on: { onDragOver: (e: DragEvent) => void; onDragLeave: (e: DragEvent) => void; onDrop: (e: DragEvent) => void } } {
  const [held, setHeld] = useState<{ row?: string }>();
  const [progress, setProgress] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const gone = useRef<ReturnType<typeof setTimeout>>();
  const letGo = () => { clearTimeout(gone.current); setHeld(undefined); };
  useEffect(() => () => clearTimeout(gone.current), []);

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
        if (result.added.length) host.added(result.added, addedWords(result.added));
        if (result.failed.length) host.failed(notAddedWords(result.failed));
      } finally { setProgress(""); }
    });
  };
  // Files from Mini's page "Bring your things" were chosen before the person saw this folder, so it asks once where a drop does not.
  const [asked, setAsked] = useState<{ files: File[]; folder: string } | null>(null);
  useBrought(mini.files?.onBrought, (brought) => { setAsked({ files: brought.map((b) => b.file), folder: host.folder }); });
  const rowUnder = (e: DragEvent): string | undefined => {
    const path = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-flip-key]")?.dataset.flipKey : undefined;
    return path && host.isFolder(path) ? path : undefined;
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
      {asked && (
        <Dialog title={asked.files.length === 1 ? "Add this file?" : `Add ${asked.files.length} files?`} width={420} onClose={() => setAsked(null)}
          sub={`${asked.files.length === 1 ? "It is" : "They are"} copied into ${asked.folder ? leaf(asked.folder) : "the workspace folder"}. Nothing there is replaced.`}
          footer={<><Button onClick={() => setAsked(null)}>Cancel</Button><Button kind="primary" onClick={() => { setAsked(null); add(asked.files.map((file) => incoming(file)), asked.folder); }}>{asked.files.length === 1 ? "Add file" : `Add ${asked.files.length} files`}</Button></>}>
          <ul class="add-asked">{asked.files.slice(0, 5).map((file, i) => <li key={`${i}:${file.name}`}>{file.name}</li>)}{asked.files.length > 5 && <li class="muted">{`and ${asked.files.length - 5} more`}</li>}</ul>
        </Dialog>
      )}
      {held && <div class="add-drop" aria-hidden="true"><span>Add to {to ? leaf(to) : "the workspace folder"}</span></div>}
    </>,
    on: {
      onDragOver: (e) => {
        if (!holdsFiles(e)) return;
        // Taken even while Files is busy: a file let go over a page that does not take it opens in place of Files.
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
        clearTimeout(gone.current);
        gone.current = setTimeout(() => setHeld(undefined), DRAG_GONE_MS);
        const row = rowUnder(e);
        if (!held || held.row !== row) setHeld({ row });
      },
      onDragLeave: (e) => { if (held && !e.relatedTarget) letGo(); },
      onDrop: (e) => {
        if (!holdsFiles(e)) return;
        e.preventDefault();
        const row = rowUnder(e);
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
