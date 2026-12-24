// Groups of shared files (Labs, `labsShelf`): what a group is, which file is in which, and what is left over. Pure: no SDK, no page.
// They have a room of their own beside the list: an older Files refuses a field of the list it does not know. A name stands in one
// place, so a rename is one write. Everything out of the room passes `checkGroup` before anything else sees it.
import { cleanLine, isRecord, type Row, type SharedFile, TOKEN } from "./shelf";

export const GROUPS_ROOM = "shelf-groups";
export const GROUP_MAX = 60;
/** What nothing names any more goes after this. Until then somebody may be on the way to use it. */
const LEFT_MS = 10 * 60 * 1000;

export interface GroupEntry { v: 1; kind: "group"; id: string; name: string }
/** "This file is in that group." Its id is the shared file's. */
export interface InEntry { v: 1; kind: "in"; id: string; group: string }
/** A group on screen. `ids`: every group of that name, for two people may start the same one at the same moment. */
export interface Group { id: string; ids: string[]; name: string; files: SharedFile[] }
/** Where a file goes: into a group that is there, into one of that name, or into none. */
export type Place = { group: string } | { name: string } | { none: true };

export const cleanGroup = (text: string): string => cleanLine(text, GROUP_MAX);
const sameName = (name: string) => name.normalize("NFKC").toLowerCase();

/** Nothing when `value` is a group or a file's place in one, otherwise what is wrong. A field it does not know is no reason: a later Files may add one. */
export function checkGroup(id: string, value: unknown): string | null {
  if (!isRecord(value) || value.v !== 1) return "not about groups";
  if (!TOKEN.test(id) || value.id !== id) return "wrong id";
  if (value.kind === "in") return typeof value.group === "string" && TOKEN.test(value.group) ? null : "no group";
  if (value.kind !== "group") return "not about groups";
  return typeof value.name === "string" && value.name !== "" && cleanGroup(value.name) === value.name ? null : "name not allowed";
}

/** The groups and the places in them, as the room has them. */
export function read(rows: readonly Row[]): { groups: Map<string, string>; places: Map<string, string> } {
  const groups = new Map<string, string>(), places = new Map<string, string>();
  for (const row of rows) {
    if (checkGroup(row.id, row.value) !== null) continue;
    const entry = row.value as GroupEntry | InEntry;
    if (entry.kind === "group") groups.set(entry.id, entry.name); else places.set(entry.id, entry.group);
  }
  return { groups, places };
}

/** The files with no group, and the groups that hold any by name. Files keep the order they come in. */
export function sortOut(rows: readonly Row[], files: readonly SharedFile[]): { loose: SharedFile[]; groups: Group[] } {
  const { groups, places } = read(rows), byName = new Map<string, Group>(), byId = new Map<string, Group>(), loose: SharedFile[] = [];
  // By id, so everybody shows the same one of two names that differ only in their letters' size.
  for (const [id, name] of [...groups].sort(([a], [b]) => a < b ? -1 : 1)) {
    const group = byName.get(sameName(name)) ?? { id, ids: [], name, files: [] };
    group.ids.push(id);
    byName.set(sameName(name), group);
    byId.set(id, group);
  }
  for (const file of files) (byId.get(places.get(file.id) ?? "")?.files ?? loose).push(file);
  return { loose, groups: [...byName.values()].filter((g) => g.files.length).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) || (a.id < b.id ? -1 : 1)) };
}
export const groupOf = (groups: readonly Group[], file: string): Group | undefined => groups.find((g) => g.files.some((f) => f.id === file));
/** The one that already has this name. */
export const named = (groups: readonly Group[], name: string): Group | undefined => { const same = sameName(cleanGroup(name)); return groups.find((g) => sameName(g.name) === same); };

/** The id of a group of this name that a file is in. An empty one may be cleared at any moment, so it is not used again. */
export function idFor(rows: readonly Row[], name: string): string | undefined {
  const { groups, places } = read(rows), used = new Set(places.values()), same = sameName(name);
  return [...groups].filter(([id, its]) => used.has(id) && sameName(its) === same).map(([id]) => id).sort()[0];
}

/** What nothing needs any more: places of files that are not shared or whose group is gone, and groups no file is in. */
export function leftOver(rows: readonly Row[], files: readonly SharedFile[], now: number): { id: string; seq: number }[] {
  const { groups, places } = read(rows), listed = new Set(files.map((f) => f.id));
  const used = new Set([...places].flatMap(([file, group]) => listed.has(file) ? [group] : []));
  return rows.flatMap((row) => {
    if (row.pending || !row.seq || now - row.at < LEFT_MS) return [];
    const at = places.get(row.id), needed = at === undefined ? !groups.has(row.id) || used.has(row.id) : listed.has(row.id) && groups.has(at);
    return needed ? [] : [{ id: row.id, seq: row.seq }];
  });
}
