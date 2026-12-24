// "Bring something in": the files the person chose, what each one is, and where it went. In this window's memory only, and
// only while the sheet or its unfinished rows are there: nothing about a file is kept, sent or logged. `openBringIn()` is
// the one way in for the rest of the shell (the command bar, a drop on an empty pane, a start list).
import { signal } from "@preact/signals";
import type { Place } from "./places";
import type { FileWords } from "./places";
import { lookAt, type FileKind, type Found } from "./recognise";
import type { Taker } from "@mini/bring/kinds";
import type { Thing } from "@mini/bring/look";
import type { BroughtFile } from "@mini/sdk/broughtFile";

export interface Row {
  id: number;
  name: string;
  /** The file itself. Absent for a folder and for a part of a ZIP. */
  file?: File;
  /** A folder, or more files than get a row each: read when it is looked at. */
  inside?: () => Promise<BroughtFile[]>;
  /** `inside` is loose files and no folder: more than get a row each. */
  pile?: true;
  /** The files for the app that takes this row, unpacked where they lie in a ZIP. */
  give?: (to: Taker) => Promise<BroughtFile[]>;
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

/** A folder by its name, with what is in it where that can be read. */
export interface Folder { name: string; inside?: () => Promise<BroughtFile[]> }
export interface Dropped { files: File[]; folders: (string | Folder)[] }
/** What a drop holds. Read in the drop event itself: the browser empties it right after. */
export function readDropped(dt: DataTransfer | null | undefined): Dropped {
  const files: File[] = [], folders: Folder[] = [];
  const items = Array.from(dt?.items ?? []).filter((i) => i.kind === "file");
  if (items.length) for (const i of items) {
    const entry = (i as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }).webkitGetAsEntry?.();
    const f = i.getAsFile();
    if (entry?.isDirectory) folders.push({ name: entry.name, inside: async () => (await import("@mini/bring/folder")).filesUnder([entry]) });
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
  const room = Math.max(0, MOST_FILES - kept.length), pile = what.files.length > room;
  const added: Row[] = [
    // More than a row each: they are looked at as a folder is, and what belongs together gets one row.
    ...(pile ? [{ id: ++seq, name: `${what.files.length.toLocaleString("en-US")} files`, inside: async () => what.files.map((file) => ({ file, path: file.name })), pile: true, pick: 0, state: "looking" } satisfies Row]
      : what.files.map((file): Row => ({ id: ++seq, name: file.name || "Unnamed file", file, pick: 0, state: "looking" }))),
    ...what.folders.map((f): Row => ({ id: ++seq, name: typeof f === "string" ? f : f.name, inside: typeof f === "string" ? undefined : f.inside, pick: 0, state: "looking" })),
  ];
  rows.value = [...kept, ...added];
  for (const r of added) void look(r);
}

/** Kinds another tool's export can hide behind: a table is a bank's or Trello's, a ZIP is a Google Takeout. */
const MORE: ReadonlySet<FileKind> = new Set(["table", "text", "code", "other", "passwordsOther"]);

async function look(r: Row): Promise<void> {
  const { wordsFor } = await import("./places");
  const found = r.file ? await lookAt(r.file) : { kind: "folder" as const }, words = wordsFor(found);
  // Kindle and EndNote write some files in a two-byte encoding: named by what is in them, they are read all the same.
  const things = r.inside || (r.file && (MORE.has(found.kind) || ("encoding" in found && found.encoding))) ? await lookInside(r, found.kind, words).catch(() => null) : null;
  // Left out, or put away, while it was looked at.
  if (!rows.peek().some((x) => x.id === r.id)) return;
  if (things) rows.value = rows.peek().flatMap((x) => (x.id === r.id ? things : [x]));
  else if (r.pile) setRow(r.id, { found: { kind: "other" }, words: { icon: "file", what: `No app here takes these together. Bring in up to ${MOST_FILES} at a time, or copy them into your workspace folder yourself.`, places: [] }, state: "ready" });
  else setRow(r.id, { found, words, state: "ready" });
}

/** What a file, a ZIP or a folder holds, a row for each thing, or null when there is no more to say than its own kind. */
async function lookInside(r: Row, kind: FileKind, alone: FileWords): Promise<Row[] | null> {
  const [{ lookAt: lookThrough }, { leftWords, wordsForThing, worthBringing }, { NOTES_TOGETHER, HIGHLIGHTS_TOGETHER, REFERENCES_TOGETHER }] = await Promise.all([import("@mini/bring/look"), import("./things"), import("@mini/bring/kinds")]);
  const files = r.inside ? await r.inside() : r.file ? [{ file: r.file, path: r.file.name }] : [];
  const gone = () => !rows.peek().some((x) => x.id === r.id);
  const { things, left } = await lookThrough(files, { stopped: gone });
  const row = (t: Thing, words: FileWords, over: Partial<Row> = {}): Row => ({ id: ++seq, name: t.from, found: { kind: "other" }, words, give: t.files, pick: 0, state: "ready", ...over });
  const [only] = things;
  if (r.file && things.length === 1 && only) {
    const words = wordsForThing(only, alone);
    // A list of passwords that Vault cannot read goes nowhere, whatever else its columns look like. A plain text is a note already.
    if ((kind === "passwordsOther" && !only.kind.secret && words?.places.length) || (kind === "text" && only.kind.together === NOTES_TOGETHER)) return null;
    if (kind === "broken" && only.kind.together !== HIGHLIGHTS_TOGETHER && only.kind.together !== REFERENCES_TOGETHER) return null;
    // The same row, so that nothing jumps: it is the same file, better known.
    return words && [row(only, words, { id: r.id, name: r.name, file: r.file, ...(only.kind.secret ? { found: { kind: "passwords" } } : {}) })];
  }
  if (kind === "broken") return null;
  const [why] = left;
  if (r.file && !things.length && why && alone.places.length) return [{ ...r, found: { kind }, words: { icon: "warn", what: why.why.replace(/\.$/, ""), places: alone.places }, state: "ready" }];
  const known = things.map((t) => ({ t, words: wordsForThing(t) }));
  if (!known.some((k) => k.words?.places.length) || (r.inside && !worthBringing(things))) return null;
  const out = known.map(({ t, words }) => row(t, words ?? leftWords(t)));
  // A folder can be a workspace instead: said on the first row that stands for the folder. One file in it goes to its own app and says so.
  const first = r.inside && !r.pile ? out[known.findIndex(({ t, words }) => t.count > 1 && words?.places.length)] : undefined;
  if (first?.words) first.words = { ...first.words, places: [...first.words.places, { ...WORKSPACE, instead: "Make the folder a workspace" }] };
  return [...out, ...left.map((l): Row => ({ id: ++seq, name: l.name, words: { icon: "warn", what: l.why, places: [] }, pick: 0, state: "ready" }))];
}
const WORKSPACE: Place = { id: "workspace", will: "A folder becomes a workspace: you type where it is, and Files, Editor and Terminal start there.", verb: "Make a workspace" };

/** Put the sheet away. With files still to go it can be opened again on them (`rest`); otherwise everything is let go. */
export function closeBringIn(keepRest = false): void {
  bringInOpen.value = false;
  if (!keepRest) rows.value = [];
}
