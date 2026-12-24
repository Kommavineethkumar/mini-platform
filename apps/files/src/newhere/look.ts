// What is new here (Labs): look through a folder and the ones inside it, within limits and until told to stop, and say what is
// different from what was kept (keep.ts). It only reads names, sizes and dates. Pure but for the listing it is handed.
import { parentPath } from "../policy";
import { walk, type Ended, type WalkLimits } from "../space/walk";
import { isMine, itemsIn, type Folders, type Mine } from "./keep";
import { diffFolder, foldFolders, isUnder, itemsOf, joined, leftOut, matchMoves, dayOf, type Change, type Items, type Listed } from "./model";

export const LOOK_LIMITS: WalkLimits = { items: 60_000, depth: 24, ms: 60_000, at: 8 };
/** Folders as they are on disk now. One that was not reached, or could not be read, is in none of it. */
export interface Looked { root: string; at: number; lists: ReadonlyMap<string, Items>; files: number; failed: number; ended: Ended }
export interface LookIo { list(folder: string): Promise<{ entries: readonly Listed[] }>; stopped(): boolean; progress?(so: Looked): void; now?(): number }

export async function lookThrough(root: string, io: LookIo, limits: WalkLimits = LOOK_LIMITS): Promise<Looked> {
  const now = io.now ?? (() => Date.now()), lists = new Map<string, Items>();
  let files = 0;
  const so = (failed = 0, ended: Ended = "all"): Looked => ({ root, at: now(), lists, files, failed, ended });
  const seen = await walk(root, {
    now, stopped: io.stopped,
    list: async (folder) => {
      const { entries } = await io.list(folder);
      if (!Array.isArray(entries)) throw new Error("Files could not read this folder.");
      const items = itemsOf(entries), beside = new Set(entries.map((e) => e.name));
      lists.set(folder, items);
      for (const f of items.values()) if (!f.dir) files++;
      return { entries: entries.filter((e) => !leftOut(e.name, beside)) };
    },
    progress: () => io.progress?.(so()),
  }, limits);
  return so(seen.failed, seen.ended);
}

export interface Known { folders: Folders; log: readonly Change[]; mine: Mine }
export interface Found {
  /** One by one, as they are noted once seen, and put together for a person: renames found, folders said once. */
  each: Change[];
  shown: Change[];
  /** Kept folders that are not there any more. */
  goneFolders: string[];
  /** Folders under this one that Files had not looked at before. */
  strange: number;
  /** Files left out because the person changed them here. */
  own: number;
}

const nearest = <T>(map: ReadonlyMap<string, T>, path: string): string | undefined => { for (let up = path; up;) { up = parentPath(up); if (map.has(up)) return up; if (!up) return undefined; } return undefined; };

/** Since the person last looked: each folder against what it was then. */
function sinceLook(looked: Looked, known: Known): Omit<Found, "shown"> {
  const each: Change[] = [], fresh = new Map<string, number>(), unsure = new Map<string, number>(), { lists, root, at: till } = looked;
  let strange = 0, own = 0;
  const mine = (path: string, fact?: Parameters<typeof isMine>[2]) => isMine(known.mine, path, fact) && !!++own;
  for (const [folder, now] of lists) {
    const rec = known.folders.get(folder);
    if (rec) {
      const diff = diffFolder(folder, itemsIn(rec), now, rec.at, till, mine);
      for (const c of diff) if (c.dir && c.kind === "added") fresh.set(c.path, rec.at);
      // A folder kept before and new to the one above it has its own past: only what differs there is said.
      each.push(...diff.filter((c) => !(c.dir && c.kind === "added" && known.folders.has(c.path))));
      continue;
    }
    // The folder above came first, so what is known of it is known.
    const over = parentPath(folder), isNew = folder !== root && fresh.get(folder), after = folder === root ? undefined : isNew || unsure.get(over) || known.folders.get(over)?.at;
    if (after === undefined) { strange++; unsure.set(folder, till); continue; }
    if (isNew) for (const [name, f] of now) if (f.dir) fresh.set(joined(folder, name), after);
    if (!isNew) { strange++; unsure.set(folder, after); }
    for (const [name, f] of now) {
      const path = joined(folder, name);
      if (f.dir ? !isNew : !isNew && f.sec * 1000 <= after) continue;
      if (!mine(path, f)) each.push({ ...f, kind: isNew ? "added" : "touched", path, after, till });
    }
  }
  const goneFolders: string[] = [];
  for (const [folder, rec] of known.folders) {
    if (lists.has(folder) || !folder || !isUnder(folder, root)) continue;
    const over = nearest(lists, folder), below = over === undefined ? "" : folder.slice(over ? over.length + 1 : 0).split("/")[0] ?? "";
    // Listed above, and not in that list: it is gone. Else it was only not reached.
    if (over === undefined || lists.get(over)?.get(below)?.dir) continue;
    goneFolders.push(folder);
    for (const [name, f] of itemsIn(rec)) each.push({ ...f, kind: "gone", path: joined(folder, name), after: rec.at, till });
  }
  return { each, goneFolders, strange, own };
}

/** Two things that happened to one path, as one. Nothing when they cancel out. */
function join(a: Change, b: Change): Change | undefined {
  if (b.kind === "gone") return a.kind === "moved" && a.from ? { ...b, path: a.from } : { ...b, after: b.after };
  if (a.kind === "gone") return a.size === b.size && a.sec === b.sec ? undefined : { ...b, kind: b.dir ? "added" : "changed", was: a.size, after: a.after };
  if (a.kind === "added" || a.kind === "touched" || a.kind === "moved") return { ...b, kind: a.kind, ...(a.from ? { from: a.from } : {}), after: a.after };
  return b.kind === "changed" ? { ...b, was: a.was, after: a.after } : b;
}

/** What is new in what was looked through: since the last look, or since a moment, which also brings back what was seen since. */
export function compare(looked: Looked, known: Known, since?: number): Found {
  const now = sinceLook(looked, known);
  if (since === undefined) return { ...now, shown: foldFolders(matchMoves(now.each)) };
  const { lists, root, at: till } = looked, all = new Map<string, Change>();
  let own = 0;
  for (const c of [...known.log.filter((c) => c.till >= since && isUnder(c.path, root)), ...now.each]) {
    const had = all.get(c.path), next = had ? join(had, c) : c;
    all.delete(c.path);
    if (next) all.set(next.path, next);
  }
  const there = (path: string) => { const list = lists.get(parentPath(path)); return list ? list.has(path.slice(path.lastIndexOf("/") + 1)) : nearest(lists, path) === undefined; };
  for (const [path, c] of all) {
    const day = dayOf(c);
    // Seen as new and taken away since by the person, or back again: it is not news.
    if (c.kind === "gone" ? there(path) : !there(path)) all.delete(path);
    else if (day !== undefined && day < since) all.delete(path);
  }
  // What only its date tells: Files had not looked there yet, or has let go of what it noted.
  for (const [folder, items] of lists) for (const [name, f] of items) {
    if (f.dir || f.sec * 1000 < since || f.sec * 1000 > till + 86_400_000) continue;
    const path = joined(folder, name);
    if (all.has(path)) continue;
    if (isMine(known.mine, path, f)) own++; else all.set(path, { ...f, kind: "touched", path, after: since, till });
  }
  return { ...now, own, shown: foldFolders(matchMoves([...all.values()])) };
}
