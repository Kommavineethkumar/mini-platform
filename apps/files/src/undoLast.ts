// Undo for the last thing done to a file or folder in this view: moved to Trash, moved to another folder, renamed, added
// from this computer. The bar has
// its own undo for actions run from it (undo.ts); this one is for what was pressed here. Kept in memory only, for this
// workspace: paths and a Trash id, never a file's text. Pure, apart from the three steps it is handed.
import { parentPath } from "./policy";

export type Change =
  | { kind: "trash"; id: string; from: string; /** It was the open file, so undoing opens it again. */ wasOpen: boolean }
  | { kind: "move" | "rename"; from: string; to: string }
  /** Files added from this computer, or one made here: undoing moves them to Trash. `as`: only while it is as it was made. */
  | { kind: "add"; paths: readonly string[]; as?: AsMade }
  /** Files put back from a kept folder (keepfolder/): one step, taken back by its id. `paths` are the ones it touched. */
  | { kind: "putBack"; id: string; paths: readonly string[] }
  /** A job over several items (pick/useJobs.ts), which keeps what takes it back itself. */
  | { kind: "job"; id: number };

/** What a new file, folder or copy was like (worker.ts `files.trash.v1`), so one written in since is not taken away. */
export interface AsMade { expectedState?: string; expectedRevision?: string }
/** The same, from the undo that Files' own action answers with. Undefined when it can't be told. */
export function asMade(undo: { action: string; input: Record<string, unknown> } | undefined): AsMade | undefined {
  if (undo?.action !== "files.trash.v1") return undefined;
  const { expectedState, expectedRevision } = undo.input;
  return typeof expectedState === "string" ? { expectedState } : typeof expectedRevision === "string" ? { expectedRevision } : undefined;
}

export interface HeldChange { change: Change; workspace: string | undefined; at: number }

/** As long as the bar offers its own undo. */
export const UNDO_FOR_MS = 10 * 60 * 1000;
/** More steps back than this are forgotten, oldest first. */
export const UNDO_STEPS = 20;

const leaf = (path: string) => path.split("/").at(-1) ?? path;

/** `held` with one more change, the newest last. A change that changed nothing is not one. */
export function holdChange(held: readonly HeldChange[], change: Change, workspace: string | undefined, now: number): HeldChange[] {
  if ((change.kind === "move" || change.kind === "rename") && change.from === change.to) return [...held];
  return [...held, { change, workspace, at: now }].slice(-UNDO_STEPS);
}

/** The newest change that can still be taken back here, or nothing. Older ones wait behind it, never before it. */
export function lastChange(held: readonly HeldChange[], workspace: string | undefined, now: number): HeldChange | undefined {
  const newest = held.at(-1);
  return newest && newest.workspace === workspace && now - newest.at < UNDO_FOR_MS ? newest : undefined;
}

/**
 * What is left once the newest change was taken back. When the item came back under another name (`wanted` was taken), the
 * older changes follow it there, so the next undo acts on that item and never on the one that has its name now.
 */
export function afterUndo(held: readonly HeldChange[], wanted: string, got: string): HeldChange[] {
  const rest = held.slice(0, -1);
  if (wanted === got) return rest;
  const moved = (path: string) => path === wanted ? got : path.startsWith(`${wanted}/`) ? got + path.slice(wanted.length) : path;
  return rest.map((h) => h.change.kind === "trash" || h.change.kind === "putBack" || h.change.kind === "job" ? h : { ...h, change: h.change.kind === "add" ? { ...h.change, paths: h.change.paths.map(moved) } : { ...h.change, to: moved(h.change.to) } });
}

export interface UndoSteps {
  restore: (id: string) => Promise<{ path: string; from: string }>;
  move: (path: string, to: string) => Promise<{ path: string; from: string }>;
  rename: (path: string, name: string) => Promise<{ path: string; from: string }>;
  trash: (path: string, as?: AsMade) => Promise<{ item: { id: string; from: string } }>;
}

const UNSURE = "Files could not confirm the undo. Check the folder before trying again.";
const confirmed = (out: { path?: unknown; from?: unknown } | undefined, from: string): string => {
  if (out?.from !== from || typeof out.path !== "string" || !out.path) throw new Error(UNSURE);
  return out.path;
};

const isGone = (error: unknown) => (error as { code?: unknown } | null)?.code === "not_found";

/**
 * Take added files away again, to Trash and one at a time. `gone` hears each one, so one that fails does not hide the ones before it.
 * One that was deleted or moved some other way does not hold up the rest, and is answered. With none of them there, the disk may only be away: that fails.
 */
export async function takeAway(paths: readonly string[], steps: Pick<UndoSteps, "trash">, gone: (path: string) => void, as?: AsMade): Promise<string[]> {
  const missing: string[] = [];
  let first: unknown;
  for (const path of paths) {
    let out: Awaited<ReturnType<UndoSteps["trash"]>>;
    try { out = await steps.trash(path, as); }
    catch (error) { if (!isGone(error)) throw error; first ??= error; missing.push(path); continue; }
    if (out?.item?.from !== path) throw new Error(UNSURE);
    gone(path);
  }
  if (missing.length && missing.length === paths.length) throw first;
  for (const path of missing) gone(path);
  return missing;
}

/** Take one change back. Answers where the item is now; `reached` hears each place on the way, so a second step that fails loses nothing. */
export async function takeBack(change: Exclude<Change, { kind: "add" | "putBack" | "job" }>, steps: UndoSteps, reached: (at: string) => void): Promise<string> {
  if (change.kind === "trash") return confirmed(await steps.restore(change.id), change.from);
  let at = change.to;
  const step = (path: string) => { at = path; reached(path); };
  if (change.kind === "move") step(confirmed(await steps.move(at, parentPath(change.from)), at));
  // A move into a folder that had the name gave it a number: it gets its own name back, unless that is in use now.
  if (leaf(at) !== leaf(change.from)) {
    try { step(confirmed(await steps.rename(at, leaf(change.from)), at)); }
    catch (error) { if (change.kind === "rename" || (error as Error)?.message === UNSURE) throw error; }
  }
  return at;
}

/** What the undo did, in a line. `missing`: the added files that were not there any more. */
export function undoneWords(change: Exclude<Change, { kind: "putBack" | "job" }>, now: string, missing: readonly string[] = []): string {
  if (change.kind === "add") {
    const went = change.paths.filter((path) => !missing.includes(path));
    const rest = missing.length ? `. ${missing.length === 1 ? `${leaf(missing[0] ?? "")} was` : `${missing.length} were`} no longer there` : "";
    return (went.length === 1 ? `Moved ${leaf(went[0] ?? "")} to Trash` : `Moved ${went.length} added files to Trash`) + rest;
  }
  const folder = parentPath(change.from) || "the workspace folder";
  // Its folder has another name or place since: it went back there.
  if (change.kind === "trash" && now !== change.from && leaf(now) === leaf(change.from)) return `Put back ${now}`;
  if (now !== change.from) return `Put back as ${now}, because ${change.from} is in use now`;
  return change.kind === "trash" ? `Put back ${change.from}` : change.kind === "move" ? `Moved ${leaf(now)} back to ${folder}` : `Renamed back to ${leaf(now)}`;
}
