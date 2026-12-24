// Who has opened a shared file (Labs, `labsShelf`): what one entry says, whom it names, and the words for it. Pure: no SDK, no page.
// One room per file and one entry per person in it, under their own account id. No history: the first time for the version they had.
import { dayOf } from "./asks";
import { isPerson, isRecord, LATEST, type Person, type Row, type SharedFile, stampOf, whole } from "./shelf";

export const openedRoom = (id: string) => `shelf-opened-${id}`;
/** The preview was in front for this long. */
export const LOOKED_MS = 2000;
/** So many are named; the rest are counted. */
const NAMED = 3;

export interface Opening { v: 1; by: Person; version: number; at: number }
/** Nothing when `value` says that somebody opened a version, otherwise what is wrong. A field it does not know is no reason. */
export const checkOpening = (id: string, value: unknown): string | null =>
  isRecord(value) && value.v === 1 && isPerson(value.by) && value.by.id === id && whole(value.version, 1, 1_000_000) && whole(value.at, 1, LATEST) ? null : "not about an opening";

export interface Who { id: string; name: string; at: number }
/** Who opened the version in use, and who only opened an earlier one, first one first. */
export function openings(rows: readonly Row[], file: SharedFile): { now: Who[]; before: Who[] } {
  const now: Who[] = [], before: Who[] = [];
  for (const row of rows) {
    if (checkOpening(row.id, row.value) !== null) continue;
    const { by, version, at } = row.value as Opening;
    // Only their own word counts, never one about the person who shared it, and none about a version that is not there.
    if (row.by !== by.id || by.id === file.by.id || version > file.version) continue;
    (version === file.version ? now : before).push({ id: by.id, name: by.name.trim(), at: stampOf(at, row) });
  }
  const first = (a: Who, b: Who) => a.at - b.at || (a.id < b.id ? -1 : 1);
  return { now: now.sort(first), before: before.sort(first) };
}

/** "Ben and Priya", "Ben, Priya and 3 others", with "you" last. */
export function namesOf(who: readonly Who[], me: string | undefined): string {
  const others = who.filter((w) => w.id !== me).map((w) => w.name), all = others.length < who.length ? [...others, "you"] : others;
  if (all.length > NAMED) return `${others.slice(0, NAMED - 1).join(", ")} and ${all.length - NAMED + 1} others`;
  return all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
}

/** One line about it, or nothing where there is nothing to tell this person. `sure`: everything that is there has been read. */
export function openedWords({ now, before }: { now: readonly Who[]; before: readonly Who[] }, file: SharedFile, me: string | undefined, sure: boolean): string {
  // That they opened it themselves is no news to anybody who looks alone.
  if (now.some((w) => w.id !== me)) return `Opened by ${namesOf(now, me)}`;
  const earlier = before.some((w) => w.id !== me) ? `Opened before the last update by ${namesOf(before, me)}` : "";
  if (file.by.id !== me || !sure) return earlier;
  return file.version > 1 ? `Nobody has opened this version yet${earlier && `. ${earlier}`}` : "Nobody has opened it yet";
}

/** "10:42" today, "Dec 20, 10:42" before. */
export function clock(at: number, now: number): string {
  const date = new Date(at), time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (dayOf(at) === dayOf(now)) return time;
  const year = date.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" as const };
  return `${date.toLocaleDateString(undefined, { month: "short", day: "numeric", ...year })}, ${time}`;
}
