// "Right now" in the top bar, the pure half: everything that runs, waits for the person or comes up soon, in every app, as one list
// in groups; what of it the bar shows, by the person's own choice and order; and the words. state/now.ts reads the live state and
// carries out what is pressed, frame/NowBar.tsx draws the bar and frame/NowPanel.tsx the panel.
//
// Nothing here is a list of its own: the entries are the island's activities (islandPresented.ts, already redacted for whoever is
// looking), the live runs of the sidebar (pointerTail.ts `runsFrom`), the pending requests, the apps' status items and the next few
// things on the person's day (dayGlance.ts). Design: docs/design/right-now.md.
import { compactText } from "@mini/sdk/activities";
import type { PresentedActivity } from "@mini/sdk/island";
import type { ApprovalRequest } from "@mini/types";
import type { Thing } from "./dayGlance";
import { AGENT_APP, isRunning, type TailRun } from "./pointerTail";
import type { ShownStatus } from "./statusModel";

/** In the order a person meets them in the panel. The order in the bar is the person's own (`NowPrefs.order`). */
export const NOW_GROUPS = ["needs", "calls", "timers", "agents", "downloads", "playing", "work", "next", "apps"] as const;
export type NowGroup = (typeof NOW_GROUPS)[number];
export type NowTone = "orange" | "blue" | "green" | "pink" | "amber" | "teal" | "violet" | "red";
/** `sub`: what the group is, in the list where the person chooses what the bar shows. */
export const GROUP_INFO: Record<NowGroup, { label: string; sub: string; icon: string; tone: NowTone }> = {
  needs: { label: "Needs you", sub: "Questions and approvals, as on the bell", icon: "hand", tone: "red" },
  calls: { label: "Calls and recording", sub: "While you talk or something records", icon: "mic", tone: "pink" },
  timers: { label: "Timers", sub: "Timers, the stopwatch and focus time", icon: "clock", tone: "amber" },
  agents: { label: "Agents", sub: "Chats and tasks at work", icon: "agent", tone: "orange" },
  downloads: { label: "Downloads", sub: "Files on their way", icon: "download", tone: "blue" },
  playing: { label: "Playing", sub: "Music, video and reading aloud", icon: "play", tone: "violet" },
  work: { label: "Other work", sub: "Recipes, syncing and alerts from apps", icon: "refresh", tone: "teal" },
  next: { label: "Coming up", sub: "Your next event, reminder or routine", icon: "cal", tone: "green" },
  apps: { label: "App status", sub: "What an app keeps in the bar itself", icon: "grid", tone: "blue" },
};

/** What a press on an entry goes back to. */
export type NowSource =
  | { of: "activity"; key: string }
  | { of: "run"; run: TailRun }
  | { of: "request"; request: ApprovalRequest; /** May it be turned down here (glanceSafe.ts `inPlace`)? */ answer: boolean }
  | { of: "status"; status: ShownStatus }
  | { of: "thing"; thing: Thing };

export interface NowButton { id: string; label: string; disabled?: boolean }
export interface NowItem {
  key: string;
  group: NowGroup;
  appId: string;
  appName: string;
  /** Mini's own: no app stands behind it, so it has an icon and no app picture. */
  own: boolean;
  title: string;
  sub: string;
  /** The few characters the bar shows beside the icon: "4:12", "62%", "in 8 min". */
  short: string;
  icon: string;
  tint?: string;
  /** 0..1: how far it is, or how much of a countdown has gone. */
  part?: number;
  stale?: true;
  /** It waits for the person. */
  waits?: true;
  buttons: NowButton[];
  body?: string;
  rows?: { label: string; value: string }[];
  /** An event: when it starts and ends. */
  at?: number;
  end?: number;
  /** An event with a call that can be joined at this moment. */
  join?: true;
  from: NowSource;
}

export interface NowInput {
  activities: readonly PresentedActivity[];
  runs: readonly TailRun[];
  requests: readonly { request: ApprovalRequest; text: string; answer: boolean; who: string }[];
  status: readonly ShownStatus[];
  coming: readonly Thing[];
  nameOf: (appId: string) => string;
  /** Someone else may be looking: a row says whose it is and not what it is. */
  covered: boolean;
  now: number;
}

const MIN = 60_000;
/** How far ahead "Coming up" looks, and how many it lists. */
export const COMING_MS = 24 * 60 * MIN, COMING_MOST = 4;

function groupOf(a: PresentedActivity): NowGroup {
  const old = a.legacy?.state;
  if (old === "needs") return "needs";
  if (old === "listening" || a.kind === "recording" || a.kind === "call") return "calls";
  if (a.kind === "agent" || a.appId === AGENT_APP) return "agents";
  return a.kind === "timer" ? "timers" : a.kind === "download" ? "downloads" : a.kind === "media" ? "playing" : "work";
}

/** How far along it is: what the app says, or how much of a countdown has gone. */
export function partOf(a: Pick<PresentedActivity, "progress" | "startedAt" | "endsAt">, now: number): number | undefined {
  if (a.progress !== undefined) return Math.min(1, Math.max(0, a.progress));
  if (a.startedAt === undefined || a.endsAt === undefined || a.endsAt <= a.startedAt) return undefined;
  return Math.min(1, Math.max(0, (now - a.startedAt) / (a.endsAt - a.startedAt)));
}

const KIND_ICON: Record<NowGroup, string> = Object.fromEntries(NOW_GROUPS.map((g) => [g, GROUP_INFO[g].icon])) as Record<NowGroup, string>;
const isOwn = (appId: string): boolean => appId.startsWith("core");

function ofActivity(a: PresentedActivity, i: NowInput): NowItem {
  const group = groupOf(a), part = partOf(a, i.now);
  return {
    key: a.key, group, appId: a.appId, appName: a.appName, own: isOwn(a.appId), title: a.title, sub: a.subtitle ?? "",
    short: compactText(a as never, i.now), icon: a.icon ?? KIND_ICON[group], ...(a.tint ? { tint: a.tint } : {}),
    ...(part === undefined ? {} : { part }), ...(a.stale ? { stale: true as const } : {}), ...(group === "needs" ? { waits: true as const } : {}),
    buttons: (a.actions ?? []).map((x) => ({ id: x.id, label: x.label, ...(x.disabled ? { disabled: true } : {}) })),
    // While somebody else may be looking the presented title is the app's name alone, and what stands under it stays away too.
    ...(!i.covered && a.expanded?.body ? { body: a.expanded.body } : {}), ...(!i.covered && a.expanded?.rows?.length ? { rows: a.expanded.rows } : {}),
    from: { of: "activity", key: a.key },
  };
}

function ofRun(r: TailRun, i: NowInput): NowItem {
  const name = i.nameOf(r.appId), quiet = i.covered || r.entry.redacted === true || r.entry.private === true;
  return {
    key: `run:${r.appId}/${r.runId}`, group: "agents", appId: r.appId, appName: name, own: false,
    title: (quiet ? "" : r.title) || name, sub: r.waiting ? "Waiting for you" : quiet ? "Working" : r.entry.title || "Working",
    short: r.waiting ? "Waiting" : "", icon: "agent", tint: "agent", ...(r.waiting ? { waits: true as const } : {}),
    buttons: [{ id: "stop", label: "Stop" }], from: { of: "run", run: r },
  };
}

/** "in 8 min", "in 2 h", "now". */
export function inWords(at: number, now: number): string {
  const m = Math.ceil((at - now) / MIN);
  return m <= 0 ? "now" : m < 60 ? `in ${m} min` : `in ${Math.round(m / 60)} h`;
}

const THING_ICON: Partial<Record<Thing["kind"], string>> = { reminder: "bell", routine: "refresh" };
const THING_WORD: Partial<Record<Thing["kind"], string>> = { event: "Event", reminder: "Reminder", routine: "Routine" };

function ofThing(t: Thing, i: NowInput): NowItem {
  const at = t.at ?? t.day, on = at <= i.now, call = t.hit?.facts?.call;
  const hidden = i.covered, name = i.nameOf(t.appId);
  return {
    key: `next:${t.kind}:${t.ref}:${at}`, group: "next", appId: t.appId, appName: t.date?.appName ?? name, own: false,
    title: hidden ? THING_WORD[t.kind] ?? name : t.title, sub: hidden ? "" : t.who || t.where,
    short: on ? "Now" : inWords(at, i.now), icon: t.date?.icon ?? THING_ICON[t.kind] ?? "cal", buttons: [], at, ...(t.end === null ? {} : { end: t.end }),
    ...(call && i.now >= call.from && i.now < call.until ? { join: true as const } : {}), from: { of: "thing", thing: t },
  };
}

/** What is still to come, soonest first: with a time of its own, within a day, and not counting down among the timers already. */
export function comingUp(things: readonly Thing[], counting: ReadonlySet<string>, now: number): Thing[] {
  return things.filter((t) => t.at !== null && !t.over && (t.kind === "event" || t.kind === "date" || t.kind === "reminder" || t.kind === "routine")
    && (t.end ?? t.at) > now && t.at - now <= COMING_MS && !(t.kind === "reminder" && counting.has(t.ref)))
    .sort((a, b) => (a.at ?? 0) - (b.at ?? 0) || a.title.localeCompare(b.title));
}

export interface NowSection { group: NowGroup; items: NowItem[] }

/** Everything there is now, in groups. Only a group with something in it is there. */
export function nowSections(i: NowInput): NowSection[] {
  const items: NowItem[] = i.requests.map(({ request, text, answer, who }): NowItem => ({
    key: `request:${request.id}`, group: "needs", appId: request.appId ?? "core", appName: who, own: !request.appId, title: text, sub: "", short: "", icon: "hand", tint: "agent",
    waits: true, buttons: [], from: { of: "request", request, answer },
  }));
  const withRuns = new Set(i.runs.map((r) => r.appId));
  for (const a of i.activities) {
    // A request has a row of its own, and so has each run of an agent: its one line for all of them would say them twice.
    if (!isRunning(a) && !a.stale) continue;
    if (a.legacy?.requestId || (a.legacy?.state === "needs" && isOwn(a.appId))) continue;
    if (withRuns.has(a.appId) && (a.kind === "agent" || a.appId === AGENT_APP)) continue;
    items.push(ofActivity(a, i));
  }
  items.push(...i.runs.map((r) => ofRun(r, i)));
  const counting = new Set(i.activities.filter((a) => a.appId === "core.timer").map((a) => a.id));
  items.push(...comingUp(i.coming, counting, i.now).slice(0, COMING_MOST).map((t) => ofThing(t, i)));
  items.push(...i.status.map((s): NowItem => ({
    key: `status:${s.appId}`, group: "apps", appId: s.appId, appName: i.nameOf(s.appId), own: false, title: i.nameOf(s.appId), sub: s.tooltip ?? "", short: s.text ?? "",
    icon: s.icon, ...(s.tint ? { tint: s.tint } : {}), ...(s.progress === undefined ? {} : { part: s.progress }),
    buttons: (s.menu ?? []).map((m) => ({ id: m.id, label: m.label })), from: { of: "status", status: s },
  })));
  // One that waits for the person leads its group.
  return NOW_GROUPS.flatMap((group) => {
    const own = items.filter((x) => x.group === group);
    return own.length ? [{ group, items: [...own.filter((x) => x.waits), ...own.filter((x) => !x.waits)] }] : [];
  });
}

// ---------------------------------------------------------------- the bar

export const BAR_MOST = 4;
export const SOON_CHOICES = [10, 30, 60] as const;
export interface NowPrefs {
  /** Every group, the first one first in the bar. */
  order: NowGroup[];
  /** Groups that stay in the panel only. */
  off: NowGroup[];
  /** The most entries the bar shows at once. */
  most: number;
  /** Icons only: a press or the tip says the rest. */
  icons: boolean;
  /** How many minutes before it starts something coming up is shown in the bar. */
  soon: number;
  /** Apps whose entries stay in the panel only. */
  hide: string[];
  /** Entries kept in the bar, first of all, for as long as they run. */
  pins: string[];
}
/** The bell says already that something waits, so it is not said twice until the person asks for it here. */
export const NOW_DEFAULT: NowPrefs = { order: ["calls", "timers", "agents", "downloads", "next", "playing", "work", "apps", "needs"], off: ["needs"], most: 2, icons: false, soon: 10, hide: [], pins: [] };
const PINS_MOST = 12, HIDE_MOST = 60;

const isGroup = (v: unknown): v is NowGroup => (NOW_GROUPS as readonly unknown[]).includes(v);
const texts = (v: unknown, most: number): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && !!x && x.length <= 300))].slice(-most) : []);
/** What was kept on this device, or the default for whatever of it does not read. A group this version is the first to know takes its default place. */
export function readPrefs(v: unknown): NowPrefs {
  const o = (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  const order = Array.isArray(o.order) ? [...new Set(o.order.filter(isGroup))] : [...NOW_DEFAULT.order];
  for (const g of NOW_DEFAULT.order) if (!order.includes(g)) order.push(g);
  return {
    order, off: Array.isArray(o.off) ? [...new Set(o.off.filter(isGroup))] : [...NOW_DEFAULT.off],
    most: typeof o.most === "number" && Number.isInteger(o.most) && o.most >= 1 && o.most <= BAR_MOST ? o.most : NOW_DEFAULT.most,
    icons: o.icons === true, soon: (SOON_CHOICES as readonly unknown[]).includes(o.soon) ? o.soon as number : NOW_DEFAULT.soon,
    hide: texts(o.hide, HIDE_MOST), pins: texts(o.pins, PINS_MOST),
  };
}
/** Nothing of what Reset puts back differs. What is kept in the bar for as long as it runs is not a setting. */
export const isDefault = (p: NowPrefs): boolean => JSON.stringify({ ...p, pins: [] }) === JSON.stringify(NOW_DEFAULT);
export function moveGroup(p: NowPrefs, g: NowGroup, to: number): NowPrefs {
  const order = p.order.filter((x) => x !== g);
  order.splice(Math.max(0, Math.min(order.length, to)), 0, g);
  return { ...p, order };
}
const put = <T,>(list: readonly T[], x: T, on: boolean): T[] => (on ? [...list.filter((y) => y !== x), x] : list.filter((y) => y !== x));
export const showGroup = (p: NowPrefs, g: NowGroup, on: boolean): NowPrefs => ({ ...p, off: put(p.off, g, !on) });
export const hideApp = (p: NowPrefs, appId: string, on: boolean): NowPrefs => ({ ...p, hide: put(p.hide, appId, on).slice(-HIDE_MOST) });
export const keepInBar = (p: NowPrefs, key: string, on: boolean): NowPrefs => ({ ...p, pins: put(p.pins, key, on).slice(-PINS_MOST) });

/**
 * What the bar shows, first to last. What the person keeps there leads. After it the groups take turns in the person's order, one
 * entry each before any has a second, so three downloads never push out the timer. `island`: the entry the island in the middle of the
 * bar says already. `room`: how many of the places something more pressing has taken (offline, an update).
 */
export function barItems(sections: readonly NowSection[], p: NowPrefs, now: number, { island, taken = 0 }: { island?: string; taken?: number } = {}): NowItem[] {
  const all = sections.flatMap((s) => s.items);
  const kept = p.pins.flatMap((k) => all.find((x) => x.key === k) ?? []);
  const fits = (x: NowItem) => !kept.includes(x) && x.key !== island && !x.stale && !p.hide.includes(x.appId)
    && (x.group !== "next" || x.join === true || (x.at !== undefined && x.at > now - MIN && x.at - now <= p.soon * MIN));
  const lines = p.order.filter((g) => !p.off.includes(g)).map((g) => (sections.find((s) => s.group === g)?.items ?? []).filter(fits));
  const turns: NowItem[] = [];
  for (let n = 0; lines.some((l) => l.length > n); n++) for (const l of lines) if (l[n]) turns.push(l[n]);
  return [...kept, ...turns].slice(0, Math.max(kept.length ? 1 : 0, p.most - taken));
}

/** How an entry stands in the bar: with its words, only with when it starts (what comes up), or as its icon alone. */
export type NowFace = "words" | "when" | "icon";
const ICON_W = 36, CHAR_W = 7.5;
/** About how wide an entry is with its words, as now.css cuts them. */
const wordsWidth = (x: NowItem): number => ICON_W + (x.group === "next" ? 80 + 6 + x.short.length * CHAR_W : x.short ? Math.min(14, x.short.length) * CHAR_W : Math.min(14, x.title.length) * CHAR_W);
/** The faces of `items` in `room` px, so the island in the middle of the bar keeps its own: every entry has its icon first, then the words of
 *  the first ones as far as they go. An entry whose icon has no room is left to the button; the first always stands. */
export function barFaces(items: readonly NowItem[], room: number, icons: boolean): NowFace[] {
  const n = Math.min(items.length, Math.max(1, Math.floor(room / ICON_W)));
  let left = room - n * ICON_W;
  return items.slice(0, n).map((x) => {
    if (icons) return "icon";
    const words = wordsWidth(x) - ICON_W, when = x.group === "next" ? x.short.length * CHAR_W + 6 : Number.POSITIVE_INFINITY;
    const face: NowFace = words <= left ? "words" : when <= left ? "when" : "icon";
    left -= face === "words" ? words : face === "when" ? when : 0;
    return face;
  });
}

// ---------------------------------------------------------------- what ended

export interface NowEnded { key: string; appId: string; appName: string; title: string; icon: string; how: "done" | "failed" | "stopped"; at: number; /** An agent's run: Open shows its app. */ agent?: true }
export const ENDED_MOST = 6, ENDED_MS = 6 * 60 * MIN;
/** The latest first, each once, and none from hours ago. */
export function withEnded(list: readonly NowEnded[], add: readonly NowEnded[], now: number): NowEnded[] {
  const keys = new Set(add.map((e) => e.key));
  return [...add, ...list.filter((e) => !keys.has(e.key))].filter((e) => now - e.at < ENDED_MS).sort((a, b) => b.at - a.at).slice(0, ENDED_MOST);
}

/** What is written down of one. An agent's run is named after its chat, and those words stay in the chat: only whose run it was is kept. */
export const endedKept = (e: NowEnded): NowEnded => (e.agent ? { ...e, title: e.appName } : e);
const HOWS: readonly unknown[] = ["done", "failed", "stopped"], text = (v: unknown, most: number): v is string => typeof v === "string" && !!v && v.length <= most;
/** What was written down, as far as it reads and is not from hours ago. */
export function endedFrom(v: unknown, now: number): NowEnded[] {
  const good = (Array.isArray(v) ? v : []).flatMap((x: unknown): NowEnded[] => {
    const e = (x && typeof x === "object" ? x : {}) as Partial<NowEnded>;
    if (!text(e.key, 300) || !text(e.appId, 200) || !text(e.appName, 200) || !text(e.title, 300) || !text(e.icon, 60) || !HOWS.includes(e.how) || typeof e.at !== "number" || !(e.at <= now + MIN)) return [];
    return [{ key: e.key, appId: e.appId, appName: e.appName, title: e.title, icon: e.icon, how: e.how as NowEnded["how"], at: e.at, ...(e.agent === true ? { agent: true as const } : {}) }];
  });
  return withEnded([], good, now);
}

// ---------------------------------------------------------------- words

export interface NowCounts { waits: number; running: number; next: NowItem | null }
export function countsOf(sections: readonly NowSection[]): NowCounts {
  const all = sections.flatMap((s) => s.items);
  return { waits: all.filter((x) => x.waits).length, running: all.filter((x) => !x.waits && !x.stale && x.group !== "next" && x.group !== "apps").length, next: all.find((x) => x.group === "next") ?? null };
}
/** The panel's one line: "1 needs you, 2 running". What comes next is said when nothing else is. */
export function summaryWords({ waits, running, next }: NowCounts): string {
  const said = [waits ? `${waits} ${waits === 1 ? "needs" : "need"} you` : "", running ? `${running} running` : ""].filter(Boolean).join(", ");
  return said || (next ? `Nothing is running. Next ${next.short === "Now" ? "is on now" : next.short}` : "Nothing is running");
}
/** The bar's button, for its name and its tip. */
export const buttonWords = (c: NowCounts): string => (c.waits || c.running ? `Right now: ${summaryWords(c)}` : "Right now");
/** An entry in a sentence, for its name in the bar. */
export const itemWords = (x: NowItem): string =>
  [x.own || x.title === x.appName ? "" : x.appName, [x.title, x.short && !x.title.includes(x.short) ? x.short : "", x.group === "apps" ? x.sub : ""].filter(Boolean).join(", ")].filter(Boolean).join(": ");
