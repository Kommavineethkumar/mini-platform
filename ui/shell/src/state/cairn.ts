// Cairn (docs/design/mini-vision/mobile.html#cairn; Settings › Hand-off, settings.html#handoff). Behind the Labs switch
// `labs.cairn` (state/labs.ts). When you leave a pane, Mini drafts a two-line stone: where you were (the app, the title, the
// address when there is one) and what you were about to do. A draft is dashed and stays on this Mac. You can edit it, say
// "Not what I was doing", keep it with one press, give it a time, or reopen it, which dissolves it. Mini never sends a stone
// you did not keep, and for now nothing is sent at all: kept stones stay on this Mac too (CRITIQUE.md 7.5 item 1 resolved as
// mobile.html says).
//
// The draft is written from templates, never by a model: it names the pane and guesses the next step from the kind of app.
// Position inside a pane is only what the shell can see (ROOMS-SPEC.md gap G2): the view's params and the address of its
// active row. A stone never claims scroll, selection or a half typed line.
//
// Everything here is pure and tested in cairn.test.ts. The signals, the timers and the storage live in cairnStore.ts.

export type StoneState = "draft" | "kept" | "dissolved";
/** Why a stone was drafted: focus left the pane, the pane closed, or the window went away (closed, hidden, the laptop shut). */
export type LeftHow = "left" | "closed" | "window";
/** The kind of app, which picks the "about to do" sentence. */
export type PaneKind = "web" | "read" | "edit" | "terminal" | "agent" | "other";
/** How a stone ended: you acted on it (reopened it), or said it was not what you were doing. */
export type StoneEnd = "acted" | "not-this";

/** Where you were: what the shell can see of the pane. `url` is origin and path only. */
export interface StoneWhere { url?: string; params?: unknown }
export interface StoneTrigger { kind: "time"; at: number }

export interface Stone {
  id: string;
  /** The pane (view item id) it was drafted from. Reopening does not need it to still exist. */
  paneId: string;
  appId: string;
  viewId: string;
  /** The app's name, as the sidebar shows it. */
  app: string;
  title: string;
  kind: PaneKind;
  where: StoneWhere;
  /** The "about to do" line. */
  about: string;
  /** True once you rewrote the line yourself. */
  edited?: boolean;
  state: StoneState;
  how: LeftHow;
  trigger?: StoneTrigger;
  createdAt: number;
  keptAt?: number;
  /** When its time trigger rang, so it rings once. */
  rungAt?: number;
  /** Set while `state` is "dissolved": how it ended, when, and what it was before (for "Put the stone back"). */
  ended?: StoneEnd;
  endedAt?: number;
  was?: "draft" | "kept";
}

/** Not to draft again today: an app and an address (or a title when there is no address). */
export interface NotThis { key: string; day: string }

export interface CairnState { v: 1; stones: Stone[]; notThis: NotThis[] }

/** What the shell knows of a pane when you leave it. */
export interface PaneInfo {
  paneId: string;
  appId: string;
  viewId: string;
  app: string;
  title: string;
  kind: PaneKind;
  url?: string;
  params?: unknown;
  /** A private window or a private row. Private never drafts a stone. */
  private?: boolean;
}

export const CAIRN_VERSION = 1 as const;
export const emptyCairn = (): CairnState => ({ v: CAIRN_VERSION, stones: [], notThis: [] });

// ---------------------------------------------------------------- limits and times
export const MAX_DRAFTS = 20;
export const MAX_KEPT = 60;
export const MAX_TEXT = 200;
export const MAX_NOT_THIS = 100;
/** A pane's params ride along only while they are small; otherwise only the address. */
export const MAX_PARAMS_BYTES = 4 * 1024;
/** "Put the stone back" stays possible this long after a stone dissolves. */
export const UNDO_MS = 10 * 60_000;
/** A kept stone with no trigger fades after a day; a trigger holds it until a day after it rings. */
export const KEPT_MS = 24 * 3_600_000;
/** Focus must have stayed on a pane this long for leaving it to count (real activity, not passing through). */
export const DWELL_MS = 30_000;
/** Focus must stay away this long before the stone is drafted. Coming back sooner drafts nothing. */
export const LEAVE_MS = 20_000;

const clip = (s: string, n = MAX_TEXT) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const newStoneId = (rand: () => number = Math.random) => `st_${Array.from({ length: 8 }, () => Math.floor(rand() * 36).toString(36)).join("")}`;

/** The local calendar day of a time, as `YYYY-MM-DD`. */
export function dayKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Origin and path of a web address; anything that is not http or https is not kept. */
export function cleanAddress(u: string | undefined): string | undefined {
  if (!u) return undefined;
  try {
    const x = new URL(u);
    if (x.protocol !== "http:" && x.protocol !== "https:") return undefined;
    return `${x.origin}${x.pathname}`.slice(0, 2048);
  } catch { return undefined; }
}

/** The key "Not what I was doing" remembers: the app and the address, else the app and the title. */
export const notThisKey = (s: Pick<Stone, "appId" | "where" | "title">) => `${s.appId}|${s.where.url ?? s.title}`;

/** Small params only, and only plain JSON. */
function keepParams(p: unknown): unknown {
  if (p === undefined) return undefined;
  try {
    const j = JSON.stringify(p);
    return j && j.length <= MAX_PARAMS_BYTES ? JSON.parse(j) : undefined;
  } catch { return undefined; }
}

// ---------------------------------------------------------------- the two lines

/** The "about to do" line, from the kind of app. Plain sentences, no model. */
export function aboutLine(kind: PaneKind, title: string): string {
  const t = title || "this";
  switch (kind) {
    case "web": return `Finish reading ${t}.`;
    case "read": return `Keep reading ${t}.`;
    case "edit": return `Pick up the edit in ${t}.`;
    case "terminal": return `Check how the last command in ${t} went.`;
    case "agent": return "See how the Agent's run got on.";
    default: return `Come back to ${t}.`;
  }
}

/** The "where you were" line: the app and the title, then the address without its scheme. */
export function whereLine(s: Pick<Stone, "app" | "title" | "where">): string {
  const head = s.title && s.title !== s.app ? `${s.app}: ${s.title}` : s.app;
  if (!s.where.url) return head;
  const addr = s.where.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  return `${head} · ${addr}`;
}

// ---------------------------------------------------------------- reading

export const drafts = (s: CairnState) => s.stones.filter((x) => x.state === "draft");
export const kept = (s: CairnState) => s.stones.filter((x) => x.state === "kept");
/** Stones you can see: drafts and kept stones, newest first. */
export const liveStones = (s: CairnState) => s.stones.filter((x) => x.state !== "dissolved").sort((a, b) => b.createdAt - a.createdAt);

/** The stone "Put the stone back" would restore: the one that dissolved last, while its ten minutes last. */
export function undoable(s: CairnState, now: number): Stone | undefined {
  let best: Stone | undefined;
  for (const x of s.stones) if (x.state === "dissolved" && x.endedAt !== undefined && now - x.endedAt < UNDO_MS && (!best || x.endedAt > best.endedAt!)) best = x;
  return best;
}

/** Kept stones whose time has come and that have not rung yet. */
export const dueStones = (s: CairnState, now: number) => s.stones.filter((x) => x.state === "kept" && x.trigger?.kind === "time" && x.trigger.at <= now && x.rungAt === undefined);

/** When a live stone goes away by itself: a draft at midnight, a kept stone a day after it was kept or after its trigger. */
export function fadesAt(x: Stone): number {
  if (x.state === "draft") { const d = new Date(x.createdAt); d.setHours(24, 0, 0, 0); return d.getTime(); }
  if (x.trigger) return x.trigger.at + KEPT_MS;
  return (x.keptAt ?? x.createdAt) + KEPT_MS;
}

// ---------------------------------------------------------------- changing

export type DraftResult = { state: CairnState; stone: Stone | null; why?: "private" | "not-this" | "kept-already" };

/**
 * Draft a stone for a pane you left. Private panes draft nothing; neither does an app and address you said "Not what I was
 * doing" to today, nor one you already kept. A draft for the same app and address is refreshed rather than repeated.
 * With `keepAll` ("Keep my stones" on) the new stone is kept at once.
 */
export function draftStone(s: CairnState, p: PaneInfo, how: LeftHow, now: number, o: { keepAll?: boolean; rand?: () => number } = {}): DraftResult {
  if (p.private) return { state: s, stone: null, why: "private" };
  const url = cleanAddress(p.url);
  const title = clip((p.title || "").trim() || p.app, 120);
  const where: StoneWhere = {};
  if (url) where.url = url;
  const params = keepParams(p.params);
  if (params !== undefined) where.params = params;
  const key = notThisKey({ appId: p.appId, where, title });
  const today = dayKey(now);
  if (s.notThis.some((n) => n.key === key && n.day === today)) return { state: s, stone: null, why: "not-this" };
  if (s.stones.some((x) => x.state === "kept" && notThisKey(x) === key)) return { state: s, stone: null, why: "kept-already" };
  const same = s.stones.find((x) => x.state === "draft" && notThisKey(x) === key);
  const stone: Stone = {
    id: same?.id ?? newStoneId(o.rand),
    paneId: p.paneId, appId: p.appId, viewId: p.viewId, app: clip(p.app, 80), title, kind: p.kind, where,
    about: same?.edited ? same.about : aboutLine(p.kind, title),
    ...(same?.edited ? { edited: true } : {}),
    state: o.keepAll ? "kept" : "draft", how, createdAt: now,
    ...(o.keepAll ? { keptAt: now } : {}),
  };
  const others = s.stones.filter((x) => x !== same);
  return { state: prune({ ...s, stones: [stone, ...others] }, now), stone };
}

function edit(s: CairnState, id: string, f: (x: Stone) => Stone | null): CairnState {
  let hit = false;
  const stones = s.stones.map((x) => { if (x.id !== id) return x; const y = f(x); if (!y) return x; hit = true; return y; });
  return hit ? { ...s, stones } : s;
}
const live = (x: Stone) => x.state !== "dissolved";

/** Rewrite the "about to do" line. An empty line puts the drafted one back. */
export function editAbout(s: CairnState, id: string, text: string): CairnState {
  const t = clip(text.replace(/\s+/g, " ").trim());
  return edit(s, id, (x) => {
    if (!live(x)) return null;
    if (!t) { const { edited: _e, ...rest } = x; return { ...rest, about: aboutLine(x.kind, x.title) }; }
    return { ...x, about: t, edited: true };
  });
}

/** Keep a draft: one press. A kept stone stays (on this Mac, for now) until you act on it or it fades. */
export const keepStone = (s: CairnState, id: string, now: number): CairnState =>
  edit(s, id, (x) => (x.state === "draft" ? { ...x, state: "kept", keptAt: now } : null));

/** Give a stone a time. Setting a time keeps a draft (you chose it); `undefined` takes the time off. */
export function setTrigger(s: CairnState, id: string, trigger: StoneTrigger | undefined, now: number): CairnState {
  return edit(s, id, (x) => {
    if (!live(x)) return null;
    const { trigger: _t, rungAt: _r, ...rest } = x;
    if (!trigger) return rest;
    return { ...rest, trigger, state: "kept", keptAt: x.keptAt ?? now };
  });
}

/** Mark rung so a due stone rings once. */
export function markRung(s: CairnState, ids: readonly string[], now: number): CairnState {
  if (!ids.length) return s;
  const set = new Set(ids);
  return { ...s, stones: s.stones.map((x) => (set.has(x.id) ? { ...x, rungAt: now } : x)) };
}

function end(s: CairnState, id: string, why: StoneEnd, now: number): CairnState {
  return edit(s, id, (x) => (live(x) ? { ...x, state: "dissolved", ended: why, endedAt: now, was: x.state as "draft" | "kept" } : null));
}

/** You acted on it (reopened it): it dissolves. "Put the stone back" can restore it for ten minutes. */
export const dissolveStone = (s: CairnState, id: string, now: number): CairnState => end(s, id, "acted", now);

/** "Not what I was doing": the stone goes, and Mini drafts nothing more for that app and address today. */
export function notThis(s: CairnState, id: string, now: number): CairnState {
  const x = s.stones.find((y) => y.id === id && live(y));
  if (!x) return s;
  const key = notThisKey(x), day = dayKey(now);
  const ended = end(s, id, "not-this", now);
  const list = [{ key, day }, ...ended.notThis.filter((n) => n.key !== key)].slice(0, MAX_NOT_THIS);
  return { ...ended, notThis: list };
}

/** "Put the stone back": restore the stone that dissolved last (or `id`), within ten minutes. */
export function putBack(s: CairnState, now: number, id?: string): { state: CairnState; stone: Stone | null } {
  const x = id ? s.stones.find((y) => y.id === id && y.state === "dissolved" && y.endedAt !== undefined && now - y.endedAt < UNDO_MS) : undoable(s, now);
  if (!x) return { state: s, stone: null };
  const { ended, endedAt: _a, was, ...rest } = x;
  const back: Stone = { ...rest, state: was ?? "draft" };
  let next = edit(s, x.id, () => back);
  if (ended === "not-this") { const key = notThisKey(x); next = { ...next, notThis: next.notThis.filter((n) => n.key !== key) }; }
  return { state: next, stone: back };
}

/** Forget a stone outright (Settings › Hand-off). No undo: it was your press on the page that lists it. */
export const forgetStone = (s: CairnState, id: string): CairnState => ({ ...s, stones: s.stones.filter((x) => x.id !== id) });

/**
 * Drop what has run out: drafts from before today, kept stones past their day, dissolved stones past their ten minutes,
 * "Not what I was doing" from other days; then cap the counts, newest first.
 */
export function prune(s: CairnState, now: number): CairnState {
  const today = dayKey(now);
  const stones = s.stones.filter((x) => (x.state === "dissolved" ? x.endedAt !== undefined && now - x.endedAt < UNDO_MS : now < fadesAt(x)));
  stones.sort((a, b) => b.createdAt - a.createdAt);
  let d = 0, k = 0;
  const capped = stones.filter((x) => (x.state === "draft" ? ++d <= MAX_DRAFTS : x.state === "kept" ? ++k <= MAX_KEPT : true));
  const notThisToday = s.notThis.filter((n) => n.day === today);
  if (capped.length === s.stones.length && capped.every((x, i) => x === s.stones[i]) && notThisToday.length === s.notThis.length) return s;
  return { ...s, stones: capped, notThis: notThisToday };
}

// ---------------------------------------------------------------- times

export type TimeChoice = "hour" | "tomorrow9" | "evening";
/** The times the stones list offers, in its words. */
export const TIME_CHOICES: readonly { id: TimeChoice; label: string }[] = [
  { id: "hour", label: "In an hour" },
  { id: "evening", label: "At 6 this evening" },
  { id: "tomorrow9", label: "At 9 tomorrow" },
];

/** When a choice rings, from `now`. "At 6 this evening" after 6 pm means 6 pm tomorrow. */
export function timeFor(c: TimeChoice, now: number): number {
  if (c === "hour") return now + 3_600_000;
  const d = new Date(now);
  if (c === "tomorrow9") { d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d.getTime(); }
  d.setHours(18, 0, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** A trigger in words: "at 9:00 tomorrow", "at 18:00 today". */
export function triggerText(t: StoneTrigger, now: number, clock: (t: number) => string): string {
  const today = dayKey(now), at = dayKey(t.at);
  const tomorrow = dayKey(new Date(new Date(now).setHours(24, 0, 0, 0)).getTime());
  const day = at === today ? "today" : at === tomorrow ? "tomorrow" : new Date(t.at).toLocaleDateString([], { day: "numeric", month: "short" });
  return `at ${clock(t.at)} ${day}`;
}

// ---------------------------------------------------------------- storage

const KINDS: readonly PaneKind[] = ["web", "read", "edit", "terminal", "agent", "other"];
const HOWS: readonly LeftHow[] = ["left", "closed", "window"];
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const str = (v: unknown): v is string => typeof v === "string";

function parseStone(v: unknown): Stone | null {
  if (!isObj(v)) return null;
  const { id, paneId, appId, viewId, app, title, about, state, createdAt } = v;
  if (!str(id) || !str(paneId) || !str(appId) || !str(viewId) || !str(app) || !str(title) || !str(about) || !num(createdAt)) return null;
  if (state !== "draft" && state !== "kept" && state !== "dissolved") return null;
  const w = isObj(v.where) ? v.where : {};
  const where: StoneWhere = {};
  const url = str(w.url) ? cleanAddress(w.url) : undefined;
  if (url) where.url = url;
  const params = keepParams(w.params);
  if (params !== undefined) where.params = params;
  const x: Stone = {
    id, paneId, appId, viewId, app: clip(app, 80), title: clip(title, 120), about: clip(about), state, createdAt,
    kind: KINDS.includes(v.kind as PaneKind) ? (v.kind as PaneKind) : "other",
    how: HOWS.includes(v.how as LeftHow) ? (v.how as LeftHow) : "left",
    where,
  };
  if (v.edited === true) x.edited = true;
  if (num(v.keptAt)) x.keptAt = v.keptAt;
  if (num(v.rungAt)) x.rungAt = v.rungAt;
  if (isObj(v.trigger) && v.trigger.kind === "time" && num(v.trigger.at)) x.trigger = { kind: "time", at: v.trigger.at };
  if (state === "dissolved") {
    if (!num(v.endedAt)) return null;
    x.endedAt = v.endedAt;
    x.ended = v.ended === "not-this" ? "not-this" : "acted";
    x.was = v.was === "kept" ? "kept" : "draft";
  }
  return x;
}

/** Read what storage holds. Anything malformed is dropped, never thrown. */
export function parseCairn(raw: string | null): CairnState {
  if (!raw) return emptyCairn();
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return emptyCairn(); }
  if (!isObj(v) || v.v !== CAIRN_VERSION) return emptyCairn();
  const stones = Array.isArray(v.stones) ? v.stones.map(parseStone).filter((x): x is Stone => !!x) : [];
  const seen = new Set<string>();
  const unique = stones.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)));
  const notThis = Array.isArray(v.notThis) ? v.notThis.filter((n): n is NotThis => isObj(n) && str(n.key) && str(n.day)).slice(0, MAX_NOT_THIS).map((n) => ({ key: n.key, day: n.day })) : [];
  return { v: CAIRN_VERSION, stones: unique, notThis };
}

export const serializeCairn = (s: CairnState): string => JSON.stringify(s);
