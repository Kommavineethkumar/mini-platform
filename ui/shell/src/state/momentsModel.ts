// Moments, the pure half: tips that wait for the moment they help, on top of the first-run hints (firstHintsModel.ts). Which
// moments there are, what this device remembers, when each has earned its place, what holds one back, and its words. No DOM, no
// signals and no clock here; state/moments.ts is the live half, frame/momentActions.ts does what the button says, and
// frame/FirstHint.tsx draws the chip.
//
// A moment is one line and one button that does the thing. Each shows at most once ever on this device, at most one a day
// over all of them, and never for something the person has already done themselves. Detection uses only what the shell already
// knows (which app is in front, which panes are up, how many alerts came): app ids, counts and days, never a title or an address.

import { NEXT, NEXT_IDS, isNext, nextWords, type NextId, type NextReady } from "./nextStepsModel";

/** A next step comes first: it is about what the person did a moment ago. */
export const MOMENT_IDS = [...NEXT_IDS, "quiet", "beside", "pin", "lastApp", "arrangement", "widget", "closeUnused"] as const;
export type MomentId = (typeof MOMENT_IDS)[number];
const pick = (v: unknown): MomentId[] => (Array.isArray(v) ? MOMENT_IDS.filter((id) => v.includes(id)) : []);

// ---------------------------------------------------------------- what this device remembers

/** localStorage: per device, never synced and never sent anywhere. */
export const MOMENTS_KEY = "mini.moments.v1";

export interface MomentMemory {
  /** Moments that have shown. They never show again on this device; Settings › General › Tips so far lists them. */
  shown: MomentId[];
  /** Things the person has done themselves (or with a moment's button): no tip is needed. */
  done: MomentId[];
  /** The day (local, "2026-12-24") one last showed, for one a day. */
  lastDay: string | null;
  /** Apps opened from All apps or search: in how many sessions, and the last one. Emptied once "pin" is settled. */
  opens: Record<string, { n: number; s: number }>;
  /** Panes put together by the person (app ids, sorted, joined with "+") and the days they were. Emptied once "arrangement" is settled. */
  sets: Record<string, string[]>;
}
export const EMPTY_MOMENTS: MomentMemory = { shown: [], done: [], lastDay: null, opens: {}, sets: {} };

export const MAX_OPENS = 30;
export const MAX_SETS = 12;
const APP_ID = /^[\w.-]{1,128}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The person's own day of a time, as "2026-12-24". */
export function dayOf(ms: number): string {
  const d = new Date(ms), p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Panes as one key, whatever their order: null for fewer than two different apps, more than three, or an odd id. */
export function setKey(apps: readonly string[]): string | null {
  const ids = [...new Set(apps)].sort();
  return ids.length >= 2 && ids.length <= 3 && ids.every((id) => APP_ID.test(id)) ? ids.join("+") : null;
}

/** What was stored, or the empty memory when nothing (or nothing readable) was. */
export function parseMoments(raw: string | null | undefined): MomentMemory {
  if (!raw) return EMPTY_MOMENTS;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return EMPTY_MOMENTS; }
  if (!isObj(v)) return EMPTY_MOMENTS;
  const opens: MomentMemory["opens"] = {};
  for (const [id, o] of isObj(v.opens) ? Object.entries(v.opens).slice(0, MAX_OPENS) : []) {
    if (APP_ID.test(id) && isObj(o) && Number.isFinite(o.n) && Number.isFinite(o.s)) opens[id] = { n: Math.min(99, Math.max(0, Math.trunc(o.n as number))), s: o.s as number };
  }
  const sets: MomentMemory["sets"] = {};
  for (const [k, days] of isObj(v.sets) ? Object.entries(v.sets).slice(0, MAX_SETS) : []) {
    if (setKey(k.split("+")) === k && Array.isArray(days)) sets[k] = days.filter((d): d is string => typeof d === "string" && DAY.test(d)).slice(-SET_DAYS);
  }
  return { shown: pick(v.shown), done: pick(v.done), lastDay: typeof v.lastDay === "string" && DAY.test(v.lastDay) ? v.lastDay : null, opens, sets };
}
export const serializeMoments = (m: MomentMemory): string => JSON.stringify(m);

const settled = (m: MomentMemory, id: MomentId): boolean => m.shown.includes(id) || m.done.includes(id);
/** What was counted for a moment that will never show again is not kept. */
const forget = (m: MomentMemory): MomentMemory => ({ ...m, opens: settled(m, "pin") ? {} : m.opens, sets: settled(m, "arrangement") ? {} : m.sets });

/** `id` is on screen: never again here, and nothing else today. */
export const markShown = (m: MomentMemory, id: MomentId, day: string): MomentMemory =>
  forget({ ...m, shown: m.shown.includes(id) ? m.shown : [...m.shown, id], lastDay: day });
/** The person did what `id` teaches (the same object when that was known). */
export const markDone = (m: MomentMemory, id: MomentId): MomentMemory => (m.done.includes(id) ? m : forget({ ...m, done: [...m.done, id] }));

/** An app was opened from All apps or search, in session `s`: counted once a session (the same object when it was). */
export function noteOpened(m: MomentMemory, app: string, s: number): MomentMemory {
  if (settled(m, "pin") || !APP_ID.test(app) || m.opens[app]?.s === s) return m;
  const next = { ...m.opens, [app]: { n: (m.opens[app]?.n ?? 0) + 1, s } };
  const ids = Object.keys(next);
  if (ids.length > MAX_OPENS) {
    const old = ids.filter((id) => id !== app).reduce((a, b) => ((next[b]?.s ?? 0) < (next[a]?.s ?? 0) ? b : a));
    delete next[old];
  }
  return { ...m, opens: next };
}

/** The person put these panes together on `day`: counted once a day (the same object when it was). */
export function noteSet(m: MomentMemory, key: string, day: string): MomentMemory {
  if (settled(m, "arrangement") || m.sets[key]?.includes(day)) return m;
  const next = { ...m.sets, [key]: [...(m.sets[key] ?? []), day].slice(-SET_DAYS) };
  const keys = Object.keys(next);
  if (keys.length > MAX_SETS) {
    const last = (k: string) => next[k]?.at(-1) ?? "";
    delete next[keys.filter((k) => k !== key).reduce((a, b) => (last(b) < last(a) ? b : a))];
  }
  return { ...m, sets: next };
}

// ---------------------------------------------------------------- what this session has seen

export interface Track {
  /** The apps that came to the front, oldest first. */
  fronts: readonly { app: string; at: number }[];
  /** When the person went back to the app before by hand (not with its key). */
  returns: readonly number[];
  /** When alerts that Do Not Disturb would have held back came in. */
  alerts: readonly number[];
}
export const EMPTY_TRACK: Track = { fronts: [], returns: [], alerts: [] };

const MIN = 60_000;
/** Back and forth between two apps this many times, */
export const SWAPS = 4;
/** within this long. */
export const SWAPS_WITHIN_MS = 5 * MIN;
export const RETURNS = 5;
export const RETURNS_WITHIN_MS = 30 * MIN;
export const ALERTS = 4;
export const ALERTS_WITHIN_MS = 10 * MIN;
/** Sessions an app is opened from the list in before it is worth pinning, and times it is opened before its widget is worth having. */
export const OPENS = 3;
/** Days the same panes are put together on before they are worth saving. */
export const SET_DAYS = 3;
/** Open apps before the sidebar looks full, */
export const MANY_OPEN = 10;
/** and how many of them must have sat unused, */
export const MANY_UNUSED = 4;
/** for this long. */
export const UNUSED_MS = 24 * 60 * MIN;

/** `app` came to the front. `byKey`: with the key that goes back to the last app. */
export function noteFront(t: Track, app: string, at: number, byKey = false): Track {
  if (t.fronts.at(-1)?.app === app) return t;
  const back = !byKey && t.fronts.at(-2)?.app === app;
  return { ...t, fronts: [...t.fronts, { app, at }].slice(-(SWAPS + 1)), returns: back ? [...t.returns, at].slice(-RETURNS) : t.returns };
}
export const noteAlert = (t: Track, at: number): Track => ({ ...t, alerts: [...t.alerts, at].slice(-ALERTS) });

const within = (list: readonly number[], n: number, ms: number, now: number): boolean => list.length >= n && now - (list.at(-n) ?? 0) <= ms;

/** The app the person keeps going to and fro with, when the one in front is the other of the two; else null. */
export function swappedWith(t: Track, now: number): string | null {
  const f = t.fronts.slice(-(SWAPS + 1));
  if (f.length <= SWAPS || now - (f[0]?.at ?? 0) > SWAPS_WITHIN_MS) return null;
  return f.every((x, i) => x.app === f[i % 2]?.app) ? f[SWAPS - 1]?.app ?? null : null;
}

// ---------------------------------------------------------------- which one has earned its place

/** What the shell shows now. */
export interface Scene {
  now: number;
  /** The app in front, or null on one of Mini's own pages. */
  front: string | null;
  /** The apps in the panes, when nothing else (a page of Mini's own) is among them; else empty. */
  panes: readonly string[];
  /** Another pane fits this window. */
  roomBeside: boolean;
  pinned: readonly string[];
  /** The person pinned or unpinned something themselves at some time. */
  pinnedSelf: boolean;
  savedLayouts: number;
  dnd: boolean;
  /** The app "Back to the last app" goes to, and whether that has a key. */
  last: string | null;
  lastHasKey: boolean;
  /** Open apps, with when each was last in front. `held`: on screen, at work, or waiting for the person. */
  open: readonly { appId: string; at: number; held: boolean }[];
  /** A sidebar widget of the app in front that ticks things off, that the person does not have and has room for; and how often the
   *  host counted that app as opened (state/usage.ts keeps no more than that). */
  widget?: { id: string; title: string; opens: number } | null;
  /** The person's first real thing in an app, and what it can lead to (frame/nextSteps.ts). */
  next?: NextReady | null;
}
/** A moment that could show now, with the apps it speaks of. */
export interface Moment { id: MomentId; apps: string[]; open?: number; widget?: { id: string; title: string }; next?: NextReady }

/** The open apps nobody has looked at for a day and that nothing holds. */
export const unusedApps = (s: Pick<Scene, "open" | "now">): string[] => s.open.filter((o) => !o.held && o.at > 0 && s.now - o.at >= UNUSED_MS).map((o) => o.appId);

/** It stands beside the thing it is about: only while the app it was made in is in front. */
const nextReady = (id: NextId, s: Scene): Moment | null => (s.next?.id === id && s.front === NEXT[id].from ? { id, apps: [s.front], next: s.next } : null);

function ready(id: MomentId, m: MomentMemory, t: Track, s: Scene): Moment | null {
  if (isNext(id)) return nextReady(id, s);
  switch (id) {
    case "quiet": return !s.dnd && within(t.alerts, ALERTS, ALERTS_WITHIN_MS, s.now) ? { id, apps: [] } : null;
    case "beside": {
      const other = swappedWith(t, s.now);
      return other && s.roomBeside && s.panes.length === 1 && s.front === t.fronts.at(-1)?.app && s.front !== null ? { id, apps: [s.front, other] } : null;
    }
    case "pin": return s.front && !s.pinnedSelf && !s.pinned.includes(s.front) && (m.opens[s.front]?.n ?? 0) >= OPENS ? { id, apps: [s.front] } : null;
    case "lastApp": return s.last && s.lastHasKey && within(t.returns, RETURNS, RETURNS_WITHIN_MS, s.now) ? { id, apps: [s.last] } : null;
    case "arrangement": {
      const key = setKey(s.panes);
      return key && !s.savedLayouts && (m.sets[key]?.length ?? 0) >= SET_DAYS ? { id, apps: [...s.panes] } : null;
    }
    case "widget": return s.front && s.widget && s.widget.opens >= OPENS ? { id, apps: [s.front], widget: { id: s.widget.id, title: s.widget.title } } : null;
    case "closeUnused": {
      if (s.open.length < MANY_OPEN) return null;
      const apps = unusedApps(s);
      return apps.length >= MANY_UNUSED ? { id, apps, open: s.open.length } : null;
    }
  }
}

/** The one moment to show now, the most pressing first, or null. */
export function momentNow(m: MomentMemory, t: Track, s: Scene): Moment | null {
  for (const id of MOMENT_IDS) {
    const r = settled(m, id) ? null : ready(id, m, t, s);
    if (r) return r;
  }
  return null;
}

// ---------------------------------------------------------------- what holds one back

/** Never this soon after Mini starts. */
export const QUIET_START_MS = 3 * MIN;

export interface Gate {
  /** Settings › General › Show tips is off. */
  off: boolean;
  /** Mini is locked, presenting, or Glance-safe sees someone. */
  hidden: boolean;
  dnd: boolean;
  /** In a call, recording, or the microphone is on. */
  call: boolean;
  typing: boolean;
  /** A menu, dialog, the command bar, a toast, a tour, another tip: something is already asking to be looked at. */
  busy: boolean;
  /** How long ago Mini started. */
  up: number;
  quietStart?: number;
}
export type GateVerdict = "show" | "off" | "hidden" | "dnd" | "call" | "typing" | "busy" | "early" | "today";
/** May any moment show now? Anything but "show" says why not; a moment held back can still show later. */
export function gateVerdict(m: Pick<MomentMemory, "lastDay">, g: Gate, today: string): GateVerdict {
  if (g.off) return "off";
  if (g.hidden) return "hidden";
  if (g.dnd) return "dnd";
  if (g.call) return "call";
  if (g.up < (g.quietStart ?? QUIET_START_MS)) return "early";
  if (m.lastDay === today) return "today";
  if (g.typing) return "typing";
  return g.busy ? "busy" : "show";
}

// ---------------------------------------------------------------- the words

export interface MomentWords { text: string; action: string }
/** The line and its button. `name` gives an app's name. */
export function momentWords(m: Moment, name: (appId: string) => string): MomentWords {
  if (isNext(m.id)) return nextWords(m.id, m.next);
  const [a = "", b = ""] = m.apps.map(name);
  switch (m.id) {
    case "quiet": return { text: "Alerts keep coming in. Quiet them for an hour?", action: "Quiet for an hour" };
    case "beside": return { text: `${a} and ${b} can sit side by side.`, action: "Put them side by side" };
    case "pin": return { text: `Keep ${a} in the sidebar?`, action: "Pin it" };
    case "lastApp": return { text: "Go back to the app you were in with", action: `Go back to ${a}` };
    case "arrangement": return { text: "Save these panes to bring them back in one press.", action: "Save them" };
    case "widget": return { text: `Tick things off in the sidebar, without opening ${a}.`, action: `Add ${m.widget?.title ?? "the widget"}` };
    case "closeUnused": return { text: `${m.apps.length} of ${m.open ?? m.apps.length} open apps have not been used for a day.`, action: `Close those ${m.apps.length}` };
  }
}
