// Look inside a zip (Labs): which of its files the person has already. A zip that is sent again mostly holds what came before, and
// it keeps a checksum of every file, so what lies beside it can be compared without unpacking anything. Pure but for its steps.
import { joinPath, parentPath, pathSafety } from "../policy";
import { keyOf, stemOf, type Layout } from "./paths";

export type State = "same" | "changed" | "unsure" | "new";
export interface Here {
  /** The folder that holds what was unpacked before. */
  base: string;
  /** Each item's state, in the order of the layout, and where the one it was compared with lies. */
  states: State[];
  at: (string | undefined)[];
  same: number; changed: number; unsure: number; fresh: number;
}
export interface Listed { name: string; kind: string; size: number }
export interface HereSteps {
  list(folder: string): Promise<readonly Listed[]>;
  crc(path: string, size: number): Promise<number>;
  go(): boolean;
}
export const HERE_LIMITS = { places: 8, folders: 400, bytes: 300 * 1024 * 1024 };

/** “Trip (1)”, “Trip 2” and “Trip copy” were all “Trip” once. */
const plain = (name: string) => name.replace(/( copy| - Copy)?( ?\(\d{1,3}\)| \d{1,3}|-\d)?$/i, "") || name;

/** The item's path without the one folder everything is in. */
export const innerPath = (path: string, top?: string): string => top ? path.slice(top.length + 1) : path;

export async function whatIsHere(zip: string, layout: Layout, steps: HereSteps): Promise<Here | undefined> {
  const beside = parentPath(zip), items = layout.items;
  if (!items.length) return undefined;
  const lists = new Map<string, Promise<Map<string, Listed>>>();
  /** What a folder holds, by the name a disk would match it with. Nothing when it cannot be listed. */
  const listed = (folder: string) => {
    let found = lists.get(folder);
    if (!found) {
      if (lists.size >= HERE_LIMITS.folders || (folder && pathSafety(folder).blocked)) return Promise.resolve(new Map<string, Listed>());
      found = steps.list(folder).then((rows) => new Map(rows.map((row) => [keyOf(row.name), row])), () => new Map<string, Listed>());
      lists.set(folder, found);
    }
    return found;
  };
  /** The file on the disk that has this path under `base`, however its capitals are written. */
  const find = async (base: string, path: string): Promise<{ path: string; row: Listed } | undefined> => {
    let folder = base;
    const parts = path.split("/");
    for (const [i, part] of parts.entries()) {
      const row = (await listed(folder)).get(keyOf(part)), last = i === parts.length - 1;
      if (!row || row.kind !== (last ? "file" : "dir")) return undefined;
      folder = joinPath(folder, row.name);
      if (last) return { path: folder, row };
    }
    return undefined;
  };

  const names = new Set([layout.top, stemOf(zip)].flatMap((name) => name ? [keyOf(name), keyOf(plain(name))] : []));
  const bases = [...(await listed(beside)).values()].filter((row) => row.kind === "dir" && (names.has(keyOf(row.name)) || names.has(keyOf(plain(row.name))))).slice(0, HERE_LIMITS.places).map((row) => joinPath(beside, row.name));
  let best: { base: string; found: (Awaited<ReturnType<typeof find>>)[]; alike: number } | undefined;
  // A folder that was made from a zip like this one, before the loose files that only happen to lie beside it.
  for (const base of [...bases, beside]) {
    if (!steps.go()) return undefined;
    const found: (Awaited<ReturnType<typeof find>>)[] = [];
    let alike = 0;
    for (const item of items) {
      const there = await find(base, innerPath(item.path, layout.top));
      found.push(there);
      if (there?.row.size === item.entry.size) alike++;
    }
    if (found.some(Boolean) && (!best || alike > best.alike)) best = { base, found, alike };
  }
  if (!best) return undefined;

  /** An earlier unpacking put a changed file beside the person's own with a number, “Budget 2.xlsx”: then this one is here too. */
  const numbered = async (path: string, size: number): Promise<string[]> => {
    const folder = parentPath(path), leaf = path.slice(path.lastIndexOf("/") + 1), dot = leaf.lastIndexOf("."), stem = keyOf(dot > 0 ? leaf.slice(0, dot) : leaf), ending = keyOf(dot > 0 ? leaf.slice(dot) : "");
    return [...await listed(folder)].filter(([key, row]) => row.kind === "file" && row.size === size && key.startsWith(`${stem} `) && key.endsWith(ending) && /^\d{1,3}$/.test(key.slice(stem.length + 1, key.length - ending.length))).map(([, row]) => joinPath(folder, row.name)).slice(0, 5);
  };
  const { base, found } = best, out: Here = { base, states: [], at: found.map((there) => there?.path), same: 0, changed: 0, unsure: 0, fresh: 0 };
  let room = HERE_LIMITS.bytes;
  for (const [i, item] of items.entries()) {
    if (!steps.go()) return undefined;
    const there = found[i];
    let state: State = "new";
    if (there && there.row.size !== item.entry.size) state = "changed";
    else if (there && there.row.size > room) state = "unsure";
    else if (there) {
      room -= there.row.size;
      try { state = !there.row.size || await steps.crc(there.path, there.row.size) === item.entry.crc ? "same" : "changed"; } catch { state = "unsure"; }
    }
    if (state === "changed" && there) for (const path of await numbered(there.path, item.entry.size)) {
      if (item.entry.size > room) break;
      room -= item.entry.size;
      if (await steps.crc(path, item.entry.size).catch(() => -1) === item.entry.crc) { state = "same"; out.at[i] = path; break; }
    }
    out.states.push(state);
    if (state === "new") out.fresh++; else out[state]++;
  }
  // A README that happens to lie beside the zip says nothing: loose files count only when one of them is the same.
  return out.same || (out.changed && base !== beside) ? out : undefined;
}
