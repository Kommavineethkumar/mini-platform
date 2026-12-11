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

import type { KinLink as PublishedKin } from "@mini/types";
import { floatWaiting, floatWaitingEntries, waitsOnYou } from "./agentRow";

export type SidebarLayout = "thread" | "rooms" | "browser" | "day" | "stacks" | "zero" | "sites" | "journal" | "tape";
export const LAYOUTS: { id: SidebarLayout; label: string; hint: string }[] = [
  { id: "thread", label: "Classic (Thread + Lens)", hint: "Today's stacks on a timeline; Day, Stacks or Tabs in one tap" },
  { id: "rooms", label: "Rooms", hint: "Your pane arrangements as tiny screens; one click puts a whole room back" },
  { id: "browser", label: "Browser", hint: "Favourites, tabs and folders, then your apps' sections" },
  { id: "day", label: "Day", hint: "Today on a timeline, with snoozed items under Later" },
  { id: "stacks", label: "Stacks", hint: "One pile on screen, the rest waiting with thumbnails" },
  { id: "zero", label: "Tab Zero", hint: "Open and snoozed items in an inbox" },
  { id: "sites", label: "Sites", hint: "Browse tabs by site" },
];
/** Layouts behind a Labs switch: listed in the sidebar menu only while their lab is on (frame/Sidebar.tsx). */
export const LAB_LAYOUTS: { id: SidebarLayout; label: string; hint: string; lab: "journal" | "tape" }[] = [
  { id: "journal", label: "Journal", hint: "A diary of your day you can act on; drafts dissolve at midnight", lab: "journal" },
  { id: "tape", label: "Tape", hint: "Your desk as a film: layout and addresses, never what was in the panes", lab: "tape" },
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
  /** Resolved by the host for package-path icons. */
  iconUrl?: string;
  url?: string;
  group?: { id: string; title: string; color?: string };
  parentId?: string;
  pinned?: boolean;
  openedAt?: number;
  lastActiveAt?: number;
  snoozedUntil?: number;
  state?: { active?: boolean; loading?: boolean; audible?: boolean; agent?: boolean; unread?: boolean; badge?: number | string };
  thumbnail?: string;
  /** A live mini-chart on the row (§ 3.4): 2 to 60 numbers, the top of the box is `max` (default the largest). */
  spark?: { values: number[]; max?: number; tint?: "accent" | "ok" | "warn" | "danger"; label?: string };
  order?: number;
  actions?: { id: string; label: string; destructive?: boolean }[];
  /** The app marked this row private (or not); see `sidebarPrivacy`. */
  private?: boolean;
  /** Set by the shell when the row was replaced by a neutral placeholder (Presenting, locked). */
  redacted?: boolean;
  /** App-local active state qualified by the shell's focused view. */
  selected?: boolean;
  /** Kin (CONTRACT § 3.4 `from`): where the entry came from, as the app published it. Drawn only by Rooms with the Kin lab on. */
  from?: PublishedKin[];
}

/** A stable key across apps. */
export const keyOf = (e: Pick<SbEntry, "appId" | "id">) => `${e.appId}\u001f${e.id}`;
export const timeOf = (e: SbEntry) => e.lastActiveAt ?? e.openedAt;
export const isSnoozed = (e: SbEntry, now: number) => (e.snoozedUntil ?? 0) > now;

/** `https://www.example.com/x` → `example.com`. */
export function domainOf(url?: string): string {
  if (!url) return "";
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#:]+)/i.exec(url);
  return (m?.[1] ?? "").replace(/^www\./, "").toLowerCase();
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

/** `9 AM`, `1 PM`, `12 PM`. */
export function hourLabel(t: number): string {
  const h = new Date(t).getHours();
  return `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "AM" : "PM"}`;
}
/** The Now line's clock: `3:42` (12-hour, no suffix, as in Calendar). */
export function nowLabel(t: number): string {
  const d = new Date(t);
  const h = d.getHours() % 12 === 0 ? 12 : d.getHours() % 12;
  return `${h}:${String(d.getMinutes()).padStart(2, "0")}`;
}
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const dayShort = (t: number): string => (DAYS[new Date(t).getDay()] ?? "").slice(0, 3);
const monthShort = (t: number): string => (MONTHS[new Date(t).getMonth()] ?? "").slice(0, 3);
/** `Saturday, October 24`. */
export function dateLabel(t: number): string {
  const d = new Date(t);
  return `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
}
const clock = (t: number) => { const d = new Date(t); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };
const ampm = (t: number) => { const d = new Date(t); const h = d.getHours() % 12 === 0 ? 12 : d.getHours() % 12; return `${h}:${String(d.getMinutes()).padStart(2, "0")} ${d.getHours() < 12 ? "AM" : "PM"}`; };

/**
 * When a snoozed entry comes back, in the words of Day's "Later" list: Tonight, Tomorrow, `Mon 9:00`, `Nov 12`. The bare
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
  return `${monthShort(until)} ${d.getDate()}${morning ? "" : ` ${clock(until)}`}`;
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

/**
 * Not snoozed; entries with an `order` first (ascending), the rest as published. A run waiting on the person and its chat float
 * to the top (TAB-22, state/agentRow.ts).
 */
export function present(entries: readonly SbEntry[], now: number): SbEntry[] {
  const cmp = (a: { e: SbEntry; i: number }, b: { e: SbEntry; i: number }) => {
    const ao = a.e.order, bo = b.e.order;
    if (ao !== undefined && bo !== undefined && ao !== bo) return ao - bo;
    if (ao !== undefined && bo === undefined) return -1;
    if (ao === undefined && bo !== undefined) return 1;
    return a.i - b.i;
  };
  return floatWaitingEntries(entries.map((e, i) => ({ e, i })).filter(({ e }) => !isSnoozed(e, now)).sort(cmp).map(({ e }) => e));
}

export interface Node { entry: SbEntry; children: Node[] }

/**
 * Lineage: an entry whose `parentId` names another entry in `list` nests under it (same app first, then any app,
 * so agent tabs can nest under their chat). Cycles and missing parents make roots. Order is kept, except that a node waiting on
 * the person (a waiting run, or a chat whose run waits) floats to the top of its list (TAB-22, state/agentRow.ts).
 */
export function tree(list: readonly SbEntry[], parents: readonly SbEntry[] = list): Node[] {
  const nodes = new Map<string, Node>();
  for (const e of [...parents, ...list]) if (!nodes.has(keyOf(e))) nodes.set(keyOf(e), { entry: e, children: [] });
  const parentOf = (e: SbEntry): SbEntry | undefined => {
    if (!e.parentId) return undefined;
    return parents.find((p) => p.appId === e.appId && p.id === e.parentId) ?? parents.find((p) => p.id === e.parentId && p.appId !== e.appId);
  };
  const roots: Node[] = [];
  for (const e of list) {
    let p = parentOf(e);
    // Walk up to make sure we do not nest into our own descendant.
    const seen = new Set([keyOf(e)]);
    let q = p;
    while (q) { if (seen.has(keyOf(q))) { p = undefined; break; } seen.add(keyOf(q)); q = parentOf(q); }
    const n = nodes.get(keyOf(e));
    if (!n) continue;
    const parent = p && p !== e ? nodes.get(keyOf(p)) : undefined;
    if (parent) parent.children.push(n);
    else roots.push(n);
  }
  for (const n of nodes.values()) if (n.children.length > 1) n.children = floatWaiting(n.children, waitsOnYou);
  return floatWaiting(roots, waitsOnYou);
}

/** Every entry under a node, the node included. */
export const flatten = (ns: readonly Node[]): SbEntry[] => ns.flatMap((n) => [n.entry, ...flatten(n.children)]);
const anyActive = (ns: readonly Node[]) => flatten(ns).some((e) => e.state?.active);

// ---------------------------------------------------------------- Arc-style

export interface Folder { id: string; title: string; color?: string; nodes: Node[]; count: number }
export type TabRow = { type: "tab"; node: Node } | { type: "folder"; folder: Folder };
export interface Section { id: string; title: string; nodes: Node[]; count: number }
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
    f.count += flatten([n]).length;
  }
  return rows;
}

export function buildArc(entries: readonly SbEntry[], now: number, appName: (appId: string) => string = (a) => a): ArcModel {
  const live = present(entries, now);
  const pins = live.filter((e) => e.pinned && (e.kind === "tab" || e.kind === "item"));
  const pinKeys = new Set(pins.map(keyOf));
  const rest = live.filter((e) => !pinKeys.has(keyOf(e)));
  const tabs = rest.filter((e) => e.kind === "tab");
  const chatsAndRuns = rest.filter((e) => e.kind === "chat" || e.kind === "run");
  // Tabs opened by a chat nest under it in "Chats and runs" (lineage); the rest form the tab list.
  const chatKids = tabs.filter((t) => t.parentId && chatsAndRuns.some((c) => c.id === t.parentId) && !tabs.some((p) => p.appId === t.appId && p.id === t.parentId));
  const ownTabs = tabs.filter((t) => !chatKids.includes(t));
  const roots = tree(ownTabs);
  const cutoff = foldCutoff(now);
  const old = (n: Node) => !n.entry.group && !anyActive([n]) && flatten([n]).every((e) => { const t = timeOf(e); return t !== undefined && t < cutoff; });
  const earlier = roots.filter(old);
  const fresh = roots.filter((n) => !old(n));
  const earliest = Math.min(...flatten(earlier).map((e) => timeOf(e) ?? now));
  const earlierLabel = earlier.length && earliest < startOfDay(now) ? "Earlier" : "Earlier today";

  const sections: Section[] = [];
  const push = (id: string, title: string, nodes: Node[]) => { if (nodes.length) sections.push({ id, title, nodes, count: flatten(nodes).length }); };
  push("task", SECTION_TITLE_BY_KIND.task, tree(rest.filter((e) => e.kind === "task")));
  push("session", SECTION_TITLE_BY_KIND.session, tree(rest.filter((e) => e.kind === "session")));
  const chats = [...chatsAndRuns].sort((a, b) => (timeOf(b) ?? 0) - (timeOf(a) ?? 0));
  push("chat", SECTION_TITLE_BY_KIND.chat, tree([...chats, ...chatKids], [...chats, ...chatKids]));
  const items = rest.filter((e) => e.kind === "item");
  for (const appId of [...new Set(items.map((e) => e.appId))]) push(`item:${appId}`, appName(appId), tree(items.filter((e) => e.appId === appId)));
  return { pins, tabs: folderRows(fresh), earlier, earlierLabel, sections };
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
  /** Snoozed entries, soonest first. */
  later: { entry: SbEntry; label: string }[];
}

/** Snoozed entries, soonest first, with the words for when they come back (Day's and Thread's "Later"). */
export function laterOf(entries: readonly SbEntry[], now: number): { entry: SbEntry; label: string }[] {
  return entries
    .filter((e) => isSnoozed(e, now))
    .sort((a, b) => (a.snoozedUntil ?? 0) - (b.snoozedUntil ?? 0))
    .map((entry) => ({ entry, label: snoozeLabel(entry.snoozedUntil ?? now, now) }));
}

export function buildDay(entries: readonly SbEntry[], now: number): DayModel {
  const later = laterOf(entries, now);
  // Pinned tabs stay in the favourites (they are kept every day); everything else sits on the spine.
  const live = present(entries, now).filter((e) => !(e.pinned && e.kind === "tab"));
  const cutoff = foldCutoff(now);
  const hourStart = (t: number) => { const d = new Date(t); d.setMinutes(0, 0, 0); return d.getTime(); };
  const thisHour = hourStart(now);
  const foldedList: SbEntry[] = [];
  const slots = new Map<number, SbEntry[]>();
  const current: SbEntry[] = [];
  for (const e of live) {
    const t = timeOf(e);
    if (t === undefined || t >= thisHour || e.state?.active) current.push(e);
    else if (t < cutoff) foldedList.push(e);
    else { const h = hourStart(t); slots.set(h, [...(slots.get(h) ?? []), e]); }
  }
  const byTime = (a: SbEntry, b: SbEntry) => (timeOf(a) ?? Infinity) - (timeOf(b) ?? Infinity);
  foldedList.sort(byTime);
  current.sort(byTime);
  const firstFolded = foldedList[0] ? (timeOf(foldedList[0]) ?? now) : now;
  const foldName = firstFolded < startOfDay(now) ? "Earlier" : dayPart(firstFolded) === dayPart(cutoff - 1) ? PART_NAME[dayPart(firstFolded)] : "Earlier today";
  return {
    title: "Today",
    date: dateLabel(now),
    folded: foldedList.length ? { label: foldName, time: firstFolded < startOfDay(now) ? "" : hourLabel(firstFolded), entries: foldedList } : null,
    slots: [...slots.entries()].sort((a, b) => a[0] - b[0]).map(([hour, list]) => ({ hour, label: hourLabel(hour), entries: list.sort(byTime) })),
    now: { label: nowLabel(now) },
    current,
    later,
  };
}

// ---------------------------------------------------------------- Stacks

export interface Pile {
  /** `g:<appId>:<groupId>` for tab groups, `k:<kind>` / `i:<appId>` for categories. */
  id: string;
  title: string;
  entries: SbEntry[];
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
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PILE_COLORS[h % PILE_COLORS.length] ?? "#5e6ad2";
}

function pile(id: string, title: string, list: SbEntry[], noun: string, appName: (a: string) => string, color?: string): Pile {
  const sites = [...new Set(list.map((e) => (e.kind === "tab" ? prettySite(domainOf(e.url)) : appName(e.appId))).filter(Boolean))].slice(0, 2);
  const front = [...list].sort((a, b) => (timeOf(b) ?? 0) - (timeOf(a) ?? 0)).slice(0, 3);
  return { id, title, entries: list, sites, noun, color: colorOf(id, color), thumbs: front.map((e) => ({ thumbnail: e.thumbnail, icon: e.iconUrl ?? e.icon, color: colorOf(domainOf(e.url) || e.appId + e.id, color), entry: e })) };
}

/** `github.com` → `GitHub`-ish: the registrable name, capitalised. Good enough for a subtitle. */
export function prettySite(domain: string): string {
  if (!domain) return "";
  const parts = domain.split(".");
  const name = parts.length > 2 && parts[parts.length - 2]!.length <= 3 ? parts[parts.length - 3]! : parts[parts.length - 2] ?? parts[0]!;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/**
 * Tab groups become piles; other kinds become category piles (Tasks, Sessions, Chats and runs, each app's items), and tabs
 * without a group are "loose". `live` is what is on the list already (not snoozed, no favourites).
 */
export function pilesOf(live: readonly SbEntry[], appName: (appId: string) => string = (a) => a): { piles: Pile[]; loose: SbEntry[] } {
  const tabs = live.filter((e) => e.kind === "tab");
  const piles: Pile[] = [];
  const groups = new Map<string, SbEntry[]>();
  for (const t of tabs) if (t.group) { const k = `g:${t.appId}:${t.group.id}`; groups.set(k, [...(groups.get(k) ?? []), t]); }
  for (const [k, list] of groups) piles.push(pile(k, list[0]!.group!.title, list, "tab", appName, list[0]!.group!.color));
  const loose = tabs.filter((t) => !t.group);
  const cat = (id: string, title: string, list: SbEntry[], noun: string) => { if (list.length) piles.push(pile(id, title, list, noun, appName)); };
  cat("k:task", "Tasks", live.filter((e) => e.kind === "task"), "task");
  cat("k:chat", "Chats and runs", live.filter((e) => e.kind === "chat" || e.kind === "run").sort((a, b) => (timeOf(b) ?? 0) - (timeOf(a) ?? 0)), "item");
  cat("k:session", "Sessions", live.filter((e) => e.kind === "session"), "session");
  const items = live.filter((e) => e.kind === "item");
  for (const appId of [...new Set(items.map((e) => e.appId))]) cat(`i:${appId}`, appName(appId), items.filter((e) => e.appId === appId), "item");
  return { piles, loose };
}

/**
 * The active pile is the one the person picked (`chosen`), else the one holding the active tab, else the first.
 */
export function buildStacks(entries: readonly SbEntry[], now: number, chosen?: string | null, appName: (appId: string) => string = (a) => a): StacksModel {
  const live = present(entries, now).filter((e) => !(e.pinned && e.kind === "tab"));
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
    `Tidy my loose browser tabs into piles by task. There ${loose.length === 1 ? "is 1 loose tab" : `are ${loose.length} loose tabs`}:`,
    ...lines,
    existing.length ? `Existing piles: ${existing.join(", ")}. Put a tab into one of these when it fits; otherwise make a new pile with a short name.` : "Make a few piles with short names.",
    "Use the Browser's actions to group the tabs. Do not close any tab.",
  ].join("\n");
}

// Group only by the exact published host: no guessed registrable domain or private URL.
export function buildSites(entries: readonly SbEntry[], now: number) {
  const sites = new Map<string, SbEntry[]>();
  const other: SbEntry[] = [];
  for (const e of present(entries, now)) {
    let host = "";
    if (e.kind === "tab" && !e.redacted && e.url) {
      try { host = new URL(e.url).host; } catch { /* Invalid URLs stay in Everything else. */ }
    }
    if (!host) other.push(e);
    else sites.set(host, [...(sites.get(host) ?? []), e]);
  }
  return { sites: [...sites].map(([host, entries]) => ({ host, entries })), other };
}

export function buildInbox(entries: readonly SbEntry[], now: number) {
  return { open: present(entries, now), later: entries.filter((e) => isSnoozed(e, now)).sort((a, b) => eTime(a) - eTime(b)) };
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

/** The weight cue: 0 none, 1 light, 2 medium, 3 heavy. */
export function weightLevel(w: number): 0 | 1 | 2 | 3 {
  return w < GRAVITY.lift ? 0 : w < 2 ? 1 : w < 5 ? 2 : 3;
}
export const WEIGHT_WORD = ["", "light", "medium", "heavy"] as const;

export type TabsSort = "recent" | "weight";
export const TABS_SORTS: { id: TabsSort; label: string; hint: string }[] = [
  { id: "recent", label: "Recent", hint: "Newest first" },
  { id: "weight", label: "By weight", hint: "Tabs you visit and stay on first" },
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
  return { rows, earlier: { label: earliest < startOfDay(now) ? "Earlier" : "Earlier today", rows: rest }, sunk };
}
