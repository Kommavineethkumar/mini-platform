// Pure logic for the core sidebar's layouts (CONTRACT § 3.4). No signals, no DOM: unit-tested.
//
//   Thread ("thread"):     the default. Today's stacks hang on a time spine with a Now marker, and one control re-sorts the
//                          same rows as Stacks or as a flat Tabs list (a "lens"); built in threadModel.ts from the piles below.
//   Arc-style ("browser"): favourites, the workspace's tabs (folders from `group`, lineage from `parentId`, tabs
//                          untouched since this part of the day folded into "Earlier today"), then Tasks,
//                          Sessions, Chats and runs, and one section per app for its items.
//   Day:                   a time spine for today with a Now line; earlier hours fold into one row; snoozed
//                          entries wait in "Later" (Tonight / Tomorrow / Next week …).
//   Stacks:                the active pile's entries on top, the other piles (tab groups, then categories) with
//                          thumbnails and counts, and the loose tabs with a Tidy button.
//
// Times are local (Date), like the clock the person sees.

import { homeHour12 } from "@mini/types/region";
import type { KinLink as PublishedKin, SnoozeRepeat } from "@mini/types";
import { dateWords } from "./dateWords";
import { floatWaiting, floatWaitingEntries, waitsOnYou, withoutCarriedRuns } from "./agentRow";

export type SidebarLayout = "thread" | "rooms" | "browser" | "day" | "stacks" | "zero" | "journal" | "tape";
/** `aka`: the words a layout was called before, kept so a search for the old name still finds it. */
export const LAYOUTS: { id: SidebarLayout; label: string; hint: string; aka?: readonly string[] }[] = [
  { id: "thread", label: "Classic", hint: "Today's groups on a timeline; Day, Groups or Tabs in one tap", aka: ["Thread + Lens", "Lens"] },
  { id: "rooms", label: "Rooms", hint: "Your pane arrangements as tiny screens; one click puts a whole room back" },
  { id: "browser", label: "Browser", hint: "Favourites, tabs and groups, then each app's items" },
  { id: "day", label: "Day", hint: "Today on a timeline, with snoozed items under Later" },
  { id: "stacks", label: "Groups", hint: "One group open, the others below it with small pictures", aka: ["Stacks"] },
  { id: "zero", label: "To do", hint: "Everything open, to finish or snooze for later", aka: ["Tab Zero"] },
];
/** Layouts behind a Labs switch: listed in the sidebar menu only while their lab is on (frame/Sidebar.tsx). */
export const LAB_LAYOUTS: { id: SidebarLayout; label: string; hint: string; lab: "journal" | "tape" }[] = [
  { id: "journal", label: "Journal", hint: "A diary of your day you can act on; drafts are deleted at midnight", lab: "journal" },
  { id: "tape", label: "Desk history", hint: "Earlier moments of your desk: layout and addresses, never what was in the panes", lab: "tape" },
];
export const isLayout = (v: unknown): v is SidebarLayout => LAYOUTS.some((layout) => layout.id === v) || LAB_LAYOUTS.some((layout) => layout.id === v);

export type EntryKind = "tab" | "task" | "session" | "chat" | "run" | "item";
export interface SbEntry {
  appId: string;
  id: string;
  kind: EntryKind;
  title: string;
  subtitle?: string;
  badge?: string;
  ownerInstance?: string;
  icon?: string;
  /** The same icon as it moves (CONTRACT § 3.4 `iconMotion`): played on the selected row only. */
  iconMotion?: string;
  /** Resolved by the host for package-path icons. */
  iconUrl?: string;
  url?: string;
  group?: { id: string; title: string; color?: string };
  parentId?: string;
  pinned?: boolean;
  /** Its app put it away (CONTRACT § 3.4 `archived`): see `isPutAway`. */
  archived?: boolean;
  openedAt?: number;
  lastActiveAt?: number;
  snoozedUntil?: number;
  /** The row comes back again and again (CONTRACT § 3.4 `snoozeRepeat`): a snoozed page, or an open one that goes away until its next time when it is closed. */
  snoozeRepeat?: SnoozeRepeat;
  /** A snoozed page that comes back when it changes (CONTRACT § 3.4 `snoozeChange`); `latest`: at `snoozedUntil` at the latest. */
  snoozeChange?: { latest: boolean };
  /** When what the row stands for takes place; `state/rowTime.ts` says it in words. */
  time?: { start: number; end: number };
  /** What the thing came to, in its app's words. Not drawn on the row: search (state/liveSessions.ts) and the home page say it. */
  about?: { line?: string; points?: string[] };
  state?: { active?: boolean; loading?: boolean; audible?: boolean; sharing?: boolean; agent?: boolean; unread?: boolean; asks?: boolean; badge?: number | string };
  thumbnail?: string;
  /** The page's colour as #rrggbb, given by the Browser for a pinned web tab; the selected pinned tile draws it (state/pinAccent.ts reads it). */
  accent?: string;
  /** A live mini-chart on the row (§ 3.4): 2 to 60 numbers, the top of the box is `max` (default the largest). */
  spark?: { values: number[]; max?: number; tint?: "accent" | "ok" | "warn" | "danger"; label?: string };
  order?: number;
  actions?: { id: string; label: string; destructive?: boolean; hint?: string }[];
  /** The app marked this row private (or not); see `sidebarPrivacy`. */
  private?: boolean;
  /** Set by the shell when the row was replaced by a neutral placeholder (Presenting, locked). */
  redacted?: boolean;
  /** App-local active state qualified by the shell's focused view. */
  selected?: boolean;
  /** Kin (CONTRACT § 3.4 `from`): where the entry came from, as the app published it. Drawn only by Rooms with the Kin lab on. */
  from?: PublishedKin[];
  /** Set by the shell on an event a project is given: the team's project whose schedule it is on (state/projects.ts `ProjectItem.place`). */
  place?: string;
}

/** A stable key across apps. */
export const keyOf = (e: Pick<SbEntry, "appId" | "id">) => `${e.appId}\u001f${e.id}`;
export const timeOf = (e: SbEntry) => e.lastActiveAt ?? e.openedAt;
/** Its app put it away (`archived`), and it is not open: no list draws it, and the search finds it (state/liveSessions.ts). */
export const isPutAway = (e: SbEntry): boolean => e.archived === true && !e.selected && !e.state?.active;
/** Out of sight for now: snoozed, or put away by its app. */
export const isSnoozed = (e: SbEntry, now: number) => (e.snoozedUntil ?? 0) > now || isPutAway(e);

// Never cache full URLs here. Closed tabs can carry large query strings and private fragments.
// Plain lowercase DNS names are already canonical. Leave ports, numeric hosts, IDNs and userinfo to URL.
const plainSite = /^https?:\/\/([a-z0-9.-]+\.[a-z]+)(?:[/?#]|$)/;
function siteHost(url: string): string {
  const plain = plainSite.exec(url)?.[1];
  if (plain && !plain.includes("xn--")) return plain;
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

/** `https://www.example.com/x` → `example.com`. */
export function domainOf(url?: string): string {
  if (!url) return "";
  const host = siteHost(url).toLowerCase();
  return host.startsWith("www.") ? host.slice(4) : host;
}

// ---------------------------------------------------------------- time

const HOUR = 3_600_000;
export const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const at = (t: number, h: number, m = 0, plusDays = 0) => { const d = new Date(t); d.setDate(d.getDate() + plusDays); d.setHours(h, m, 0, 0); return d.getTime(); };

export type DayPart = "morning" | "afternoon" | "evening" | "night";
/** Morning 05–12, afternoon 12–17, evening 17–24, night 00–05. */
export function dayPart(t: number): DayPart {
  const h = new Date(t).getHours();
  return h < 5 ? "night" : h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
}
const PART_START: Record<DayPart, number> = { night: 0, morning: 5, afternoon: 12, evening: 17 };
/** Start of the current part of the day: what has not been touched since then folds away. */
export function foldCutoff(now: number): number {
  return at(now, PART_START[dayPart(now)]);
}
const PART_NAME: Record<DayPart, string> = { night: "Last night", morning: "Morning", afternoon: "Afternoon", evening: "Evening" };

/** `9 AM`, `1 PM`, `12 PM`; `09:00`, `13:00` on a 24-hour clock. */
export function hourLabel(t: number): string {
  const h = new Date(t).getHours();
  if (!homeHour12()) return `${String(h).padStart(2, "0")}:00`;
  return `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "AM" : "PM"}`;
}
const dateShort = dateWords({ month: "short", day: "numeric" });
/**
 * When a stack on the spine was: its hour on the same day or within the same night, and otherwise its day (`Wed`, or `Dec 9` a week
 * and more away). A stack that needs somebody stays on the spine however old it is, and a task goes by the day it is due.
 */
export function spineLabel(t: number, now: number): string {
  const days = Math.round((startOfDay(t) - startOfDay(now)) / 86_400_000), ago = now - t;
  if (days === 0 || (ago >= 0 && ago < 43_200_000)) return hourLabel(t);
  return Math.abs(days) < 7 ? dayShort(t) : dateShort(t);
}
/** The Now line's clock: `3:42` (12-hour, no suffix, as in Calendar), or `15:42`. */
export function nowLabel(t: number): string {
  if (!homeHour12()) return clock(t);
  const d = new Date(t);
  const h = d.getHours() % 12 === 0 ? 12 : d.getHours() % 12;
  return `${h}:${String(d.getMinutes()).padStart(2, "0")}`;
}
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const dayShort = (t: number): string => (DAYS[new Date(t).getDay()] ?? "").slice(0, 3);
/** `Saturday, October 24`, or `Saturday 24 October` where the day comes first. */
export const dateLabel = (t: number): string => new Date(t).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
export const clock = (t: number) => { const d = new Date(t); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };
const ampm = (t: number) => { if (!homeHour12()) return clock(t); const d = new Date(t); const h = d.getHours() % 12 === 0 ? 12 : d.getHours() % 12; return `${h}:${String(d.getMinutes()).padStart(2, "0")} ${d.getHours() < 12 ? "AM" : "PM"}`; };

/**
 * When a snoozed entry comes back, in the words of Day's "Later" list: Tonight, Tomorrow, `Mon 9:00`, `Nov 12` (`12 Nov` where the day comes first). The bare
 * words stand for the menu's own times (Tonight 8 PM, a morning at 9:00); a time picked with "Pick a time…" (flow TAB-08)
 * says its clock too: `Tonight 18:30`, `Tomorrow 14:15`, `Nov 12 16:00`.
 */
export function snoozeLabel(until: number, now: number): string {
  const today = startOfDay(now);
  const day = startOfDay(until);
  const days = Math.round((day - today) / (24 * HOUR));
  const d = new Date(until);
  const morning = d.getHours() === 9 && d.getMinutes() === 0;
  if (days <= 0) {
    if (d.getHours() < 17) return `Today ${clock(until)}`;
    return d.getMinutes() === 0 && (d.getHours() === 20 || d.getHours() === 22) ? "Tonight" : `Tonight ${clock(until)}`;
  }
  if (days === 1) return morning ? "Tomorrow" : `Tomorrow ${clock(until)}`;
  if (days < 7) return `${dayShort(until)} ${clock(until)}`;
  return `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}${morning ? "" : ` ${clock(until)}`}`;
}

export interface SnoozeChoice { id: "tonight" | "tomorrow" | "weekend" | "nextweek"; label: string; hint: string; icon: string; until: number }
/** The snooze menu (direction 06): Tonight 8 PM, Tomorrow 9 AM, This Weekend (Sat 9 AM), Next Week (Mon 9 AM). */
export function snoozeChoices(now: number): SnoozeChoice[] {
  const d = new Date(now);
  const dow = d.getDay();
  let tonight = at(now, 20);
  if (tonight <= now + 15 * 60_000) tonight = Math.max(now + HOUR, at(now, 22));
  if (tonight <= now) tonight = now + HOUR;
  const tomorrow = at(now, 9, 0, 1);
  const toSat = dow === 6 ? 1 : 6 - dow;
  const weekend = at(now, 9, 0, toSat);
  const toMon = (8 - dow) % 7 || 7;
  const nextweek = at(now, 9, 0, toMon);
  return [
    { id: "tonight", label: "Tonight", hint: ampm(tonight), icon: "clock", until: tonight },
    { id: "tomorrow", label: "Tomorrow Morning", hint: ampm(tomorrow), icon: "clock", until: tomorrow },
    { id: "weekend", label: "This Weekend", hint: dayShort(weekend), icon: "cal", until: weekend },
    { id: "nextweek", label: "Next Week", hint: dayShort(nextweek), icon: "cal", until: nextweek },
  ];
}

// ---------------------------------------------------------------- shared

function compareOrder(a: SbEntry, b: SbEntry): number {
  const ao = a.order, bo = b.order;
  if (ao !== undefined && bo !== undefined) return ao - bo;
  if (ao !== undefined) return -1;
  if (bo !== undefined) return 1;
  return 0;
}

/**
 * Not snoozed; entries with an `order` first (ascending), the rest as published. A run waiting on the person and its chat float
 * to the top (TAB-22, state/agentRow.ts).
 */
export function present(entries: readonly SbEntry[], now: number): SbEntry[] {
  const out: SbEntry[] = [];
  let needSort = false;
  let seenUnordered = false;
  let prevOrder = -Infinity;
  let hasWaiting = false;
  for (const e of entries) {
    if (isSnoozed(e, now)) continue;
    out.push(e);
    const o = e.order;
    if (o !== undefined) {
      if (seenUnordered || o < prevOrder) needSort = true;
      prevOrder = o;
    } else {
      seenUnordered = true;
    }
    if (!hasWaiting && e.kind === "run" && e.parentId && e.state?.agent && !e.state.loading) {
      hasWaiting = true;
    }
  }
  if (needSort) out.sort(compareOrder);
  return hasWaiting ? floatWaitingEntries(out) : out;
}

/** `present` for a list that does not nest: a run whose chat is listed is that chat's mark (state/agentRow.ts), not one more row. */
export const presentFlat = (entries: readonly SbEntry[], now: number): SbEntry[] => withoutCarriedRuns(present(entries, now));

export interface Node { entry: SbEntry; children: Node[] }

/**
 * Lineage: an entry whose `parentId` names another entry in `list` nests under it (same app first, then any app,
 * so agent tabs can nest under their chat). Cycles and missing parents make roots. Order is kept, except that a node waiting on
 * the person (a waiting run, or a chat whose run waits) floats to the top of its list (TAB-22, state/agentRow.ts).
 */
export function tree(list: readonly SbEntry[], parents: readonly SbEntry[] = list): Node[] {
  const nodes = new Map<string, Node>();
  const byAppId = new Map<string, SbEntry>();
  const byId = new Map<string, SbEntry>();
  for (const p of parents) {
    const k = keyOf(p);
    if (!nodes.has(k)) nodes.set(k, { entry: p, children: [] });
    if (!byAppId.has(k)) byAppId.set(k, p);
    if (!byId.has(p.id)) byId.set(p.id, p);
  }
  for (const e of list) {
    const k = keyOf(e);
    if (!nodes.has(k)) nodes.set(k, { entry: e, children: [] });
  }
  const parentOf = (e: SbEntry): SbEntry | undefined => {
    const pid = e.parentId;
    if (!pid) return undefined;
    const sameApp = byAppId.get(`${e.appId}\u001f${pid}`);
    if (sameApp) return sameApp;
    const anyApp = byId.get(pid);
    if (anyApp && anyApp.appId !== e.appId) return anyApp;
    return undefined;
  };
  const roots: Node[] = [];
  for (const e of list) {
    let p = parentOf(e);
    const ek = keyOf(e);
    if (p) {
      // Walk up to make sure we do not nest into our own descendant.
      const seen = new Set<string>([ek]);
      let q: SbEntry | undefined = p;
      while (q) {
        const qk = keyOf(q);
        if (seen.has(qk)) { p = undefined; break; }
        seen.add(qk);
        q = parentOf(q);
      }
    }
    const n = nodes.get(ek);
    if (!n) continue;
    const parent = p && p !== e ? nodes.get(keyOf(p)) : undefined;
    if (parent) parent.children.push(n);
    else roots.push(n);
  }
  for (const n of nodes.values()) if (n.children.length > 1) n.children = floatWaiting(n.children, waitsOnYou);
  return floatWaiting(roots, waitsOnYou);
}

/** Every entry under a node, the node included. */
export const flatten = (ns: readonly Node[]): SbEntry[] => {
  const out: SbEntry[] = [];
  const walk = (arr: readonly Node[]) => {
    for (const n of arr) {
      out.push(n.entry);
      if (n.children.length) walk(n.children);
    }
  };
  walk(ns);
  return out;
};
const countNodes = (n: Node): number => {
  let c = 1;
  for (const child of n.children) c += countNodes(child);
  return c;
};
const anyActiveNode = (n: Node): boolean => {
  if (n.entry.state?.active) return true;
  for (const child of n.children) if (anyActiveNode(child)) return true;
  return false;
};
const allBeforeCutoff = (n: Node, cutoff: number): boolean => {
  const t = timeOf(n.entry);
  if (t === undefined || t >= cutoff) return false;
  for (const child of n.children) if (!allBeforeCutoff(child, cutoff)) return false;
  return true;
};

// ---------------------------------------------------------------- Earlier fold

/** The fold's name: "Earlier" once its oldest row is from before today. */
export const foldLabel = (earliest: number, now: number): string => (earliest < startOfDay(now) ? "Earlier" : "Earlier today");

/** A row that needs the person: open, the agent's (so a live or waiting run, state/agentRow.ts), working, unread or badged. */
export const needsPerson = (e: SbEntry): boolean =>
  !!(e.selected || e.state?.active || e.state?.agent || e.state?.loading || e.state?.unread || e.state?.badge);

/**
 * A row that must stay in sight: one that needs the person, or a run (its chat's live line). A fold never hides something
 * that needs the person.
 */
export const holdsOpen = (e: SbEntry): boolean => needsPerson(e) || e.kind === "run";

/** How many chats, tasks or sessions a list shows before the rest fold away (docs/dev/SIMPLE_FIRST.md: near ten rows). */
export const SECTION_FRESH_MAX = 5;

/**
 * Did the person pin this row in its app (a note, a file, a board, a chat)? Every app that pins says so with an `unpin` action
 * (CONTRACT § 3.4). What is pinned to the favourites (`pinned`: a tab) has its tile instead.
 */
export const pinnedRow = (e: SbEntry): boolean => !e.redacted && !e.pinned && (e.kind === "item" || e.kind === "chat") && !!e.actions?.some((a) => a.id === "unpin");
/** Beside pinned rows a list still shows this many of the newest others. */
const FRESH_BESIDE_PINS = 2;

/** Of the rows that are not `held`: the pinned ones that stay (the newest few), and how many of the others do. */
function pinsInSight<T>(newestFirst: readonly T[], pinned: (r: T) => boolean, held: number, max: number): { pins: T[]; others: number } {
  const pins = newestFirst.filter(pinned).slice(0, max);
  const left = Math.max(0, max - held);
  return { pins, others: pins.length ? Math.max(left - pins.length, Math.min(FRESH_BESIDE_PINS, left)) : left };
}

/**
 * The rows of a list of chats, tasks or sessions that fold into "Earlier": held rows never fold and take the first of the
 * `max` slots, then the pinned ones however old they are, a row without a time never folds, and every other row folds when it is
 * older than `foldCutoff` or when the slots are taken by held or newer rows (ties keep list order). `newest` is undefined for a
 * row with no time.
 */
function foldsAway<T>(rows: readonly T[], held: (r: T) => boolean, pinned: (r: T) => boolean, newest: (r: T) => number | undefined, now: number, max = SECTION_FRESH_MAX): Set<T> {
  const cutoff = foldCutoff(now);
  const away = new Set<T>();
  const timed: { r: T; t: number }[] = [];
  let holds = 0;
  for (const r of rows) {
    if (held(r)) { holds++; continue; }
    const t = newest(r);
    if (t !== undefined) timed.push({ r, t });
  }
  timed.sort((a, b) => b.t - a.t);
  const { pins, others } = pinsInSight(timed, (x) => pinned(x.r), holds, max);
  const kept = new Set(pins);
  let left = others;
  for (const x of timed) {
    if (kept.has(x)) continue;
    if (x.t < cutoff || left <= 0) away.add(x.r);
    else left--;
  }
  return away;
}

/**
 * The way to the rest of an app's list ("All notes"), when its rows end with one: a last row with no time, no words beside its name
 * and nothing to do on it but open it, after rows that have a time. It is not one of the app's things, so it is not counted, comes
 * after the fold, and has no place in a list that goes by time.
 */
function wayToRest(rows: readonly SbEntry[]): SbEntry | null {
  const e = rows.length > 1 ? rows[rows.length - 1] : undefined;
  return e && e.kind === "item" && timeOf(e) === undefined && !e.actions?.length && !e.subtitle && !e.state?.active && !e.ownerInstance && !e.redacted
    && rows.some((r) => timeOf(r) !== undefined) ? e : null;
}

/**
 * Which of an app's documents show: every one that needs the person, then the pinned ones, then the newest, up to `max` (a few of the
 * newest always do). Unlike a list of chats nothing folds for being old: a board from last week is still the one to go back to.
 * Order is kept. `all` is the way to the rest (`wayToRest`), in neither list.
 */
export function splitRecentNodes(nodes: readonly Node[], max = SECTION_FRESH_MAX): { fresh: Node[]; earlier: Node[]; all: SbEntry | null } {
  const all = wayToRest(nodes.map((n) => n.entry));
  const rows = all ? nodes.slice(0, -1) : [...nodes];
  if (rows.length <= max + 1) return { fresh: rows, earlier: [], all };
  const keep = new Set(rows.filter(holdsOpenNode));
  const rest = rows.filter((n) => !keep.has(n)).sort((a, b) => (newestNode(b) ?? Infinity) - (newestNode(a) ?? Infinity));
  const isPinned = (n: Node) => pinnedRow(n.entry);
  const { pins, others } = pinsInSight(rest, isPinned, keep.size, max);
  for (const n of pins) keep.add(n);
  for (const n of rest.filter((n) => !isPinned(n)).slice(0, others)) keep.add(n);
  // A fold that holds one row takes the room of that row.
  if (rows.length - keep.size <= 1) return { fresh: rows, earlier: [], all };
  return { fresh: rows.filter((n) => keep.has(n)), earlier: rows.filter((n) => !keep.has(n)), all };
}

/** `splitRecentNodes` for a flat list of one app's rows. */
export function splitItems(rows: readonly SbEntry[], max = SECTION_FRESH_MAX): { fresh: SbEntry[]; earlier: SbEntry[]; all: SbEntry | null } {
  const { fresh, earlier, all } = splitRecentNodes(rows.map((entry) => ({ entry, children: [] })), max);
  return { fresh: fresh.map((n) => n.entry), earlier: earlier.map((n) => n.entry), all };
}

/** A list of everything that goes by time: of each app's items only what `splitItems` shows, and the others in `more`, both in the list's order. */
export function splitMixed(entries: readonly SbEntry[], max = SECTION_FRESH_MAX): { shown: SbEntry[]; more: SbEntry[] } {
  const byApp = new Map<string, SbEntry[]>();
  for (const e of entries) if (e.kind === "item") { const own = byApp.get(e.appId); if (own) own.push(e); else byApp.set(e.appId, [e]); }
  const away = new Set<SbEntry>(), out = new Set<SbEntry>();
  for (const own of byApp.values()) {
    const { earlier, all } = splitItems(own, max);
    for (const e of earlier) away.add(e);
    if (all) out.add(all);
  }
  if (!away.size && !out.size) return { shown: [...entries], more: [] };
  return { shown: entries.filter((e) => !away.has(e) && !out.has(e)), more: entries.filter((e) => away.has(e)) };
}

const holdsOpenNode = (n: Node): boolean => holdsOpen(n.entry) || n.children.some(holdsOpenNode);
/** The newest time in a subtree; undefined when any node of it has none (as strict as `allBeforeCutoff`). */
const newestNode = (n: Node): number | undefined => {
  let newest = timeOf(n.entry);
  for (const child of n.children) {
    const t = newestNode(child);
    if (newest === undefined || t === undefined) return undefined;
    newest = Math.max(newest, t);
  }
  return newest;
};
const oldestNode = (n: Node): number => n.children.reduce((min, child) => Math.min(min, oldestNode(child)), timeOf(n.entry) ?? Infinity);

function splitBy<T>(rows: readonly T[], away: Set<T>, oldest: (r: T) => number, now: number): { fresh: T[]; earlier: T[]; label: string } {
  const fresh: T[] = [], earlier: T[] = [];
  let earliest = Infinity;
  for (const r of rows) {
    if (!away.has(r)) { fresh.push(r); continue; }
    earlier.push(r);
    earliest = Math.min(earliest, oldest(r));
  }
  return { fresh, earlier, label: foldLabel(earliest, now) };
}

/** `foldsAway` over top-level nodes: a row is held, or has no time, through anything in its subtree. */
export const splitEarlierNodes = (nodes: readonly Node[], now: number, max = SECTION_FRESH_MAX) =>
  splitBy(nodes, foldsAway(nodes, holdsOpenNode, (n) => pinnedRow(n.entry), newestNode, now, max), oldestNode, now);

/**
 * `foldsAway` over a flat list, where a run is a row of its own beside its chat (Day's and Stacks' piles, the Tabs lens): as
 * when `tree` nests it, a held run keeps the chat it names in sight and shares that chat's slot (as `floatWaitingEntries` floats
 * a waiting run's chat with it), so the chat the agent works or waits in never folds away from its run.
 */
export function foldsAwayFlat<T>(rows: readonly T[], entryOf: (r: T) => SbEntry, now: number, max = SECTION_FRESH_MAX): Set<T> {
  const idOf = (e: SbEntry, id = e.id) => `${e.appId}\u001f${id}`;
  const listed = new Set(rows.map((r) => idOf(entryOf(r))));
  const parents = new Set<string>();
  const own: T[] = [];
  for (const r of rows) {
    const e = entryOf(r);
    if (e.parentId && holdsOpen(e) && listed.has(idOf(e, e.parentId))) parents.add(idOf(e, e.parentId));
    else own.push(r);
  }
  const held = (r: T) => { const e = entryOf(r); return holdsOpen(e) || parents.has(idOf(e)); };
  return foldsAway(own, held, (r) => pinnedRow(entryOf(r)), (r) => timeOf(entryOf(r)), now, max);
}

/** `foldsAwayFlat` over a pile's entries (Day's and Stacks' piles). */
export const splitEarlierEntries = (entries: readonly SbEntry[], now: number, max = SECTION_FRESH_MAX) =>
  splitBy(entries, foldsAwayFlat(entries, (e) => e, now, max), (e) => timeOf(e) ?? Infinity, now);

// ---------------------------------------------------------------- Arc-style

export interface Folder { id: string; title: string; color?: string; nodes: Node[]; count: number }
export type TabRow = { type: "tab"; node: Node } | { type: "folder"; folder: Folder };
/** `earlier`: the rows past the fold (`splitEarlierNodes`, and `splitRecentNodes` for an app's items), counted in `count`; `all`: the way to the rest, which is not. */
export interface Section { id: string; title: string; nodes: Node[]; count: number; earlier: Node[]; earlierLabel: string; all: SbEntry | null }
export interface ArcModel {
  /** Pinned entries: the favourites grid. */
  pins: SbEntry[];
  /** Today's tabs: folders and single tabs, in their order. */
  tabs: TabRow[];
  /** Tabs untouched since this part of the day began (`foldCutoff`). */
  earlier: Node[];
  earlierLabel: string;
  /** Tasks, Sessions, Chats and runs, then one per app for its items. Only non-empty ones. */
  sections: Section[];
}

const SECTION_TITLE_BY_KIND = { task: "Tasks", session: "Sessions", chat: "Chats and runs" } as const;
export const SECTION_TITLES: Record<string, string> = SECTION_TITLE_BY_KIND;

function folderRows(roots: readonly Node[]): TabRow[] {
  const rows: TabRow[] = [];
  const byGroup = new Map<string, Folder>();
  for (const n of roots) {
    const g = n.entry.group;
    if (!g) { rows.push({ type: "tab", node: n }); continue; }
    let f = byGroup.get(g.id);
    if (!f) { f = { id: g.id, title: g.title, color: g.color, nodes: [], count: 0 }; byGroup.set(g.id, f); rows.push({ type: "folder", folder: f }); }
    f.nodes.push(n);
    f.count += countNodes(n);
  }
  return rows;
}

/**
 * The rows of each open app, for a list with a row per app: `of` holds one list per id of `open`, `rest` everything else. A tab a
 * chat opened stays with its chat, as it does in "Chats and runs", unless the tab's own app has the row it came from.
 */
export function rowsByApp(entries: readonly SbEntry[], open: readonly string[]): { of: Map<string, SbEntry[]>; rest: SbEntry[] } {
  const of = new Map<string, SbEntry[]>(open.map((id) => [id, []]));
  const chats = new Map<string, string>();
  const own = new Set<string>();
  for (const e of entries) {
    if (e.kind === "chat" || e.kind === "run") chats.set(e.id, e.appId);
    else if (e.kind === "tab") own.add(keyOf(e));
  }
  const rest: SbEntry[] = [];
  for (const e of entries) {
    const chat = e.kind === "tab" && e.parentId && !own.has(keyOf({ appId: e.appId, id: e.parentId })) ? chats.get(e.parentId) : undefined;
    (of.get(chat ?? e.appId) ?? rest).push(e);
  }
  return { of, rest };
}

export function buildArc(entries: readonly SbEntry[], now: number, appName: (appId: string) => string = (a) => a, foldItems = false): ArcModel {
  const live = present(entries, now);
  const pins: SbEntry[] = [];
  const tabs: SbEntry[] = [];
  const chatsAndRuns: SbEntry[] = [];
  const tasks: SbEntry[] = [];
  const sessions: SbEntry[] = [];
  const itemsByApp = new Map<string, SbEntry[]>();
  const chatIds = new Set<string>();
  const tabKeys = new Set<string>();

  for (const e of live) {
    if (e.pinned && (e.kind === "tab" || e.kind === "item")) {
      pins.push(e);
      continue;
    }
    switch (e.kind) {
      case "tab":
        tabs.push(e);
        tabKeys.add(keyOf(e));
        break;
      case "chat":
      case "run":
        chatsAndRuns.push(e);
        chatIds.add(e.id);
        break;
      case "task":
        tasks.push(e);
        break;
      case "session":
        sessions.push(e);
        break;
      case "item": {
        let arr = itemsByApp.get(e.appId);
        if (!arr) { arr = []; itemsByApp.set(e.appId, arr); }
        arr.push(e);
        break;
      }
    }
  }
  // Tabs opened by a chat nest under it in "Chats and runs" (lineage); the rest form the tab list.
  const chatKids: SbEntry[] = [];
  const ownTabs: SbEntry[] = [];
  for (const t of tabs) {
    if (t.parentId && chatIds.has(t.parentId) && !tabKeys.has(`${t.appId}\u001f${t.parentId}`)) {
      chatKids.push(t);
    } else {
      ownTabs.push(t);
    }
  }
  const roots = tree(ownTabs);
  const cutoff = foldCutoff(now);
  const earlier: Node[] = [];
  const fresh: Node[] = [];
  let earliest = Infinity;
  for (const n of roots) {
    if (!n.entry.group && !anyActiveNode(n) && allBeforeCutoff(n, cutoff)) {
      earlier.push(n);
      earliest = Math.min(earliest, oldestNode(n));
    } else {
      fresh.push(n);
    }
  }

  const sections: Section[] = [];
  const push = (id: string, title: string, all: Node[], folds = true) => {
    if (!all.length) return;
    const split = folds ? { ...splitEarlierNodes(all, now), all: null } : { ...splitRecentNodes(all, foldItems ? undefined : Infinity), label: foldItems ? "More" : "" };
    let count = 0;
    for (const node of split.fresh) count += countNodes(node);
    for (const node of split.earlier) count += countNodes(node);
    sections.push({ id, title, nodes: split.fresh, count, earlier: split.earlier, earlierLabel: split.label, all: split.all });
  };
  if (tasks.length) push("task", SECTION_TITLE_BY_KIND.task, tree(tasks));
  if (sessions.length) push("session", SECTION_TITLE_BY_KIND.session, tree(sessions));
  if (chatsAndRuns.length || chatKids.length) {
    chatsAndRuns.sort((a, b) => (timeOf(b) ?? 0) - (timeOf(a) ?? 0));
    const combined = chatKids.length ? [...chatsAndRuns, ...chatKids] : chatsAndRuns;
    push("chat", SECTION_TITLE_BY_KIND.chat, tree(combined, combined));
  }
  for (const [appId, appItems] of itemsByApp) push(`item:${appId}`, itemsTitle(appId, appItems, appName), tree(appItems), false);
  return { pins, tabs: folderRows(fresh), earlier, earlierLabel: foldLabel(earliest, now), sections };
}

// ---------------------------------------------------------------- Day

export interface DaySlot { hour: number; label: string; entries: SbEntry[] }
export interface DayModel {
  title: string;
  date: string;
  /** Hours before this part of the day (and anything older), as one foldable row. */
  folded: { label: string; time: string; entries: SbEntry[] } | null;
  /** Hours since the fold, before the current hour. */
  slots: DaySlot[];
  now: { label: string };
  /** The current hour and entries with no time: below the Now line. */
  current: SbEntry[];
  /** An app's items past the newest few (`splitMixed`), newest first: they are not on the spine. */
  more: SbEntry[];
  /** Snoozed entries, soonest first. */
  later: { entry: SbEntry; label: string }[];
}

/** Snoozed entries, soonest first, with the words for when they come back (Day's and Thread's "Later"). */
export function laterOf(entries: readonly SbEntry[], now: number): { entry: SbEntry; label: string }[] {
  const snoozed: SbEntry[] = [];
  for (const e of entries) {
    if ((e.snoozedUntil ?? 0) > now) snoozed.push(e);
  }
  if (!snoozed.length) return [];
  snoozed.sort((a, b) => (a.snoozedUntil ?? 0) - (b.snoozedUntil ?? 0));
  return snoozed.map((entry) => ({ entry, label: snoozeLabel(entry.snoozedUntil ?? now, now) }));
}

export function buildDay(entries: readonly SbEntry[], now: number): DayModel {
  const later = laterOf(entries, now);
  // Pinned tabs stay in the favourites (they are kept every day); everything else sits on the spine.
  const { shown: live, more } = splitMixed(presentFlat(entries, now));
  const cutoff = foldCutoff(now);
  const dNow = new Date(now);
  dNow.setMinutes(0, 0, 0);
  const localThisHour = dNow.getTime();
  const sameTz = dNow.getTimezoneOffset() === new Date(cutoff).getTimezoneOffset();
  const hourStart = sameTz
    ? (t: number) => localThisHour - Math.ceil((localThisHour - t) / HOUR) * HOUR
    : (t: number) => {
        const d = new Date(t);
        d.setMinutes(0, 0, 0);
        return d.getTime();
      };
  const foldedList: SbEntry[] = [];
  const slots = new Map<number, SbEntry[]>();
  const current: SbEntry[] = [];
  for (const e of live) {
    if (e.pinned && e.kind === "tab") continue;
    const t = timeOf(e);
    if (t === undefined || t >= localThisHour || e.state?.active) current.push(e);
    else if (t < cutoff) foldedList.push(e);
    else {
      const h = hourStart(t);
      let arr = slots.get(h);
      if (!arr) { arr = []; slots.set(h, arr); }
      arr.push(e);
    }
  }
  const byTime = (a: SbEntry, b: SbEntry) => (timeOf(a) ?? Infinity) - (timeOf(b) ?? Infinity);
  foldedList.sort(byTime);
  current.sort(byTime);
  const firstFolded = foldedList[0] ? (timeOf(foldedList[0]) ?? now) : now;
  const dayStart = startOfDay(now);
  const foldName = firstFolded < dayStart ? "Earlier" : dayPart(firstFolded) === dayPart(cutoff - 1) ? PART_NAME[dayPart(firstFolded)] : "Earlier today";
  return {
    title: "Today",
    date: dateLabel(now),
    folded: foldedList.length ? { label: foldName, time: firstFolded < dayStart ? "" : hourLabel(firstFolded), entries: foldedList } : null,
    slots: [...slots.entries()].sort((a, b) => a[0] - b[0]).map(([hour, list]) => ({ hour, label: hourLabel(hour), entries: list.sort(byTime) })),
    now: { label: nowLabel(now) },
    current,
    more: more.sort((a, b) => (timeOf(b) ?? 0) - (timeOf(a) ?? 0)),
    later,
  };
}

// ---------------------------------------------------------------- Stacks

export interface Pile {
  /** `g:<appId>:<groupId>` for tab groups, `k:<kind>` / `i:<appId>` for categories. */
  id: string;
  title: string;
  entries: SbEntry[];
  /** The way to the rest of an app's list (`wayToRest`), which is not one of `entries`. */
  all?: SbEntry;
  /** Up to two sites or app names, for the pile's subtitle. */
  sites: string[];
  /** Up to three, front first: a thumbnail, else a coloured page with the entry's icon. */
  thumbs: { thumbnail?: string; icon?: string; color: string; entry: SbEntry }[];
  noun: string;
  /** The pile's own colour: the tab group's, else one picked from its id (Thread's beads and ribbon). */
  color: string;
}
export interface StacksModel {
  active: Pile | null;
  piles: Pile[];
  loose: SbEntry[];
}

const PILE_COLORS = ["#5e6ad2", "#1a73e8", "#a259ff", "#ea4335", "#34a853", "#ff9500", "#635bff", "#2f363d"];
const NAMED: Record<string, string> = { grey: "#8e8e93", gray: "#8e8e93", red: "#ff3b30", orange: "#ff9500", yellow: "#ffcc00", green: "#34c759", teal: "#30b0c7", blue: "#0a84ff", indigo: "#5856d6", purple: "#af52de", pink: "#ff2d55", brown: "#a2845e" };
export function colorOf(seed: string, named?: string): string {
  if (named) return NAMED[named.toLowerCase()] ?? named;
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return PILE_COLORS[h % PILE_COLORS.length] ?? "#5e6ad2";
}

/** What an app's items are listed under: the app's name, or the `group` title its rows all share ("Page updates"). */
function itemsTitle(appId: string, items: readonly SbEntry[], appName: (a: string) => string): string {
  const title = items[0]?.group?.title;
  return title && items.every((e) => e.group?.title === title) ? title : appName(appId);
}

function pile(id: string, title: string, list: SbEntry[], noun: string, appName: (a: string) => string, color?: string): Pile {
  // Collect up to 2 unique site/app labels and top-3 newest entries in a single O(N) pass (no full sort).
  const sites: string[] = [];
  let s0 = "", s1 = "";
  let f0: SbEntry | undefined, t0 = -1;
  let f1: SbEntry | undefined, t1 = -1;
  let f2: SbEntry | undefined, t2 = -1;
  for (const e of list) {
    if (e.redacted) continue;
    if (sites.length < 2) {
      const label = e.kind === "tab" ? prettySite(domainOf(e.url)) : appName(e.appId);
      if (label && label !== s0 && label !== s1) {
        if (!s0) s0 = label; else s1 = label;
        sites.push(label);
      }
    }
    const t = timeOf(e) ?? 0;
    if (t > t0) { f2 = f1; t2 = t1; f1 = f0; t1 = t0; f0 = e; t0 = t; }
    else if (t > t1) { f2 = f1; t2 = t1; f1 = e; t1 = t; }
    else if (t > t2) { f2 = e; t2 = t; }
  }
  const front: SbEntry[] = [];
  if (f0) front.push(f0);
  if (f1) front.push(f1);
  if (f2) front.push(f2);
  return {
    id,
    title,
    entries: list,
    sites,
    noun,
    color: colorOf(id, color),
    thumbs: front.map((e) => ({ thumbnail: e.thumbnail, icon: e.iconUrl ?? e.icon, color: colorOf(domainOf(e.url) || e.appId + e.id, color), entry: e })),
  };
}

/** `github.com` → `GitHub`-ish: the registrable name, capitalised. Good enough for a subtitle. */
export function prettySite(domain: string): string {
  if (!domain) return "";
  const parts = domain.split(".");
  const name = parts.length > 2 && parts[parts.length - 2].length <= 3 ? parts[parts.length - 3] : parts[parts.length - 2] ?? parts[0];
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/**
 * Tab groups become piles; other kinds become category piles (Tasks, Sessions, Chats and runs, each app's items), and tabs
 * without a group are "loose". `live` is what is on the list already (not snoozed, no favourites).
 */
export function pilesOf(live: readonly SbEntry[], appName: (appId: string) => string = (a) => a): { piles: Pile[]; loose: SbEntry[] } {
  const piles: Pile[] = [];
  const groups = new Map<string, SbEntry[]>();
  const loose: SbEntry[] = [];
  const tasks: SbEntry[] = [];
  const chats: SbEntry[] = [];
  const sessions: SbEntry[] = [];
  const itemsByApp = new Map<string, SbEntry[]>();

  for (const e of live) {
    switch (e.kind) {
      case "tab":
        if (e.group) {
          const k = `g:${e.appId}:${e.group.id}`;
          let arr = groups.get(k);
          if (!arr) { arr = []; groups.set(k, arr); }
          arr.push(e);
        } else {
          loose.push(e);
        }
        break;
      case "task":
        tasks.push(e);
        break;
      case "chat":
      case "run":
        chats.push(e);
        break;
      case "session":
        sessions.push(e);
        break;
      case "item": {
        let arr = itemsByApp.get(e.appId);
        if (!arr) { arr = []; itemsByApp.set(e.appId, arr); }
        arr.push(e);
        break;
      }
    }
  }
  for (const [k, list] of groups) piles.push(pile(k, list[0].group!.title, list, "tab", appName, list[0].group!.color));
  if (tasks.length) piles.push(pile("k:task", "Tasks", tasks, "task", appName));
  if (chats.length) {
    chats.sort((a, b) => (timeOf(b) ?? 0) - (timeOf(a) ?? 0));
    piles.push(pile("k:chat", "Chats and runs", chats, "item", appName));
  }
  if (sessions.length) piles.push(pile("k:session", "Sessions", sessions, "session", appName));
  for (const [appId, appItems] of itemsByApp) {
    const all = wayToRest(appItems);
    piles.push({ ...pile(`i:${appId}`, itemsTitle(appId, appItems, appName), all ? appItems.slice(0, -1) : appItems, "item", appName), ...(all ? { all } : {}) });
  }
  return { piles, loose };
}

/** The groups that keep their newest few rows in sight and fold the rest into "Earlier", by what one of their rows is called. */
const FOLDING_PILES: Readonly<Partial<Record<string, string>>> = { "k:chat": "chat", "k:task": "task", "k:session": "session" };
/**
 * An open group's rows. Chats, tasks and sessions show the ones that need the person and the newest few, and fold the rest into
 * "Earlier" (`splitEarlierEntries`), as the Browser layout's sections do. An app's files, documents and notes fold past the newest few
 * too, as they do under an open app; not for being old. A group of tabs is listed whole. `noun` is what one of its rows is called.
 */
export function foldPile(p: Pile, now: number): { fresh: readonly SbEntry[]; earlier: readonly SbEntry[]; label: string; noun: string } {
  if (p.id.startsWith("i:")) return { ...splitItems(p.entries), label: "More", noun: "item" };
  const noun = FOLDING_PILES[p.id];
  return noun ? { ...splitEarlierEntries(p.entries, now), noun } : { fresh: p.entries, earlier: [], label: "", noun: "tab" };
}

/**
 * The active pile is the one the person picked (`chosen`), else the one holding the active tab, else the first.
 */
export function buildStacks(entries: readonly SbEntry[], now: number, chosen?: string | null, appName: (appId: string) => string = (a) => a): StacksModel {
  const live = presentFlat(entries, now).filter((e) => !(e.pinned && e.kind === "tab"));
  const { piles, loose } = pilesOf(live, appName);
  let active = (chosen && piles.find((p) => p.id === chosen)) || piles.find((p) => p.id.startsWith("g:") && p.entries.some((e) => e.state?.active)) || null;
  if (!active && !loose.some((e) => e.state?.active)) active = piles[0] ?? null;
  return { active, piles: piles.filter((p) => p !== active), loose };
}

/** "3 tabs · GitHub, Linear". */
export function pileSubtitle(p: Pile): string {
  const n = p.entries.length;
  const noun = p.noun === "item" ? (n === 1 ? "item" : "items") : `${p.noun}${n === 1 ? "" : "s"}`;
  return [`${n} ${noun}`, p.sites.join(", ")].filter(Boolean).join(" · ");
}

/** The prompt Tidy hands the Agent app: sort these loose tabs into piles by task. */
export function tidyPrompt(loose: readonly SbEntry[], piles: readonly Pile[]): string {
  const lines = loose.slice(0, 60).map((t) => `- ${t.title}${t.url ? ` (${t.url})` : ""} [tab id ${t.id}]`);
  const existing = piles.filter((p) => p.id.startsWith("g:")).map((p) => `"${p.title}"`);
  return [
    `Tidy my ungrouped browser tabs into groups by task. There ${loose.length === 1 ? "is 1 ungrouped tab" : `are ${loose.length} ungrouped tabs`}:`,
    ...lines,
    existing.length ? `Existing groups: ${existing.join(", ")}. Put a tab into one of these when it fits; otherwise make a new group with a short name.` : "Make a few groups with short names.",
    "Use the Browser's actions to group the tabs. Do not close any tab.",
  ].join("\n");
}

export function buildInbox(entries: readonly SbEntry[], now: number) {
  const { shown, more } = splitMixed(presentFlat(entries, now));
  return { open: shown, more, later: entries.filter((e) => isSnoozed(e, now) && !isPutAway(e)).sort((a, b) => eTime(a) - eTime(b)) };
}
const eTime = (e: SbEntry) => e.snoozedUntil ?? 0;

// ---------------------------------------------------------------- Gravity (lab: labs.gravity)
//
// Design hub queue row 12 (docs/design/mini-vision/sidebar.html#gravity): every tab has a weight from how often it is visited and
// how long it stays focused, and the weight fades while the tab is left alone. First step: the weight and a Tabs-lens sort by it.
// Second step: in that sort, light tabs left alone for days sink into the Later tray (nothing is closed; opening one floats it
// back), a tab you keep returning to floats up, and pinned rows keep their slot. Pure functions; the recorder is gravity.ts.
//
//   visit  focus that holds for `visitDebounceMs` counts once (flicking through tabs counts nothing);
//   dwell  time focused adds `1` per `dwellUnitMs`, counted up to `dwellCapMs` per visit (a tab left on screen overnight is one visit);
//   decay  the weight halves every `halfLifeMs` (2 days), computed from the time it was last changed, so nothing runs in the background.
//
// Only tabs carry weight: never a pinned tab (pins have no gravity), a private row (`private`, or its app's declaration) or a
// redacted placeholder.

export const GRAVITY = {
  halfLifeMs: 2 * 24 * HOUR,
  visitDebounceMs: 2_000,
  dwellCapMs: 15 * 60_000,
  dwellUnitMs: 5 * 60_000,
  /** What one counted visit adds; a full 15-minute visit adds `visit + 3`. */
  visit: 1,
  /** At most this many weights are kept on a device (the heaviest). */
  maxKeys: 200,
  /** A weight that has faded below this is forgotten. */
  floor: 0.01,
  /** In the weight sort, a row that would fold into "Earlier today" stays on the list from this weight up. */
  lift: 0.5,
  /** In the weight sort, a tab lighter than this and left alone for `sinkAfterMs` sinks into Later (it is not closed). */
  sink: 0.5,
  sinkAfterMs: 3 * 24 * HOUR,
  /** Floating back: this many counted visits to one tab within `floatWindowMs` add `floatBoost` once, with a brief cue. */
  floatVisits: 3,
  floatWindowMs: 10 * 60_000,
  floatBoost: 2,
} as const;

/** A tab's weight as of `at` (ms). */
export interface Weight { w: number; at: number }
/** Weights by `keyOf`. */
export type Weights = Readonly<Record<string, Weight>>;

/** The weight `w` has faded to by `now`. */
export function decayed(w: Weight | undefined, now: number): number {
  if (!w) return 0;
  const dt = Math.max(0, now - w.at);
  return w.w * 2 ** (-dt / GRAVITY.halfLifeMs);
}

/** `amount` more weight for `key`, the older weight faded to `now` first. */
export function addWeight(weights: Weights, key: string, amount: number, now: number): Weights {
  if (!(amount > 0)) return weights;
  return { ...weights, [key]: { w: decayed(weights[key], now) + amount, at: now } };
}

/** Can this row carry weight: a tab, not pinned, not a placeholder, not private (the row's own mark wins over its app's). */
export function gravityEligible(e: SbEntry, appPrivate = false): boolean {
  return e.kind === "tab" && !e.pinned && !e.redacted && !(e.private ?? appPrivate);
}

/** The visit being timed: which tab, since when, how much of its dwell was credited, and whether the visit itself was. */
export interface GravityTrack { key: string | null; since: number; credited: number; counted: boolean }
export const GRAVITY_IDLE: GravityTrack = { key: null, since: 0, credited: 0, counted: false };

/** What one step did: the weights and the visit being timed after it, and the tab whose visit was counted in it, if any. */
export interface GravityStepResult { weights: Weights; track: GravityTrack; visited: string | null }

function credit(weights: Weights, t: GravityTrack, now: number): GravityStepResult {
  const none = { weights, track: t, visited: null };
  if (!t.key) return none;
  const held = Math.max(0, Math.min(now - t.since, GRAVITY.dwellCapMs));
  if (held < GRAVITY.visitDebounceMs) return none;
  const amount = (t.counted ? 0 : GRAVITY.visit) + (held - t.credited) / GRAVITY.dwellUnitMs;
  if (amount <= 0) return none;
  return { weights: addWeight(weights, t.key, amount, now), track: { ...t, credited: held, counted: true }, visited: t.counted ? null : t.key };
}

/**
 * One look at what is focused (`focus`: the eligible tab's key, or null when none is or the window is hidden). Credits the visit
 * being timed up to `now`, then starts timing `focus` if it changed. Call it on every change and on a slow clock.
 */
export function gravityStep(weights: Weights, track: GravityTrack, focus: string | null, now: number): GravityStepResult {
  const r = credit(weights, track, now);
  if (focus === r.track.key) return r;
  return { weights: r.weights, track: focus ? { key: focus, since: now, credited: 0, counted: false } : GRAVITY_IDLE, visited: r.visited };
}

/** Counted visits per tab within the last `floatWindowMs` (kept in memory for the session only). */
export type Returns = Readonly<Record<string, readonly number[]>>;

/**
 * Note a counted visit to `key`. The `floatVisits`-th visit within `floatWindowMs` floats the tab (`floated`) and starts its count
 * again, so it floats once per burst of returns. Visits older than the window are forgotten for every tab.
 */
export function noteVisit(returns: Returns, key: string, now: number): { returns: Returns; floated: boolean } {
  const out: Record<string, readonly number[]> = {};
  for (const [k, ts] of Object.entries(returns)) {
    const recent = ts.filter((t) => now - t < GRAVITY.floatWindowMs && t <= now);
    if (recent.length) out[k] = recent;
  }
  const mine = [...(out[key] ?? []), now];
  if (mine.length >= GRAVITY.floatVisits) { delete out[key]; return { returns: out, floated: true }; }
  out[key] = mine;
  return { returns: out, floated: false };
}

/** Drop `keys` (rows that are private now). */
export function forgetWeights(weights: Weights, keys: Iterable<string>): Weights {
  let out: Record<string, Weight> | null = null;
  for (const k of keys) if (weights[k]) { out ??= { ...weights }; delete out[k]; }
  return out ?? weights;
}

/**
 * The hub: "Weight decays only for tabs not on screen: anything in a pane stays full. Tabs in a pane are never sunk." A tab shown
 * in a pane that is not the focused one (whose visit `gravityStep` credits) keeps the weight it had when it came on screen: each
 * step writes that weight back as of `now`, so it does not fade, and the tab counts as seen now, so it does not sink as soon as it
 * leaves the screen. A tab with no weight is only marked seen (weight 0); nothing is ever added. `held` is what each on-screen tab
 * holds (memory only, by `keyOf`); a tab that left the screen is dropped from it and fades again from then on. A weight already
 * written as held less than `stepMs` ago is left as it is, so storage is not rewritten on every small change of the rows.
 */
export function holdOnScreen(
  weights: Weights, held: Readonly<Record<string, number>>, onScreen: Iterable<string>, now: number, stepMs = 10_000,
): { weights: Weights; held: Record<string, number> } {
  let out: Record<string, Weight> | null = null;
  const next: Record<string, number> = {};
  for (const k of onScreen) {
    const w = weights[k];
    const d = decayed(w, now);
    const keep = Math.max(held[k] ?? d, d);
    next[k] = keep;
    if (w && Math.abs(w.w - keep) < 0.001 && w.at <= now && now - w.at < stepMs) continue;
    out ??= { ...weights };
    out[k] = { w: keep, at: now };
  }
  return { weights: out ?? weights, held: next };
}

/** Forget faded weights (but not a tab seen on screen within `sinkAfterMs`, `holdOnScreen`) and keep the heaviest `maxKeys`. */
export function pruneWeights(weights: Weights, now: number, max: number = GRAVITY.maxKeys): Weights {
  const kept = Object.entries(weights)
    .map(([k, w]) => ({ k, w, d: decayed(w, now) }))
    .filter((x) => x.d >= GRAVITY.floor || (x.w.at <= now && now - x.w.at < GRAVITY.sinkAfterMs))
    .sort((a, b) => b.d - a.d || b.w.at - a.w.at)
    .slice(0, max);
  if (kept.length === Object.keys(weights).length) return weights;
  return Object.fromEntries(kept.map((x) => [x.k, x.w]));
}

/** Stored form: `{ v: 1, w: { key: [weight, at] } }` (weight 0: only seen on screen). Anything malformed reads as empty or is skipped. */
export function parseWeights(raw: unknown): Weights {
  const out: Record<string, Weight> = {};
  if (!raw || typeof raw !== "object" || (raw as { v?: unknown }).v !== 1) return out;
  const w = (raw as { w?: unknown }).w;
  if (!w || typeof w !== "object" || Array.isArray(w)) return out;
  for (const [k, v] of Object.entries(w)) {
    if (Array.isArray(v) && typeof v[0] === "number" && typeof v[1] === "number" && Number.isFinite(v[0]) && Number.isFinite(v[1]) && v[0] >= 0) out[k] = { w: v[0], at: v[1] };
  }
  return out;
}
export function serializeWeights(weights: Weights): { v: 1; w: Record<string, [number, number]> } {
  const w: Record<string, [number, number]> = {};
  for (const [k, x] of Object.entries(weights)) w[k] = [Math.round(x.w * 1000) / 1000, x.at];
  return { v: 1, w };
}

export type TabsSort = "recent" | "weight";
export const TABS_SORTS: { id: TabsSort; label: string; hint: string }[] = [
  { id: "recent", label: "Recent", hint: "Newest first" },
  { id: "weight", label: "Most used", hint: "Tabs you open and stay on come first" },
];
export const isTabsSort = (v: unknown): v is TabsSort => TABS_SORTS.some((s) => s.id === v);

/** When a row was last visited: the later of its last credited weight and its own time; a row with neither counts as now. */
export function lastVisitOf(e: SbEntry, w: Weight | undefined, now: number): number {
  const own = timeOf(e);
  if (own === undefined && !w) return now;
  return Math.max(w?.at ?? 0, own ?? 0);
}

/**
 * Does this row sink into Later in the weight sort: a tab (never pinned, a placeholder, focused or active), lighter than `sink`,
 * last visited `sinkAfterMs` ago or more. A private tab can sink too: only its own time is read, nothing is recorded for it.
 */
export function sinks(e: SbEntry, weight: number, lastVisit: number, now: number): boolean {
  return e.kind === "tab" && !e.pinned && !e.redacted && !e.selected && !e.state?.active
    && weight < GRAVITY.sink && now - lastVisit >= GRAVITY.sinkAfterMs;
}

/** Whole days since `lastVisit`, at least 1 (for "3 d ago" on a sunk row). */
export const daysSince = (lastVisit: number, now: number) => Math.max(1, Math.floor((now - lastVisit) / (24 * HOUR)));

/**
 * The Tabs lens by weight: heaviest first; equal weights keep the lens's own order (the focused app's rows first, then newest
 * first). A row that would fold into "Earlier today" stays on the list once it weighs `lift` or more; the light ones still fold.
 * Pinned rows keep their slot (they carry no weight, so they would otherwise all drop to the end).
 * With `lastVisit`, rows that `sinks` leave the list and the fold for `sunk` (heaviest, then most recently visited, first), except
 * the ones `keep` holds (a tab on screen in a pane is never sunk).
 */
export function weighLens<R extends { entry: SbEntry }>(
  m: { rows: R[]; earlier: { label: string; rows: R[] } | null },
  weightOf: (e: SbEntry) => number,
  now: number,
  opts: { lastVisit?: (e: SbEntry) => number; keep?: (e: SbEntry) => boolean } = {},
): { rows: R[]; earlier: { label: string; rows: R[] } | null; sunk: R[] } {
  const { lastVisit, keep } = opts;
  const sunkRows = lastVisit
    ? [...m.rows, ...(m.earlier?.rows ?? [])].filter((r) => sinks(r.entry, weightOf(r.entry), lastVisit(r.entry), now) && !keep?.(r.entry))
    : [];
  const sunkSet = new Set(sunkRows);
  const sunk = sunkRows
    .map((r, i) => ({ r, i, w: weightOf(r.entry), t: lastVisit?.(r.entry) ?? 0 }))
    .sort((a, b) => b.w - a.w || b.t - a.t || a.i - b.i)
    .map((x) => x.r);
  const old = (m.earlier?.rows ?? []).filter((r) => !sunkSet.has(r));
  const lifted = old.filter((r) => weightOf(r.entry) >= GRAVITY.lift);
  const rest = old.filter((r) => !lifted.includes(r));
  const base = [...m.rows.filter((r) => !sunkSet.has(r)), ...lifted];
  const moving = base
    .map((r, i) => ({ r, i, w: weightOf(r.entry) }))
    .filter((x) => !x.r.entry.pinned)
    .sort((a, b) => b.w - a.w || a.i - b.i)
    .map((x) => x.r);
  let next = 0;
  const rows = base.map((r) => (r.entry.pinned ? r : moving[next++]));
  if (!rest.length) return { rows, earlier: null, sunk };
  const earliest = Math.min(...rest.map((r) => timeOf(r.entry) ?? now));
  return { rows, earlier: { label: foldLabel(earliest, now), rows: rest }, sunk };
}
