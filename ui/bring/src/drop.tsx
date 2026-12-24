// One place to choose files or drop them, for an import dialog. A drop anywhere on it counts; a dropped folder gives its files.
import { FilePicker } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import "./drop.css";

/** Most files taken from one drop of folders. */
export const DROP_FILES_MAX = 5000;

const carriesFiles = (e: DragEvent): boolean => Array.from(e.dataTransfer?.types ?? []).includes("Files");

const entriesIn = (dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> => {
  const reader = dir.createReader(), all: FileSystemEntry[] = [];
  // One read gives at most about a hundred; an empty answer is the end.
  return new Promise((done) => {
    const more = (): void => reader.readEntries((some) => {
      all.push(...some);
      if (some.length && all.length < DROP_FILES_MAX) more();
      else done(all);
    }, () => done(all));
    more();
  });
};

export interface BroughtFile {
  file: File;
  /** Where it was inside what was dropped or chosen: "Trip/Day 1.md", or just its name. */
  path: string;
}

/** The files in a drop, going into folders. Hidden files and folders are left out. */
export async function filesFromDrop(data: DataTransfer | null): Promise<BroughtFile[]> {
  if (!data) return [];
  const plain = Array.from(data.files, (file) => ({ file, path: file.name }));
  const roots = Array.from(data.items ?? []).map((i) => i.webkitGetAsEntry?.() ?? null);
  if (!roots.some((r) => r?.isDirectory)) return plain;
  const out: BroughtFile[] = [];
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (out.length >= DROP_FILES_MAX || entry.name.startsWith(".")) return;
    if (entry.isFile) {
      const file = await new Promise<File | null>((done) => (entry as FileSystemFileEntry).file(done, () => done(null)));
      if (file) out.push({ file, path: entry.fullPath.replace(/^\/+/, "") || file.name });
      return;
    }
    for (const child of await entriesIn(entry as FileSystemDirectoryEntry)) await walk(child);
  };
  for (const root of roots) if (root) await walk(root);
  return out;
}

export interface BringFilesProps {
  /** What the button brings, for a screen reader: "Trello board file". */
  label: string;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  fileNames?: string[];
  buttonLabel?: string;
  /** One short line under the button, such as "Trello, Asana, Todoist or any CSV file". */
  hint?: ComponentChildren;
  onFiles: (files: BroughtFile[]) => void;
}

export function BringFiles(p: BringFilesProps) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  // A file let go just beside this would open in place of the whole app. It does nothing instead, unless something there took it.
  useEffect(() => {
    const miss = (e: DragEvent): void => {
      if (e.defaultPrevented || !carriesFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", miss);
    window.addEventListener("drop", miss);
    return () => { window.removeEventListener("dragover", miss); window.removeEventListener("drop", miss); };
  }, []);
  const leave = (): void => {
    depth.current = 0;
    setOver(false);
  };
  return (
    // The button inside does the same by keyboard; the drop is a shortcut for a pointer.
    // biome-ignore lint/a11y/noStaticElementInteractions: a drop target, not a control.
    <div class="bring-drop" data-over={over ? "" : undefined}
      onDragEnter={(e) => { if (p.disabled || !carriesFiles(e)) return; e.preventDefault(); depth.current++; setOver(true); }}
      onDragOver={(e) => { if (p.disabled || !carriesFiles(e)) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; }}
      onDragLeave={() => { if (--depth.current <= 0) leave(); }}
      onDrop={(e) => {
        if (p.disabled || !carriesFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        leave();
        void filesFromDrop(e.dataTransfer).then((files) => { if (files.length) p.onFiles(p.multiple ? files : files.slice(0, 1)); });
      }}>
      <FilePicker ariaLabel={p.label} accept={p.accept} multiple={p.multiple} disabled={p.disabled} fileNames={p.fileNames} buttonLabel={p.buttonLabel}
        emptyText="or drop it here" onFiles={(files) => p.onFiles(files.map((file) => ({ file, path: file.webkitRelativePath || file.name })))} />
      {p.hint && <p class="bring-hint">{p.hint}</p>}
    </div>
  );
}
