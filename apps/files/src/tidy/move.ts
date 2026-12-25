// files.tidy.move.v1: exactly the moves a person saw in the "Tidy this folder" sheet, a part of them at a time so that it can say
// how far it is and be stopped. A file whose name is taken stays where it is: nothing gets a name that was not in the plan. Every part is
// written on one list, kept before its files move, so one files.tidy.undo.v1 puts back all of them, also after Mini was closed.
import type { WorkerCtx } from "@mini/sdk/worker";
import { joinPath, requireLeafName } from "../policy";
import { alreadyIn } from "../tidy";
import { coded, isKept, TIDY_ID, TIDY_KEPT_MS, TIDY_PREFIX, why, type Kept, type TidyHost } from "../tidyActions";
import { type FilesUndo, undoTidy } from "../undo";
import { fold, inUse, standing, type Entry } from "./plan";

/** Files one call moves at most. */
export const MOVE_PART = 100;
/** Mini keeps values of up to 1 MB; past this one tidy's list takes no more. */
const LIST_BYTES = 900_000;

export interface TidyMoveInput {
  path?: string;
  /** Each by name: a file directly in the folder, and the folder directly in it that the file goes to. */
  moves: { name: string; folder: string }[];
  /** The tidy these belong to: give the same one again and one Undo takes all of it back. */
  id?: string;
}
/** `undo` takes back every part of the tidy, not only this one. */
export interface TidyMoved { id: string; path: string; moved: string[]; skipped: { name: string; reason: string }[]; made: string[]; untracked?: true; undo?: FilesUndo }

interface Ways {
  look: (ctx: WorkerCtx, path: string) => Promise<Entry[]>;
  namesIn: (ctx: WorkerCtx, folder: string) => Promise<string[]>;
  prune: (ctx: WorkerCtx) => Promise<void>;
}

export async function tidyMove(host: TidyHost, ways: Ways, input: TidyMoveInput, ctx: WorkerCtx): Promise<TidyMoved> {
  const asked: unknown = input?.moves;
  if (!Array.isArray(asked) || !asked.length || asked.length > MOVE_PART || !asked.every((move) => typeof move?.name === "string" && typeof move.folder === "string")) throw coded("invalid_input", `"moves" must be 1 to ${MOVE_PART} files, each with a name and a folder.`);
  if (input.id !== undefined && (typeof input.id !== "string" || !TIDY_ID.test(input.id))) throw coded("invalid_input", '"id" must be one that this action gave.');
  const path = await host.folder(ctx, input.path ?? ""), entries = await ways.look(ctx, path);
  const id = input.id ?? `tidy_${crypto.randomUUID()}`, key = TIDY_PREFIX + id, held = input.id ? await host.kv.get<Kept>(ctx, key) : null;
  if (held && (!isKept(held) || held.path !== path || Date.now() - held.at > TIDY_KEPT_MS)) throw coded("conflict", "That tidy was of another folder, or is over. Nothing was moved.");
  const was = held ?? { id, at: Date.now(), path, made: [], moves: [] };

  // Every move is checked against the disk as it is now before the first file goes.
  const files = new Map(entries.map((entry) => [entry.name, entry])), skipped: TidyMoved["skipped"] = [], steps: { name: string; folder: string }[] = [];
  const taken = new Map<string, Set<string>>(), missing: string[] = [];
  for (const { name, folder: wanted } of input.moves) {
    const skip = (reason: string) => { skipped.push({ name, reason }); };
    const file = files.get(name);
    if (!file) { skip("It is no longer in this folder"); continue; }
    if (file.kind !== "file" || file.hidden) { skip("Only loose files are moved"); continue; }
    if (file.blocked) { skip("Files keeps this closed"); continue; }
    if (inUse(name)) { skip("Still in use by another app"); continue; }
    let folder: string;
    try { folder = requireLeafName(wanted); if (folder.startsWith(".")) throw new Error("A name that starts with a dot is hidden."); }
    catch (error) { skip(why(error)); continue; }
    const there = standing(entries, folder);
    if (there && (there.kind !== "dir" || there.blocked)) { skip(`Something else here is called “${there.name}”`); continue; }
    folder = there?.name ?? missing.find((made) => fold(made) === fold(folder)) ?? folder;
    let names = taken.get(folder);
    if (!names) {
      names = new Set((there ? await ways.namesIn(ctx, joinPath(path, folder)) : []).map(fold));
      taken.set(folder, names);
      if (!there) missing.push(folder);
    }
    if (names.has(fold(name))) { skip(alreadyIn(folder)); continue; }
    names.add(fold(name));
    steps.push({ name, folder });
  }
  const made: string[] = [], done: typeof steps = [];
  if (!steps.length) return { id, path, moved: [], skipped, made };
  const list = (folders: string[], moves: typeof steps): Kept => ({ ...was, made: [...was.made, ...folders.filter((folder) => !was.made.includes(folder))], moves: [...was.moves, ...moves.map((move): Kept["moves"][number] => [move.name, move.folder])] });
  const planned = list(missing, steps);
  if (new TextEncoder().encode(JSON.stringify(planned)).byteLength > LIST_BYTES) {
    return { id, path, moved: [], made, skipped: [...skipped, ...steps.map(({ name }) => ({ name, reason: "One Undo holds no more files than this. Tidy again for the rest" }))] };
  }
  await host.kv.set(ctx, key, planned);

  const shut = new Map<string, string>();
  for (const folder of new Set(steps.map((step) => step.folder))) if (missing.includes(folder)) {
    try { if ((await ctx.cap<{ created?: boolean }>("host.fs", "mkdir", { path: host.hostPath(joinPath(path, folder)), recursive: false }))?.created === true) made.push(folder); }
    catch (error) { shut.set(folder, `The folder could not be made. ${why(error)}`); }
  }
  for (const step of steps) {
    const closed = shut.get(step.folder);
    if (closed) { skipped.push({ name: step.name, reason: closed }); continue; }
    try { await ctx.cap("host.fs", "rename", { path: host.hostPath(joinPath(path, step.name)), to: host.hostPath(joinPath(path, `${step.folder}/${step.name}`)) }); done.push(step); }
    catch (error) { skipped.push({ name: step.name, reason: host.isConflict(error) ? alreadyIn(step.folder) : why(error) }); }
  }
  // A folder that no file reached goes again. Without `recursive` the host takes away only an empty one.
  for (const folder of [...made]) if (!done.some((step) => step.folder === folder)) await ctx.cap("host.fs", "remove", { path: host.hostPath(joinPath(path, folder)) }).then(() => made.splice(made.indexOf(folder), 1), () => undefined);

  // The files are where they are now: what follows may fail without making that untrue. The list kept first still holds.
  try {
    if (done.length || was.moves.length) await host.kv.set(ctx, key, list(made, done)); else await host.kv.remove(ctx, key);
    if (!held) await ways.prune(ctx);
  } catch { /* The first list stands. */ }
  const now = new Map(done.map((step) => [joinPath(path, step.name), joinPath(path, `${step.folder}/${step.name}`)]));
  const tracked = !done.length || await host.retrack(ctx, (at) => now.get(at) ?? at);
  return { id, path, moved: done.map((step) => step.name), skipped, made, ...(tracked ? {} : { untracked: true }), ...(done.length ? { undo: undoTidy(id, path, was.moves.length + done.length) } : {}) };
}
