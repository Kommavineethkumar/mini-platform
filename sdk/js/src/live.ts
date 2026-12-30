// Live sessions: the layer that turns a collab room into a place people are in together, right now.
//
// A room already carries shared entries, a shared arrangement and presence (collab.ts). A live session adds, without
// owning a single entry, so that an app can put one on a room it already has:
//   - the session itself (title, kind, host, start, end, a countdown, a spotlight): one arrangement key, LIVE_KEY;
//   - what each person signals for a moment (a raised hand, a reaction, what they are looking at): one key inside
//     presence `live`, which is never stored;
//   - who is here, worked out from presence, with the host and the raised hands in order.
// What the session is *about* (ideas, a document, a canvas) stays the app's own entries.
//
// "Only the host ends it" is a courtesy this layer keeps, not a guarantee: a room has no per-person permission, so any
// member who may arrange the room could write the key. Nothing secret or irreversible should hang on who the host is.
//
// Times are each writer's own clock. Reactions are therefore timed from when they *arrive*, and a countdown can differ
// between two machines by as much as their clocks do.
import { type CollabPeer, capabilitiesFor } from "@mini/types";
import { isRecord } from "./protocol";

/** The arrangement key holding a room's `LiveState`, and the key inside presence `live` holding a `LiveSignal`. */
export const LIVE_KEY = "mini.live";

export const LIVE_REACTIONS = ["agree", "applause", "love", "laugh", "unsure"] as const;
export type LiveReaction = (typeof LIVE_REACTIONS)[number];

export const LIVE_LIMITS = {
  title: 120, kind: 32, label: 60, id: 256,
  /** The longest countdown. */
  timerMinutes: 180,
  /** How long a reaction stays on screen after it arrives. */
  reactionMs: 4_000,
} as const;

export interface LivePersonRef { id: string; name: string }
export interface LiveTimer { label: string; startedAt: number; endsAt: number }

export interface LiveState {
  v: 1;
  title: string;
  /** The app's own word for what sort of session this is ("brainstorm", "review"): lower case, digits and dashes. */
  kind: string;
  host: LivePersonRef;
  startedAt: number;
  /** null while the session is running. An ended session is kept so that the room can show how it went. */
  endedAt: number | null;
  timer: LiveTimer | null;
  /** The id of whatever the host has asked everyone to look at. What the id names is the app's business. */
  spotlight: string | null;
}

/** What one window says about its person for now. Carried by presence; gone when they leave. */
export interface LiveSignal {
  /** When the hand went up. */
  hand?: number;
  reaction?: { kind: LiveReaction; at: number };
  /** The id of what this person is looking at. */
  focus?: string;
}

export type LivePhase = "idle" | "live" | "ended";

export interface LivePerson extends LivePersonRef {
  /** The kit presence palette index of a peer; null for me. */
  hue: number | null;
  me: boolean;
  host: boolean;
  /** When the hand went up, or null. */
  hand: number | null;
  /** The reaction on screen for this person at the moment, or null. */
  reaction: LiveReaction | null;
  focus: string | null;
  /** Somebody else whose role only lets them look: they cannot run a session, so they are not made its host. */
  onlyLooks?: true;
}

/** One reaction on screen. `key` is new for every reaction, so a view can animate each one once. */
export interface LiveBurst { key: string; kind: LiveReaction; id: string; name: string; hue: number | null; me: boolean }

export interface LiveSnapshot {
  state: LiveState | null;
  phase: LivePhase;
  /** Everyone here, once each: the host, then raised hands (earliest first), then the rest by name. */
  people: LivePerson[];
  /** The raised hands, earliest first. */
  hands: LivePerson[];
  bursts: LiveBurst[];
  me: LivePersonRef & { hand: boolean; host: boolean };
  /** The host is in the room. Always false outside a running session. */
  hostHere: boolean;
  /** I may start a session: the room lets me arrange it and none is running. */
  canStart: boolean;
  /** I may end it, hand it over, set the countdown and the spotlight: I am the host. */
  canControl: boolean;
  /** The host has left a running session, or may only look by now, and I may become the host. */
  canTakeOver: boolean;
}

export type LiveRefusal = "read_only" | "invalid" | "not_live" | "already_live" | "not_host" | "host_here" | "not_here" | "only_looks" | "failed";
export type LiveResult = { ok: true } | { ok: false; reason: LiveRefusal; error?: unknown };

/**
 * The part of a room a live session uses. A `CollabRoom<T, A>` satisfies it whatever its `T` and `A`: the session
 * keeps to its own arrangement key, which the app's own code should skip when it reads the arrangement.
 */
export interface LiveRoom {
  readonly scope: { self?: LivePersonRef };
  readonly capabilities: { canArrange: boolean };
  arrangement(): Record<string, unknown>;
  arrange(patch: Record<string, unknown>): Promise<void>;
  presence(): CollabPeer[];
  setPresence(p: { live?: Record<string, unknown> | null }): void;
  subscribe(type: "arrange" | "presence" | "access", cb: () => void): () => void;
}

export interface LiveSession {
  /** The same object until something changes, so it can be compared by identity. */
  snapshot(): LiveSnapshot;
  subscribe(cb: () => void): () => void;

  /** Start a session with me as host. Refused while someone else's is running; mine is retitled instead. */
  start(input: { title: string; kind: string }): Promise<LiveResult>;
  end(): Promise<LiveResult>;
  /** Become the host of a running session whose host has left, or may only look by now. */
  takeOver(): Promise<LiveResult>;
  /** Make someone who is here the host. Refused for a person who can only look: nobody could end the session then. */
  passHost(id: string): Promise<LiveResult>;
  setTimer(minutes: number, label?: string): Promise<LiveResult>;
  clearTimer(): Promise<LiveResult>;
  spotlight(id: string | null): Promise<LiveResult>;

  /** Signals are mine alone and need no permission. Outside a running session they do nothing and return false. */
  raiseHand(up: boolean): boolean;
  react(kind: LiveReaction): boolean;
  lookAt(id: string | null): boolean;

  /**
   * An app that shares its own presence `live` state on this room (an in-flight drag) sets it through here, since
   * `setPresence({ live })` replaces the whole of `live` and would wipe the session's signal.
   */
  setLive(extra: Record<string, unknown> | null): void;
  /** Stop listening and withdraw my signal. The room itself stays open: it belongs to the app. */
  close(): void;
}

// ---------------------------------------------------------------- reading what others wrote

const KIND = /^[a-z][a-z0-9-]*$/;
const text = (x: unknown, max: number): x is string => typeof x === "string" && x.length <= max;
const named = (x: unknown, max: number): x is string => text(x, max) && x.trim() !== "";
const time = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;

function personRef(x: unknown): LivePersonRef | null {
  return isRecord(x) && named(x.id, LIVE_LIMITS.id) && text(x.name, LIVE_LIMITS.title) ? { id: x.id, name: x.name } : null;
}

function timerOf(x: unknown): LiveTimer | null {
  if (!isRecord(x) || !text(x.label, LIVE_LIMITS.label) || !time(x.startedAt) || !time(x.endsAt) || x.endsAt <= x.startedAt) return null;
  return { label: x.label, startedAt: x.startedAt, endsAt: x.endsAt };
}

/**
 * A session as another client stored it, or null when it is not one. The app's `validate` does not see arrangement
 * values, so everything is checked here. A countdown or spotlight that makes no sense is dropped rather than taking
 * the whole session down with it.
 */
export function parseLiveState(x: unknown): LiveState | null {
  if (!isRecord(x) || x.v !== 1) return null;
  const host = personRef(x.host);
  if (!host || !named(x.title, LIVE_LIMITS.title) || !text(x.kind, LIVE_LIMITS.kind) || !KIND.test(x.kind) || !time(x.startedAt)) return null;
  if (x.endedAt !== null && !(time(x.endedAt) && x.endedAt >= x.startedAt)) return null;
  return {
    v: 1, title: x.title, kind: x.kind, host, startedAt: x.startedAt, endedAt: x.endedAt,
    timer: timerOf(x.timer),
    spotlight: named(x.spotlight, LIVE_LIMITS.id) ? x.spotlight : null,
  };
}

/** A peer's signal. Anything unreadable in it is left out. */
export function parseLiveSignal(x: unknown): LiveSignal {
  const out: LiveSignal = {};
  if (!isRecord(x)) return out;
  if (time(x.hand)) out.hand = x.hand;
  if (named(x.focus, LIVE_LIMITS.id)) out.focus = x.focus;
  const r = x.reaction;
  if (isRecord(r) && time(r.at) && (LIVE_REACTIONS as readonly unknown[]).includes(r.kind)) out.reaction = { kind: r.kind as LiveReaction, at: r.at };
  return out;
}

export function livePhase(state: LiveState | null): LivePhase {
  return !state ? "idle" : state.endedAt === null ? "live" : "ended";
}

/** Milliseconds left on the countdown: 0 once it has run out, null when there is none or the session is not running. */
export function liveTimerLeft(state: LiveState | null, now: number): number | null {
  if (!state || state.endedAt !== null || !state.timer) return null;
  return Math.max(0, state.timer.endsAt - now);
}

/** How long the session has run, or ran. */
export function liveElapsed(state: LiveState | null, now: number): number {
  return state ? Math.max(0, (state.endedAt ?? now) - state.startedAt) : 0;
}

/**
 * Everyone here, once each. A person with several windows open is one person: their hand is up if it is up in any of
 * them (from the earliest), and my other windows are me.
 */
export function livePeople(input: {
  self: LivePersonRef;
  mine: LiveSignal;
  peers: readonly CollabPeer[];
  state: LiveState | null;
  /** The reaction on screen per person id. */
  reactions?: ReadonlyMap<string, LiveReaction>;
}): LivePerson[] {
  const { self, mine, peers, state } = input;
  const hostId = livePhase(state) === "live" ? state!.host.id : null;
  const byId = new Map<string, LivePerson>();
  const add = (ref: LivePersonRef, hue: number | null, me: boolean, signal: LiveSignal, onlyLooks = false) => {
    const had = byId.get(ref.id);
    if (!had) {
      byId.set(ref.id, { id: ref.id, name: ref.name, hue, me, host: ref.id === hostId, hand: signal.hand ?? null, reaction: input.reactions?.get(ref.id) ?? null, focus: signal.focus ?? null, ...(onlyLooks ? { onlyLooks: true as const } : {}) });
      return;
    }
    if (signal.hand !== undefined) had.hand = had.hand === null ? signal.hand : Math.min(had.hand, signal.hand);
    had.focus ??= signal.focus ?? null;
  };
  add(self, null, true, mine);
  for (const p of peers) add({ id: p.id, name: p.name }, p.hue, false, parseLiveSignal(p.live?.[LIVE_KEY]), !capabilitiesFor(p.role, "project").canArrange);
  const rank = (p: LivePerson) => (p.host ? 0 : p.hand !== null ? 1 : 2);
  return [...byId.values()].sort((a, b) =>
    rank(a) - rank(b) || (a.hand ?? 0) - (b.hand ?? 0) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// ---------------------------------------------------------------- a session on a room

/** Who I am in a personal room, where there is nobody else and so no name to show them. */
const SOLO: LivePersonRef = { id: "local", name: "" };
/** The key my own reaction is kept under; presence session ids are never empty. */
const MINE = "";
const OK: LiveResult = { ok: true };
const no = (reason: LiveRefusal, error?: unknown): LiveResult => (error === undefined ? { ok: false, reason } : { ok: false, reason, error });

interface Shown { kind: LiveReaction; at: number; id: string; name: string; hue: number | null; me: boolean; since: number }

export function liveSession(room: LiveRoom): LiveSession {
  const subs = new Set<() => void>();
  /** Reactions on screen, by the presence session that sent them. */
  const shown = new Map<string, Shown>();
  /** The last reaction seen from each presence session, so that one reaction is shown once however often it is heard. */
  const heard = new Map<string, number>();
  let signal: LiveSignal = {};
  let extra: Record<string, unknown> = {};
  let sweep: ReturnType<typeof setTimeout> | null = null;
  let cached: LiveSnapshot | null = null;
  let closed = false;

  const self = (): LivePersonRef => room.scope.self ?? SOLO;
  const state = (): LiveState | null => parseLiveState(room.arrangement()[LIVE_KEY]);
  const running = (): LiveState | null => { const s = state(); return s && s.endedAt === null ? s : null; };

  const emit = () => { cached = null; for (const cb of [...subs]) cb(); };

  const publish = () => {
    const live: Record<string, unknown> = { ...extra };
    if (Object.keys(signal).length) live[LIVE_KEY] = signal;
    room.setPresence({ live: Object.keys(live).length ? live : null });
  };

  /** Take down what has been up long enough, and come back for the next. */
  const tidy = () => {
    if (sweep) { clearTimeout(sweep); sweep = null; }
    const now = Date.now();
    let next = Infinity;
    let dropped = false;
    for (const [key, s] of shown) {
      const until = s.since + LIVE_LIMITS.reactionMs;
      if (until <= now) {
        shown.delete(key);
        dropped = true;
        // My own reaction also leaves presence, or a person joining later would be shown it as new.
        if (key === MINE && signal.reaction?.at === s.at) { const { reaction: _gone, ...rest } = signal; signal = rest; publish(); }
      } else next = Math.min(next, until);
    }
    if (next !== Infinity && !closed) sweep = setTimeout(() => { sweep = null; tidy(); }, next - now);
    if (dropped) emit();
  };

  const hear = () => {
    const now = Date.now();
    const here = new Set<string>();
    for (const p of room.presence()) {
      here.add(p.session);
      const r = parseLiveSignal(p.live?.[LIVE_KEY]).reaction;
      if (!r || heard.get(p.session) === r.at) continue;
      heard.set(p.session, r.at);
      shown.set(p.session, { kind: r.kind, at: r.at, id: p.id, name: p.name, hue: p.hue, me: p.id === self().id, since: now });
    }
    for (const key of [...heard.keys()]) if (!here.has(key)) heard.delete(key);
  };

  /** A session that stopped running takes my hand and my gaze with it. */
  const settle = () => {
    if (running() || !Object.keys(signal).length) return;
    signal = {};
    shown.delete(MINE);
    publish();
  };

  const offs = [
    room.subscribe("arrange", () => { settle(); emit(); }),
    room.subscribe("presence", () => { hear(); tidy(); emit(); }),
    room.subscribe("access", () => emit()),
  ];
  hear();
  tidy();

  const write = async (next: LiveState): Promise<LiveResult> => {
    try { await room.arrange({ [LIVE_KEY]: next }); return OK; } catch (error) { return no("failed", error); }
  };

  /** The running session, if I am the one who may change it. */
  const mine = (): LiveState | LiveResult => {
    if (!room.capabilities.canArrange) return no("read_only");
    const s = running();
    if (!s) return no("not_live");
    return s.host.id === self().id ? s : no("not_host");
  };
  const isState = (x: LiveState | LiveResult): x is LiveState => "v" in x;

  const snapshot = (): LiveSnapshot => {
    if (cached) return cached;
    const st = state();
    const me = self();
    const live = st !== null && st.endedAt === null;
    const reactions = new Map<string, LiveReaction>();
    const bursts: LiveBurst[] = [];
    for (const [key, s] of shown) {
      reactions.set(s.id, s.kind);
      bursts.push({ key: `${key}:${s.at}`, kind: s.kind, id: s.id, name: s.name, hue: s.hue, me: s.me });
    }
    const people = livePeople({ self: me, mine: signal, peers: room.presence(), state: st, reactions });
    const host = live && st.host.id === me.id;
    const hostHere = live && people.some((p) => p.host);
    const canArrange = room.capabilities.canArrange;
    cached = {
      state: st, phase: livePhase(st), people,
      hands: people.filter((p) => p.hand !== null).sort((a, b) => a.hand! - b.hand!),
      bursts,
      me: { ...me, hand: signal.hand !== undefined, host },
      hostHere,
      canStart: canArrange && !live,
      canControl: canArrange && host,
      canTakeOver: canArrange && live && !people.some((p) => p.host && !p.onlyLooks),
    };
    return cached;
  };

  return {
    snapshot,
    subscribe(cb) { subs.add(cb); return () => { subs.delete(cb); }; },

    async start(input) {
      if (!room.capabilities.canArrange) return no("read_only");
      const title = typeof input?.title === "string" ? input.title.trim() : "";
      const kind = input?.kind;
      if (!named(title, LIVE_LIMITS.title) || !text(kind, LIVE_LIMITS.kind) || !KIND.test(kind)) return no("invalid");
      const now = running();
      if (now && now.host.id !== self().id) return no("already_live");
      return write(now ? { ...now, title, kind } : { v: 1, title, kind, host: self(), startedAt: Date.now(), endedAt: null, timer: null, spotlight: null });
    },

    async end() {
      const s = mine();
      if (!isState(s)) return s;
      return write({ ...s, endedAt: Math.max(Date.now(), s.startedAt), timer: null, spotlight: null });
    },

    async takeOver() {
      if (!room.capabilities.canArrange) return no("read_only");
      const s = running();
      if (!s) return no("not_live");
      if (!snapshot().canTakeOver) return no("host_here");
      return write({ ...s, host: self() });
    },

    async passHost(id) {
      const s = mine();
      if (!isState(s)) return s;
      const to = snapshot().people.find((p) => p.id === id);
      if (!to) return no("not_here");
      if (to.onlyLooks) return no("only_looks");
      return write({ ...s, host: { id: to.id, name: to.name } });
    },

    async setTimer(minutes, label = "") {
      const s = mine();
      if (!isState(s)) return s;
      if (!(typeof minutes === "number" && minutes > 0 && minutes <= LIVE_LIMITS.timerMinutes) || !text(label, LIVE_LIMITS.label)) return no("invalid");
      const startedAt = Date.now();
      return write({ ...s, timer: { label: label.trim(), startedAt, endsAt: startedAt + Math.round(minutes * 60_000) } });
    },

    async clearTimer() {
      const s = mine();
      return isState(s) ? write({ ...s, timer: null }) : s;
    },

    async spotlight(id) {
      const s = mine();
      if (!isState(s)) return s;
      if (id !== null && !named(id, LIVE_LIMITS.id)) return no("invalid");
      return write({ ...s, spotlight: id });
    },

    raiseHand(up) {
      if (closed || !running()) return false;
      if (up === (signal.hand !== undefined)) return true;
      if (up) signal = { ...signal, hand: Date.now() };
      else { const { hand: _down, ...rest } = signal; signal = rest; }
      publish();
      emit();
      return true;
    },

    react(kind) {
      if (closed || !running() || !LIVE_REACTIONS.includes(kind)) return false;
      const me = self();
      const at = Date.now();
      signal = { ...signal, reaction: { kind, at } };
      shown.set(MINE, { kind, at, id: me.id, name: me.name, hue: null, me: true, since: at });
      publish();
      tidy();
      emit();
      return true;
    },

    lookAt(id) {
      if (closed || !running()) return false;
      if ((signal.focus ?? null) === id) return true;
      if (id !== null && !named(id, LIVE_LIMITS.id)) return false;
      if (id === null) { const { focus: _away, ...rest } = signal; signal = rest; }
      else signal = { ...signal, focus: id };
      publish();
      emit();
      return true;
    },

    setLive(next) {
      if (closed) return;
      extra = { ...(next ?? {}) };
      delete extra[LIVE_KEY];
      publish();
    },

    close() {
      if (closed) return;
      closed = true;
      for (const off of offs) off();
      if (sweep) { clearTimeout(sweep); sweep = null; }
      signal = {};
      shown.clear();
      publish();
      subs.clear();
    },
  };
}
