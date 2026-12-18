// Flows TAB-33 and TAB-11: today's closed tabs in the sidebar, and scrubbing the time ribbon back through the day.
// The Browser publishes the tabs it closed today (its Shift+Cmd+T ring, never private, agent or blank tabs) as `closed:`
// entries on the sidebar channel it already uses. They never join the live list (state/sidebar.ts `entries` leaves them
// out): the Earlier fold lists them, and the ribbon, scrubbed to an hour, says what was open then from them and the live
// tabs. Reopening goes back to the Browser, which reopens through its Shift+Cmd+T path. Pure: no signals, no DOM.
import { hourLabel, isSnoozed, startOfDay, type SbEntry } from "./sidebarModel";

/** The id prefix of a closed tab's entry (apps/browser/src/core/closed.ts `CLOSED_ID`). */
export const CLOSED_ID = "closed:";
/** A closed tab, as the Browser publishes it: never part of the live list. */
export const isClosedRow = (e: Pick<SbEntry, "id" | "kind">): boolean => e.kind === "tab" && e.id.startsWith(CLOSED_ID);

/** When a closed tab was closed (its entry's `lastActiveAt`). */
export const closedAtOf = (e: SbEntry): number => e.lastActiveAt ?? e.openedAt ?? 0;
/** When a closed tab was opened; a record from before the Browser kept it counts from its close. */
const closedOpenedAt = (e: SbEntry): number => Math.min(e.openedAt ?? closedAtOf(e), closedAtOf(e));

/** `11:02 AM`. */
export function clockLabel(t: number): string {
  const d = new Date(t);
  const h = d.getHours() % 12 === 0 ? 12 : d.getHours() % 12;
  return `${h}:${String(d.getMinutes()).padStart(2, "0")} ${d.getHours() < 12 ? "AM" : "PM"}`;
}

/** The closed tabs closed today (up to `now`), newest first. */
export function closedToday(rows: readonly SbEntry[], now: number): SbEntry[] {
  const day = startOfDay(now);
  return rows
    .filter((e) => isClosedRow(e) && closedAtOf(e) >= day && closedAtOf(e) <= now)
    .sort((a, b) => closedAtOf(b) - closedAtOf(a));
}

/** A row of the closed list: one closed tab, or a closed group (2 or more of its tabs, newest first) that reopens as one. */
export type ClosedItem =
  | { kind: "tab"; e: SbEntry }
  | { kind: "group"; key: string; id: string; title: string; color?: string; /** When its newest tab closed. */ closedAt: number; members: SbEntry[] };

/**
 * `list` (closed rows, newest first) as the rows to draw: the tabs the Browser closed from one group, when there are 2 or more,
 * become one group row where the newest of them stood. The Browser only publishes `group` for tabs that reopen into it
 * (never pinned ones), so a group row restores exactly its members. Groups never merge across apps or ids, whatever their names.
 */
export function closedRowsGrouped(list: readonly SbEntry[]): ClosedItem[] {
  const keyOfGroup = (e: SbEntry) => (e.group ? `${e.appId}\u0000${e.group.id}` : undefined);
  const count = new Map<string, number>();
  for (const e of list) { const k = keyOfGroup(e); if (k) count.set(k, (count.get(k) ?? 0) + 1); }
  const items: ClosedItem[] = [];
  const made = new Map<string, Extract<ClosedItem, { kind: "group" }>>();
  for (const e of list) {
    const k = keyOfGroup(e);
    if (!k || !e.group || (count.get(k) ?? 0) < 2) { items.push({ kind: "tab", e }); continue; }
    const have = made.get(k);
    if (have) { have.members.push(e); continue; }
    const item: Extract<ClosedItem, { kind: "group" }> = { kind: "group", key: k, id: e.group.id, title: e.group.title, closedAt: closedAtOf(e), ...(e.group.color ? { color: e.group.color } : {}), members: [e] };
    made.set(k, item);
    items.push(item);
  }
  return items;
}

// ---------------------------------------------------------------- what was open at an hour (TAB-11)

export interface HourOpen {
  /** The hour's start and end (ms); the current hour ends now. */
  start: number;
  end: number;
  /** `10 AM`. */
  label: string;
  /** Tabs open then that are still open, newest first. */
  live: SbEntry[];
  /** Tabs open then that were closed since, newest first: each can be restored, or all of them with "Reopen this hour". */
  closed: SbEntry[];
}

/**
 * What was open during the hour from `start` to `end`: live tabs opened before it ended (not snoozed now), and closed tabs
 * that were opened before it ended and closed after it began. Only tabs: the ribbon is about the Browser's day.
 */
export function openAtHour(live: readonly SbEntry[], closed: readonly SbEntry[], start: number, end: number, now: number): HourOpen {
  const opened = (e: SbEntry) => e.openedAt ?? e.lastActiveAt ?? start;
  const stillOpen = live
    .filter((e) => e.kind === "tab" && !isClosedRow(e) && !isSnoozed(e, now) && opened(e) < end)
    .sort((a, b) => opened(b) - opened(a));
  const gone = closed
    .filter((e) => isClosedRow(e) && closedOpenedAt(e) < end && closedAtOf(e) >= start)
    .sort((a, b) => closedAtOf(b) - closedAtOf(a));
  return { start, end, label: hourLabel(start), live: stillOpen, closed: gone };
}

/** The start of hour `h` (0 to 23) of the day `now` falls on, and its end (now, for the current hour). */
export function hourSpan(now: number, h: number): { start: number; end: number } {
  const d = new Date(now);
  d.setHours(h, 0, 0, 0);
  const start = d.getTime();
  return { start, end: Math.min(start + 3_600_000, now) };
}

// ---------------------------------------------------------------- scrubbing the ribbon

/**
 * Where a key moves the scrub. `at` is the hour's index on the ribbon, or null for now (the last column); `count` is the
 * number of columns. ← and ↓ go back an hour, → and ↑ forward (forward past the last past hour is now), Home goes to the
 * first hour, End and Escape back to now. Undefined for any other key (the key is not the ribbon's).
 */
export function scrubKey(key: string, at: number | null, count: number): number | null | undefined {
  const last = count - 1;
  if (last < 1) return key === "Escape" || key === "End" ? null : undefined;
  const cur = at ?? last;
  const to = (i: number) => (i >= last ? null : Math.max(0, i));
  switch (key) {
    case "ArrowLeft": case "ArrowDown": return to(cur - 1);
    case "ArrowRight": case "ArrowUp": return to(cur + 1);
    case "PageDown": return to(cur - 3);
    case "PageUp": return to(cur + 3);
    case "Home": return to(0);
    case "End": case "Escape": return null;
    default: return undefined;
  }
}

/** The column under the pointer: `x` across a ribbon `width` wide that starts at `left`, with `count` columns (null: now). */
export function scrubAtPoint(x: number, left: number, width: number, count: number): number | null {
  if (count < 2 || !(width > 0)) return null;
  const i = Math.floor(((x - left) / width) * count);
  const clamped = Math.min(count - 1, Math.max(0, i));
  return clamped >= count - 1 ? null : clamped;
}
