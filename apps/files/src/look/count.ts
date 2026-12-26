// Quick look and details (Labs): what a folder, or several picked things, hold in all. The walk is the one "What takes up space" uses
// (space/walk.ts): folder by folder through Files' own list, never through a link, and it waits between folders, so Files keeps
// answering while it counts. Pure but for the listing it is handed.
import type { FileEntry } from "../core";
import { endedWords, leftOutWords } from "../space/tally";
import { walk, type Walked } from "../space/walk";
import { groupOf, type Group, type LookItem } from "./item";
import { known } from "./words";

export interface Part { group: Group; files: number; bytes: number }
export interface Dated { path: string; at: number }
export interface Counted {
  files: number; folders: number; bytes: number;
  /** The most files first. */
  parts: Part[];
  newest?: Dated; oldest?: Dated; biggest?: { path: string; bytes: number };
  /** Why these are not the whole numbers, or nothing. */ ended: string;
  leftOut: string;
}
/** More than "What takes up space" looks at: nothing is drawn for each, and the person can stop it. */
const LIMITS = { items: 200_000, depth: 40, ms: 180_000, at: 6 };

export interface CountIo { list(folder: string): Promise<{ entries: readonly FileEntry[] }>; stopped(): boolean; progress?(now: Counted): void; now?(): number }

export async function countUp(asked: readonly LookItem[], io: CountIo): Promise<Counted> {
  // In a list of every folder, a folder and something in it can both be picked: that one is counted with its folder.
  const roots = asked.filter((one) => one.kind === "dir").map((one) => (one.path ? `${one.path}/` : "")), items = asked.filter((one) => !roots.some((root) => one.path.startsWith(root) && one.path !== root.slice(0, -1)));
  const groups = new Map<Group, Part>(), sum = { files: 0, folders: 0, bytes: 0 }, walks: Walked[] = [];
  let newest: Dated | undefined, oldest: Dated | undefined, biggest: Counted["biggest"];
  const file = (path: string, size: number, at: number | null | undefined) => {
    const group = groupOf(path), part = groups.get(group) ?? { group, files: 0, bytes: 0 }, bytes = Number.isFinite(size) && size > 0 ? size : 0;
    part.files++; part.bytes += bytes; groups.set(group, part);
    sum.files++; sum.bytes += bytes;
    if (bytes && bytes > (biggest?.bytes ?? 0)) biggest = { path, bytes };
    if (!known(at)) return;
    if (!newest || at > newest.at) newest = { path, at };
    if (!oldest || at < oldest.at) oldest = { path, at };
  };
  const now = (): Counted => {
    const all: Walked | undefined = walks.length ? {
      root: "", files: [], folders: [], unread: walks.flatMap((w) => w.unread), failed: 0, hidden: 0, blocked: 0, links: 0,
      ended: walks.find((w) => w.ended !== "all")?.ended ?? "all",
    } : undefined;
    for (const w of walks) if (all) { all.failed += w.failed; all.hidden += w.hidden; all.blocked += w.blocked; all.links += w.links; all.files.push(...w.files); all.folders.push(...w.folders); }
    return { ...sum, parts: [...groups.values()].map((p) => ({ ...p })).sort((a, b) => b.files - a.files || b.bytes - a.bytes), ...(newest ? { newest } : {}), ...(oldest ? { oldest } : {}), ...(biggest ? { biggest } : {}), ended: all ? endedWords(all) : "", leftOut: all ? leftOutWords(all) : "" };
  };
  for (const item of items) if (item.kind === "file") file(item.path, item.size, item.mtime);
  for (const item of items) {
    if (item.kind !== "dir") continue;
    if (item.path) sum.folders += items.length > 1 ? 1 : 0;
    if (io.stopped()) { walks.push({ root: item.path, files: [], folders: [], unread: [item.path], failed: 0, hidden: 0, blocked: 0, links: 0, ended: "stopped" }); continue; }
    let said = 0;
    walks.push(await walk(item.path, {
      list: async (folder) => {
        const got = await io.list(folder);
        // Seen on the way past: when each file changed, which the walk itself does not keep.
        for (const entry of got.entries) if (!entry.blocked && !entry.hidden) { if (entry.kind === "file") file(entry.path, entry.size, entry.mtime); else if (entry.kind === "dir") sum.folders++; }
        return got;
      },
      stopped: io.stopped, ...(io.now ? { now: io.now } : {}),
      progress: () => { const at = Date.now(); if (at - said > 120) { said = at; io.progress?.(now()); } },
    }, LIMITS));
  }
  return now();
}
