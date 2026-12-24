// "Bring something in": the files the person chose, what each one is, and where it went. In this window's memory only, and
// only while the sheet or its unfinished rows are there: nothing about a file is kept, sent or logged. `openBringIn()` is
// the one way in for the rest of the shell (the command bar, a drop on an empty pane, a start list).
import { signal } from "@preact/signals";
import type { Place } from "./places";
import type { FileWords } from "./places";
import { lookAt, type Found } from "./recognise";

export interface Row {
  id: number;
  name: string;
  /** Absent for a folder, which a page is only told the name of. */
  file?: File;
  found?: Found & { count?: number };
  words?: FileWords;
  /** Which of `words.places` is chosen. */
  pick: number;
  state: "looking" | "ready" | "working" | "done" | "failed";
  /** What was done, or what went wrong. */
  note?: string;
  open?: { label: string; go: () => void };
  undo?: () => void;
}

export const bringInOpen = signal(false);
export const rows = signal<Row[]>([]);
let seq = 0;

export const placeOf = (r: Row): Place | undefined => r.words?.places[r.pick];
export function setRow(id: number, patch: Partial<Row>): void { rows.value = rows.peek().map((r) => (r.id === id ? { ...r, ...patch } : r)); }
export function dropRow(id: number): void { rows.value = rows.peek().filter((r) => r.id !== id); }

/** Folders dropped beside files: a page may read a file, and learns no more of a folder than its name. */
export interface Dropped { files: File[]; folders: string[] }
/** What a drop holds. Read in the drop event itself: the browser empties it right after. */
export function readDropped(dt: DataTransfer | null | undefined): Dropped {
  const files: File[] = [], folders: string[] = [];
  const items = Array.from(dt?.items ?? []).filter((i) => i.kind === "file");
  if (items.length) for (const i of items) {
    const entry = (i as DataTransferItem & { webkitGetAsEntry?: () => { isDirectory: boolean; name: string } | null }).webkitGetAsEntry?.();
    const f = i.getAsFile();
    if (entry?.isDirectory) folders.push(entry.name);
    else if (f) files.push(f);
  } else files.push(...Array.from(dt?.files ?? []));
  return { files, folders };
}

/** More at once than this is a folder's worth, and belongs in one. */
export const MOST_FILES = 40;

/** Open the sheet, with nothing chosen yet or with the files at hand. */
export function openBringIn(what: Partial<Dropped> = {}): void {
  // A sheet that opens afresh does not show what an earlier one finished.
  if (!bringInOpen.peek()) rows.value = rows.peek().filter((r) => r.state === "ready");
  bringInOpen.value = true;
  if (what.files?.length || what.folders?.length) addToBringIn({ files: what.files ?? [], folders: what.folders ?? [] });
}

/** Add files to the open sheet and look at each. */
export function addToBringIn(what: Dropped): void {
  // What is finished makes room for what is new.
  const kept = rows.peek().filter((r) => r.state !== "done");
  const room = Math.max(0, MOST_FILES - kept.length);
  const added: Row[] = [
    ...what.files.map((file): Row => ({ id: ++seq, name: file.name || "Unnamed file", file, pick: 0, state: "looking" })),
    ...what.folders.map((name): Row => ({ id: ++seq, name, pick: 0, state: "looking" })),
  ].slice(0, room);
  rows.value = [...kept, ...added];
  for (const r of added) void look(r);
}

async function look(r: Row): Promise<void> {
  const { wordsFor } = await import("./places");
  const found = r.file ? await lookAt(r.file) : { kind: "folder" as const };
  setRow(r.id, { found, words: wordsFor(found), state: "ready" });
}

/** Put the sheet away. With files still to go it can be opened again on them (`rest`); otherwise everything is let go. */
export function closeBringIn(keepRest = false): void {
  bringInOpen.value = false;
  if (!keepRest) rows.value = [];
}
