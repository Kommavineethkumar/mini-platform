// `work.glance` v1 (docs/design/live-windows.md, "Live windows"): a Creative session seen live from inside another Mini app. A
// note (or, later, a board or a chat) that holds a session's link shows a small window on that session: its lanes filling up,
// the newest cards arriving as people write them, and "Hop in", which opens the session beside you. A frame link
// (docs/INTEGRATION.md), relayed by the shell: Creative serves `work.glance.creative`, other apps only ask.
//
// Two calls, both with words and counts only:
//   - `glance` with exactly `{ session }` (a session id, as a Creative link names it): the session as it is now, or null when
//     Creative would not say (not listed in this workspace, its lab off, unreadable).
//   - `watch` with exactly `{ sessions }` (one to four ids): keep these sessions' rooms open, read-only and with presence off,
//     for `WORK_GLANCE_WATCH_MS`, and publish each change as the link's state, `{ v: 1, glances }`. A consumer renews the watch
//     while its window is on screen and simply stops when it is not; nothing has to be undone. The answer is `{ ok }`.
//
// What leaves Creative is what a person could read on the session's board: its title, its kind, each lane's title and how many
// cards it holds, and the words of the newest few cards with the lane they are in, under an opaque id that is the same for the
// same card every time. When the session is open on this device and other people are in it, how many and the presence hues of
// the first three (as `work.here` sends them). Never a name, a person's id, a vote, a count of votes, a reaction, a draft, or
// a card an app wrote. Hidden votes stay hidden because no vote is sent at all.
//
// The parsers are the boundary (INTEGRATION rule 4): they never throw and drop what cannot be trusted.
//
//   // the provider (Creative), only while its lab is on
//   const served = serveWorkGlance(mini.link, { glance: (s) => read(s), watch: (list) => keepOpen(list) });
//   served.publish(glanceState([g1, g2]));
//
//   // a consumer (Notes), only while a live window is on screen
//   const source = workGlanceSource(mini.link);
//   source.onGlances((list) => draw(list));
//   await source.watch(["c1abc"]);           // renew every WORK_GLANCE_RENEW_MS while on screen
//   source.close();
import * as MINI from "@mini/types/appIds";
import type { LinkConsumer, LinkProvider, LinkStatus, MiniLink } from "./link";
import { LINK_LIMITS } from "./link";

export const WORK_GLANCE_VERSION = "1.0.0";
export const WORK_GLANCE_RANGE = "^1.0.0";
/** The link Creative serves. */
export const WORK_GLANCE_LINK = "work.glance.creative";
/** A session as it is now. */
export const WORK_GLANCE_CALL = "glance";
/** Keep publishing these sessions for a while. */
export const WORK_GLANCE_WATCH = "watch";
/** How long one watch lasts at the provider. */
export const WORK_GLANCE_WATCH_MS = 45_000;
/** How often a consumer renews its watch while a window is on screen: well inside the watch, so a late renew never gaps. */
export const WORK_GLANCE_RENEW_MS = 20_000;
/** How long one call may take (the shell answers a provider's command within 2.5 s). */
export const WORK_GLANCE_TIMEOUT_MS = 2500;
/**
 * What one glance may hold, and the state: four sessions at most (a note rarely shows more), eight lanes, five newest cards of
 * 140 characters, three hues, and the whole state within the link's state size.
 */
export const WORK_GLANCE_LIMITS = { sessions: 4, title: 120, kind: 20, lanes: 8, laneTitle: 60, latest: 5, text: 140, hues: 3, hueMax: 7, count: 9999, stateChars: LINK_LIMITS.stateChars } as const;

/** A Creative session id, as Creative and the shell's link rules have it (`SESSION_ID`, `LINK_PARAMS`). */
export const GLANCE_SESSION = /^[a-z0-9][a-z0-9._-]{0,60}$/;
const CARD_ID = /^[A-Za-z0-9._:-]{1,40}$/;
/** The kinds of session Creative has; a window names each in words of its own. */
const KIND = /^(meeting|brainstorm|build|review)$/;

/** One lane of the session: its title and how many cards it holds. */
export interface GlanceLane { title: string; count: number }
/** One of the newest cards: an opaque id, its words, and which lane (an index into `lanes`) it is in. */
export interface GlanceCard { id: string; text: string; lane: number }
/** Who else is in the session now, when Creative can tell: how many, and the presence hues (0-7) of the first few. */
export interface GlanceHere { count: number; hues: number[] }
/** A session as it is now, read at `at` (ms). `last` is when its newest card was written, when it has one. */
export interface WorkGlance {
  session: string;
  title: string;
  kind: string;
  cards: number;
  lanes: GlanceLane[];
  latest: GlanceCard[];
  last?: number;
  here?: GlanceHere;
  at: number;
}

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const jsonLen = (v: unknown) => { try { return JSON.stringify(v)?.length ?? Infinity; } catch { return Infinity; } };
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const time = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);
const count = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? Math.min(v, WORK_GLANCE_LIMITS.count) : null);

/** A session id, or null. */
export const glanceSession = (v: unknown): string | null => (typeof v === "string" && GLANCE_SESSION.test(v) ? v : null);

/** `glance`'s args as the provider reads them: exactly `{ session }`. The session id, or null. */
export function parseGlanceAsk(args: unknown): string | null {
  const o = rec(args);
  return o && Object.keys(o).length === 1 ? glanceSession(o.session) : null;
}

/** `watch`'s args as the provider reads them: exactly `{ sessions }`, one to four ids, each once. The ids, or null. */
export function parseWatchAsk(args: unknown): string[] | null {
  const o = rec(args);
  if (!o || Object.keys(o).length !== 1 || !Array.isArray(o.sessions)) return null;
  const list = o.sessions;
  if (list.length < 1 || list.length > WORK_GLANCE_LIMITS.sessions) return null;
  const out: string[] = [];
  for (const s of list) { const id = glanceSession(s); if (!id || out.includes(id)) return null; out.push(id); }
  return out;
}

/** What a provider builds a glance from: everything is cut and checked here, so a provider cannot send more than the rules allow. */
export interface GlanceIn {
  session: string;
  title: string;
  kind: string;
  lanes: readonly { title: string; count: number }[];
  /** The newest cards, oldest first; only the last few are kept. */
  latest: readonly { id: string; text: string; lane: number; at?: number }[];
  here?: GlanceHere | null;
  at: number;
}

/** A glance within the limits, as a provider sends it, or null when the session id is not one. */
export function fitWorkGlance(g: GlanceIn): WorkGlance | null {
  const session = glanceSession(g.session);
  if (!session) return null;
  const lanes = g.lanes.slice(0, WORK_GLANCE_LIMITS.lanes).map((l) => ({ title: cut(line(String(l.title ?? "")), WORK_GLANCE_LIMITS.laneTitle) || "Cards", count: count(l.count) ?? 0 }));
  const ids = new Set<string>();
  const latest: GlanceCard[] = [];
  let last: number | undefined;
  for (const c of g.latest.slice(-WORK_GLANCE_LIMITS.latest * 4)) {
    const text = cut(line(String(c.text ?? "")), WORK_GLANCE_LIMITS.text);
    if (!text || !CARD_ID.test(c.id) || ids.has(c.id) || !Number.isInteger(c.lane) || c.lane < 0 || c.lane >= lanes.length) continue;
    ids.add(c.id);
    latest.push({ id: c.id, text, lane: c.lane });
    const t = time(c.at);
    if (t !== null && (last === undefined || t > last)) last = t;
  }
  const here = g.here ? hereOf({ count: g.here.count, hues: g.here.hues.slice(0, WORK_GLANCE_LIMITS.hues).map((h) => ((Math.trunc(h) % 8) + 8) % 8) }) : null;
  const out: WorkGlance = {
    session,
    title: cut(line(String(g.title ?? "")), WORK_GLANCE_LIMITS.title) || "Untitled session",
    kind: KIND.test(g.kind) ? g.kind : "meeting",
    cards: lanes.reduce((n, l) => n + l.count, 0),
    lanes,
    latest: latest.slice(-WORK_GLANCE_LIMITS.latest),
    ...(last !== undefined ? { last } : {}),
    ...(here ? { here } : {}),
    at: time(g.at) ?? 0,
  };
  return out;
}

function hereOf(v: unknown): GlanceHere | null {
  const o = rec(v);
  const n = o ? count(o.count) : null;
  if (!o || !n) return null;
  if (!Array.isArray(o.hues) || o.hues.length > WORK_GLANCE_LIMITS.hues) return null;
  for (const h of o.hues) if (typeof h !== "number" || !Number.isInteger(h) || h < 0 || h > WORK_GLANCE_LIMITS.hueMax) return null;
  return { count: n, hues: (o.hues as number[]).slice(0, n) };
}

/**
 * A glance as a consumer reads it. Never throws; anything it cannot trust is null. Only the known fields are read (a card's
 * `id`, `text` and `lane`; a lane's `title` and `count`); too many lanes or cards, a card in no lane, a card twice: null.
 */
export function parseWorkGlance(v: unknown): WorkGlance | null {
  try {
    const o = rec(v);
    if (!o) return null;
    const session = glanceSession(o.session);
    const at = time(o.at);
    if (!session || at === null || typeof o.title !== "string" || typeof o.kind !== "string" || !KIND.test(o.kind)) return null;
    if (!Array.isArray(o.lanes) || o.lanes.length > WORK_GLANCE_LIMITS.lanes || !Array.isArray(o.latest) || o.latest.length > WORK_GLANCE_LIMITS.latest) return null;
    const lanes: GlanceLane[] = [];
    for (const raw of o.lanes) {
      const l = rec(raw);
      const n = l ? count(l.count) : null;
      if (!l || typeof l.title !== "string" || n === null) return null;
      lanes.push({ title: cut(line(l.title), WORK_GLANCE_LIMITS.laneTitle) || "Cards", count: n });
    }
    const ids = new Set<string>();
    const latest: GlanceCard[] = [];
    for (const raw of o.latest) {
      const c = rec(raw);
      if (!c || typeof c.id !== "string" || !CARD_ID.test(c.id) || ids.has(c.id) || typeof c.text !== "string") return null;
      if (typeof c.lane !== "number" || !Number.isInteger(c.lane) || c.lane < 0 || c.lane >= lanes.length) return null;
      ids.add(c.id);
      const text = cut(line(c.text), WORK_GLANCE_LIMITS.text);
      if (text) latest.push({ id: c.id, text, lane: c.lane });
    }
    const last = o.last === undefined ? null : time(o.last);
    if (o.last !== undefined && last === null) return null;
    const here = o.here === undefined ? null : hereOf(o.here);
    if (o.here !== undefined && !here) return null;
    return {
      session,
      title: cut(line(o.title), WORK_GLANCE_LIMITS.title) || "Untitled session",
      kind: o.kind,
      cards: lanes.reduce((n, l) => n + l.count, 0),
      lanes,
      latest,
      ...(last !== null ? { last } : {}),
      ...(here ? { here } : {}),
      at,
    };
  } catch {
    return null;
  }
}

/** The link's state as a provider publishes it: the newest glance of each watched session that fits in the state size. */
export function glanceState(glances: readonly WorkGlance[]): { v: 1; glances: WorkGlance[] } {
  const seen = new Set<string>();
  const list: WorkGlance[] = [];
  for (const g of glances) {
    if (seen.has(g.session) || list.length >= WORK_GLANCE_LIMITS.sessions) continue;
    seen.add(g.session);
    list.push(g);
  }
  let state = { v: 1 as const, glances: list };
  // Too big: each session keeps fewer newest cards until it fits, then sessions go from the end.
  for (let keep = WORK_GLANCE_LIMITS.latest - 1; jsonLen(state) > WORK_GLANCE_LIMITS.stateChars && keep >= 0; keep--) {
    state = { v: 1, glances: list.map((g) => ({ ...g, latest: keep ? g.latest.slice(-keep) : [] })) };
  }
  while (jsonLen(state) > WORK_GLANCE_LIMITS.stateChars && state.glances.length) state = { v: 1, glances: state.glances.slice(0, -1) };
  return state;
}

/** The link's state as a consumer reads it: the glances it holds, each checked, or null when it is not a v1 state. */
export function parseGlanceState(v: unknown): WorkGlance[] | null {
  const o = rec(v);
  if (o?.v !== 1 || !Array.isArray(o.glances) || o.glances.length > WORK_GLANCE_LIMITS.sessions || jsonLen(o) > WORK_GLANCE_LIMITS.stateChars) return null;
  const out: WorkGlance[] = [];
  for (const raw of o.glances) {
    const g = parseWorkGlance(raw);
    if (g && !out.some((x) => x.session === g.session)) out.push(g);
  }
  return out;
}

// ---------------------------------------------------------------- a Creative session's link

/** A Creative link's parts: the session, and where it was copied (the workspace, and the project in it). */
export interface GlanceLinkTarget { session: string; ws?: string; prj?: string }
const WS = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,95}$/;
const PRJ = /^[A-Za-z0-9][A-Za-z0-9_./-]{0,63}$/;
const GLANCE_LINK_MAX = 512;

/**
 * Read a Creative session's link (`mini://open?app=dev.mini.creative&view=main&session=…`, CONTRACT § 5 "Deep links"), as Creative's
 * Invite sheet and "Copy a live window" write it. Only that one app and view, only `session`, `ws` and `prj` (`prj` only with
 * `ws`), each once and each matching the shell's own pattern for it (`LINK_PARAMS`); anything else, and anything that is not
 * exactly such a link once trimmed, is null. Reading a link opens nothing.
 */
export function readGlanceLink(text: unknown): GlanceLinkTarget | null {
  if (typeof text !== "string") return null;
  const t = text.trim();
  if (!t || t.length > GLANCE_LINK_MAX) return null;
  const m = /^mini:\/\/open\/?\?([^\s#]+)$/i.exec(t);
  if (!m) return null;
  const got = new Map<string, string>();
  for (const pair of (m[1] ?? "").split("&")) {
    const eq = pair.indexOf("=");
    if (eq <= 0) return null;
    const name = pair.slice(0, eq);
    let value: string;
    try { value = decodeURIComponent(pair.slice(eq + 1)); } catch { return null; }
    if (got.has(name)) return null;
    got.set(name, value);
  }
  if (got.get("app") !== MINI.creative || (got.has("view") && got.get("view") !== "main")) return null;
  for (const name of got.keys()) if (!["app", "view", "session", "ws", "prj"].includes(name)) return null;
  const session = glanceSession(got.get("session"));
  if (!session) return null;
  const ws = got.get("ws");
  const prj = got.get("prj");
  if (ws !== undefined && !WS.test(ws)) return null;
  if (prj !== undefined && (ws === undefined || !PRJ.test(prj))) return null;
  return { session, ...(ws !== undefined ? { ws } : {}), ...(prj !== undefined ? { prj } : {}) };
}

// ---------------------------------------------------------------- provider

export interface ServeGlanceHandlers {
  /** The session as it is now, or null when Creative would not say. */
  glance(session: string): WorkGlance | null | Promise<WorkGlance | null>;
  /** Keep these sessions open and publish their changes for a while (`WORK_GLANCE_WATCH_MS`). */
  watch(sessions: string[]): void;
}

/**
 * Serve `work.glance.creative`. Answers `glance` with a checked glance (or null) and `watch` with `{ ok }`; anything else is
 * null. Publish the watched sessions with `provider.publish(glanceState(list))`. Close it when the lab goes off.
 */
export function serveWorkGlance(link: Pick<MiniLink, "provide">, h: ServeGlanceHandlers, o: { deadlineMs?: number } = {}): LinkProvider {
  const deadlineMs = o.deadlineMs ?? 2000;
  const kept = new Map<string, WorkGlance | null>();
  return link.provide(WORK_GLANCE_LINK, {
    version: WORK_GLANCE_VERSION,
    features: ["watch"],
    onCall: async (name, args) => {
      if (name === WORK_GLANCE_WATCH) {
        const list = parseWatchAsk(args);
        if (!list) return { ok: false };
        try { h.watch(list); } catch { return { ok: false }; }
        return { ok: true };
      }
      if (name !== WORK_GLANCE_CALL) return null;
      const session = parseGlanceAsk(args);
      if (!session) return null;
      // Opening a stored room can take longer than a call may wait: a slow answer is kept for the next call.
      const fresh = Promise.resolve().then(() => h.glance(session)).then((g) => (g ? parseWorkGlance(g) : null), () => null).then((g) => {
        kept.delete(session);
        kept.set(session, g);
        if (kept.size > 16) kept.delete(kept.keys().next().value as string);
        return g;
      });
      const late = new Promise<"late">((resolve) => setTimeout(() => resolve("late"), deadlineMs));
      const got = await Promise.race([fresh, late]);
      return got === "late" ? (kept.get(session) ?? null) : got;
    },
  });
}

// ---------------------------------------------------------------- consumer

export interface WorkGlanceSource {
  /** Whether Creative is answering now. */
  readonly up: boolean;
  /** Up or down, as it changes. */
  onStatus(fn: (up: boolean) => void): () => void;
  /** Each change Creative publishes for the sessions being watched. */
  onGlances(fn: (list: WorkGlance[]) => void): () => void;
  /** One session as it is now; null when Creative is not answering or would not say. */
  ask(session: string): Promise<WorkGlance | null>;
  /** Ask Creative to keep publishing these sessions (at most four). False when it could not be asked. */
  watch(sessions: readonly string[]): Promise<boolean>;
  close(): void;
}

/** A consumer of `work.glance.creative`. With no link (an old shell), it is always down and asks nothing. */
export function workGlanceSource(link: Pick<MiniLink, "consume"> | null | undefined, o: { timeoutMs?: number } = {}): WorkGlanceSource {
  const timeoutMs = o.timeoutMs ?? WORK_GLANCE_TIMEOUT_MS;
  let c: LinkConsumer | null = null;
  try { c = link ? link.consume(WORK_GLANCE_LINK, { range: WORK_GLANCE_RANGE }) : null; } catch { c = null; }
  const statusFns = new Set<(up: boolean) => void>();
  const glanceFns = new Set<(list: WorkGlance[]) => void>();
  let up = c?.status.state === "up";
  let known: Promise<void> = Promise.resolve();
  const offs: (() => void)[] = [];
  if (c) {
    const consumer = c;
    known = new Promise<void>((resolve) => {
      // A link already up answers at once; one still coming up gets until the timeout to say how it stands.
      const timer = up ? null : setTimeout(resolve, timeoutMs);
      if (up) resolve();
      offs.push(consumer.on("status", (s: LinkStatus) => {
        if (timer) clearTimeout(timer);
        resolve();
        const now = s.state === "up";
        if (now !== up) { up = now; for (const fn of statusFns) fn(up); }
      }));
    });
    offs.push(consumer.on("state", (data: unknown) => {
      const list = parseGlanceState(data);
      if (list) for (const fn of glanceFns) fn(list);
    }));
  }
  return {
    get up() { return up; },
    onStatus(fn) { statusFns.add(fn); return () => statusFns.delete(fn); },
    onGlances(fn) { glanceFns.add(fn); return () => glanceFns.delete(fn); },
    async ask(session) {
      if (!c || !glanceSession(session)) return null;
      try {
        await known;
        if (c.status.state !== "up") return null;
        const g = parseWorkGlance(await c.call(WORK_GLANCE_CALL, { session }, timeoutMs));
        return g && g.session === session ? g : null;
      } catch {
        return null;
      }
    },
    async watch(sessions) {
      const list = [...new Set(sessions)].filter((s) => !!glanceSession(s)).slice(0, WORK_GLANCE_LIMITS.sessions);
      if (!c || !list.length) return false;
      try {
        await known;
        if (c.status.state !== "up") return false;
        const r = rec(await c.call(WORK_GLANCE_WATCH, { sessions: list }, timeoutMs));
        return r?.ok === true;
      } catch {
        return false;
      }
    },
    close() {
      for (const off of offs.splice(0)) off();
      statusFns.clear(); glanceFns.clear();
      try { c?.close(); } catch { /* the bridge is gone */ }
      c = null;
      up = false;
    },
  };
}
