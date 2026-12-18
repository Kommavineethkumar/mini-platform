// `work.together` v1.1 (docs/design/creative-build-together.md, "Build an app together"): a Creative session builds one app
// together, and the Builder of the one person who runs it (the bench) does the building. A frame link (docs/INTEGRATION.md),
// relayed by the shell on that person's own device: Builder serves `work.together.builder`, Creative only asks.
//
// Calls, all from the session's Creative on the bench person's device, each only after that person's own press:
//   - `build` with exactly `{ turn, ask, session, by, fresh }`: build `ask` (the words the group chose, at most 1200 characters)
//     now, in a new app (`fresh`) or the app the session is building. `turn` names this build (a random word the session made),
//     `session` is the session's title and `by` the first name of the person who steered it, both words only, for Builder's
//     thread ("From Spring launch · Ana"). The answer is `{ ok: true }`, or `{ ok: false, reason }` with `busy` (Builder is
//     already building), `off` (its lab is off) or `refused` (the args were not right).
//   - `stop` with exactly `{ turn }`: stop that build if it is still running. `{ ok }`.
//   - `credit` (1.1, feature "credit") with exactly `{ turn, names }`, after that person pressed Finish: the first names of
//     everyone who made the app together (at most 24, each at most 60 characters, words only), so the app Builder built for the
//     session remembers them ("Made together by Ana, Kenji and Jun"). `turn` is the session's last built turn. The answer is
//     `{ ok: true }` or `{ ok: false, reason }` like `build`'s. A consumer checks the provider's features before it calls: a 1.0
//     Builder has no "credit", and simply gets none.
//
// What Builder publishes as the link's state, for the session to show everyone, is only about the turns the session sent:
//   { v: 1, phase, turn?, app?, steps?, step?, doing?, screen?, at }
// `phase` "idle" (no session turn has run, or Builder moved to another app: then nothing else is sent), "writing", "checking",
// "done", "stopped" or "failed"; `app` the app's name; `steps` two to five planned step names and `step` the one in progress
// (-1 before the first); `doing` one short line of what Builder is changing now ("Changing the heading “Habits”"); `screen` the
// app's parts in page order, words only (work.feedback's `WorkScreen`). Never the person's other apps, files, code, a key or a
// path. The parsers are the boundary (INTEGRATION rule 4): they never throw and drop what cannot be trusted.
//
//   // the provider (Builder), only while its lab is on
//   const served = serveWorkTogether(mini.link, { build: (b) => runIt(b), stop: (turn) => stopIt(turn) });
//   served.publish({ phase: "writing", turn, app: "Offsite planner", steps, step: 0, at: Date.now() });
//
//   // the consumer (Creative), only on the bench person's device while the session is on screen
//   const builder = workTogetherSource(mini.link);
//   builder.onState((s) => mirror(s));      // TogetherState | null
//   const r = await builder.build({ turn, ask, session: "Spring launch", by: "Ana", fresh: true });
import type { LinkConsumer, LinkProvider, LinkStatus, MiniLink } from "./link";
import { LINK_LIMITS } from "./link";
import { readWorkScreen, type WorkScreen, WORK_SCREEN_LIMITS } from "./workFeedback";

export const WORK_TOGETHER_VERSION = "1.1.0";
export const WORK_TOGETHER_RANGE = "^1.0.0";
export const WORK_TOGETHER_LINK = "work.together.builder";
export const WORK_TOGETHER_BUILD = "build";
export const WORK_TOGETHER_STOP = "stop";
/** 1.1: the names of everyone who made the app together, kept with the app. */
export const WORK_TOGETHER_CREDIT = "credit";
/** How long one call may take (the shell's own limit is 2.5 s). */
export const WORK_TOGETHER_TIMEOUT_MS = 2500;
export const WORK_TOGETHER_LIMITS = { ask: 1200, session: 120, by: 60, app: 60, steps: 5, step: 48, doing: 80, names: 24, name: 60, stateChars: LINK_LIMITS.stateChars } as const;

export const TOGETHER_PHASES = ["idle", "writing", "checking", "done", "stopped", "failed"] as const;
export type TogetherPhase = (typeof TOGETHER_PHASES)[number];
/** The turns a session sent are still going (the session shows the stage moving). */
export const togetherBusy = (p: TogetherPhase): boolean => p === "writing" || p === "checking";

export interface TogetherBuild { turn: string; ask: string; session: string; by: string; fresh: boolean }
/** 1.1: who made the app together, in the order the session credits them. */
export interface TogetherCredit { turn: string; names: string[] }
export type TogetherAnswer = { ok: true } | { ok: false; reason: "busy" | "off" | "refused" | "unavailable" };
export interface TogetherState {
  v: 1;
  phase: TogetherPhase;
  turn?: string;
  app?: string;
  steps?: string[];
  step?: number;
  doing?: string;
  screen?: WorkScreen;
  at: number;
}

const TURN = /^[A-Za-z0-9]{8,24}$/;
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const jsonLen = (v: unknown) => { try { return JSON.stringify(v)?.length ?? Infinity; } catch { return Infinity; } };
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
/** A random turn word (16 letters and digits). */
export function togetherTurn(rand: () => number = Math.random): string {
  const abc = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 16; i++) s += abc[Math.floor(rand() * abc.length) % abc.length];
  return s;
}
export const isTogetherTurn = (v: unknown): v is string => typeof v === "string" && TURN.test(v);
/** An ask's words: line breaks kept (at most one blank line in a row), other control characters folded, cut to 1200. */
export const togetherAskWords = (s: string): string =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  cut(s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029]/g, " ").split("\n").map((l) => l.replace(/\s+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim(), WORK_TOGETHER_LIMITS.ask);

/** `build`'s args, as Builder reads them: exactly the five keys, each of its kind and size. Null otherwise. */
export function parseTogetherBuild(v: unknown): TogetherBuild | null {
  const o = rec(v);
  if (!o || Object.keys(o).length !== 5 || jsonLen(o) > LINK_LIMITS.callArgsChars) return null;
  if (!isTogetherTurn(o.turn) || typeof o.ask !== "string" || typeof o.session !== "string" || typeof o.by !== "string" || typeof o.fresh !== "boolean") return null;
  if (o.ask.length > WORK_TOGETHER_LIMITS.ask || o.session.length > WORK_TOGETHER_LIMITS.session || o.by.length > WORK_TOGETHER_LIMITS.by) return null;
  const ask = togetherAskWords(o.ask);
  const session = line(o.session);
  const by = line(o.by);
  if (!ask) return null;
  return { turn: o.turn, ask, session, by, fresh: o.fresh };
}

/**
 * `credit`'s args, as Builder reads them: exactly `{ turn, names }`, one to 24 names, each a string of at most 60 characters
 * that is still words once folded to one line, and no name twice. Null otherwise: nothing is cut or dropped quietly, so what
 * Builder keeps is exactly what the session sent.
 */
export function parseTogetherCredit(v: unknown): TogetherCredit | null {
  const o = rec(v);
  if (!o || Object.keys(o).length !== 2 || jsonLen(o) > LINK_LIMITS.callArgsChars) return null;
  if (!isTogetherTurn(o.turn) || !Array.isArray(o.names) || o.names.length < 1 || o.names.length > WORK_TOGETHER_LIMITS.names) return null;
  const names: string[] = [];
  for (const n of o.names) {
    if (typeof n !== "string" || n.length > WORK_TOGETHER_LIMITS.name) return null;
    const w = line(n);
    if (!w || names.includes(w)) return null;
    names.push(w);
  }
  return { turn: o.turn, names };
}

/**
 * Names in a sentence, as both apps say them: "Ana", "Ana and Kenji", "Ana, Kenji and Jun", and past `shown` names, "Ana, Kenji,
 * Jun, Mia, Leo and 2 more". The whole list belongs in a title or label beside it.
 */
export function togetherNamesText(names: readonly string[], shown = 5): string {
  const list = names.map((n) => line(n)).filter(Boolean);
  if (list.length <= 1) return list[0] ?? "";
  const max = Math.max(1, Math.floor(shown));
  if (list.length > max) return `${list.slice(0, max).join(", ")} and ${list.length - max} more`;
  return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

/** "Made together by Ana, Kenji and Jun". */
export const madeTogetherText = (names: readonly string[], shown = 5): string => `Made together by ${togetherNamesText(names, shown)}`;

/** `stop`'s args: exactly `{ turn }`. */
export function parseTogetherStop(v: unknown): string | null {
  const o = rec(v);
  return o && Object.keys(o).length === 1 && isTogetherTurn(o.turn) ? o.turn : null;
}

/** A call's answer, as Creative reads it. Anything else reads as `refused`. */
export function parseTogetherAnswer(v: unknown): TogetherAnswer {
  const o = rec(v);
  if (o?.ok === true) return { ok: true };
  const reason = o?.reason;
  return { ok: false, reason: reason === "busy" || reason === "off" || reason === "unavailable" ? reason : "refused" };
}

/**
 * The state within the limits, as Builder builds it: words on one line and cut, at most five steps, `step` within them, the
 * screen through work.feedback's reader, and, while it is over the link's size, the screen's last parts left out. An idle state
 * carries nothing but `at`.
 */
export function fitTogetherState(s: Omit<TogetherState, "v">): TogetherState {
  const at = Math.max(0, Math.round(Number.isFinite(s.at) ? s.at : 0));
  if (!(TOGETHER_PHASES as readonly string[]).includes(s.phase) || s.phase === "idle" || !isTogetherTurn(s.turn)) return { v: 1, phase: "idle", at };
  const out: TogetherState = { v: 1, phase: s.phase, turn: s.turn, at };
  const app = s.app ? cut(line(s.app), WORK_TOGETHER_LIMITS.app) : "";
  if (app) out.app = app;
  const steps = (s.steps ?? []).map((x) => cut(line(String(x)), WORK_TOGETHER_LIMITS.step)).filter(Boolean).slice(0, WORK_TOGETHER_LIMITS.steps);
  if (steps.length) {
    out.steps = steps;
    out.step = Number.isInteger(s.step) ? Math.max(-1, Math.min(steps.length - 1, s.step as number)) : -1;
  }
  const doing = s.doing ? cut(line(s.doing), WORK_TOGETHER_LIMITS.doing) : "";
  if (doing) out.doing = doing;
  const screen = s.screen ? readWorkScreen(s.screen) : null;
  if (screen?.length) out.screen = screen;
  while (jsonLen(out) > WORK_TOGETHER_LIMITS.stateChars && out.screen?.length) out.screen = out.screen.slice(0, -1);
  if (out.screen && !out.screen.length) delete out.screen;
  return out;
}

/** The state, as Creative reads it. Never throws; anything it cannot trust is null. */
export function parseTogetherState(v: unknown): TogetherState | null {
  try {
    const o = rec(v);
    if (o?.v !== 1 || jsonLen(o) > WORK_TOGETHER_LIMITS.stateChars) return null;
    if (typeof o.phase !== "string" || !(TOGETHER_PHASES as readonly string[]).includes(o.phase)) return null;
    if (typeof o.at !== "number" || !Number.isFinite(o.at) || o.at < 0) return null;
    if (o.phase === "idle") return { v: 1, phase: "idle", at: Math.round(o.at) };
    if (!isTogetherTurn(o.turn)) return null;
    if (o.app !== undefined && typeof o.app !== "string") return null;
    if (o.doing !== undefined && typeof o.doing !== "string") return null;
    if (o.steps !== undefined && (!Array.isArray(o.steps) || o.steps.length > WORK_TOGETHER_LIMITS.steps || o.steps.some((x) => typeof x !== "string"))) return null;
    if (o.step !== undefined && (typeof o.step !== "number" || !Number.isInteger(o.step))) return null;
    if (o.screen !== undefined && (!Array.isArray(o.screen) || o.screen.length > WORK_SCREEN_LIMITS.parts)) return null;
    return fitTogetherState({
      phase: o.phase as TogetherPhase, turn: o.turn, app: o.app as string | undefined, steps: o.steps as string[] | undefined,
      step: o.step as number | undefined, doing: o.doing as string | undefined, screen: o.screen as WorkScreen | undefined, at: o.at,
    });
  } catch {
    return null;
  }
}

export interface ServeTogether {
  /** Build what the session chose. Return `{ ok: true }` once the build has started, or why not. */
  build(b: TogetherBuild): TogetherAnswer | Promise<TogetherAnswer>;
  /** Stop that turn's build, if it is the one running. */
  stop(turn: string): boolean | Promise<boolean>;
  /** 1.1: keep who made the app together with the session's app. Leave it out to serve 1.0's features only. */
  credit?(c: TogetherCredit): TogetherAnswer | Promise<TogetherAnswer>;
}
export interface TogetherProvider {
  /** Send what the session should see (fitted to the limits). Calls within one frame are merged into the last. */
  publish(s: Omit<TogetherState, "v">): void;
  close(): void;
}

/** Serve `work.together.builder`. Close the returned provider when the lab goes off. */
export function serveWorkTogether(link: Pick<MiniLink, "provide">, serve: ServeTogether): TogetherProvider {
  let last: TogetherState = { v: 1, phase: "idle", at: 0 };
  const p: LinkProvider = link.provide(WORK_TOGETHER_LINK, {
    version: WORK_TOGETHER_VERSION,
    features: serve.credit ? [WORK_TOGETHER_BUILD, WORK_TOGETHER_STOP, WORK_TOGETHER_CREDIT] : [WORK_TOGETHER_BUILD, WORK_TOGETHER_STOP],
    onOpen: () => { queueMicrotask(() => { try { p.publish(last); } catch { /* gone */ } }); },
    onCall: async (name, args) => {
      try {
        if (name === WORK_TOGETHER_BUILD) {
          const b = parseTogetherBuild(args);
          if (!b) return { ok: false, reason: "refused" };
          return parseTogetherAnswer(await serve.build(b));
        }
        if (name === WORK_TOGETHER_STOP) {
          const turn = parseTogetherStop(args);
          return { ok: turn ? (await serve.stop(turn)) === true : false };
        }
        if (name === WORK_TOGETHER_CREDIT && serve.credit) {
          const c = parseTogetherCredit(args);
          if (!c) return { ok: false, reason: "refused" };
          return parseTogetherAnswer(await serve.credit(c));
        }
      } catch {
        return { ok: false, reason: "refused" };
      }
      return null;
    },
  });
  return {
    publish(s) {
      last = fitTogetherState(s);
      try { p.publish(last); } catch { /* the bridge is gone */ }
    },
    close() { try { p.close(); } catch { /* gone */ } },
  };
}

export interface WorkTogetherSource {
  /** Whether Builder is there to build (its lab on, open on this device). */
  readonly up: boolean;
  /** Whether the Builder that is there offers a feature (1.1's "credit"); false while the link is down. */
  has(feature: string): boolean;
  onStatus(fn: (up: boolean) => void): () => void;
  /** What Builder publishes about the session's turns, or null when it cannot be trusted or the link went down. */
  onState(fn: (s: TogetherState | null) => void): () => void;
  build(b: TogetherBuild): Promise<TogetherAnswer>;
  stop(turn: string): Promise<boolean>;
  /** 1.1: send who made the app. `unavailable` when Builder is not there or does not offer "credit" (a 1.0 Builder). */
  credit(c: TogetherCredit): Promise<TogetherAnswer>;
  close(): void;
}

/** The consumer side, for Creative. `link` is null on a host without links: Builder is never there. */
export function workTogetherSource(link: Pick<MiniLink, "consume"> | null | undefined, o: { timeoutMs?: number } = {}): WorkTogetherSource {
  const timeoutMs = o.timeoutMs ?? WORK_TOGETHER_TIMEOUT_MS;
  const statusFns = new Set<(up: boolean) => void>();
  const stateFns = new Set<(s: TogetherState | null) => void>();
  let c: LinkConsumer | null = null;
  let up = false;
  const offs: (() => void)[] = [];
  if (link) {
    try {
      c = link.consume(WORK_TOGETHER_LINK, { range: WORK_TOGETHER_RANGE, features: [WORK_TOGETHER_BUILD] });
      up = c.status.state === "up";
      offs.push(c.on("status", (s: LinkStatus) => {
        const now = s.state === "up";
        if (now === up) return;
        up = now;
        for (const f of statusFns) f(up);
        if (!up) for (const f of stateFns) f(null);
      }));
      offs.push(c.on("state", (d: unknown) => { const s = parseTogetherState(d); for (const f of stateFns) f(s); }));
    } catch {
      c = null;
    }
  }
  const has = (feature: string): boolean => {
    if (!c || !up) return false;
    try { return c.status.peer?.features.includes(feature) === true; } catch { return false; }
  };
  const call = async (name: string, args: unknown): Promise<unknown> => {
    if (!c || !up) throw new Error("unavailable");
    return c.call(name, args, timeoutMs);
  };
  return {
    get up() { return up; },
    has,
    onStatus(fn) { statusFns.add(fn); return () => statusFns.delete(fn); },
    onState(fn) { stateFns.add(fn); return () => stateFns.delete(fn); },
    async build(b) {
      const args = { turn: b.turn, ask: togetherAskWords(b.ask), session: cut(line(b.session), WORK_TOGETHER_LIMITS.session), by: cut(line(b.by), WORK_TOGETHER_LIMITS.by), fresh: b.fresh === true };
      if (!parseTogetherBuild(args)) return { ok: false, reason: "refused" };
      try { return parseTogetherAnswer(await call(WORK_TOGETHER_BUILD, args)); } catch { return { ok: false, reason: "unavailable" }; }
    },
    async credit(k) {
      const args = { turn: k.turn, names: [...k.names] };
      if (!parseTogetherCredit(args)) return { ok: false, reason: "refused" };
      if (!has(WORK_TOGETHER_CREDIT)) return { ok: false, reason: "unavailable" };
      try { return parseTogetherAnswer(await call(WORK_TOGETHER_CREDIT, args)); } catch { return { ok: false, reason: "unavailable" }; }
    },
    async stop(turn) {
      if (!isTogetherTurn(turn)) return false;
      try { return rec(await call(WORK_TOGETHER_STOP, { turn }))?.ok === true; } catch { return false; }
    },
    close() {
      for (const off of offs.splice(0)) off();
      statusFns.clear();
      stateFns.clear();
      try { c?.close(); } catch { /* gone */ }
      c = null;
      up = false;
    },
  };
}
