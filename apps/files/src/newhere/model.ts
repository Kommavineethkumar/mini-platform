// What is new here (Labs): what a folder held when the person last looked, what it holds now, and the difference in words. Names,
// sizes and dates only, never what is in a file. Pure: the clock is handed in.
import { isSystemClutter } from "@mini/kit/src/nativePath";
import { midnight, shortDay, type Clock } from "../finder/dates";
import { isParts } from "../finder/parts";
import { parentPath } from "../policy";
import type { ListedEntry } from "../space/walk";

/** What is known of one item. `sec`: when it last changed, in whole seconds, since many disks and sync tools keep no more; 0 when not known. */
export interface Fact { size: number; sec: number; dir?: true }
export type Items = ReadonlyMap<string, Fact>;
export const leafOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
export const joined = (folder: string, name: string): string => folder ? `${folder}/${name}` : name;
export const isUnder = (path: string, root: string): boolean => !root || path.startsWith(`${root}/`);
export const secOf = (mtime: unknown): number => typeof mtime === "number" && Number.isFinite(mtime) && mtime > 0 ? Math.floor(mtime / 1000) : 0;

/** Lock files of open documents and downloads that are still on their way: they come and go by themselves. */
const PASSING = /^~\$|\.(?:crdownload|part|partial|download|tmp)$/i;
/** What the system or a program keeps for itself, on every computer: a synced folder carries it from one kind to the other. */
export const leftOut = (name: string, beside: ReadonlySet<string>): boolean => name.startsWith(".") || PASSING.test(name) || isSystemClutter(name, "windows") || isParts(name, beside);

export type Listed = ListedEntry & { mtime?: number | null };
/** What of a listing is kept in mind: files and folders the person can see and open. */
export function itemsOf(entries: readonly Listed[]): Map<string, Fact> {
  const beside = new Set(entries.map((e) => e.name)), out = new Map<string, Fact>();
  for (const e of entries) {
    if (e.hidden || e.blocked || leftOut(e.name, beside)) continue;
    if (e.kind === "dir") out.set(e.name, { size: 0, sec: 0, dir: true });
    else if (e.kind === "file") out.set(e.name, { size: Number.isFinite(e.size) && e.size > 0 ? e.size : 0, sec: secOf(e.mtime) });
  }
  return out;
}

/** A listing as one short text: name, size and date after one another. A slash can't be in a name, so it parts them. */
export function pack(items: Items): string {
  const out: string[] = [];
  for (const [name, f] of items) out.push(name, f.dir ? "" : f.size.toString(36), f.dir ? "" : f.sec.toString(36));
  return out.join("/");
}
export function unpack(text: string): Map<string, Fact> {
  const out = new Map<string, Fact>(), parts = text ? text.split("/") : [];
  for (let i = 0; i + 2 < parts.length; i += 3) {
    const name = parts[i], size = parts[i + 1], sec = parts[i + 2];
    if (name) out.set(name, size ? { size: Number.parseInt(size, 36) || 0, sec: Number.parseInt(sec ?? "", 36) || 0 } : { size: 0, sec: 0, dir: true });
  }
  return out;
}

const HOUR = 3600;
/** An hour more or less with the same size is the clock being put forward or back on a disk that keeps local time, not a change. */
export const sameFact = (a: Fact, b: Fact): boolean => !!a.dir === !!b.dir && a.size === b.size && (a.sec === b.sec || !a.sec || !b.sec || Math.abs(a.sec - b.sec) === HOUR);

/** `touched`: its date says that something happened, but Files had not looked at its folder before, so it can't say if it is new. */
export type Kind = "added" | "touched" | "changed" | "moved" | "gone";
export interface Change extends Fact {
  kind: Kind;
  path: string;
  /** Of a renamed or moved one: where it was. */
  from?: string;
  /** Of a changed one: its size before. */
  was?: number;
  /** It happened after this look, and before or at that one. */
  after: number;
  till: number;
  /** Of a folder: how many files went with it. */
  files?: number;
}

/** What differs in one folder since `was`. `mine`: the person did that one here themselves. */
export function diffFolder(folder: string, was: Items, now: Items, after: number, till: number, mine: (path: string, fact?: Fact) => boolean = () => false): Change[] {
  const out: Change[] = [];
  for (const [name, f] of now) {
    const had = was.get(name), path = joined(folder, name);
    if (had && sameFact(had, f)) continue;
    if (mine(path, f)) continue;
    out.push({ ...f, path, after, till, ...(had && !had.dir && !f.dir ? { kind: "changed", was: had.size } : { kind: "added" }) });
  }
  for (const [name, f] of was) if (!now.has(name) && !mine(joined(folder, name))) out.push({ ...f, kind: "gone", path: joined(folder, name), after, till });
  return out;
}

/**
 * One file that went and one that came with the same size and date are, most likely, the same file under another name. Only when
 * nothing else could be meant: with several alike, the one that kept its name, or none.
 */
export function matchMoves(changes: readonly Change[]): Change[] {
  const alike = new Map<string, { gone: Change[]; came: Change[] }>();
  for (const c of changes) {
    if (c.dir || !c.size || !c.sec || c.kind === "changed" || c.kind === "moved") continue;
    const key = `${c.size}:${c.sec}`, set = alike.get(key) ?? { gone: [], came: [] };
    set[c.kind === "gone" ? "gone" : "came"].push(c);
    alike.set(key, set);
  }
  const spent = new Set<Change>(), became = new Map<Change, Change>();
  const pair = (gone: Change, came: Change) => { spent.add(gone); became.set(came, { ...came, kind: "moved", from: gone.path, after: Math.max(gone.after, came.after), till: Math.max(gone.till, came.till) }); };
  for (const { gone, came } of alike.values()) {
    if (!gone.length || !came.length) continue;
    if (gone.length === 1 && came.length === 1 && gone[0] && came[0]) { pair(gone[0], came[0]); continue; }
    const byName = (all: readonly Change[], name: string) => { const same = all.filter((c) => leafOf(c.path) === name); return same.length === 1 ? same[0] : undefined; };
    for (const c of came) { const g = byName(gone, leafOf(c.path)); if (g && byName(came, leafOf(c.path)) === c) pair(g, c); }
  }
  return changes.flatMap((c) => spent.has(c) ? [] : became.get(c) ?? c);
}

/** Folders said once: one that was renamed instead of every file in it, one that is gone with how many files it held, a new one by its files. */
export function foldFolders(changes: readonly Change[]): Change[] {
  const goneDirs = new Map<string, Change>(), newDirs = new Map<string, Change>();
  for (const c of changes) if (c.dir) (c.kind === "gone" ? goneDirs : newDirs).set(c.path, c);
  if (!goneDirs.size && !newDirs.size) return [...changes];
  /** The topmost of `dirs` that holds `path`, or nothing. */
  const topOf = (dirs: ReadonlyMap<string, unknown>, path: string): string | undefined => { let top: string | undefined; for (let up = parentPath(path); up; up = parentPath(up)) if (dirs.has(up)) top = up; return top; };
  const taken = new Set<Change>(), out: Change[] = [];

  const renamed = new Map<string, Change[]>();
  for (const c of changes) {
    if (c.kind !== "moved" || !c.from) continue;
    let a = c.from, b = c.path;
    while (a && b && leafOf(a) === leafOf(b)) { a = parentPath(a); b = parentPath(b); }
    // Both names, up to where the two ways part: a folder that went and one that came.
    if (a === c.from || !goneDirs.has(a) || !newDirs.has(b)) continue;
    const key = `${a}\n${b}`;
    renamed.set(key, [...(renamed.get(key) ?? []), c]);
  }
  const wentTo = new Map<string, string>(), cameAs = new Map<string, string>();
  for (const [key, moves] of [...renamed].sort((x, y) => y[1].length - x[1].length)) {
    const [a = "", b = ""] = key.split("\n"), gone = goneDirs.get(a), came = newDirs.get(b);
    if (!gone || !came || wentTo.has(a) || cameAs.has(b)) continue;
    wentTo.set(a, b); cameAs.set(b, a);
    for (const c of moves) taken.add(c);
    out.push({ kind: "moved", dir: true, size: 0, sec: 0, path: b, from: a, files: moves.length, after: gone.after, till: came.till });
  }
  const within = (dirs: ReadonlyMap<string, unknown>, path: string) => { for (let up = path; up; up = parentPath(up)) if (dirs.has(up)) return true; return false; };
  for (const c of changes) if (c.dir && within(c.kind === "gone" ? wentTo : cameAs, c.path)) taken.add(c);

  const lost = new Map<string, number>(), filled = new Set<string>();
  for (const c of changes) {
    if (taken.has(c) || c.dir) continue;
    if (c.kind === "gone") { const top = topOf(goneDirs, c.path); if (top !== undefined && !wentTo.has(top)) { lost.set(top, (lost.get(top) ?? 0) + 1); taken.add(c); } }
    else for (let up = parentPath(c.path); up; up = parentPath(up)) filled.add(up);
  }
  for (const c of changes) {
    if (taken.has(c)) continue;
    if (!c.dir) out.push(c);
    else if (c.kind === "gone") { if (topOf(goneDirs, c.path) === undefined) out.push({ ...c, files: lost.get(c.path) ?? 0 }); }
    else if (!filled.has(c.path) && topOf(newDirs, c.path) === undefined) out.push({ ...c, files: 0 });
  }
  return out;
}

// ---------------------------------------------------------------- since when, and which day

const DAY = 86_400_000;
export type Since = { t: "look" } | { t: "today" } | { t: "week" } | { t: "day"; date: string };
export const clockTime = (at: number, clock: Clock) => new Date(at).toLocaleTimeString(clock.locale, { hour: "numeric", minute: "2-digit" });
const weekday = (at: number, clock: Clock) => new Date(at).toLocaleDateString(clock.locale, { weekday: "long" });
const daysAgo = (at: number, clock: Clock) => Math.round((midnight(clock.now) - midnight(at)) / DAY);

/** "since 14:20", "since yesterday", "since Tuesday", "since 4 Mar". */
export function sinceWords(at: number, clock: Clock): string {
  const ago = daysAgo(at, clock);
  return `since ${ago <= 0 ? clockTime(at, clock) : ago === 1 ? "yesterday" : ago < 7 ? weekday(at, clock) : shortDay(at, clock)}`;
}
/** The whole moment, for a menu row: "Tuesday, 14:20". */
export function momentWords(at: number, clock: Clock): string {
  const ago = daysAgo(at, clock);
  return `${ago <= 0 ? "today" : ago === 1 ? "yesterday" : ago < 7 ? weekday(at, clock) : shortDay(at, clock)}, ${clockTime(at, clock)}`;
}
export function dayWords(day: number, clock: Clock): string {
  const ago = daysAgo(day, clock);
  return ago <= 0 ? "Today" : ago === 1 ? "Yesterday" : ago < 7 ? weekday(day, clock) : shortDay(day, clock);
}

const SLACK = 5 * 60_000;
/** When it happened, as far as that is known: the file's own date where it falls between the two looks. */
export function momentOf(c: Change): number | undefined {
  const at = c.sec * 1000;
  return at && c.kind !== "gone" && c.kind !== "moved" && at >= c.after - 2000 && at <= c.till + SLACK ? at : undefined;
}
/** The day it happened on, or nothing when it was some day between two looks and nothing says which. */
export function dayOf(c: Change): number | undefined {
  const at = momentOf(c);
  return at !== undefined ? midnight(at) : midnight(c.after) === midnight(c.till) ? midnight(c.till) : undefined;
}

export type Row = { t: "head"; key: string; label: string; count: number } | { t: "item"; change: Change };
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
/** By day, the newest first. What came on a day nobody can tell stands last, under words that say so. */
export function arrange(changes: readonly Change[], clock: Clock, start: number): Row[] {
  const days = new Map<number, Change[]>(), unsure: Change[] = [];
  for (const c of changes) { const day = dayOf(c); if (day === undefined) unsure.push(c); else days.set(day, [...(days.get(day) ?? []), c]); }
  const order = (a: Change, b: Change) => (momentOf(b) ?? 0) - (momentOf(a) ?? 0) || byName.compare(leafOf(a.path), leafOf(b.path)) || (a.path < b.path ? -1 : 1);
  const group = (key: string, label: string, all: Change[]): Row[] => all.length ? [{ t: "head", key, label, count: all.length }, ...all.sort(order).map((change): Row => ({ t: "item", change }))] : [];
  return [...[...days].sort((a, b) => b[0] - a[0]).flatMap(([day, all]) => group(`${day}`, dayWords(day, clock), all)), ...group("unsure", `Some time ${sinceWords(start, clock)}`, unsure)];
}

// ---------------------------------------------------------------- words

const n = (x: number) => x.toLocaleString("en-US");
export const plural = (x: number, one: string, many = `${one}s`): string => `${n(x)} ${x === 1 ? one : many}`;
export type Counts = Record<Kind, number>;
export const countKinds = (changes: readonly Pick<Change, "kind">[]): Counts => { const out: Counts = { added: 0, touched: 0, changed: 0, moved: 0, gone: 0 }; for (const c of changes) out[c.kind]++; return out; };
export const KINDS: readonly { id: Kind; label: string }[] = [{ id: "added", label: "Added" }, { id: "changed", label: "Changed" }, { id: "moved", label: "Renamed or moved" }, { id: "gone", label: "Gone" }, { id: "touched", label: "New or changed" }];

/** "6 files came in since Tuesday, 2 changed". `when`: "since Tuesday", "today". */
export function headline(changes: readonly Change[], when: string): string {
  const all = countKinds(changes), said = KINDS.filter((k) => all[k.id]);
  if (!said.length) return `Nothing is new ${when}`;
  const thing = (k: Kind) => plural(all[k], changes.some((c) => c.kind === k && c.dir) ? "item" : "file"), one = (k: Kind) => all[k] === 1;
  const first: Record<Kind, () => string> = {
    added: () => `${thing("added")} came in ${when}`, touched: () => `${thing("touched")} ${one("touched") ? "is" : "are"} new or changed ${when}`, changed: () => `${thing("changed")} changed ${when}`,
    moved: () => `${thing("moved")} ${one("moved") ? "was" : "were"} renamed or moved ${when}`, gone: () => `${thing("gone")} went away ${when}`,
  };
  const next: Record<Kind, () => string> = {
    added: () => "", touched: () => `${n(all.touched)} more ${one("touched") ? "has" : "have"} a date since then`, changed: () => `${n(all.changed)} changed`,
    moved: () => `${n(all.moved)} ${one("moved") ? "was" : "were"} renamed or moved`, gone: () => `${n(all.gone)} ${one("gone") ? "is" : "are"} gone`,
  };
  const parts = said.map((k, i) => (i ? next : first)[k.id]());
  return parts.length < 3 ? parts.join(", ") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
/** The short form over the list: "3 new, 1 changed". */
export function shortWords(changes: readonly Change[]): string {
  const all = countKinds(changes);
  return [all.added && `${n(all.added)} new`, all.touched && `${n(all.touched)} new or changed`, all.changed && `${n(all.changed)} changed`, all.moved && `${n(all.moved)} renamed or moved`, all.gone && `${n(all.gone)} gone`].filter(Boolean).join(", ");
}

/** What happened to one item in `root`, for its second line. */
export function whatWords(c: Change, bytes: (x: number) => string, root = ""): string {
  if (c.kind === "moved" && c.from) {
    const below = (path: string) => root && isUnder(path, root) ? path.slice(root.length + 1) : path === root ? "" : path;
    const renamed = leafOf(c.from) !== leafOf(c.path), moved = parentPath(c.from) !== parentPath(c.path);
    return `${renamed ? moved ? "Likely renamed and moved" : "Likely renamed" : "Likely moved"}, was ${renamed ? moved ? below(c.from) : leafOf(c.from) : `in ${below(parentPath(c.from)) || leafOf(root) || "Workspace"}`}`;
  }
  if (c.dir) return c.kind === "gone" ? c.files ? `Folder gone, with ${plural(c.files, "file")}` : "Folder gone" : "New folder, empty";
  if (c.kind === "changed") { const by = c.size - (c.was ?? c.size); return by ? `Changed, ${bytes(Math.abs(by))} ${by > 0 ? "larger" : "smaller"}` : "Changed, same size"; }
  return c.kind === "added" ? "Added" : c.kind === "gone" ? "Gone" : "New or changed";
}

/** What a dot in the list means, in words. */
export const markWords = (c: Pick<Change, "kind" | "dir">): string => c.kind === "changed" ? "Changed since you last looked" : c.kind === "moved" ? "Likely renamed since you last looked" : c.dir ? "New folder since you last looked" : "New since you last looked";
export const insideWords = (count: number): string => `Holds ${plural(count, "file")} that ${count === 1 ? "is" : "are"} new to you`;
