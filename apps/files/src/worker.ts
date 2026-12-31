import { type ArriveActions, arriveActions } from "./across/receive";
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { BOOKMARK_KEY, CHECKPOINT_PREFIX, DRAFT_PREFIX, MAX_CHECKPOINTS, MAX_CHECKPOINT_TOTAL, MAX_COPY_FILE_BYTES, MAX_COPY_ITEMS, MAX_COPY_TOTAL_BYTES, MAX_FILE_BYTES, MAX_PREVIEW_BYTES, RECENT_KEY, SNAPSHOT_PREFIX, TRASH_DIR, TRASH_PREFIX, type Checkpoint, type FileEntry, type RestoreReview, type TrashItem, formatBytes, holdsNoWords, wordsOutOfReach, isImage, isPdf, nextFreeName, previewOf, contentHash, draftKey, tooLarge, unifiedDiff } from "./core";
import { madeActions, type MadeActions } from "./made/actions";
import { MAX_PDF_BYTES, isPdfHead, pdfName } from "./keepPdf";
import { MAX_PICTURE_BYTES, PICTURES_FOLDER, type PictureType, bytesOf, firstBytes, isPictureType, kindWord, pictureName, pictureSource, pictureTypeOf } from "./pictures/keep";
import { RECORDINGS_FOLDER, isRecordingType, recordingName, recordingTypeOf, type RecordingType } from "./recordings/keep";
import { joinPath, parentPath, pathSafety, requireLeafName, requireSafePath, SPACE_REASON, WORKSPACE } from "./policy";
import { PINS_KEY, readPins } from "./start/pins";
import { DAYS_KEY, movedDays } from "./overtime/record";
import { movedViews, VIEWS_KEY } from "./views/keep";
import { type FilesWidget, type RecentFile, ROOT_CHOICE, checkpointable, checkpointsWidget, folderChoices, folderFilesWidget, needsCheckpoint, recentFilesWidget } from "./widgets";
import { type HandleActions, handles } from "./handle/handles";
import { type AnyActions, byRule, recorder } from "./history/record";
import { COPY_ENDS_MS, halfName, mendHalfDone } from "./halfDone";
import { type HistoryActions, takeBackActions } from "./history/takeBack";
import { LAUNCHER_FILES, filesScreen, type FoundFile } from "./launcherScreen";
import type { LauncherAnswer } from "@mini/types";
import { OTHER_DISK } from "./diskWords";
import { isKeptDir, KEPT_PREFIX } from "./keepfolder/keep";
import { keepActions, type KeepActions } from "./keepfolder/keepActions";
import { PUT_BACK_PREFIX } from "./keepfolder/putBack";
import { KEPT_PREFIX as SAVED_COPY_PREFIX, MINE_PREFIX } from "./shelf/shelf";
import { folderFor, nameFor } from "./moveTo";
import { isKept as isTidyKept, type Kept as TidyKept, movedTidy, TIDY_PREFIX, tidyActions, type TidyActions } from "./tidyActions";
import { rulesActions, type RulesActions } from "./rules/engine";
import { movedRun, readRun, RUN_PREFIX } from "./rules/model";
import { inside, keeper, originStore } from "./story/origins";
import { collectionActions, type CollectionActions } from "./collections/actions";
import { followCollection, followCollections } from "./collections/follow";
import { dropTrashed, followMark, followMarks } from "./flags/follow";
import { sharedHere, sharedSection } from "./shelf/teamHere";
import { type FilesUndo, undoBookmark, undoCopy, undoFolder, undoFromTrash, undoMove, undoNamedMove, undoNewFile, undoRename, undoRestore, undoTrash, undoWrite } from "./undo";
import { oldText } from "./oldText";
import { type PageFileActions, pageFileActions } from "./pageFiles";
import { type TwoFoldersActions, twoFoldersActions } from "./twofolders/actions";
import { type WordsActions, wordsActions } from "./words/readWords";
import { type InsideActions, insideActions } from "./words/searchWords";
import { type Kept as ManyKept, MANY_PREFIX, pruneMany, writeManyActions, type WriteManyActions } from "./writeMany";

export type FilesActions = TidyActions & WriteManyActions & KeepActions & PageFileActions & HandleActions & WordsActions & InsideActions & ArriveActions & MadeActions & CollectionActions & RulesActions & HistoryActions & TwoFoldersActions & {
  "files.list.v1": { input: { path?: string; includeHidden?: boolean; includeGit?: boolean } | undefined; output: { path: string; name: string; entries: FileEntry[] } };
  "files.search.v1": { input: { query: string; path?: string; maxDepth?: number; byteBudget?: number; includeHidden?: boolean; since?: number; until?: number; /** Folders whose name matches too. */ folders?: boolean; /** Names only: no file is opened. */ namesOnly?: boolean }; output: { results: SearchHit[]; bytesScanned: number; truncated: boolean; /** Files looked at by name only: a PDF, an Office file or a large one. `truncated` is true for them too. */ nameOnly: number; /** Something was not looked at at all. */ stopped: boolean } };
  "files.read.v1": { input: { path: string; maxBytes?: number; trackRecent?: boolean; /** Answer the text as it was read too, in `preview.source`, for a table file as for any other. */ source?: boolean }; output: { path: string; size: number; preview: ReturnType<typeof previewOf>; revision?: string } };
  "files.write.v1": { input: { path: string; content: string; checkpoint?: boolean; createDirs?: boolean; expectedRevision?: string }; output: { path: string; bytes: number; checkpointId?: string; revision?: string; undo?: FilesUndo } };
  "files.create.v1": { input: { path: string; content?: string }; output: { path: string; bytes: number; undo?: FilesUndo } };
  "files.folder.create.v1": { input: { path: string; ifTaken?: "number" }; output: { path: string; undo?: FilesUndo } };
  "files.rename.v1": { input: { path: string; name: string }; output: { path: string; from: string; trackingIncomplete?: true; undo?: FilesUndo } };
  "files.trash.v1": { input: { path: string; expectedRevision?: string; expectedState?: string }; output: { item: TrashItem; undo?: FilesUndo } };
  "files.trash.list.v1": { input: undefined; output: { items: TrashItem[] } };
  "files.trash.look.v1": { input: { id: string }; output: TrashLook };
  "files.trash.restore.v1": { input: { id: string }; output: { path: string; from: string; keptBoth: boolean; undo: FilesUndo } };
  "files.trash.empty.v1": { input: { /** Only these items, by their ids. Left out: all of Trash. */ ids?: string[] } | undefined; output: { removed: number } };
  "files.copy.v1": { input: { path: string; to?: string; addToName?: string }; output: { path: string; from: string; files: number; bytes: number; skipped: number; undo?: FilesUndo } };
  "files.move.v1": { input: { path: string; to: string; name?: string; makeFolder?: boolean }; output: { path: string; from: string; text: string; trackingIncomplete?: true; undo?: FilesUndo } };
  "files.recording.keep.v1": { input: { name: string; mediaType: RecordingType; data: string }; output: { path: string; name: string; bytes: number } };
  "files.recording.read.v1": { input: { path: string }; output: { path: string; mediaType: RecordingType; data: string; bytes: number } };
  "files.picture.keep.v1": { input: { name: string; mediaType: PictureType; data: string; source?: { url?: string; title?: string } }; output: { path: string; name: string; bytes: number } };
  "files.pdf.keep.v1": { input: { beside: string; name: string; data: string }; output: { path: string; name: string; bytes: number } };
  "files.picture.read.v1": { input: { path: string }; output: { path: string; mediaType: PictureType; data: string; bytes: number } };
  "files.checkpoint.create.v1": { input: { path: string; label?: string }; output: { checkpoint: Checkpoint; deduplicated: boolean } };
  "files.checkpoint.list.v1": { input: { path?: string; limit?: number } | undefined; output: { checkpoints: Checkpoint[] } };
  "files.checkpoint.diff.v1": { input: { id: string }; output: { checkpoint: Checkpoint; diff: string; currentExists: boolean; review: RestoreReview } };
  "files.checkpoint.restore.v1": { input: { id: string; review?: RestoreReview }; output: { restored: boolean; path: string; checkpointId: string; safetyCheckpointId?: string; undo?: FilesUndo } };
  "files.widget.recent.v1": { input: { limit?: number; folder?: string } | undefined; output: FilesWidget };
  "files.widget.folders.v1": { input: { folder?: string } | undefined; output: { choices: { value: string; label: string; hint?: string }[] } };
  "files.widget.checkpoints.v1": { input: { limit?: number } | undefined; output: FilesWidget };
  "files.bookmark.add.v1": { input: { path: string }; output: { bookmarks: string[]; undo?: FilesUndo } };
  "files.bookmark.remove.v1": { input: { path: string }; output: { bookmarks: string[]; undo?: FilesUndo } };
  "files.bookmark.list.v1": { input: undefined; output: { bookmarks: string[] } };
  "files.launcher.search.v1": { input: { query?: string } | undefined; output: LauncherAnswer };
};

/** What one item in Trash is: the start of a file's text, or the names a folder holds. Neither for a file that is not text. */
export type TrashLook = { id: string; kind: "file"; text?: string; more?: boolean } | { id: string; kind: "dir"; names: string[]; more: boolean };
const LOOK_CHARS = 1200, LOOK_NAMES = 20, LOOK_BYTES = 1_000_000;
type SearchHit = { path: string; kind: string; size: number; mtime?: number; snippet?: string; match: "name" | "text" };
type EntryWire = { name: string; kind: string; size: number; mtime?: number | null };
type StoredCheckpoint = Checkpoint & { pending?: true };
const MAX_SEARCH_DEPTH = 8, MAX_SEARCH_FILES = 2000, MAX_FILE_SCAN = 100_000, SEARCH_CONCURRENCY = 8;
/** A search by name goes on past the files it reads: a folder of tens of thousands of photos has the one that is looked for. */
const MAX_SEARCH_NAMES = 100_000, SEARCH_MS = 4000;
const MAX_KV_VALUE_BYTES = 1024 * 1024;
const CHECKPOINT_SIZE_ERROR = "This file is too large to checkpoint: Files keeps earlier versions of files up to about 1 MB.";
const ABANDONED_CHECKPOINT_MS = 60 * 60 * 1000;
const encoder = new TextEncoder();
const foldSearchCase = (text: string): string => text.toLowerCase().replace(/ς/g, "σ");
/** A name to search in, or the words for one. A Mac's older disks, its zips and git keep é as two letters; typed, it is one. */
const foldSearchName = (name: string): string => foldSearchCase(name.normalize("NFC"));
/** The words to look for in a text, in each way its accents can be written there. */
const waysWritten = (words: string): string[] => [...new Set([words, words.normalize("NFC"), words.normalize("NFD")].map(foldSearchCase))];
function originalMatchSpan(text: string, foldedLength: number, start: number, length: number): [number, number] {
  const end = start + length;
  if (text.length === foldedLength) return [start, end];
  let source = 0, folded = 0, originalStart = start;
  for (const ch of text) {
    const next = folded + ch.toLowerCase().length;
    if (folded <= start && start < next) originalStart = source;
    if (folded < end && end <= next) return [originalStart, source + ch.length];
    source += ch.length;
    folded = next;
  }
  return [start, end];
}

const kv = {
  get: async <T>(ctx: WorkerCtx, key: string): Promise<T | null> => (await ctx.cap<{ value?: T | null }>("storage.kv", "get", { key }))?.value ?? null,
  set: (ctx: WorkerCtx, key: string, value: unknown) => ctx.cap("storage.kv", "set", { key, value }),
  remove: (ctx: WorkerCtx, key: string) => ctx.cap("storage.kv", "delete", { key }),
  keys: async (ctx: WorkerCtx, prefix: string): Promise<string[]> => (await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix }))?.keys ?? [],
};
/** The bookmarks to read, and all that was stored to change: a list that cannot be read is never written over. */
const readBookmarks = (stored: unknown): string[] => Array.isArray(stored) ? stored.filter((p): p is string => typeof p === "string") : [];
function bookmarksToChange(stored: unknown): { bookmarks: string[]; odd: unknown[] } {
  if (stored !== null && stored !== undefined && !Array.isArray(stored)) throw coded("conflict", "Your bookmarks could not be read. Nothing was changed, and what was kept is still there. An update of Mini, or a backup, may bring them back.");
  return { bookmarks: readBookmarks(stored), odd: ((stored ?? []) as unknown[]).filter((p) => p && typeof p !== "string") };
}
const hostPath = (path: string) => path ? `${WORKSPACE}/${path}` : WORKSPACE;
const stat = (ctx: WorkerCtx, path: string) => ctx.cap<{ exists?: boolean; kind?: string; size?: number; mtime?: number | null; readonly?: boolean }>("host.fs", "stat", { path: hostPath(path) });
const listWire = async (ctx: WorkerCtx, path: string) => (await ctx.cap<{ entries?: EntryWire[] }>("host.fs", "list", { path: hostPath(path) })).entries ?? [];
const readWire = async (ctx: WorkerCtx, path: string) => ctx.cap<{ content: string; size?: number }>("host.fs", "read", { path: hostPath(path) });

const NOT_UTF8 = /not valid UTF-8 text\b/i;
/** What a file says that the host will not read as text, when it is text in an older form (oldText.ts). */
async function readOldText(ctx: WorkerCtx, path: string): Promise<string | null> {
  if (holdsNoWords(path) || wordsOutOfReach(path)) return null;
  const { content } = await ctx.cap<{ content: string }>("host.fs", "read", { path: hostPath(path), encoding: "base64" });
  return oldText(Uint8Array.from(atob(content), (c) => c.charCodeAt(0)));
}

/** Folders of a name search and how long it may take: it runs again as the person types, so it reads names only. */
const MAX_NAME_FOLDERS = 1500, NAME_SEARCH_MS = 4000;
const SKIPPED_FOLDERS = new Set(["node_modules", "target", "dist"]);

/** Files whose name (or, for a query with a slash, path) has every word, the nearest folders first. Hidden, blocked and trashed ones are left out. */
async function findByName(ctx: WorkerCtx, query: string, limit: number): Promise<FoundFile[]> {
  const words = foldSearchName(query).split(/\s+/).filter(Boolean), whole = query.includes("/");
  const found: FoundFile[] = [], until = Date.now() + NAME_SEARCH_MS;
  let queue = [""], folders = 0;
  while (queue.length && found.length < limit && folders < MAX_NAME_FOLDERS && Date.now() < until) {
    const batch = queue.slice(0, SEARCH_CONCURRENCY);
    queue = queue.slice(SEARCH_CONCURRENCY);
    folders += batch.length;
    // The workspace folder itself must answer; one further down that cannot be read is passed over.
    const lists = await Promise.all(batch.map(async (dir) => ({ dir, entries: await (dir ? listWire(ctx, dir).catch(() => []) : listWire(ctx, dir)) })));
    for (const { dir, entries } of lists) {
      for (const e of entries) {
        const path = joinPath(dir, e.name);
        if (e.name.startsWith(".") || e.name.includes("\\") || pathSafety(path).blocked || inTrash(path)) continue;
        if (e.kind === "dir") { if (!SKIPPED_FOLDERS.has(e.name)) queue.push(path); }
        else if (e.kind === "file" && words.every((w) => foldSearchName(whole ? path : e.name).includes(w))) found.push({ path, size: e.size });
      }
    }
  }
  return found.slice(0, limit);
}

async function checkpointRows(ctx: WorkerCtx): Promise<StoredCheckpoint[]> {
  try {
    const res = await ctx.cap<{ entries?: Array<{ key: string; value?: StoredCheckpoint | null }> }>("storage.kv", "getPrefix", { prefix: CHECKPOINT_PREFIX });
    if (res && Array.isArray(res.entries)) {
      return res.entries.map((e) => e?.value).filter((value): value is StoredCheckpoint => value !== null && value !== undefined);
    }
  } catch {
    // Fall back to list + get when the host/mock does not support getPrefix.
  }
  const keys = await kv.keys(ctx, CHECKPOINT_PREFIX);
  const records = await Promise.all(keys.map((key) => kv.get<StoredCheckpoint>(ctx, key)));
  return records.filter((value): value is StoredCheckpoint => value !== null);
}

function committedCheckpoints(records: StoredCheckpoint[]): Checkpoint[] {
  return records.filter((record) => !record.pending).sort((a, b) => b.createdAt - a.createdAt);
}

async function allCheckpoints(ctx: WorkerCtx): Promise<Checkpoint[]> {
  return committedCheckpoints(await checkpointRows(ctx));
}

async function getCheckpoint(ctx: WorkerCtx, id: string): Promise<Checkpoint> {
  const checkpoint = await kv.get<StoredCheckpoint>(ctx, CHECKPOINT_PREFIX + id);
  if (!checkpoint || checkpoint.pending) throw Object.assign(new Error("That checkpoint has expired or was removed."), { code: "not_found" });
  return checkpoint;
}

async function exchangePendingCheckpoint(ctx: WorkerCtx, pending: StoredCheckpoint, replacement: Checkpoint | null) {
  const result = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchange", {
    key: CHECKPOINT_PREFIX + pending.id,
    expected: { present: true, value: pending },
    replacement: replacement === null ? { present: false } : { present: true, value: replacement },
  });
  return result.swapped;
}

async function makeCheckpoint(ctx: WorkerCtx, path: string, label: string) {
  const r = await stat(ctx, path);
  if (!r.exists || r.kind !== "file") throw Object.assign(new Error(`${path} is not an existing file to checkpoint.`), { code: "invalid_input" });
  if ((r.size ?? 0) > MAX_KV_VALUE_BYTES) throw Object.assign(new Error(CHECKPOINT_SIZE_ERROR), { code: "invalid_input" });
  const { content } = await readWire(ctx, path);
  if (encoder.encode(JSON.stringify(content)).byteLength > MAX_KV_VALUE_BYTES) throw Object.assign(new Error(CHECKPOINT_SIZE_ERROR), { code: "invalid_input" });
  const hash = contentHash(content);
  const existingRows = await checkpointRows(ctx);
  const records = committedCheckpoints(existingRows);
  const existing = records.find((c) => c.path === path && c.hash === hash);
  if (existing) {
    const stored = await kv.get<string>(ctx, existing.contentKey);
    if (stored !== null && stored !== content) throw new Error("A checkpoint hash collision was detected; the file was not snapshotted.");
    if (stored === content) {
      return { checkpoint: existing, deduplicated: true };
    }
  }

  // Reserve the blob's only reference before writing it. Publication and abandonment compete on this row.
  const id = `cp_${crypto.randomUUID()}`;
  const pending = {
    id, path, hash, contentKey: SNAPSHOT_PREFIX + id, size: encoder.encode(content).byteLength,
    createdAt: Date.now(), label: label.trim().slice(0, 100) || "Checkpoint", pending: true,
  } satisfies StoredCheckpoint;
  await kv.set(ctx, CHECKPOINT_PREFIX + id, pending);
  await kv.set(ctx, pending.contentKey, content);
  const now = Math.max(Date.now(), (records[0]?.createdAt ?? 0) + 1);
  const { pending: _pending, ...metadata } = pending;
  const checkpoint: Checkpoint = { ...metadata, createdAt: now };
  if (!await exchangePendingCheckpoint(ctx, pending, checkpoint)) {
    throw new Error("The checkpoint expired before it could be saved. Try again.");
  }
  await prune(ctx, [...existingRows, checkpoint]);
  return { checkpoint, deduplicated: false };
}

async function prune(ctx: WorkerCtx, knownRows?: StoredCheckpoint[]) {
  // Enumerate blobs first so every candidate's reservation predates the row scan.
  // Historical blobs may have multiple references. New checkpoints never add references to those blobs.
  const snapshots = await kv.keys(ctx, SNAPSHOT_PREFIX);
  let rows: StoredCheckpoint[];
  if (knownRows) {
    const knownKeys = new Set(knownRows.map((row) => row.contentKey));
    rows = snapshots.every((key) => knownKeys.has(key)) ? knownRows : await checkpointRows(ctx);
  } else {
    rows = await checkpointRows(ctx);
  }
  const records = committedCheckpoints(rows);
  let count = records.length;
  let bytes = records.reduce((total, record) => total + record.size, 0);
  const removed = new Set<string>();
  for (const oldest of records.reverse()) {
    if (count <= MAX_CHECKPOINTS && bytes <= MAX_CHECKPOINT_TOTAL) break;
    await kv.remove(ctx, CHECKPOINT_PREFIX + oldest.id);
    removed.add(oldest.id);
    count--;
    bytes -= oldest.size;
  }
  const cutoff = Date.now() - ABANDONED_CHECKPOINT_MS;
  for (const row of rows) {
    if (row.pending && row.createdAt < cutoff && await exchangePendingCheckpoint(ctx, row, null)) {
      removed.add(row.id);
    }
  }
  const used = new Set(rows.filter((row) => !removed.has(row.id)).map((row) => row.contentKey));
  for (const key of snapshots) if (!used.has(key)) await kv.remove(ctx, key);
}

/** A moment in milliseconds that a search is limited by, or undefined when none was given. */
function changeTime(value: unknown, name: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) throw coded("invalid_input", `"${name}" must be a time in milliseconds.`);
  return value;
}

async function noteRecent(ctx: WorkerCtx, path: string, size: number, mtime = Date.now()) {
  try {
    const recent = await kv.get<{ path: string; size: number; mtime: number }[]>(ctx, RECENT_KEY) ?? [];
    const next = [{ path, size, mtime }, ...recent.filter((r) => r.path !== path)].slice(0, 50);
    await kv.set(ctx, RECENT_KEY, next);
  } catch {
    // Recent is optional: its failure must not hide a readable file or invalidate a completed write or restore.
  }
}

// A missing path is the caller's mistake, not a worker fault: give it a code so the host answers 404/400, not 500.
const coded = (code: "not_found" | "invalid_input" | "conflict", message: string) => Object.assign(new Error(message), { code });

function limitNumber(value: unknown, fallback: number, max: number) {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(1, Math.floor(value))) : fallback;
}

/** Bookmarks, Recent and checkpoints follow a renamed or moved file or folder (and anything inside it). False when some could not be updated. */
const retrack = async (ctx: WorkerCtx, from: string, to: string, kind?: string): Promise<boolean> =>
  !(await Promise.all([retrackAll(ctx, inside(from, to), to), followMark(ctx, from, to), followCollection(ctx, from, to), ...(kind === "dir" ? [retrackLists(ctx, inside(from, to))] : [])])).includes(false);

/** A folder moved: what a tidy, a call that wrote many files and the folder rules did in it can still be undone, by the lists they kept. */
async function retrackLists(ctx: WorkerCtx, moved: (path: string) => string): Promise<boolean> {
  try {
    const follow = async <T>(prefix: string, next: (row: T) => unknown) => {
      for (const key of await kv.keys(ctx, prefix)) {
        const row = await kv.get<T>(ctx, key), now = row ? next(row) : undefined;
        if (now) await kv.set(ctx, key, now);
      }
    };
    await Promise.all([
      follow(TIDY_PREFIX, (row: TidyKept | null) => isTidyKept(row) && movedTidy(row, moved)),
      follow(MANY_PREFIX, (row: Partial<ManyKept>) => typeof row.folder === "string" && Array.isArray(row.made) && moved(row.folder) !== row.folder && { ...row, folder: moved(row.folder), made: row.made.map(moved) }),
      follow(RUN_PREFIX, (row: unknown) => { const run = readRun(row); return run && movedRun(run, moved); }),
    ]);
    return true;
  } catch { return false; }
}

/** Where files came from (Labs: story/). */
const origins = originStore(kv);

/** Many at once, as a tidy moves them. */
const retrackMany = async (ctx: WorkerCtx, moved: (path: string) => string): Promise<boolean> => !(await Promise.all([retrackAll(ctx, moved), followMarks(ctx, moved), followCollections(ctx, moved)])).includes(false);

/** The same for many at once: `moved` answers where a path is now. */
async function retrackAll(ctx: WorkerCtx, moved: (path: string) => string, to?: string): Promise<boolean> {
  await origins.follow(ctx, moved, to);
  try {
    const [bookmarks, recent, rows, shared, kept] = await Promise.all([
      kv.get<unknown>(ctx, BOOKMARK_KEY),
      kv.get<{ path: string; size: number; mtime: number }[]>(ctx, RECENT_KEY),
      checkpointRows(ctx),
      Promise.all([kv.keys(ctx, MINE_PREFIX), kv.keys(ctx, SAVED_COPY_PREFIX)]),
      Promise.all([kv.keys(ctx, KEPT_PREFIX), kv.keys(ctx, PUT_BACK_PREFIX)]),
    ]);
    const writes: Promise<unknown>[] = [];
    // Which file is behind something the person shared, and where their copy of a shared file is (shelf/), noted on this device only.
    for (const key of shared.flat()) {
      const own = await kv.get<Record<string, { path?: unknown } | null>>(ctx, key);
      const next = Object.fromEntries(Object.entries(own ?? {}).map(([id, file]) => [id, typeof file?.path === "string" ? { ...file, path: moved(file.path) } : file]));
      if (own && JSON.stringify(next) !== JSON.stringify(own)) writes.push(kv.set(ctx, key, next));
    }
    // A kept folder is found again under its new name, and so is what was put back in it.
    for (const key of kept.flat()) {
      const row = await kv.get<{ path?: unknown; made?: string[] }>(ctx, key);
      if (typeof row?.path === "string" && row.path && moved(row.path) !== row.path) writes.push(kv.set(ctx, key, { ...row, path: moved(row.path), ...(row.made ? { made: row.made.map(moved) } : {}) }));
    }
    // Edits that were not saved wait for their file under its path.
    for (const key of await kv.keys(ctx, DRAFT_PREFIX)) {
      const draft = await kv.get<{ path?: unknown }>(ctx, key), to = typeof draft?.path === "string" ? moved(draft.path) : undefined;
      if (to !== undefined && to !== draft?.path) writes.push(kv.set(ctx, draftKey(to), { ...draft, path: to }).then(() => kv.remove(ctx, key)));
    }
    writes.push(...await handle.moved(ctx, moved));
    writes.push(rules.follow(ctx, moved)); // Folder rules (Labs: rules/)
    if (readBookmarks(bookmarks).some((p) => moved(p) !== p)) {
      // A bookmark left by something that had the new name before is the same one now: listed once.
      writes.push(kv.set(ctx, BOOKMARK_KEY, [...new Set((bookmarks as unknown[]).map((p) => typeof p === "string" ? moved(p) : p))]));
    }
    // The order of the bookmarks, and the files among them (start/).
    const pins = await kv.get<{ items?: unknown }>(ctx, PINS_KEY), ordered = readPins(pins);
    if (ordered.some((p) => moved(p.path) !== p.path)) writes.push(kv.set(ctx, PINS_KEY, { v: 1, items: ordered.map((p) => ({ ...p, path: moved(p.path) })) }));
    // How each folder is shown (views/).
    const views = movedViews(await kv.get<unknown>(ctx, VIEWS_KEY), moved);
    if (views) writes.push(kv.set(ctx, VIEWS_KEY, { v: 1, ...views }));
    // How the space changed (overtime/).
    const days = movedDays(await kv.get<unknown>(ctx, DAYS_KEY), moved);
    if (days) writes.push(kv.set(ctx, DAYS_KEY, days));
    if (recent?.some((r) => moved(r.path) !== r.path)) {
      const onto = new Set(recent.filter((r) => moved(r.path) !== r.path).map((r) => moved(r.path)));
      writes.push(kv.set(ctx, RECENT_KEY, recent.filter((r) => moved(r.path) !== r.path || !onto.has(r.path)).map((r) => ({ ...r, path: moved(r.path) }))));
    }
    for (const row of rows) {
      if (moved(row.path) !== row.path) {
        writes.push(kv.set(ctx, CHECKPOINT_PREFIX + row.id, { ...row, path: moved(row.path) }));
      }
    }
    // What was trashed out of a folder goes back into that folder, whatever its name is by then. Only the folder counts: a path like the item's own is another file now.
    for (const row of await trashRows(ctx)) {
      const old = row.home ?? row.from, folder = parentPath(old), now = folder && moved(folder);
      // A file that took the name of a folder that is gone is not that folder.
      if (!row.placeUnknown && now !== folder && (await stat(ctx, now)).kind === "dir") writes.push(kv.set(ctx, TRASH_PREFIX + row.id, { ...row, home: joinPath(now, leafOf(old)) }));
    }
    return !(await Promise.allSettled(writes)).some(result => result.status === "rejected");
  } catch {
    return false;
  }
}

/** One name to a Mac's or Windows' own disk: only capitals, or the way an accent is written, differ. */
const sameName = (a: string, b: string): boolean => a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();
const leafOf = (path: string) => path.split("/").at(-1) ?? path;
/** A copy's name with words added: "Plan.md" and "2026-12-24" give "Plan 2026-12-24.md". */
function nameWith(name: string, add: unknown, kind: string): string {
  if (add === undefined || add === null || add === "") return name;
  if (typeof add !== "string" || !add.trim()) throw coded("invalid_input", '"addToName" must be text.');
  const dot = kind === "dir" ? -1 : name.lastIndexOf("."), end = dot > 0 ? name.slice(dot) : "";
  return requireLeafName(`${dot > 0 ? name.slice(0, dot) : name} ${add.trim()}${end}`);
}
/** Trash, or the copies of kept folders (keepfolder/): the two folders Files manages itself, hidden and closed in the same way. */
const inTrash = (path: string) => path === TRASH_DIR || path.startsWith(`${TRASH_DIR}/`) || isKeptDir(path);
/** Two things moved to Trash in the same moment still have an order, so the last one is listed first. */
let lastTrashed = 0;
const trashTime = (): number => (lastTrashed = Math.max(Date.now(), lastTrashed + 1));
const TRASH_MANAGED = "Trash is managed by Files. Open Trash to put items back or empty it.";
const KEPT_MANAGED = "Kept versions are managed by Files. Open the folder in Files to put one back or delete it.";
const managed = (path: string) => coded("invalid_input", isKeptDir(path) ? KEPT_MANAGED : TRASH_MANAGED);
const TRASH_ID = /^t_[0-9a-z-]{1,64}$/i;
const isConflict = (error: unknown) => (error as { code?: unknown } | null)?.code === "conflict";

/**
 * A safe path that is not Trash or inside it, nor a kept folder. Only the Trash actions touch `.mini-trash`: anything else written, renamed
 * or listed there would leave Trash's list of what it holds out of step with the folder.
 */
function requireOutsideTrash(input: unknown): string {
  const path = requireSafePath(input);
  if (inTrash(path)) throw managed(path);
  return path;
}

/** The folder a widget was set to: undefined for none, "" for the workspace folder, null for one Files does not open. */
function chosenFolder(v: unknown): string | null | undefined {
  if (typeof v !== "string" || !v) return undefined;
  if (v === ROOT_CHOICE) return "";
  try { return requireOutsideTrash(v); } catch { return null; }
}

/** A path a person or an agent may copy, move or trash: inside the workspace, not blocked, not the workspace folder, not Trash. */
function requireItemPath(input: unknown, rootMessage: string): string {
  const path = requireSafePath(input);
  if (!path) throw coded("invalid_input", rootMessage);
  if (inTrash(path)) throw managed(path);
  return path;
}

/** The folder something is copied or moved into: it must exist, be a folder, and not be Trash. */
async function requireFolder(ctx: WorkerCtx, input: unknown): Promise<string> {
  const folder = requireSafePath(input);
  if (inTrash(folder)) throw managed(folder);
  if (folder) {
    const meta = await stat(ctx, folder);
    if (!meta.exists) throw coded("not_found", `The folder ${folder} does not exist.`);
    if (meta.kind !== "dir") throw coded("invalid_input", `${folder} is not a folder.`);
  }
  return folder;
}

/**
 * Rename `from` to `name` inside `folder`, or to the next free "name 2" when that is taken. The host refuses a rename
 * onto anything that exists (overwrite is never passed), so losing a race for a name means trying the next one.
 */
async function renameToFreeName(ctx: WorkerCtx, from: string, folder: string, name: string, kind: string): Promise<string> {
  // A disk can take two names for one that look different here, so a name it refused is not tried again.
  const refused: string[] = [];
  for (let attempt = 0; ; attempt++) {
    const taken = (await listWire(ctx, folder)).map((e) => e.name);
    const to = joinPath(folder, nextFreeName(name, [...taken, ...refused], kind));
    try {
      await ctx.cap("host.fs", "rename", { path: hostPath(from), to: hostPath(to) });
      return to;
    } catch (error) {
      if (!isConflict(error) || attempt >= 4) throw error;
      refused.push(leafOf(to));
    }
  }
}

type CopyPlan = { folders: string[]; files: { rel: string; size: number }[]; bytes: number; skipped: number };

/** Walk what would be copied without reading it, so a copy that is too big is refused before anything is written. */
async function planCopy(ctx: WorkerCtx, from: string, kind: string, size: number): Promise<CopyPlan> {
  const plan: CopyPlan = { folders: [], files: [], bytes: 0, skipped: 0 };
  const tooMany = () => coded("invalid_input", `This folder holds more than ${MAX_COPY_ITEMS} items, the most Files can copy at once. Nothing was copied.`);
  const add = (rel: string, name: string, bytes: number) => {
    if (bytes > MAX_COPY_FILE_BYTES) throw coded("invalid_input", `“${name}” is larger than ${formatBytes(MAX_COPY_FILE_BYTES)}, the most Files can copy. Nothing was copied.`);
    plan.files.push({ rel, size: bytes });
    plan.bytes += bytes;
    if (plan.bytes > MAX_COPY_TOTAL_BYTES) throw coded("invalid_input", `This folder is larger than ${formatBytes(MAX_COPY_TOTAL_BYTES)}, the most Files can copy at once. Nothing was copied.`);
  };
  if (kind !== "dir") { add("", leafOf(from), size); return plan; }
  const todo = [{ rel: "", depth: 0 }];
  for (let dir = todo.pop(); dir; dir = todo.pop()) {
    for (const entry of await listWire(ctx, dir.rel ? `${from}/${dir.rel}` : from)) {
      const rel = dir.rel ? `${dir.rel}/${entry.name}` : entry.name;
      // What Files never opens (secrets, keys), links and odd names stay behind; the caller is told how many.
      if (pathSafety(`${from}/${rel}`).blocked || entry.name.includes("\\") || (entry.kind !== "dir" && entry.kind !== "file") || dir.depth >= 32) { plan.skipped++; continue; }
      if (plan.folders.length + plan.files.length >= MAX_COPY_ITEMS) throw tooMany();
      if (entry.kind === "dir") { plan.folders.push(rel); todo.push({ rel, depth: dir.depth + 1 }); }
      else add(rel, entry.name, entry.size);
    }
  }
  return plan;
}

/** Trash rows, newest first. */
async function trashRows(ctx: WorkerCtx): Promise<TrashItem[]> {
  const keys = await kv.keys(ctx, TRASH_PREFIX);
  const rows = await Promise.all(keys.map((key) => kv.get<TrashItem>(ctx, key)));
  return rows.filter((row): row is TrashItem => !!row && typeof row.id === "string" && typeof row.from === "string" && typeof row.name === "string")
    .sort((a, b) => b.trashedAt - a.trashedAt || (a.id < b.id ? -1 : 1));
}

/** An item of the Trash folder that no row tells of: trashed from another workspace with this folder, or before Files' own storage was lost. */
async function strayItem(ctx: WorkerCtx, id: string): Promise<TrashItem | undefined> {
  const [entry] = await listWire(ctx, `${TRASH_DIR}/${id}`).catch(() => []);
  if (!entry || entry.name !== entry.name.trim() || /[\\/]/.test(entry.name) || pathSafety(entry.name).blocked || inTrash(entry.name)) return undefined;
  return { id, name: entry.name, from: entry.name, kind: entry.kind, size: entry.kind === "dir" ? 0 : entry.size, trashedAt: entry.mtime ?? 0, placeUnknown: true };
}

/** All that emptying Trash would delete, so nothing goes that the person was not shown. */
async function trashItems(ctx: WorkerCtx): Promise<TrashItem[]> {
  const rows = await trashRows(ctx), known = new Set(rows.map((row) => row.id)), stray: string[] = [];
  // A workspace without a folder, or with its disk away, still says what Files knows of.
  if ((await stat(ctx, TRASH_DIR).catch(() => undefined))?.exists) {
    for (const slot of await listWire(ctx, TRASH_DIR).catch(() => [])) if (slot.kind === "dir" && TRASH_ID.test(slot.name) && !known.has(slot.name)) stray.push(slot.name);
  }
  for (let i = 0; i < stray.length; i += SEARCH_CONCURRENCY) for (const item of await Promise.all(stray.slice(i, i + SEARCH_CONCURRENCY).map((id) => strayItem(ctx, id)))) if (item) rows.push(item);
  return rows;
}

/** An item that is in Trash, by its id. The row is Files' own, but it is checked like any other path before it is used. */
async function heldInTrash(ctx: WorkerCtx, id: unknown) {
  const gone = () => coded("not_found", "That item is no longer in Trash.");
  if (typeof id !== "string" || !TRASH_ID.test(id)) throw gone();
  const item = await kv.get<TrashItem>(ctx, TRASH_PREFIX + id) ?? await strayItem(ctx, id);
  if (!item || item.id !== id) throw gone();
  const from = requireItemPath(item.from, "That item is no longer in Trash."), home = item.home === undefined ? from : requireItemPath(item.home, "That item is no longer in Trash.");
  const name = item.name;
  if (typeof name !== "string" || !name || /[\\/]/.test(name) || name.includes("\0") || name === "." || name === "..") throw gone();
  const slot = `${TRASH_DIR}/${item.id}`, at = `${slot}/${name}`;
  const held = await stat(ctx, at);
  if (!held.exists) {
    // With no Trash folder at all the disk it is on may only be away: the row stays, or the item could not be put back later.
    if (!(await stat(ctx, TRASH_DIR)).exists) throw coded("not_found", "The Trash folder can’t be found right now. If this folder is on another disk, connect it and try again.");
    await kv.remove(ctx, TRASH_PREFIX + item.id);
    throw gone();
  }
  return { item, from, home, name, slot, at, held };
}

/** A new place in Trash. Each item gets its own folder, so two items with one name never meet. */
async function newSlot(ctx: WorkerCtx): Promise<{ id: string; slot: string; at: number }> {
  const id = `t_${crypto.randomUUID()}`;
  // Tell git to leave Trash alone. A convenience: Trash works without it.
  try { if (!(await stat(ctx, `${TRASH_DIR}/.gitignore`)).exists) await ctx.cap("host.fs", "create", { path: hostPath(`${TRASH_DIR}/.gitignore`), content: "*\n", createDirs: true }); } catch { /* optional */ }
  return { id, slot: `${TRASH_DIR}/${id}`, at: trashTime() };
}

/** What an item is like now: the names, sizes and times of the file or of all a folder holds, as one short text. Undefined when it holds too much to look through. */
async function stateOf(ctx: WorkerCtx, path: string): Promise<string | undefined> {
  const top = await stat(ctx, path);
  const seen = [`${top.kind}:${top.kind === "file" ? `${top.size}:${top.mtime}` : ""}`];
  const todo = top.kind === "dir" ? [""] : [];
  for (let dir = todo.pop(); dir !== undefined; dir = todo.pop()) {
    for (const entry of await listWire(ctx, dir ? `${path}/${dir}` : path)) {
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (seen.length > MAX_COPY_ITEMS * 2) return undefined;
      seen.push(`${rel}:${entry.kind}:${entry.kind === "file" ? `${entry.size}:${entry.mtime}` : ""}`);
      if (entry.kind === "dir") todo.push(rel);
    }
  }
  return contentHash(seen.sort().join("\n"));
}

const writeMany = writeManyActions({ stat, list: listWire, read: readWire, state: stateOf, hostPath, outsideTrash: requireOutsideTrash, recent: noteRecent, slot: newSlot, moved: async (ctx, from, to) => { await Promise.all([followMark(ctx, from, to), followCollection(ctx, from, to)]); }, kv });
const pageFiles = pageFileActions({ stat, list: listWire, read: readWire, state: stateOf, hostPath, outsideTrash: requireOutsideTrash, kv, prune: (ctx) => pruneMany(kv, ctx), saved: (ctx, path, size, source) => origins.note(ctx, { path, ...origins.page(source), by: keeper(ctx), size }) });
const arrive = arriveActions({ stat, list: listWire, state: stateOf, hostPath, outsideTrash: requireOutsideTrash, kv });
const keep = keepActions({ stat, list: listWire, hostPath, outsideTrash: requireOutsideTrash, slot: newSlot, kv });
const twoFolders = twoFoldersActions({ stat, list: listWire, hostPath, outsideTrash: requireOutsideTrash, slot: newSlot, kv, isConflict, blocked: (path) => pathSafety(path).blocked || inTrash(path), noted: (ctx, from, to, size) => origins.note(ctx, { path: to, how: "copy", of: [from], size }) });
const tidy = tidyActions({ list: listWire, hostPath, folder: requireFolder, renameToFreeName, retrack: retrackMany, isConflict, kv, skipped: SKIPPED_FOLDERS });
const rules = rulesActions({
  list: listWire, stat, hostPath, retrack: retrackMany, isConflict, kv, move: (ctx, input) => Promise.resolve(noted["files.move.v1"](input, byRule(ctx))),
  copy: (ctx, input) => Promise.resolve(noted["files.copy.v1"](input, byRule(ctx))), trash: (ctx, input) => Promise.resolve(noted["files.trash.v1"](input, byRule(ctx))),
});
const handle = handles({ itemPath: (input) => requireItemPath(input, "The workspace folder itself has no link."), stat, inTrash: async (ctx, id) => await kv.get(ctx, TRASH_PREFIX + id) !== null, kv });
const made = madeActions({ stat, list: listWire, hostPath, outsideTrash: requireOutsideTrash, recent: noteRecent, state: stateOf, isConflict });

/** An Undo that works from a list Files kept goes by what is on the disk. While that is away its place is empty, and the list would be spent on nothing. */
const onDisk = <I, O>(undo: (input: I, ctx: WorkerCtx) => Promise<O>) => async (input: I, ctx: WorkerCtx): Promise<O> => {
  if (!(await listWire(ctx, "")).length) throw coded("not_found", "The workspace folder is empty right now, so nothing was undone. If it is on another disk, connect it and try again.");
  return undo(input, ctx);
};
const collections = collectionActions({ stat, list: listWire, itemPath: (input) => requireItemPath(input, "The workspace folder itself cannot go into a collection.") });
const words = wordsActions({ stat, hostPath, outsideTrash: requireOutsideTrash });
const searchInside = insideActions({ list: listWire, outsideTrash: requireOutsideTrash, leftOut: (path) => pathSafety(path).blocked || inTrash(path), fold: foldSearchName, read: words.read });

/** Writes a kept file into a folder at the top of the workspace under a free name. It never replaces one. */
async function keepIn(ctx: WorkerCtx, at: string, what: string, name: string, data: string, source: unknown, damaged: () => Error): Promise<{ path: string; name: string; bytes: number }> {
  const folder = await stat(ctx, at);
  if (folder.exists && folder.kind !== "dir") throw coded("conflict", `${what} are kept in a folder named ${at}, but this workspace has a file with that name. Rename the file first.`);
  if (!folder.exists) await ctx.cap("host.fs", "mkdir", { path: hostPath(at), recursive: true });
  for (let attempt = 0; ; attempt++) {
    const free = nextFreeName(name, (await listWire(ctx, at)).map((e) => e.name)), path = requireOutsideTrash(joinPath(at, free));
    try {
      // "create" never replaces, and the host decodes the whole file before it makes it.
      await ctx.cap("host.fs", "create", { path: hostPath(path), content: data, encoding: "base64" });
      await origins.note(ctx, { path, ...origins.page(source as never), by: keeper(ctx), size: bytesOf(data) });
      return { path, name: free, bytes: bytesOf(data) };
    } catch (error) {
      const failure = error as { code?: unknown; message?: unknown } | null;
      if (failure?.code === "invalid_input" && /base64/i.test(String(failure.message))) throw damaged();
      // Something took the name first: nothing was written under it, so try the next one.
      if (attempt >= 4 || !(await stat(ctx, path)).exists) throw error;
    }
  }
}

const files = defineWorker<Omit<FilesActions, keyof HistoryActions>>({
  ...handle.actions,
  ...words.actions,
  ...searchInside,
  ...tidy,
  ...rules.actions,
  ...writeMany,
  ...pageFiles,
  ...arrive,
  ...keep,
  ...made,
  ...collections,
  ...twoFolders,
  "files.tidy.undo.v1": onDisk(tidy["files.tidy.undo.v1"]),
  "files.write.many.undo.v1": onDisk(writeMany["files.write.many.undo.v1"]),
  "files.folder.checkpoint.undo.v1": onDisk(keep["files.folder.checkpoint.undo.v1"]),

  async "files.list.v1"(input, ctx) {
    const path = requireOutsideTrash(input?.path ?? "");
    if (path) { const folder = await stat(ctx, path); if (!folder.exists || folder.kind !== "dir") throw coded(folder.exists ? "invalid_input" : "not_found", `${path} is not an accessible folder.`); }
    let wire = await listWire(ctx, path);
    if (await mendHalfDone(ctx, wire, (name) => hostPath(joinPath(path, name)))) wire = await listWire(ctx, path);
    const entries = wire.filter((entry) => input?.includeHidden || !entry.name.startsWith("."))
      .filter((entry) => input?.includeGit || entry.name !== ".git")
      .filter((entry) => path || !inTrash(entry.name))
      .map((entry) => {
        const rel = path ? `${path}/${entry.name}` : entry.name;
        // Listed names are literal: a backslash is not another directory separator inside one entry.
        const reason = entry.name.includes("\\")
          ? "Files cannot open names containing a literal backslash. Rename the item outside Mini."
          : rel !== rel.trim() ? SPACE_REASON : pathSafety(rel).reason;
        return { path: rel, name: entry.name, kind: entry.kind, size: entry.size, mtime: entry.mtime ?? null, hidden: entry.name.startsWith("."), blocked: !!reason, ...(reason ? { blockReason: reason } : {}) };
      });
    return { path, name: leafOf(path) || "Workspace", entries };
  },

  async "files.search.v1"(input, ctx) {
    // With `since` or `until`, only files last changed in that time count, and no words are needed: all of them are listed.
    const since = changeTime(input?.since, "since"), until = changeTime(input?.until, "until"), timed = since !== undefined || until !== undefined;
    if (typeof input?.query !== "string" || (!input.query.trim() && !timed)) throw Object.assign(new Error('Enter a file name or text to search for.'), { code: "invalid_input" });
    const query = foldSearchName(input.query.trim()), ways = waysWritten(input.query.trim());
    const start = requireSafePath(input.path ?? "");
    const depthLimit = limitNumber(input.maxDepth, 5, MAX_SEARCH_DEPTH);
    const budget = limitNumber(input.byteBudget, 1_000_000, 5_000_000);
    // The nearest folders first, and what tools fill with thousands of files (node_modules) after everything else.
    const todo = [{ path: start, depth: 0 }], late: typeof todo = [];
    const ends = Date.now() + SEARCH_MS;
    const results: SearchHit[] = [];
    const when = (entry: EntryWire) => typeof entry.mtime === "number" ? { mtime: entry.mtime } : {};
    let bytesScanned = 0, filesScanned = 0, filesRead = 0, nameOnly = 0, stopped = false;
    const goesOn = () => results.length < 200 && (filesScanned < MAX_SEARCH_FILES || (filesScanned < MAX_SEARCH_NAMES && Date.now() < ends));
    while (goesOn()) {
      const dir = todo.shift() ?? late.shift();
      if (!dir) break;
      let entries: EntryWire[];
      try {
        if (dir.path) {
          const folder = await stat(ctx, dir.path);
          if (!folder.exists || folder.kind !== "dir") { stopped = true; continue; }
        }
        entries = await listWire(ctx, dir.path);
      } catch { stopped = true; continue; }
      const toRead: { rel: string; entry: EntryWire }[] = [];
      for (const entry of entries) {
        if (filesScanned >= MAX_SEARCH_NAMES || results.length >= 200) { stopped = true; break; }
        const rel = dir.path ? `${dir.path}/${entry.name}` : entry.name;
        if (pathSafety(rel).blocked || (!input.includeHidden && entry.name.startsWith(".")) || entry.name === ".git" || inTrash(rel)) continue;
        if (entry.name.includes("\\")) { stopped = true; continue; }
        if (entry.kind === "dir") {
          if (input.folders === true && !timed && foldSearchName(entry.name).includes(query)) results.push({ path: rel, kind: "dir", size: 0, ...when(entry), match: "name" });
          if (dir.depth < depthLimit) (SKIPPED_FOLDERS.has(entry.name) ? late : todo).push({ path: rel, depth: dir.depth + 1 });
          else stopped = true;
          continue;
        }
        if (entry.kind !== "file") continue;
        filesScanned++;
        if (timed && !(typeof entry.mtime === "number" && entry.mtime >= (since ?? 0) && entry.mtime <= (until ?? Number.POSITIVE_INFINITY))) continue;
        const nameHit = foldSearchName(entry.name).includes(query);
        if (nameHit) {
          results.push({ path: rel, kind: entry.kind, size: entry.size, ...when(entry), match: "name" });
          if (results.length >= 200) { stopped = true; break; }
        } else if (input.namesOnly === true) {
          // Asked only what is called this: no file is opened.
        } else if (holdsNoWords(entry.name)) {
          // A picture, a sound, a zip: its name was all there is to look at.
        } else if (entry.size > MAX_FILE_SCAN || wordsOutOfReach(entry.name)) {
          nameOnly++;
        } else if (filesRead < MAX_SEARCH_FILES && bytesScanned + entry.size <= budget) {
          filesRead++;
          toRead.push({ rel, entry });
        } else {
          stopped = true;
        }
      }
      let idx = 0;
      while (idx < toRead.length && results.length < 200) {
        const batch: { rel: string; entry: EntryWire }[] = [];
        let plannedBytes = bytesScanned;
        while (idx < toRead.length && batch.length < SEARCH_CONCURRENCY) {
          const item = toRead[idx++];
          if (!item) break;
          if (plannedBytes + item.entry.size > budget) { stopped = true; continue; }
          plannedBytes += item.entry.size;
          batch.push(item);
        }
        if (!batch.length) break;
        const reads = await Promise.all(batch.map(async (item) => {
          try { return { item, content: (await readWire(ctx, item.rel)).content }; }
          catch (error) {
            const old = NOT_UTF8.test(String((error as { message?: unknown } | null)?.message)) ? await readOldText(ctx, item.rel).catch(() => null) : undefined;
            if (old) return { item, content: old };
            if (old === undefined) stopped = true; else nameOnly++;
            return null;
          }
        }));
        for (const read of reads) {
          if (!read) continue;
          bytesScanned += encoder.encode(read.content).byteLength;
          if (!read.content.includes("\0")) {
            const folded = foldSearchCase(read.content);
            const hit = ways.map((way) => ({ at: folded.indexOf(way), way })).filter(({ at }) => at >= 0).sort((a, b) => a.at - b.at)[0];
            if (hit) {
              const [start, end] = originalMatchSpan(read.content, folded.length, hit.at, hit.way.length);
              const snippet = read.content.slice(Math.max(0, start - 50), Math.min(read.content.length, end + 90)).replace(/\s+/g, " ");
              results.push({ path: read.item.rel, kind: read.item.entry.kind, size: read.item.entry.size, ...when(read.item.entry), snippet, match: "text" });
              if (results.length >= 200) { stopped = true; break; }
            }
          }
        }
      }
    }
    if (todo.length || late.length) stopped = true;
    if (timed) results.sort((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0));
    return { results, bytesScanned, truncated: stopped || nameOnly > 0, nameOnly, stopped };
  },

  async "files.read.v1"(input, ctx) {
    const path = requireSafePath(input?.path);
    const maxBytes = limitNumber(input.maxBytes, MAX_PREVIEW_BYTES, MAX_FILE_BYTES);
    const meta = await stat(ctx, path);
    if (!meta.exists) throw coded("not_found", `${path} no longer exists.`);
    if (meta.kind !== "file") throw Object.assign(new Error(`${path} is not a regular file.`), { code: "invalid_input" });
    const size = meta.size ?? 0;
    const recordRecent = () => input.trackRecent === false ? undefined : noteRecent(ctx, path, size, meta.mtime ?? Date.now());
    if (isPdf(path) || isImage(path)) { await recordRecent(); return { path, size, preview: previewOf(path, "", size) }; }
    if (size > maxBytes) return { path, size, preview: { kind: "oversize", size, summary: tooLarge(size) } };
    try {
      const { content } = await readWire(ctx, path);
      await recordRecent();
      const preview = previewOf(path, content, size, maxBytes);
      // A table is answered as rows, and one more copy of the text is for a caller who edits it: only when it is asked for.
      if (input.source === true && preview.kind !== "binary" && preview.kind !== "oversize") preview.source = content;
      return { path, size, preview, revision: contentHash(content) };
    } catch (error) {
      const failure = error as { code?: unknown; message?: unknown } | null;
      // A decode refusal is file information. A failed I/O operation must still be shown as a failed read with Retry.
      if ((failure?.code && failure.code !== "invalid_input") ||
          typeof failure?.message !== "string" || !/file is not valid UTF-8 text\b/i.test(failure.message)) throw error;
      const old = await readOldText(ctx, path).catch(() => null);
      if (old !== null) {
        await recordRecent();
        return { path, size, preview: { ...previewOf(path, old, size, maxBytes), older: true, hint: "This text is not UTF-8 (it is from an older program, or from Windows). It can be read here and not written: write what you change to a new file." } };
      }
      return { path, size, preview: { kind: "binary", size, summary: `Binary or unreadable file · ${formatBytes(size)}` } };
    }
  },

  async "files.write.v1"(input, ctx) {
    const path = requireOutsideTrash(input?.path);
    if (typeof input?.content !== "string") throw Object.assign(new Error('"content" must be text.'), { code: "invalid_input" });
    const bytes = encoder.encode(input.content).byteLength;
    if (bytes > MAX_FILE_BYTES) throw Object.assign(new Error(`Writes are limited to ${formatBytes(MAX_FILE_BYTES)}.`), { code: "invalid_input" });
    const before = await stat(ctx, path);
    if (before.exists && before.kind !== "file") throw Object.assign(new Error(`${path} is not a regular file and cannot be written here.`), { code: "invalid_input" });
    const expected = input.expectedRevision;
    // A guarded write's refusal carries `conflict`, so a caller (Mini's Agent, Stain's "Swap in the file too") can tell it
    // from any other failure; the words are as before.
    const stale = () => Object.assign(new Error("The file changed since you opened it. Review the current file before saving again."), { code: "conflict" });
    let checked: string | undefined;
    if (expected !== undefined) {
      if (typeof expected !== "string" || !/^[0-9a-f]{16}$/.test(expected) || !before.exists) throw stale();
      checked = (await readWire(ctx, path)).content;
      if (contentHash(checked) !== expected) throw stale();
    }
    let checkpointId: string | undefined, beforeHash: string | undefined;
    if (input.checkpoint !== false && before.exists && before.kind === "file") ({ id: checkpointId, hash: beforeHash } = (await makeCheckpoint(ctx, path, "Before write")).checkpoint);
    // Preflight only: host.fs.write is not an atomic compare-and-write against external processes.
    if (checked !== undefined && (await readWire(ctx, path)).content !== checked) throw stale();
    await ctx.cap("host.fs", "write", { path: hostPath(path), content: input.content, ...(input.createDirs ? { createDirs: true } : {}) });
    await noteRecent(ctx, path, bytes);
    if (!before.exists) await origins.note(ctx, { path, by: keeper(ctx), size: bytes });
    // One undo for the bar: the checkpoint just kept put back, or a file that was not there before moved to Trash, only while it still holds this text.
    const undo = before.exists ? undoWrite(path, checkpointId, beforeHash, input.content) : undoNewFile(path, input.content);
    return { path, bytes, ...(checkpointId ? { checkpointId } : {}), ...(expected === undefined ? {} : { revision: contentHash(input.content) }), ...(undo ? { undo } : {}) };
  },

  async "files.create.v1"(input, ctx) {
    const path = requireOutsideTrash(input?.path);
    const name = requireLeafName(path.split("/").at(-1));
    const content = input.content ?? "";
    if (typeof content !== "string") throw Object.assign(new Error('"content" must be text.'), { code: "invalid_input" });
    const bytes = encoder.encode(content).byteLength;
    if (bytes > MAX_FILE_BYTES) throw Object.assign(new Error(`Files are limited to ${formatBytes(MAX_FILE_BYTES)}.`), { code: "invalid_input" });
    const folder = parentPath(path);
    if (folder) {
      const parent = await stat(ctx, folder);
      if (!parent.exists || parent.kind !== "dir") throw coded("not_found", `The folder ${folder} does not exist.`);
    }
    if ((await stat(ctx, path)).exists) throw Object.assign(new Error(`"${name}" already exists in this folder.`), { code: "conflict" });
    await ctx.cap("host.fs", "create", { path: hostPath(path), content });
    await origins.note(ctx, { path, by: keeper(ctx), size: bytes });
    return { path, bytes, undo: undoNewFile(path, content) };
  },

  async "files.folder.create.v1"(input, ctx) {
    const path = requireOutsideTrash(input?.path);
    const name = requireLeafName(path.split("/").at(-1));
    const folder = parentPath(path);
    if (folder) {
      const parent = await stat(ctx, folder);
      if (!parent.exists || parent.kind !== "dir") throw coded("not_found", `The folder ${folder} does not exist.`);
    }
    if (input.ifTaken !== undefined && input.ifTaken !== null && input.ifTaken !== "number") throw coded("invalid_input", '"ifTaken" must be number.');
    const taken = () => coded("invalid_input", `"${name}" already exists in this folder.`);
    for (let attempt = 0; ; attempt++) {
      const at = input.ifTaken === "number" ? joinPath(folder, nextFreeName(name, (await listWire(ctx, folder)).map((e) => e.name), "dir")) : path;
      if ((await stat(ctx, at)).exists) throw taken();
      // One made by someone else since the look above is answered with created: false, and is not this one.
      const made = await ctx.cap<{ created?: boolean }>("host.fs", "mkdir", { path: hostPath(at), recursive: false });
      if (made?.created !== true) { if (input.ifTaken === "number" && attempt < 4) continue; throw taken(); }
      // Its undo moves it to Trash only while it is as empty as it was made.
      const state = await stateOf(ctx, at).catch(() => undefined);
      return { path: at, ...(state ? { undo: undoFolder(at, state) } : {}) };
    }
  },

  async "files.rename.v1"(input, ctx) {
    const from = requireOutsideTrash(input?.path);
    if (!from) throw Object.assign(new Error("The workspace folder itself cannot be renamed."), { code: "invalid_input" });
    const name = requireLeafName(input.name);
    const to = requireOutsideTrash(joinPath(parentPath(from), name));
    if (to === from) return { path: to, from };
    const source = await stat(ctx, from);
    if (!source.exists) throw coded("not_found", `${from} no longer exists.`);
    // A rename of only capitals ("a.txt" -> "A.txt"), or of how an accent is written, stats as "existing" on a disk that takes both for one name, so ask the folder listing for the exact name.
    const caseOnly = sameName(name, leafOf(from));
    const taken = caseOnly ? (await listWire(ctx, parentPath(from))).some((e) => e.name === name) : (await stat(ctx, to)).exists;
    if (taken) throw Object.assign(new Error(`"${name}" already exists in this folder.`), { code: "conflict" });
    if (caseOnly) {
      // The host never replaces a folder and treats the lowercase twin as existing, so hop through a temporary name.
      const half = await halfName(ctx, "rename", leafOf(from)), temp = joinPath(parentPath(from), half.temp);
      try { await ctx.cap("host.fs", "rename", { path: hostPath(from), to: hostPath(temp) }); } catch (e) { await half.done(); throw e; }
      try { await ctx.cap("host.fs", "rename", { path: hostPath(temp), to: hostPath(to) }); }
      catch (e) {
        try { await ctx.cap("host.fs", "rename", { path: hostPath(temp), to: hostPath(from) }); }
        catch {
          // What was written down stays: a later look at the folder tries once more (halfDone.ts).
          throw new Error(`Files could not finish or roll back the rename. Your item may still be under the temporary name “${temp}”. Check it before trying again.`);
        }
        await half.done();
        throw e;
      }
      await half.done();
    } else {
      await ctx.cap("host.fs", "rename", { path: hostPath(from), to: hostPath(to) });
    }
    // The disk rename is already confirmed, even if updating Files' saved references fails independently.
    const tracked = await retrack(ctx, from, to, source.kind);
    if (source.kind === "file") await origins.renamed(ctx, from, to);
    if (!tracked) return { path: to, from, trackingIncomplete: true };
    const undo = undoRename(from, to);
    return { path: to, from, ...(undo ? { undo } : {}) };
  },

  async "files.trash.v1"(input, ctx) {
    const from = requireItemPath(input?.path, "The workspace folder itself cannot be moved to Trash.");
    const source = await stat(ctx, from);
    if (!source.exists) throw coded("not_found", `${from} no longer exists.`);
    // The undo of a new file or a copy names it as it was made: one changed since is left alone.
    const changed = () => Object.assign(new Error(`“${leafOf(from)}” changed since, so it was left as it is.`), { code: "conflict" });
    if (input.expectedRevision !== undefined && (source.kind !== "file" || await readWire(ctx, from).then((r) => contentHash(r.content), () => undefined) !== input.expectedRevision)) throw changed();
    if (input.expectedState !== undefined && await stateOf(ctx, from) !== input.expectedState) throw changed();
    const name = leafOf(from);
    const { id, slot, at } = await newSlot(ctx);
    const item: TrashItem = { id, name, from, kind: source.kind ?? "file", size: source.kind === "dir" ? 0 : source.size ?? 0, trashedAt: at };
    // The row is written first: a move that succeeds is then always listed, and a move that fails takes its row back.
    await ctx.cap("host.fs", "mkdir", { path: hostPath(slot), recursive: true });
    try {
      await kv.set(ctx, TRASH_PREFIX + id, item);
      await ctx.cap("host.fs", "rename", { path: hostPath(from), to: hostPath(`${slot}/${name}`) });
    } catch (error) {
      try { await kv.remove(ctx, TRASH_PREFIX + id); await ctx.cap("host.fs", "remove", { path: hostPath(slot) }); } catch { /* an empty slot is harmless */ }
      if (OTHER_DISK.test(String((error as { message?: unknown } | null)?.message))) throw coded("invalid_input", `“${name}” is on another disk than Trash, so Files can’t move it there. It was left where it is.`);
      throw error;
    }
    // Its mark (flags/) goes to Trash and comes back with it.
    await Promise.all([followMark(ctx, from, `${slot}/${name}`), followCollection(ctx, from, `${slot}/${name}`)]);
    try {
      const recent = await kv.get<{ path: string; size: number; mtime: number }[]>(ctx, RECENT_KEY);
      const kept = recent?.filter((r) => r.path !== from && !r.path.startsWith(`${from}/`));
      if (recent && kept && kept.length !== recent.length) await kv.set(ctx, RECENT_KEY, kept);
    } catch { /* Recent is optional. */ }
    await handle.trashed(ctx, from, id);
    await origins.follow(ctx, inside(from, `${slot}/${name}`));
    return { item, undo: undoTrash(item) };
  },

  async "files.trash.list.v1"(_input, ctx) {
    return { items: await trashItems(ctx) };
  },

  async "files.trash.look.v1"(input, ctx) {
    const { item, held, at } = await heldInTrash(ctx, input?.id);
    if ((held.kind ?? item.kind) === "dir") {
      const names = (await listWire(ctx, at)).filter((entry) => !entry.name.startsWith(".")).map((entry) => entry.name);
      return { id: item.id, kind: "dir", names: names.slice(0, LOOK_NAMES), more: names.length > LOOK_NAMES };
    }
    if (isImage(item.name) || isPdf(item.name) || holdsNoWords(item.name) || (held.size ?? 0) > LOOK_BYTES) return { id: item.id, kind: "file" };
    let content: string;
    try { ({ content } = await readWire(ctx, at)); }
    catch (error) { if (/not valid UTF-8 text\b/i.test(String((error as { message?: unknown } | null)?.message))) return { id: item.id, kind: "file" }; throw error; }
    if (content.includes("\0")) return { id: item.id, kind: "file" };
    return { id: item.id, kind: "file", text: content.slice(0, LOOK_CHARS).replace(/[\uD800-\uDBFF]$/, ""), more: content.length > LOOK_CHARS };
  },

  async "files.trash.restore.v1"(input, ctx) {
    const { item, from, home, name, slot, held } = await heldInTrash(ctx, input?.id);
    const folder = parentPath(home);
    if (folder) {
      const parent = await stat(ctx, folder);
      // Where the folder is gone, one above it may be a file now, and nothing can be made inside that.
      for (let above = folder, at = parent; above; above = parentPath(above), at = above ? await stat(ctx, above) : at) {
        if (at.exists && at.kind !== "dir") throw coded("invalid_input", `“${name}” cannot go back: ${above} is a file now, not a folder. Rename that file, then put this back. It is still in Trash.`);
        if (at.exists) break;
      }
      if (!parent.exists) await ctx.cap("host.fs", "mkdir", { path: hostPath(folder), recursive: true });
    }
    const path = await renameToFreeName(ctx, `${slot}/${name}`, folder, leafOf(home), held.kind ?? item.kind);
    await Promise.all([followMark(ctx, `${slot}/${name}`, path), followCollection(ctx, `${slot}/${name}`, path)]);
    try { await ctx.cap("host.fs", "remove", { path: hostPath(slot) }); } catch { /* an empty slot is harmless */ }
    await kv.remove(ctx, TRASH_PREFIX + item.id);
    await handle.restored(ctx, from, item.id, path);
    await origins.follow(ctx, inside(`${slot}/${name}`, path), path);
    return { path, from, keptBoth: path !== home, undo: undoFromTrash(path) };
  },

  async "files.trash.empty.v1"(input, ctx) {
    const ids = input?.ids;
    if (ids !== undefined && (!Array.isArray(ids) || !ids.every((id) => typeof id === "string" && TRASH_ID.test(id)))) throw coded("invalid_input", '"ids" must be the ids of items in Trash.');
    // With ids, what came to Trash after the person looked stays there.
    const asked = ids && new Set(ids), wanted = (id: string) => !asked || asked.has(id);
    let slots: EntryWire[] = [];
    if ((await stat(ctx, TRASH_DIR)).exists) slots = (await listWire(ctx, TRASH_DIR)).filter((entry) => entry.name !== ".gitignore");
    // With the disk away its place is there and empty: what Files knows of Trash is needed when it is back.
    else if ((await kv.keys(ctx, TRASH_PREFIX)).length && !(await listWire(ctx, "")).length) throw coded("not_found", "The workspace folder is empty right now, so Trash was not emptied. If it is on another disk, connect it and try again.");
    const left = new Set<string>();
    let removed = 0, failed = 0;
    for (const slot of slots) {
      if (!wanted(slot.name)) { left.add(slot.name); continue; }
      // Only ever a direct child of the Trash folder, by the exact name the host listed.
      if (!slot.name || /[\\/]/.test(slot.name) || slot.name === "." || slot.name === "..") { left.add(slot.name); failed++; continue; }
      try { await ctx.cap("host.fs", "remove", { path: hostPath(`${TRASH_DIR}/${slot.name}`), recursive: true }); removed++; }
      catch { left.add(slot.name); failed++; }
    }
    // A row is written before its item arrives, so one that was not asked for stays even with nothing under it yet.
    for (const key of await kv.keys(ctx, TRASH_PREFIX)) { const id = key.slice(TRASH_PREFIX.length); if (!wanted(id)) left.add(id); else if (!left.has(id)) await kv.remove(ctx, key); }
    await origins.emptied(ctx, left);
    await dropTrashed(ctx, left);
    if (failed) throw new Error(`Files could not delete ${failed} ${failed === 1 ? "item" : "items"} from Trash.${asked?.size === 1 ? "" : " The rest of Trash was emptied."}`);
    return { removed };
  },

  async "files.copy.v1"(input, ctx) {
    const from = requireItemPath(input?.path, "The workspace folder itself cannot be copied.");
    const folder = input.to === undefined ? parentPath(from) : await requireFolder(ctx, input.to);
    if (folder === from || folder.startsWith(`${from}/`)) throw coded("invalid_input", "A folder cannot be copied into itself.");
    const source = await stat(ctx, from);
    if (!source.exists) throw coded("not_found", `${from} no longer exists.`);
    if (source.kind !== "dir" && source.kind !== "file") throw coded("invalid_input", `${from} is a link, which Files does not copy.`);
    const name = nameWith(leafOf(from), input.addToName, source.kind);
    const plan = await planCopy(ctx, from, source.kind, source.size ?? 0);
    const copyFile = async (rel: string, to: string) => {
      // base64 both ways, so a picture or any other file that is not text arrives byte for byte. "create" never replaces.
      const { content } = await ctx.cap<{ content: string }>("host.fs", "read", { path: hostPath(rel ? `${from}/${rel}` : from), encoding: "base64" });
      await ctx.cap("host.fs", "create", { path: hostPath(to), content, encoding: "base64" });
    };
    let to = "", copied = source.kind === "dir" ? 0 : 1;
    if (source.kind === "dir") {
      // Under a hidden name until all of it is there (halfDone.ts).
      const half = await halfName(ctx, "copying", name), temp = joinPath(folder, half.temp), until = Date.now() + COPY_ENDS_MS;
      try {
        const made = await ctx.cap<{ created?: boolean }>("host.fs", "mkdir", { path: hostPath(temp), recursive: false });
        if (made?.created === false) throw new Error("Try again.");
        for (const rel of plan.folders) await ctx.cap("host.fs", "mkdir", { path: hostPath(`${temp}/${rel}`), recursive: true });
        for (const file of plan.files) {
          if (Date.now() > until) throw new Error("It took longer than five minutes. Copy its folders one at a time.");
          try { await copyFile(file.rel, `${temp}/${file.rel}`); copied++; }
          catch (error) {
            // The host itself keeps some credential files closed. Those stay behind like the ones Files blocks.
            if ((error as { code?: unknown } | null)?.code !== "forbidden") throw error;
            plan.skipped++; plan.bytes -= file.size;
          }
        }
        to = await renameToFreeName(ctx, temp, folder, name, "dir");
      } catch (error) {
        const why = (error as { message?: unknown } | null)?.message;
        const tail = typeof why === "string" && why ? ` ${why}` : "";
        // Nothing else has this name, so removing it only removes this call's own partial copy.
        try { if ((await stat(ctx, temp)).exists) await ctx.cap("host.fs", "remove", { path: hostPath(temp), recursive: true }); }
        catch { throw new Error(`Files could not finish copying “${name}”. A partial copy may remain, hidden, at ${temp}.${tail}`); }
        await half.done();
        throw new Error(`Files could not finish copying “${name}”, so the partial copy was removed.${tail}`);
      }
      await half.done();
    } else for (let attempt = 0; !to; attempt++) {
      const candidate = joinPath(folder, nextFreeName(name, (await listWire(ctx, folder)).map((e) => e.name), source.kind));
      try { await copyFile("", candidate); to = candidate; }
      catch (error) {
        // Something took the name first: nothing was written under it, so try the next one.
        if (attempt >= 4 || !(await stat(ctx, candidate)).exists) throw error;
      }
    }
    if (source.kind === "file") await origins.note(ctx, { path: to, how: "copy", of: [from], size: source.size ?? 0 });
    const state = await stateOf(ctx, to).catch(() => undefined);
    return { path: to, from, files: copied, bytes: plan.bytes, skipped: plan.skipped, ...(state ? { undo: undoCopy(to, state) } : {}) };
  },

  async "files.move.v1"(input, ctx): Promise<FilesActions["files.move.v1"]["output"]> {
    const from = requireItemPath(input?.path, "The workspace folder itself cannot be moved.");
    const source = input.name || input.makeFolder === true ? await stat(ctx, from) : undefined;
    if (source && !source.exists) throw coded("not_found", `${from} no longer exists.`);
    // The name is looked at before a folder is made for it.
    const had = leafOf(from), name = nameFor(had, input.name, source?.kind ?? "file");
    const asked = requireOutsideTrash(input.to);
    if (asked === from || asked.startsWith(`${from}/`)) throw coded("invalid_input", "A folder cannot be moved into itself.");
    const folder = input.makeFolder === true ? await folderFor(ctx, asked, { list: listWire, hostPath }) : await requireFolder(ctx, asked);
    if (folder === parentPath(from) && name === had) throw coded("invalid_input", `“${had}” is already in that folder.`);
    if (folder === parentPath(from) && sameName(name, had)) {
      // Only its capitals change: its own name is not in its way, so it is a rename, which knows how a disk takes that.
      const { path, undo, trackingIncomplete } = await files["files.rename.v1"]({ path: from, name }, ctx);
      return { path, from, text: `Renamed “${had}” to “${name}”.`, ...(trackingIncomplete ? { trackingIncomplete } : {}), ...(undo ? { undo } : {}) };
    }
    const kind = (source ?? await stat(ctx, from)), to = kind.exists ? await renameToFreeName(ctx, from, folder, name, kind.kind ?? "file") : undefined;
    if (to === undefined) throw coded("not_found", `${from} no longer exists.`);
    const text = `Moved “${had}” to ${folder || "the workspace folder"}${leafOf(to) === had ? "" : ` as “${leafOf(to)}”`}.`;
    const tracked = await retrack(ctx, from, to, kind.kind);
    if (kind.kind === "file") await origins.renamed(ctx, from, to);
    if (!tracked) return { path: to, from, text, trackingIncomplete: true };
    const undo = name === had ? undoMove(from, to) : undoNamedMove(from, to);
    return { path: to, from, text, ...(undo ? { undo } : {}) };
  },

  async "files.picture.keep.v1"(input, ctx) {
    if (typeof input?.name !== "string") throw coded("invalid_input", "Give the picture a name.");
    const type: unknown = input.mediaType, data: unknown = input.data;
    if (!isPictureType(type)) throw coded("invalid_input", "Files keeps PNG, JPEG, WebP and GIF pictures. This is another kind of file.");
    const source = pictureSource(input.source);
    if (!source) throw coded("invalid_input", "“source” must say where the picture came from as { url, title }.");
    if (typeof data !== "string" || !data) throw coded("invalid_input", "There is no picture to keep.");
    if (bytesOf(data) > MAX_PICTURE_BYTES) throw coded("invalid_input", `This picture is larger than ${formatBytes(MAX_PICTURE_BYTES)}, the most Files can keep.`);
    const damaged = () => coded("invalid_input", "This picture arrived damaged, so it was not kept.");
    const head = data.length % 4 ? null : firstBytes(data, 16);
    if (!head) throw damaged();
    if (pictureTypeOf(head) !== type) throw coded("invalid_input", `This is not a ${kindWord(type)} picture, so it was not kept.`);
    return keepIn(ctx, PICTURES_FOLDER, "Pictures", pictureName(input.name, type, source.title), data, input.source, damaged);
  },

  async "files.recording.keep.v1"(input, ctx) {
    if (typeof input?.name !== "string") throw coded("invalid_input", "Give the recording a name.");
    const type: unknown = input.mediaType, data: unknown = input.data;
    if (!isRecordingType(type)) throw coded("invalid_input", "Files keeps WebM, Ogg and MP4 sound recordings. This is another kind of file.");
    if (typeof data !== "string" || !data) throw coded("invalid_input", "There is no recording to keep.");
    if (bytesOf(data) > MAX_PICTURE_BYTES) throw coded("invalid_input", `This recording is larger than ${formatBytes(MAX_PICTURE_BYTES)}, the most Files can keep.`);
    const damaged = () => coded("invalid_input", "This recording arrived damaged, so it was not kept.");
    const head = data.length % 4 ? null : firstBytes(data, 16);
    if (!head) throw damaged();
    if (recordingTypeOf(head) !== type) throw coded("invalid_input", "This is not the kind of recording it says it is, so it was not kept.");
    return keepIn(ctx, RECORDINGS_FOLDER, "Recordings", recordingName(input.name, type), data, undefined, damaged);
  },

  async "files.recording.read.v1"(input, ctx) {
    const path = requireOutsideTrash(input?.path);
    if (!path) throw coded("invalid_input", "Name the recording to read.");
    const meta = await stat(ctx, path);
    if (!meta.exists) throw coded("not_found", `${path} no longer exists.`);
    if (meta.kind !== "file") throw coded("invalid_input", `${path} is not a recording.`);
    if ((meta.size ?? 0) > MAX_PICTURE_BYTES) throw coded("invalid_input", `${path} is larger than ${formatBytes(MAX_PICTURE_BYTES)}, the most Files can play here.`);
    // The start first, so a file that is not a recording is never handed over, or read whole.
    const start = await ctx.cap<{ data?: string; content?: string }>("host.fs", "read", { path: hostPath(path), offset: 0, length: 16, encoding: "base64" });
    const mediaType = recordingTypeOf(firstBytes(start.data ?? start.content ?? "", 16));
    if (!mediaType) throw coded("invalid_input", `${path} is not a WebM, Ogg or MP4 recording.`);
    const { content } = await ctx.cap<{ content: string }>("host.fs", "read", { path: hostPath(path), encoding: "base64" });
    if (recordingTypeOf(firstBytes(content, 16)) !== mediaType) throw coded("conflict", `${path} changed while it was being read. Try again.`);
    return { path, mediaType, data: content, bytes: bytesOf(content) };
  },

  async "files.pdf.keep.v1"(input, ctx) {
    if (typeof input?.name !== "string") throw coded("invalid_input", "Give the PDF a name.");
    const beside = requireOutsideTrash(input.beside), data: unknown = input.data;
    if (!/\.pdf$/i.test(beside) || !(await stat(ctx, beside)).exists) throw coded("not_found", "The PDF this copy goes beside is not there any more.");
    if (typeof data !== "string" || !data) throw coded("invalid_input", "There is no PDF to keep.");
    if (bytesOf(data) > MAX_PDF_BYTES) throw coded("invalid_input", `This PDF is larger than ${formatBytes(MAX_PDF_BYTES)}, the most Files can keep.`);
    const damaged = () => coded("invalid_input", "This PDF arrived damaged, so it was not kept.");
    const head = data.length % 4 ? null : firstBytes(data, 8);
    if (!isPdfHead(head)) throw damaged();
    const folder = beside.includes("/") ? beside.slice(0, beside.lastIndexOf("/")) : "", name = pdfName(input.name);
    for (let attempt = 0; ; attempt++) {
      const free = nextFreeName(name, (await listWire(ctx, folder)).map((e) => e.name)), path = requireOutsideTrash(joinPath(folder, free));
      try {
        await ctx.cap("host.fs", "create", { path: hostPath(path), content: data, encoding: "base64" });
        await origins.note(ctx, { path, how: "keep", of: [beside], size: bytesOf(data) });
        return { path, name: free, bytes: bytesOf(data) };
      } catch (error) {
        const failure = error as { code?: unknown; message?: unknown } | null;
        if (failure?.code === "invalid_input" && /base64/i.test(String(failure.message))) throw damaged();
        // Something took the name first: nothing was written under it, so try the next one.
        if (attempt >= 4 || !(await stat(ctx, path)).exists) throw error;
      }
    }
  },

  async "files.picture.read.v1"(input, ctx) {
    const path = requireOutsideTrash(input?.path);
    if (!path) throw coded("invalid_input", "Name the picture to read.");
    const meta = await stat(ctx, path);
    if (!meta.exists) throw coded("not_found", `${path} no longer exists.`);
    if (meta.kind !== "file") throw coded("invalid_input", `${path} is not a picture.`);
    if ((meta.size ?? 0) > MAX_PICTURE_BYTES) throw coded("invalid_input", `${path} is larger than ${formatBytes(MAX_PICTURE_BYTES)}, the most Files can show.`);
    // The start first, so a file that is not a picture is never handed over, or read whole.
    const start = await ctx.cap<{ data?: string; content?: string }>("host.fs", "read", { path: hostPath(path), offset: 0, length: 16, encoding: "base64" });
    const mediaType = pictureTypeOf(firstBytes(start.data ?? start.content ?? "", 16));
    if (!mediaType) throw coded("invalid_input", `${path} is not a PNG, JPEG, WebP or GIF picture.`);
    const { content } = await ctx.cap<{ content: string }>("host.fs", "read", { path: hostPath(path), encoding: "base64" });
    if (pictureTypeOf(firstBytes(content, 16)) !== mediaType) throw coded("conflict", `${path} changed while it was being read. Try again.`);
    return { path, mediaType, data: content, bytes: bytesOf(content) };
  },

  async "files.checkpoint.create.v1"(input, ctx) {
    const path = requireOutsideTrash(input?.path);
    return makeCheckpoint(ctx, path, input.label ?? "Checkpoint");
  },

  async "files.checkpoint.list.v1"(input, ctx) {
    const path = input?.path === undefined ? undefined : requireSafePath(input.path);
    const limit = limitNumber(input?.limit, 100, 100);
    return { checkpoints: (await allCheckpoints(ctx)).filter((c) => path === undefined || c.path === path).slice(0, limit) };
  },

  async "files.checkpoint.diff.v1"(input, ctx) {
    const checkpoint = await getCheckpoint(ctx, input.id);
    const path = requireSafePath(checkpoint.path);
    const original = await kv.get<string>(ctx, checkpoint.contentKey);
    if (original === null) throw Object.assign(new Error("The checkpoint content is no longer available."), { code: "conflict" });
    const currentMeta = await stat(ctx, path);
    if (currentMeta.exists && currentMeta.kind !== "file") throw Object.assign(new Error(`${path} is no longer a regular file.`), { code: "conflict" });
    let current = "";
    if (currentMeta.exists && currentMeta.kind === "file") current = (await readWire(ctx, path)).content;
    return { checkpoint, diff: unifiedDiff(original, current), currentExists: !!currentMeta.exists, review: { path, currentHash: currentMeta.exists ? contentHash(current) : null } };
  },

  async "files.checkpoint.restore.v1"(input, ctx) {
    const checkpoint = await getCheckpoint(ctx, input.id);
    const path = requireOutsideTrash(checkpoint.path);
    const content = await kv.get<string>(ctx, checkpoint.contentKey);
    if (content === null) throw Object.assign(new Error("The checkpoint content is no longer available."), { code: "conflict" });
    const current = await stat(ctx, path);
    if (current.exists && current.kind !== "file") throw Object.assign(new Error(`${path} is no longer a regular file and cannot be restored safely.`), { code: "conflict" });
    const review = input.review;
    let checkedText: string | undefined;
    const stale = () => new Error("The file changed since you reviewed this checkpoint. Compare again before restoring.");
    if (review !== undefined) {
      if (!review || review.path !== path || (review.currentHash !== null && typeof review.currentHash !== "string")) throw stale();
      if (current.exists) checkedText = (await readWire(ctx, path)).content;
      if ((checkedText === undefined ? null : contentHash(checkedText)) !== review.currentHash) throw stale();
    }
    let safetyCheckpointId: string | undefined, beforeHash: string | undefined;
    if (current.exists && current.kind === "file") ({ id: safetyCheckpointId, hash: beforeHash } = (await makeCheckpoint(ctx, path, "Before restore")).checkpoint);
    if (review && review.currentHash === null) {
      // A file created since review must not be overwritten.
      await ctx.cap("host.fs", "create", { path: hostPath(path), content, createDirs: true });
    } else {
      // Recheck after the safety checkpoint too. This is preflight, not an atomic compare-and-write.
      if (review && (await readWire(ctx, path)).content !== checkedText) throw stale();
      await ctx.cap("host.fs", "write", { path: hostPath(path), content, createDirs: true });
    }
    await noteRecent(ctx, path, checkpoint.size);
    const undo = undoRestore(path, safetyCheckpointId, beforeHash, content);
    return { restored: true, path, checkpointId: checkpoint.id, ...(safetyCheckpointId ? { safetyCheckpointId } : {}), ...(undo ? { undo } : {}) };
  },

  async "files.widget.recent.v1"(input, ctx) {
    const limit = limitNumber(input?.limit, 5, 20), asked = chosenFolder(input?.folder);
    const folder = asked ? await stat(ctx, asked) : null;
    // The workspace folder is not asked for: without one the list says why, as everywhere in Files.
    if (asked === "" || (asked && folder?.exists && folder.kind === "dir")) {
      const files = (await listWire(ctx, asked)).filter((e) => e.kind === "file" && !e.name.startsWith(".") && !e.name.includes("\\"))
        .map((e) => ({ path: asked ? `${asked}/${e.name}` : e.name, size: e.size, mtime: e.mtime ?? 0 })).filter((f) => !pathSafety(f.path).blocked);
      return folderFilesWidget(asked, files, limit);
    }
    const w = recentFilesWidget(await kv.get<RecentFile[]>(ctx, RECENT_KEY) ?? [], limit);
    return asked === undefined ? w : { ...w, chosen: { gone: "folder" } };
  },

  /** What "Choose what it shows…" offers for that widget: folders inside the workspace folder, which is all Files may read. */
  async "files.widget.folders.v1"(input, ctx) {
    const [bookmarks, recent, entries] = await Promise.all([kv.get<string[]>(ctx, BOOKMARK_KEY), kv.get<RecentFile[]>(ctx, RECENT_KEY), listWire(ctx, "")]);
    const top = entries.filter((e) => e.kind === "dir" && !e.name.startsWith(".")).map((e) => e.name).sort((a, b) => a.localeCompare(b));
    const may = (p: string) => chosenFolder(p) === p;
    return { choices: folderChoices({ bookmarks: readBookmarks(bookmarks).filter(may), recent: (recent ?? []).filter((r) => may(r.path)), top: top.filter(may), chosen: chosenFolder(input?.folder) || undefined }).slice(0, 100) };
  },

  async "files.widget.checkpoints.v1"(input, ctx) {
    const checkpoints = await allCheckpoints(ctx);
    // The button is for the file worked on last. Each candidate is asked for its own time: Recent keeps the time it was opened at.
    let next: string | null = null;
    for (const r of checkpointable(await kv.get<RecentFile[]>(ctx, RECENT_KEY) ?? []).slice(0, 3)) {
      const now = await stat(ctx, r.path).catch(() => null);
      if (now?.exists && now.kind === "file" && needsCheckpoint(r.path, now.mtime ?? r.mtime, checkpoints)) { next = r.path; break; }
    }
    return checkpointsWidget(checkpoints, next, limitNumber(input?.limit, 5, 20));
  },

  async "files.bookmark.add.v1"(input, ctx) {
    const path = requireSafePath(input.path);
    const { bookmarks, odd } = bookmarksToChange(await kv.get(ctx, BOOKMARK_KEY));
    if (bookmarks.includes(path)) return { bookmarks };
    const next = [...new Set([...bookmarks, path])];
    if (next.length > 30) throw coded("invalid_input", "This workspace already has 30 folder bookmarks. Remove a bookmark before adding another.");
    await kv.set(ctx, BOOKMARK_KEY, [...next, ...odd]);
    const undo = undoBookmark(path, true, bookmarks, next);
    return { bookmarks: next, ...(undo ? { undo } : {}) };
  },
  async "files.bookmark.remove.v1"(input, ctx) {
    const path = requireSafePath(input.path);
    const { bookmarks, odd } = bookmarksToChange(await kv.get(ctx, BOOKMARK_KEY));
    const next = bookmarks.filter((p) => p !== path);
    await kv.set(ctx, BOOKMARK_KEY, [...next, ...odd]);
    const undo = undoBookmark(path, false, bookmarks, next);
    return { bookmarks: next, ...(undo ? { undo } : {}) };
  },
  /** "Search files" in Mini's launcher: by name as the person types, or the recent ones. */
  async "files.launcher.search.v1"(input, ctx) {
    const query = typeof input?.query === "string" ? input.query.trim() : "";
    if (!query) return filesScreen(await kv.get<FoundFile[]>(ctx, RECENT_KEY) ?? [], query);
    // Side by side, so the shared ones cost no waiting. Whatever goes wrong with them, the person's own files are still found.
    const now = Date.now(), [own, team] = await Promise.allSettled([findByName(ctx, query, LAUNCHER_FILES), sharedHere(ctx, now)]);
    const shared = team.status === "fulfilled" && team.value ? sharedSection(team.value, query, now) : undefined;
    // Without a folder there may still be shared files.
    if (own.status === "rejected" && !shared) throw own.reason;
    return filesScreen(own.status === "fulfilled" ? own.value : [], query, shared);
  },
  async "files.bookmark.list.v1"(_input, ctx) { return { bookmarks: readBookmarks(await kv.get(ctx, BOOKMARK_KEY)) }; },
});

// History (Labs: history/): what is done is noted as it is done, and can be taken back by the same actions.
const historyHost = { stat, list: listWire, kv, read: readWire, state: stateOf, itemPath: (input: unknown) => requireItemPath(input, "Leave out \"path\" for the history of the whole workspace."), known: rules.known }, history = recorder(historyHost);
const noted = history.wrap(files);
export default defineWorker<FilesActions>({ ...noted, ...takeBackActions(historyHost, files as unknown as AnyActions, history.inLine) });
