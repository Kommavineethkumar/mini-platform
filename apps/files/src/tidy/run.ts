// Tidy a folder: the moves and their Undo, through Files' own tidy actions a part at a time, so it can say how far it is and be stopped.
// Files keeps the list of the moves (tidyActions.ts), so the way back holds for 30 days, also when Mini closes half way.
import type { JobResult, JobWatch } from "../pick/job";
import { joinPath } from "../policy";
import { TIDY_KEPT_MS, TIDY_PREFIX, type TidyUndone } from "../tidyActions";
import { MOVE_PART, type TidyMoved, type TidyMoveInput } from "./move";

export interface TidyDisk {
  move: (ask: TidyMoveInput) => Promise<TidyMoved>;
  back: (id: string, most: number) => Promise<TidyUndone>;
  /** Every name in a folder. */
  names: (folder: string) => Promise<string[]>;
}
/** A tidy of this folder that can still be taken back. */
export interface LastTidy { id: string; at: number; count: number }

const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const UNSURE = "Files could not confirm this. Check the folder before trying again.";

/** Move each file to the folder beside its name. A file whose place there was taken meanwhile stays, and says so. */
export async function runTidy(folder: string, moves: readonly { path: string; to: string }[], disk: TidyDisk, watch: JobWatch, id = `tidy_${crypto.randomUUID()}`): Promise<JobResult> {
  const result: JobResult = { kind: "move", total: moves.length, done: [], failed: [], stopped: false, tidy: id }, made = new Set<string>();
  const went = (from: string, to: string) => { result.done.push({ from, to }); watch.moved(from, to); };
  let failed = "";
  for (let at = 0; at < moves.length && !failed; at += MOVE_PART) {
    if (!watch.go()) { result.stopped = true; break; }
    watch.progress(at);
    const part = moves.slice(at, at + MOVE_PART).filter((move) => {
      const held = watch.hold?.(move.path);
      if (held) result.failed.push({ path: move.path, why: held });
      return !held;
    });
    if (!part.length) continue;
    try {
      const out = await disk.move({ path: folder, id, moves: part.map((move) => ({ name: leaf(move.path), folder: leaf(move.to) })) });
      if (!Array.isArray(out?.moved) || !Array.isArray(out.skipped)) throw new Error(UNSURE);
      const moved = new Set(out.moved), why = new Map(out.skipped.map((file) => [file.name, file.reason]));
      for (const name of out.made ?? []) made.add(joinPath(folder, name));
      for (const move of part) {
        const name = leaf(move.path);
        if (moved.has(name)) went(move.path, joinPath(move.to, name)); else result.failed.push({ path: move.path, why: why.get(name) ?? UNSURE });
      }
      if (out.untracked) for (const done of result.done.slice(-moved.size)) done.trackingIncomplete = true;
    } catch (error) {
      // The answer did not come, so the disk is asked which of them went, and nothing more is started.
      failed = watch.words(error);
      const here = new Set(await disk.names(folder).catch(() => part.map((move) => leaf(move.path)))), there = new Map<string, Set<string>>();
      for (const to of new Set(part.map((move) => move.to))) there.set(to, new Set(await disk.names(to).catch(() => [])));
      for (const move of part) {
        const name = leaf(move.path);
        if (!here.has(name) && there.get(move.to)?.has(name)) went(move.path, joinPath(move.to, name)); else result.failed.push({ path: move.path, why: failed });
      }
      result.stopped = at + MOVE_PART < moves.length;
    }
  }
  watch.progress(result.done.length + result.failed.length);
  return { ...result, made: [...made] };
}

/** Put back what the tidy `id` moved. `count`: how many that was; `known`: where they are now, when this window still knows. */
export async function undoTidy(id: string, count: number, disk: TidyDisk, watch: JobWatch, known: readonly string[] = []): Promise<JobResult> {
  const result: JobResult = { kind: "move", total: count, done: [], failed: [], stopped: false, undo: true };
  for (;;) {
    if (!watch.go()) { result.stopped = true; break; }
    const seen = result.done.length + result.failed.length;
    watch.progress(seen);
    const held = known.map((path) => ({ path, why: watch.hold?.(path) })).find((file) => file.why);
    if (held?.why) { result.failed.push({ path: held.path, why: held.why }); result.stopped = true; break; }
    const out = await disk.back(id, MOVE_PART);
    if (!Array.isArray(out?.back) || !Array.isArray(out.left)) throw new Error(UNSURE);
    for (const { from, to } of out.back) { result.done.push({ from, to }); watch.moved(from, to); }
    for (const file of out.left) result.failed.push({ path: joinPath(out.path, file.name), why: file.reason });
    if (out.more) continue;
    // A file someone put back by hand needs no word: it is where it was.
    result.total = result.done.length + result.failed.length;
    result.cleared = out.foldersRemoved; result.kept = out.foldersLeft.length;
    break;
  }
  watch.progress(result.done.length + result.failed.length);
  const went = new Set(result.done.map((file) => file.from)), stays = new Set(result.failed.map((file) => file.path));
  const rest = known.filter((path) => !went.has(path) && (result.stopped || stays.has(path))).map((path) => ({ from: path, to: path }));
  return rest.length ? { ...result, rest } : result;
}

/** The newest tidy of `folder` that can still be taken back, from the lists Files keeps. */
export async function lastTidy(folder: string, kv: { list: (prefix: string) => Promise<string[]>; get: (key: string) => Promise<unknown> }, now = Date.now()): Promise<LastTidy | undefined> {
  const rows = await Promise.all((await kv.list(TIDY_PREFIX)).map((key) => kv.get(key)));
  const mine = rows.flatMap((row) => {
    const { id, at, path, moves, stayed } = (row ?? {}) as { id?: unknown; at?: unknown; path?: unknown; moves?: unknown; stayed?: unknown };
    return typeof id === "string" && typeof at === "number" && path === folder && Array.isArray(moves) && now - at < TIDY_KEPT_MS
      ? [{ id, at, count: moves.length + (Array.isArray(stayed) ? stayed.length : 0) }] : [];
  });
  return mine.filter((row) => row.count).sort((a, b) => b.at - a.at)[0];
}
