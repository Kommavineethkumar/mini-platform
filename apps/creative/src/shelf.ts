// How the list of sessions is put in order: groups and the archive (shared), and pins (this person's own).
//
// Whose is what, and why:
// - A **group** and the **archive** belong to the workspace, as the list itself does. A session put in "Spring launch" or put away is
//   there for everyone, so two people never look for the same session in two places. The app says so where it is done.
// - A **pin** is one person's: what I keep at hand is no news to anyone. It stays on this device (kept.ts) and nobody is told.
//
// Groups and the archive are entries of a room of their own beside the list. A copy of Creative that does not know that room shows
// the list as it always was, and a session's own entry never changes. Each session's group and its place in the archive are two
// entries, so one person who groups a session and another who archives it at the same moment both get what they did.
//
// Only what is over can be put away: a session that is on now or still to come always shows, also when it was archived before and
// was planned again. Pure but for the pins, which go through `onDevice`.
import { onDevice } from "./kept";
import { fold, LIMITS, SESSION_ID, type Listed, type Person, type SessionList } from "./model";

/** The room of a workspace's groups and archive. A session's own rooms begin with "s.", so it is never one of them. */
export const SHELF_ROOM = "sessions.shelf";

export const GROUP_COLORS = ["orange", "blue", "green", "pink", "yellow", "teal", "purple", "grey"] as const;
export type GroupColor = (typeof GROUP_COLORS)[number];
export const GROUP_COLOR_NAME: Record<GroupColor, string> = { orange: "Orange", blue: "Blue", green: "Green", pink: "Pink", yellow: "Yellow", teal: "Teal", purple: "Purple", grey: "Grey" };
/** The kit's own colours for people and things, which read on light and dark. */
export const GROUP_COLOR_TOKEN: Record<GroupColor, string> = {
  orange: "var(--peer-0)", blue: "var(--peer-1)", green: "var(--peer-2)", pink: "var(--peer-3)", yellow: "var(--peer-4)", teal: "var(--peer-5)", purple: "var(--peer-6)", grey: "var(--muted)",
};
export const SHELF_LIMITS = { name: 60, groups: 60, pins: 60 } as const;

export interface GroupItem { t: "group"; name: string; color: GroupColor; by: Person; at: number }
export interface MemberItem { t: "member"; group: string; by: Person; at: number }
export interface ArchivedItem { t: "archived"; by: Person; at: number }
export type ShelfItem = GroupItem | MemberItem | ArchivedItem;
export interface ShelfEntry { id: string; value: ShelfItem }

const GROUP_ID = /^g[a-z0-9]{6,24}$/;
export const groupEntry = (group: string): string => `group:${group}`;
export const memberEntry = (session: string): string => `member:${session}`;
export const archivedEntry = (session: string): string => `archived:${session}`;
export const newGroupId = (now = Date.now(), random = Math.random()): string => `g${now.toString(36)}${Math.floor(random * 36 ** 4).toString(36).padStart(4, "0")}`;

/** A group's name as it is kept: one line, no spaces at its ends. */
export const groupName = (text: string): string => text.replace(/\s+/g, " ").trim().slice(0, SHELF_LIMITS.name).trim();

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max;
const isPerson = (x: unknown): x is Person => isRecord(x) && isText(x.id, LIMITS.id) && isText(x.name, LIMITS.name);
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;

/** The room's `validate`: why a value cannot be kept there, in words for the person; null when it can. */
export function shelfProblemOf(id: string, x: unknown): string | null {
  const at = id.indexOf(":"), kind = id.slice(0, at), of = id.slice(at + 1);
  if (!isRecord(x) || x.t !== kind) return "This is not a group or an archived session.";
  if (!isPerson(x.by) || !isTime(x.at)) return "This does not say who did it.";
  if (kind === "group") {
    if (!GROUP_ID.test(of)) return "This is not a group.";
    if (typeof x.name !== "string" || groupName(x.name) === "") return "Give the group a name.";
    if (x.name.length > SHELF_LIMITS.name) return `Keep the name under ${SHELF_LIMITS.name + 1} characters.`;
    return (GROUP_COLORS as readonly unknown[]).includes(x.color) ? null : "Choose one of the colours for the group.";
  }
  if (!SESSION_ID.test(of)) return "This is not a session.";
  if (kind === "member") return typeof x.group === "string" && GROUP_ID.test(x.group) ? null : "This does not say which group.";
  return kind === "archived" ? null : "This is not a group or an archived session.";
}

export interface Group { id: string; name: string; color: GroupColor }
export interface Shelf {
  /** By name, as a person looks them up. */
  groups: readonly Group[];
  /** The group of each session that is in one. */
  groupOf: ReadonlyMap<string, Group>;
  /** Who put each session away, and when. */
  archived: ReadonlyMap<string, { by: Person; at: number }>;
}
export const NO_SHELF: Shelf = { groups: [], groupOf: new Map(), archived: new Map() };

export function readShelf(entries: Iterable<{ id: string; value: unknown }>): Shelf {
  const groups = new Map<string, Group>(), member = new Map<string, string>(), archived = new Map<string, { by: Person; at: number }>();
  for (const { id, value } of entries) {
    if (shelfProblemOf(id, value) !== null) continue;
    const v = value as ShelfItem, of = id.slice(id.indexOf(":") + 1);
    if (v.t === "group") groups.set(of, { id: of, name: v.name, color: v.color });
    else if (v.t === "member") member.set(of, v.group);
    else archived.set(of, { by: v.by, at: v.at });
  }
  if (groups.size + archived.size === 0) return NO_SHELF;
  const groupOf = new Map<string, Group>();
  // A session whose group is gone is in none.
  for (const [session, g] of member) { const group = groups.get(g); if (group) groupOf.set(session, group); }
  return { groups: [...groups.values()].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1)), groupOf, archived };
}

/** The colour a new group starts with: the first one no group has, else the least used. */
export function nextColor(groups: readonly Group[]): GroupColor {
  const used = (c: GroupColor) => groups.filter((g) => g.color === c).length;
  const order: GroupColor[] = ["blue", "green", "orange", "pink", "teal", "yellow", "purple", "grey"];
  return order.reduce((best, c) => (used(c) < used(best) ? c : best));
}
/** The group that has this name already, whatever its capitals and accents. */
export const groupNamed = (groups: readonly Group[], name: string, but?: string): Group | undefined => groups.find((g) => g.id !== but && fold(g.name) === fold(name));

// ---------------------------------------------------------------- the list, put in order

/** The sessions in the order they show. Each one is in one place alone, the most pressing it belongs to: on now, pinned, coming up,
 *  its group, earlier; or put away. */
export interface Organised {
  now: Listed[];
  pinned: Listed[];
  next: Listed[];
  /** Every group with what shows under it; `away`: how many of its sessions show further up. */
  groups: { group: Group; rows: Listed[]; away: number }[];
  earlier: Listed[];
  archived: Listed[];
}

export function organise(list: SessionList, shelf: Shelf, pins: ReadonlyMap<string, number>): Organised {
  const pinned: Listed[] = [], next: Listed[] = [], earlier: Listed[] = [], archived: Listed[] = [];
  const inGroup = new Map<string, { rows: Listed[]; away: number }>(shelf.groups.map((g) => [g.id, { rows: [], away: 0 }]));
  const of = (r: Listed) => { const g = shelf.groupOf.get(r.session); return g ? inGroup.get(g.id) : undefined; };
  const above = (r: Listed) => { const g = of(r); if (g) g.away++; };
  for (const r of list.now) above(r);
  for (const r of list.next) { above(r); (pins.has(r.session) ? pinned : next).push(r); }
  for (const r of list.earlier) {
    // Put away wins over a pin: someone may archive for everyone what I had pinned, and search still finds it.
    if (shelf.archived.has(r.session)) archived.push(r);
    else if (pins.has(r.session)) { above(r); pinned.push(r); }
    else (of(r)?.rows ?? earlier).push(r);
  }
  pinned.sort((a, b) => (pins.get(b.session) ?? 0) - (pins.get(a.session) ?? 0) || (a.session < b.session ? -1 : 1));
  archived.sort((a, b) => (shelf.archived.get(b.session)?.at ?? 0) - (shelf.archived.get(a.session)?.at ?? 0) || (a.session < b.session ? -1 : 1));
  return { now: list.now, pinned, next, groups: shelf.groups.map((group) => ({ group, ...(inGroup.get(group.id) as { rows: Listed[]; away: number }) })), earlier, archived };
}

/** The list narrowed to what is typed: every word in the title or in the name of the session's group. */
export function searchSessions(list: SessionList, query: string, groupOf: Shelf["groupOf"]): SessionList {
  const words = fold(query).split(" ").filter(Boolean);
  if (words.length === 0) return list;
  const keep = (r: Listed) => { const t = `${fold(r.title)} ${fold(groupOf.get(r.session)?.name ?? "")}`; return words.every((w) => t.includes(w)); };
  return { now: list.now.filter(keep), next: list.next.filter(keep), earlier: list.earlier.filter(keep) };
}

/** The list without what is put away, for the places that show only what people work with. */
export function withoutArchived(list: SessionList, shelf: Shelf): SessionList {
  return shelf.archived.size === 0 ? list : { ...list, earlier: list.earlier.filter((r) => !shelf.archived.has(r.session)) };
}

/** Offered in one press: what ended this long ago, is not pinned and is in no group. */
export const OLD_MS = 30 * 86_400_000;
/** Too few of them is no clutter. */
export const OLD_FROM = 3;
export const heldAt = (r: Listed): number => r.ends ?? r.at;
export const oldOnes = (rows: readonly Listed[], now: number): Listed[] => rows.filter((r) => now - heldAt(r) > OLD_MS);

// ---------------------------------------------------------------- pins, on this device

const PINS = (scope: string) => `creative.pinned.${scope}`;
export function readPins(scope: string): ReadonlyMap<string, number> {
  try {
    const raw = JSON.parse(onDevice.getItem(PINS(scope)) ?? "{}") as unknown;
    return new Map(isRecord(raw) ? Object.entries(raw).filter((e): e is [string, number] => SESSION_ID.test(e[0]) && isTime(e[1]) && e[1] > 0) : []);
  } catch { return new Map(); }
}
/** Pins a session or lets it go. A pin let go stays as 0, so it does not come back from a copy that was read late. */
export function writePin(scope: string, session: string, at: number | null): void {
  const pins = new Map(readPins(scope));
  if (at === null) pins.delete(session); else pins.set(session, at);
  const kept = [...pins].sort((a, b) => b[1] - a[1]).slice(0, SHELF_LIMITS.pins);
  onDevice.setItem(PINS(scope), JSON.stringify(Object.fromEntries([...kept, ...(at === null ? [[session, 0]] : [])])));
}

/** Whether the list shows as rows or as pictures, on this device; and which groups are folded away. */
export type ListView = "list" | "gallery";
const VIEW = "creative.listView", FOLDED = (scope: string) => `creative.foldedGroups.${scope}`;
export const readView = (): ListView => (onDevice.getItem(VIEW) === "gallery" ? "gallery" : "list");
export const writeView = (v: ListView): void => { onDevice.setItem(VIEW, v); };
export function readFolded(scope: string): ReadonlySet<string> {
  try { const raw = JSON.parse(onDevice.getItem(FOLDED(scope)) ?? "[]") as unknown; return new Set(Array.isArray(raw) ? raw.filter((x) => typeof x === "string") : []); } catch { return new Set(); }
}
export const writeFolded = (scope: string, ids: ReadonlySet<string>): void => { onDevice.setItem(FOLDED(scope), JSON.stringify([...ids].slice(-SHELF_LIMITS.groups))); };

/** Whether this workspace had groups or an archive when its list was last read here. */
const HAS = (scope: string) => `creative.hasShelf.${scope}`;
export const hasShelf = (scope: string): boolean => onDevice.getItem(HAS(scope)) === "1";
export const keepHasShelf = (scope: string, some: boolean): void => { if (some !== hasShelf(scope)) { if (some) onDevice.setItem(HAS(scope), "1"); else onDevice.removeItem(HAS(scope)); } };

// ---------------------------------------------------------------- words

/** Where the shared things are shared: "everyone in Studio", or null where a workspace is one person's. */
export const sharedWith = (place: string | null): string | null => (place === null ? null : `everyone in ${place}`);
export const PIN_SUB = "Only you see your pins";
export const PINNED_NOTE = "Only you see these, on this device.";
export const archiveSub = (place: string | null): string => (place === null ? "Search still finds it" : `For ${sharedWith(place)}. Search still finds it`);
export const archivedNote = (place: string | null): string => (place === null ? "Out of the way, and still found by search." : `Out of the way for ${sharedWith(place)}, and still found by search.`);
export const groupNote = (place: string | null): string => (place === null ? "Groups are kept on this device." : `Groups are shared: ${sharedWith(place)} sees them and can change them.`);
const many = (n: number, one: string): string => (n === 1 ? `1 ${one}` : `${n} ${one}s`);
export const sessions = (n: number): string => many(n, "session");
export const archivedText = (n: number, place: string | null): string => `${n === 1 ? "Session" : sessions(n)} archived${place === null ? "" : ` for ${sharedWith(place)}`}`;
export const backText = (n: number): string => `${n === 1 ? "Session" : sessions(n)} back on the list`;
/** Under a group some of whose sessions show further up. */
export const awayText = (n: number): string => `${n === 1 ? "1 more is" : `${n} more are`} shown above`;
export const wasArchived = (a: { by: Person; at: number }, me: string, when: string): string => `Archived ${when}${a.by.id === me ? "" : ` by ${a.by.name}`}`;
