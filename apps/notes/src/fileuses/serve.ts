// `notes.file.used.v1` and `notes.file.moved.v1` (@mini/sdk/fileUses): which notes point at a file, and those notes following
// it when the person renames or moves it in Files. Only the Files app acting for the person is answered.
//
// A note changes through `notes.update.v1`, as any edit does: an earlier version is kept, the list, the search index and
// Mini's sidebar follow, and a note someone saved in between is read again rather than written over. What the person is typing
// in a note right now is not here to change, so the moves are also kept for the open view to make in its own text (`MOVES_KEY`,
// useMovedFiles.ts).
//
// These are the notes of this device. A team's notes live in the team's room (collab.ts), which no worker reads: they are
// neither listed nor changed, so a path of the person's workspace can never reach a team this way.
import { FILE_USES_LIMITS, NO_FILE_USES, fileMovesInvalid, isFilesActor, notFiles, parseFileMoves, parseFileUsedInput, type FileMove, type FileMoved, type FileUse, type FileUses } from "@mini/sdk/fileUses";
import { CHANGED_SINCE, isTrashed, titleOf, type Note } from "../core";
import { fileRefs, followMoves, plainPiece, refLine } from "./refs";

export const NOUN = { one: "note", many: "notes" } as const;
/** The moves made lately, for a view that has a note open: the newest `KEPT` calls. */
export const MOVES_KEY = "filemoves";
const KEPT = 20;
/** Past this many paths the library is read once instead of asking the index for each. */
const INDEXED = 12;
/** A folder that hundreds of notes name is followed for this long; the host ends a call after 30 s. */
const BUDGET_MS = 20_000;
const ATTEMPTS = 3;

export interface KeptMoves { at: number; moves: FileMove[] }
export const readKeptMoves = (v: unknown): KeptMoves[] => (Array.isArray(v) ? v : []).flatMap((row) => {
  const at = (row as Partial<KeptMoves> | null)?.at, moves = parseFileMoves(row);
  return typeof at === "number" && moves ? [{ at, moves }] : [];
}).slice(-KEPT);

type Caller = { actor?: { kind?: string; appId?: string }; task?: unknown };
/** What the worker hands over: its own ways to read the library, to save a note and to keep the moves. */
export interface FileUseStore {
  /** Every stored note whose text may hold one of `pieces`, a batch at a time; the whole library for null. */
  scan(pieces: string[] | null, each: (values: unknown[]) => void): Promise<void>;
  get(id: string): Promise<Note | null>;
  /** The update action's own save, refused when the note is not as it was read. */
  save(id: string, text: string, expectedUpdatedAt: number): Promise<unknown>;
  kept(): Promise<unknown>;
  keep(moves: KeptMoves[]): Promise<unknown>;
}

const live = (v: unknown): v is Note => { const n = v as Note | null; return !!n && typeof n.id === "string" && typeof n.text === "string" && !isTrashed(n); };
const piecesFor = (paths: readonly string[]): string[] | null => {
  const pieces = [...new Set(paths.map(plainPiece))];
  // The index looks for three letters and up: a path with no such piece needs the whole library.
  return pieces.length <= INDEXED && pieces.every((piece) => piece.length >= 3) ? pieces : null;
};

export async function filesUsed(input: unknown, ctx: Caller, store: FileUseStore): Promise<FileUses> {
  const ask = isFilesActor(ctx.actor, ctx.task) ? parseFileUsedInput(input) : null;
  if (!ask) return NO_FILE_USES;
  const found: { at: number; rows: FileUse[] }[] = [];
  const most = FILE_USES_LIMITS.uses;
  let total = 0;
  await store.scan(piecesFor(ask.paths), (values) => {
    for (const n of values.filter(live)) {
      const refs = fileRefs(n.text, ask.paths);
      if (!refs.length) continue;
      total++;
      // One row for each file, at the place that shows it when there is one.
      const best = new Map<string, (typeof refs)[number]>();
      for (const ref of refs) { const had = best.get(ref.path); if (!had || (ref.how === "shows" && had.how !== "shows")) best.set(ref.path, ref); }
      const title = titleOf(n.text);
      found.push({ at: n.updatedAt, rows: [...best.values()].slice(0, most).map((ref) => {
        const line = ref.how === "names" ? refLine(n.text, ref) : "";
        return { path: ref.path, id: n.id, title, how: ref.how, ...(line ? { line } : {}), open: { view: "main", params: { noteId: n.id, line: ref.line } } };
      }) });
    }
    // Only what will be answered is held, however long the library is.
    found.sort((a, b) => b.at - a.at).splice(most);
  });
  return { uses: found.flatMap((f) => f.rows).slice(0, most), total, noun: NOUN };
}

export async function filesMoved(input: unknown, ctx: Caller, store: FileUseStore, now: () => number = Date.now): Promise<FileMoved> {
  if (!isFilesActor(ctx.actor, ctx.task)) throw notFiles();
  const moves = parseFileMoves(input);
  if (!moves) throw fileMovesInvalid();
  const until = now() + BUDGET_MS, ids: string[] = [];
  await store.scan(piecesFor(moves.map((m) => m.from)), (values) => {
    for (const n of values.filter(live)) if (followMoves(n.text, moves) !== n.text) ids.push(n.id);
  });
  let changed = 0;
  for (const id of new Set(ids)) {
    if (now() > until) break;
    for (let attempt = 1; ; attempt++) {
      const n = await store.get(id);
      const text = live(n) ? followMoves(n.text, moves) : undefined;
      if (!n || text === undefined || text === n.text) break;
      try { await store.save(id, text, n.updatedAt); changed++; break; }
      // Saved by someone in between: read it again. Any other refusal (a note that would be too long) leaves that note alone.
      catch (e) { if ((e as Error)?.message !== CHANGED_SINCE || attempt === ATTEMPTS) break; }
    }
  }
  const kept = readKeptMoves(await store.kept().catch(() => null));
  await store.keep([...kept, { at: Math.max(now(), (kept.at(-1)?.at ?? 0) + 1), moves }].slice(-KEPT)).catch(() => undefined);
  return { changed, noun: NOUN };
}
