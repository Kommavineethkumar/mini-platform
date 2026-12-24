// Build an app together (Labs: Creative `labsTogether`; docs/design/creative-build-together.md). A build session makes one app
// together, live: one person's Builder builds (the bench), one person at a time chooses what is built next (the wheel), and
// everyone watches the stage. This file is the pure model: what the session keeps, read strictly like every other item, and the
// small rules the screen (BuildTogether.tsx) and the tests share.
//
// What the session keeps, each at its own id (the id is the item's kind, both ways, like the writing round's `round`):
//   - `tg:bench` who builds: the person whose Builder builds, and the app's name once Builder gave one;
//   - `tg:wheel` who steers: the person who chooses the next build, who passed it, and how many times it has turned;
//   - `tg:ask`   the ask on the stage: its turn word, the card it came from (if any), its words, whether it starts a new app,
//                who sent it and where it stands ("sent" waits for the bench's press; "building"; "declined", "stopped" and
//                "failed" stay as a quiet note until the next ask);
//   - `tg:live`  the stage, as the bench's Creative mirrors Builder's `work.together` state (the SDK's TogetherState without
//                `v`, read through the SDK's own reader), and who wrote it;
//   - `tg:log`   the built turns, at most 24: what was asked (cut to 140), who steered, the card, the part it was about, when.
//                The credits ("Made together by Ana, Kenji and Jun") are read from here;
//   - `tg:done`  the app is finished: the last built turn it was finished at, and who pressed Finish. Its own entry, not a field
//                on the log, so a press of Finish never races the bench's write of a built turn (both write a whole entry, and
//                the last one would win). It counts only while its turn is still the log's last: a later built turn reopens the
//                app by itself, and Keep building takes the entry away.
//
// Point at a part to change it: a press on a part of the stage sketch starts a card about that part in To build, the same card
// about a part Trail's sketch makes (aboutPart.ts, the card's `about`). An ask from such a card keeps the part (`about` on
// `tg:ask` and on its log turn), Builder reads it as Trail's notes say it ("On “Save”: make it bigger"), the stage pins each
// part with how many cards are about it, and rings the part a built turn was about.
//
// The wheel turns round-robin over the people here, in the order this person's screen first saw them. Everyone steers in turn,
// the bench person included: the bench already says yes to each build, and leaving them out would make the person who lends
// their Builder the only one who never chooses. Someone who left is skipped until they are back.
import { isTogetherTurn, parseTogetherState, togetherAskWords, TOGETHER_PHASES, type TogetherPhase, type TogetherState, WORK_SCREEN_KINDS, WORK_SCREEN_LIMITS, WORK_TOGETHER_LIMITS } from "@mini/sdk";
import type { Card, CardAbout, Entry, Item, LaneView, Person, ScreenWords, Vote } from "./model";

/** Creative's own Labs switch, in its manifest (default off). */
export const TOGETHER_SETTING = "labsTogether";
/** The lab is on only when the setting is exactly `true`. */
export function togetherLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[TOGETHER_SETTING] === true;
}

/** The places in a session's room that hold the build-together items; each id holds only the item of its own kind. */
export const TG = { bench: "tg:bench", wheel: "tg:wheel", ask: "tg:ask", live: "tg:live", log: "tg:log", done: "tg:done" } as const;
export type TogetherKind = (typeof TG)[keyof typeof TG];
const KINDS: readonly string[] = Object.values(TG);
export const isTogetherKind = (t: unknown): t is TogetherKind => typeof t === "string" && KINDS.includes(t);

/** The lanes of a build session this works with (model.ts LANES.build). */
export const TO_BUILD = "todo";
export const BUILDING_LANE = "doing";
export const DONE_LANE = "done";

export const TOGETHER_LIMITS = { app: WORK_TOGETHER_LIMITS.app, ask: WORK_TOGETHER_LIMITS.ask, logText: 140, log: 24, card: 256 } as const;
export const ASK_STATES = ["sent", "building", "declined", "stopped", "failed"] as const;
export type AskState = (typeof ASK_STATES)[number];

export interface Bench { t: "tg:bench"; by: Person; app?: string; at: number }
export interface Wheel { t: "tg:wheel"; who: Person; by: Person; at: number; turns: number }
export interface Ask { t: "tg:ask"; turn: string; card?: string; about?: CardAbout; text: string; fresh: boolean; by: Person; at: number; state: AskState }
export type Live = Omit<TogetherState, "v" | "at"> & { t: "tg:live"; by: Person; at: number };
export interface LogTurn { turn: string; text: string; who: Person; card?: string; about?: CardAbout; at: number }
export interface Log { t: "tg:log"; turns: LogTurn[]; by: Person; at: number }
/** The app is finished, at the log's last built turn `turn`; `by` pressed Finish. */
export interface Done { t: "tg:done"; turn: string; by: Person; at: number }
export type TogetherItem = Bench | Wheel | Ask | Live | Log | Done;

// ---------------------------------------------------------------- reading strictly

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max;
const isLine = (x: unknown, max: number): x is string => isText(x, max) && !/[\n\r]/.test(x);
// The same limits as model.ts's people (LIMITS.id, LIMITS.name), kept here so this file needs nothing from model.ts at run time.
const isPerson = (x: unknown): x is Person => isRecord(x) && Object.keys(x).length === 2 && isText(x.id, 256) && isText(x.name, 120);
const onlyKeys = (x: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(x).every((k) => keys.includes(k));
// A part a card is about, read as model.ts's `isCardAbout` reads it (the SDK's kinds and limit for a screen's part).
const isAbout = (x: unknown): x is CardAbout =>
  isRecord(x) && Object.keys(x).length === 2 && (WORK_SCREEN_KINDS as readonly unknown[]).includes(x.k) && isLine(x.t, WORK_SCREEN_LIMITS.text);
const same = (a: unknown, b: unknown): boolean => {
  try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
};

const LIVE_KEYS = ["t", "phase", "turn", "app", "steps", "step", "doing", "screen", "by", "at"] as const;

/** Why a value cannot be stored as one of these items; null when it can. Only each kind's own keys: nothing else rides along. */
export function togetherProblem(x: Record<string, unknown>): string | null {
  if (!isPerson(x.by) || !isTime(x.at)) return "This part of building together does not say who wrote it.";
  switch (x.t) {
    case TG.bench:
      if (!onlyKeys(x, ["t", "by", "app", "at"])) return "Who builds the app cannot be read.";
      return x.app === undefined || isLine(x.app, TOGETHER_LIMITS.app) ? null : "The app's name cannot be read.";
    case TG.wheel:
      if (!onlyKeys(x, ["t", "who", "by", "at", "turns"]) || !isPerson(x.who)) return "Who steers cannot be read.";
      return isTime(x.turns) && x.turns <= 1_000_000 ? null : "How many turns there were cannot be read.";
    case TG.ask: {
      if (!onlyKeys(x, ["t", "turn", "card", "about", "text", "fresh", "by", "at", "state"])) return "The ask cannot be read.";
      if (!isTogetherTurn(x.turn) || typeof x.fresh !== "boolean") return "The ask cannot be read.";
      if (x.card !== undefined && !isText(x.card, TOGETHER_LIMITS.card)) return "The ask's card cannot be read.";
      if (x.about !== undefined && !isAbout(x.about)) return "The part of the app this ask is about cannot be read.";
      if (!isText(x.text, TOGETHER_LIMITS.ask)) return `Write what to build, in up to ${TOGETHER_LIMITS.ask} characters.`;
      return (ASK_STATES as readonly unknown[]).includes(x.state) ? null : "Where the ask stands cannot be read.";
    }
    case TG.live: {
      if (!onlyKeys(x, LIVE_KEYS)) return "The stage cannot be read.";
      const { t: _t, by: _by, ...rest } = x;
      const read = parseTogetherState({ ...rest, v: 1 });
      // Kept only as the SDK reads it: a stage the reader would change (cut, dropped, folded) is not one Creative wrote.
      if (!read) return "The stage cannot be read.";
      const { v: _v, ...fitted } = read;
      const keys = Object.keys(rest);
      return keys.length === Object.keys(fitted).length && keys.every((k) => same(rest[k], (fitted as Record<string, unknown>)[k])) ? null : "The stage cannot be read.";
    }
    case TG.log: {
      if (!onlyKeys(x, ["t", "turns", "by", "at"]) || !Array.isArray(x.turns) || x.turns.length > TOGETHER_LIMITS.log) return "The built turns cannot be read.";
      return x.turns.every(isLogTurn) ? null : "The built turns cannot be read.";
    }
    case TG.done:
      return onlyKeys(x, ["t", "turn", "by", "at"]) && isTogetherTurn(x.turn) ? null : "Whether the app is finished cannot be read.";
    default:
      return "This is not part of building together.";
  }
}

function isLogTurn(v: unknown): v is LogTurn {
  if (!isRecord(v) || !onlyKeys(v, ["turn", "text", "who", "card", "about", "at"])) return false;
  return isTogetherTurn(v.turn) && isText(v.text, TOGETHER_LIMITS.logText) && isPerson(v.who) && isTime(v.at) && (v.card === undefined || isText(v.card, TOGETHER_LIMITS.card)) &&
    (v.about === undefined || isAbout(v.about));
}

/** Each item lives at the id of its kind, and those ids hold nothing else. Null when `id` and `value` agree. */
export function togetherIdProblem(id: string, value: unknown): string | null {
  const t = isRecord(value) ? value.t : undefined;
  const kind = isTogetherKind(t);
  if (!kind && !id.startsWith("tg:")) return null;
  return kind && id === t ? null : kind ? "Building together has its own places in a session." : "This place holds part of building together.";
}

// ---------------------------------------------------------------- reading a session

export interface Together { bench: Bench | null; wheel: Wheel | null; ask: Ask | null; live: Live | null; log: Log | null; done: Done | null }

/** What the session keeps of building together. The stage counts only when the bench person wrote it. */
export function togetherOf(entries: Iterable<Entry<Item>>): Together {
  const out: Together = { bench: null, wheel: null, ask: null, live: null, log: null, done: null };
  for (const e of entries) {
    const v = e.value as { t?: unknown };
    if (!isTogetherKind(v.t) || e.id !== v.t) continue;
    const it = e.value as unknown as TogetherItem;
    if (it.t === TG.bench) out.bench = it;
    else if (it.t === TG.wheel) out.wheel = it;
    else if (it.t === TG.ask) out.ask = it;
    else if (it.t === TG.live) out.live = it;
    else if (it.t === TG.log) out.log = it;
    else out.done = it;
  }
  if (out.live && out.live.by.id !== out.bench?.by.id) out.live = null;
  // Finished counts only at the last built turn: a turn built after it reopened the app.
  if (out.done && out.done.turn !== out.log?.turns.at(-1)?.turn) out.done = null;
  return out;
}

/** Whether the ask on the stage still waits or builds: a steerer sends nothing new until it is settled. */
export const askOpen = (a: Ask | null): a is Ask => a !== null && (a.state === "sent" || a.state === "building");

/** Whether the bench person is here (in the session now). */
export const benchHere = (b: Bench | null, here: ReadonlySet<string>): boolean => b !== null && here.has(b.by.id);

// ---------------------------------------------------------------- the wheel

/** The order people first came, kept as they come and go: earlier ids stay where they are, newcomers join the end. */
export function joinOrder(prev: readonly string[], present: readonly string[]): string[] {
  const out = [...prev];
  for (const id of present) if (!out.includes(id)) out.push(id);
  return out;
}

/**
 * Who steers after `current`: the next person in join order who is here, going round. With nobody else here the wheel stays
 * with `current` if they are here, else goes to the first person here. Null when nobody is here.
 */
export function nextSteerer(order: readonly string[], here: ReadonlySet<string>, current: string | null): string | null {
  // Anyone here the order has not seen yet joins its end, so the wheel reaches them too.
  const ring = joinOrder(order, [...here]);
  const at = current === null ? -1 : ring.indexOf(current);
  if (at < 0) return ring.find((id) => here.has(id)) ?? null;
  // Going round once: the last stop is `current` itself, kept only when nobody else is here.
  for (let i = 1; i <= ring.length; i++) {
    const id = ring[(at + i) % ring.length];
    if (id !== undefined && here.has(id)) return id;
  }
  return null;
}

// ---------------------------------------------------------------- up next

export interface UpNext { id: string; text: string; votes: number; about?: CardAbout }
/** The card the group chose to build next: the most-voted card in To build, a tie going to the oldest. Null when it is empty. */
export function upNextOf(lanes: readonly Pick<LaneView, "lane" | "cards">[]): UpNext | null {
  const todo = lanes.find((l) => l.lane.id === TO_BUILD);
  let best: LaneView["cards"][number] | null = null;
  for (const c of todo?.cards ?? []) {
    if (best === null || c.votes > best.votes || (c.votes === best.votes && (c.card.at < best.card.at || (c.card.at === best.card.at && c.id < best.id)))) best = c;
  }
  return best ? { id: best.id, text: best.card.text, votes: best.votes, ...(best.card.about ? { about: best.card.about } : {}) } : null;
}

// ---------------------------------------------------------------- the stage

type Part = { k: ScreenWords[number]["k"]; t: string };
/** One part of the stage sketch: `fresh` is new since the last look (it glows in), `gone` was there and is not now (it folds away). */
export interface StageRow extends Part { key: string; state: "same" | "fresh" | "gone" }

/** A key for each part: its kind and words, and how many times they came before, since an app may repeat a label. */
export function stageKeys(screen: readonly Part[]): string[] {
  const seen = new Map<string, number>();
  return screen.map((p) => { const k = `${p.k}:${p.t}`; const n = seen.get(k) ?? 0; seen.set(k, n + 1); return `${k}:${n}`; });
}

/**
 * The screen now against the screen at the last look, in page order: every part now, marked `fresh` when it was not there
 * before, and each part that is gone, `gone`, where it stood (just after the part that came before it). With no earlier look,
 * every part is fresh, so a screen that grows from nothing glows in part by part.
 */
export function stageDiff(before: readonly Part[] | undefined, after: readonly Part[]): StageRow[] {
  const beforeKeys = before ? stageKeys(before) : [];
  const was = new Map(beforeKeys.map((k, i) => [k, i] as const));
  const afterKeys = stageKeys(after);
  const now = new Set(afterKeys);
  const rows: StageRow[] = [];
  let bi = 0;
  const goneUpTo = (j: number) => {
    for (; bi < j; bi++) {
      const key = beforeKeys[bi];
      const p = before?.[bi];
      if (key !== undefined && p && !now.has(key)) rows.push({ k: p.k, t: p.t, key, state: "gone" });
    }
  };
  after.forEach((p, i) => {
    const key = afterKeys[i] ?? "";
    const j = was.get(key);
    if (j !== undefined) { goneUpTo(j); bi = Math.max(bi, j + 1); }
    rows.push({ k: p.k, t: p.t, key, state: j === undefined ? "fresh" : "same" });
  });
  goneUpTo(beforeKeys.length);
  return rows;
}

/** What the stage says of a phase, in words: "Writing", "Built · turn 3", "Stopped. Nothing changed". */
export function phaseText(phase: TogetherPhase, turnNo: number): string {
  switch (phase) {
    case "writing": return "Writing";
    case "checking": return "Checking";
    case "done": return turnNo > 0 ? `Built · turn ${turnNo}` : "Built";
    case "stopped": return "Stopped. Nothing changed";
    case "failed": return "Not built. Nothing changed";
    default: return "";
  }
}
export const isPhase = (p: unknown): p is TogetherPhase => typeof p === "string" && (TOGETHER_PHASES as readonly string[]).includes(p);

/** The stage item the bench writes from Builder's state. */
export function liveOf(s: TogetherState, by: Person, at: number): Live {
  const { v: _v, at: _at, ...rest } = s;
  return { t: TG.live, ...rest, by, at };
}

// ---------------------------------------------------------------- small pieces

/** A person's first name, for "Kenji is steering" and for Builder's thread ("From Spring launch · Kenji"). */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? name;

/** A new ask, sent now. The words are cleaned as the link cleans them; a part it is about rides along only when it can be read. */
export function newAsk(o: { turn: string; text: string; card?: string; about?: CardAbout; fresh: boolean; by: Person; at: number }): Ask {
  const about = o.about && isAbout(o.about) ? { k: o.about.k, t: o.about.t } : undefined;
  return { t: TG.ask, turn: o.turn, ...(o.card !== undefined ? { card: o.card } : {}), ...(about ? { about } : {}), text: togetherAskWords(o.text), fresh: o.fresh, by: o.by, at: o.at, state: "sent" };
}

/**
 * The words that go to Builder for an ask: an ask about a part says which part first, as Builder's own "Change this" says a note
 * on a part (apps/builder/src/core/feedback.ts `changeRequest`): "On “Save”: make it bigger". Cut to the link's 1200 characters
 * from the end, so the part always goes.
 */
export const askWords = (a: Pick<Ask, "text" | "about">): string => togetherAskWords(a.about ? `On “${a.about.t}”: ${a.text}` : a.text);

/** The log with one more built turn, the oldest dropped past 24. A turn already there is not added twice. */
export function logWith(log: Log | null, turn: LogTurn, by: Person, at: number): Log {
  const turns = (log?.turns ?? []).filter((x) => x.turn !== turn.turn);
  const text = turn.text.replace(/\s+/g, " ").trim();
  turns.push({ ...turn, text: text.length > TOGETHER_LIMITS.logText ? `${text.slice(0, TOGETHER_LIMITS.logText - 1).trimEnd()}…` : text });
  return { t: TG.log, turns: turns.slice(-TOGETHER_LIMITS.log), by, at };
}

// ---------------------------------------------------------------- point at a part

/** A part's key as a card about it keeps it (aboutPart.ts `aboutKey`): its kind and words. */
const partKey = (p: { k: string; t: string }): string => `${p.k}:${p.t}`;

/**
 * The numbered pins on the stage: how many cards still to build (every lane but Done) are about each part on the sketch, by the
 * part's kind and words. Cards about a part the sketch does not show have no pin. Counts cards, never votes or people.
 */
export function pinCounts(lanes: readonly Pick<LaneView, "lane" | "cards">[], screen: readonly Part[] | undefined): Map<string, number> {
  const out = new Map<string, number>();
  if (!screen?.length) return out;
  const shown = new Set(screen.map(partKey));
  for (const l of lanes) {
    if (l.lane.id === DONE_LANE) continue;
    for (const c of l.cards) {
      const a = c.card.about;
      if (!a || !shown.has(partKey(a))) continue;
      out.set(partKey(a), (out.get(partKey(a)) ?? 0) + 1);
    }
  }
  return out;
}

/**
 * The part Builder is changing right now, from the doing line ("Changing the button “Save”"): the first part whose words the
 * line quotes, a part whose kind the line also names going first. Null when the line names none of the sketch's parts.
 */
export function doingKey(doing: string | undefined, screen: readonly Part[] | undefined): string | null {
  if (!doing || !screen?.length) return null;
  const lower = doing.toLowerCase();
  const quoted = screen.filter((p) => doing.includes(`“${p.t}”`));
  const named = quoted.find((p) => lower.includes(`${p.k} “${p.t.toLowerCase()}”`));
  const hit = named ?? quoted[0];
  return hit ? partKey(hit) : null;
}

/** The part a built turn was about, for its brief ring on the stage: only once the stage says that turn is built. */
export function builtKey(live: Pick<Live, "phase" | "turn"> | null, log: Log | null): string | null {
  if (live?.phase !== "done" || !live.turn) return null;
  const about = log?.turns.find((x) => x.turn === live.turn)?.about;
  return about ? partKey(about) : null;
}

/** "Kenji is steering", "You're steering". */
export const steeringText = (who: Person, me: string): string => (who.id === me ? "You're steering" : `${firstName(who.name)} is steering`);
/**
 * "Your turn to steer, Jun": said on the steerer's own line when the wheel came to them, by turning after a build or passed on by
 * someone else; nothing when they took the wheel themselves with the bench.
 */
export const yourTurnText = (w: Pick<Wheel, "who" | "by" | "turns"> | null, me: Person): string | null =>
  w && w.who.id === me.id && (w.turns > 0 || w.by.id !== me.id) ? `Your turn to steer, ${firstName(me.name)}` : null;
/** "Builds on Ana's Builder", "Builds on your Builder". */
export const benchText = (b: Bench, me: string): string => (b.by.id === me ? "Builds on your Builder" : `Builds on ${firstName(b.by.name)}'s Builder`);
/** The quiet note a card gets back in To build. */
export const NOTE_TEXT: Partial<Record<AskState, string>> = { declined: "Not built this time", stopped: "Stopped. Nothing changed", failed: "Not built this time" };

// ---------------------------------------------------------------- made together

/** One person the app credits: their id, the name the session knows them by, and the words the credits say ("Ana"). */
export interface Credit { id: string; name: string; short: string }
/** Who made the app: everyone who wrote, voted on or steered a built turn, and the bench person; and whose Builder built it. */
export interface Credits { people: Credit[]; bench: Credit | null }
/** How many names the credits say before "and 3 more"; all of them are in the title and the label. */
export const CREDIT_NAMES = 5;
export const CREDIT_LIMITS = { names: WORK_TOGETHER_LIMITS.names, name: WORK_TOGETHER_LIMITS.name } as const;

/**
 * Who made the app together, from the built turns (`tg:log`): for each built turn, whoever wrote its card, whoever voted on that
 * card and whoever steered the turn, and the bench person, each once, in the order of their first contribution (the earliest
 * time the session holds for anything they did; ties by id, so every screen agrees). Only the session's own people: a card an
 * app wrote names no person and credits nobody. Each is said by first name, or by their whole name where two people credited
 * share a first name. Nobody when nothing has been built.
 */
export function creditsOf(entries: Iterable<Entry<Item>>, log: Log | null, bench: Bench | null): Credits {
  const turns = log?.turns ?? [];
  if (!turns.length) return { people: [], bench: null };
  const built = new Set(turns.flatMap((x) => (x.card ? [x.card] : [])));
  const first = new Map<string, { p: Person; at: number }>();
  const saw = (p: Person | undefined, at: number) => {
    if (!p) return;
    const was = first.get(p.id);
    if (!was || at < was.at) first.set(p.id, { p: was?.p ?? p, at });
  };
  for (const e of entries) {
    const v = e.value as { t?: unknown };
    if (v.t === "card" && built.has(e.id)) { const c = e.value as Card; saw(c.by, c.at); }
    else if (v.t === "vote") { const vt = e.value as Vote; if (built.has(vt.card)) saw(vt.by, vt.at); }
  }
  for (const x of turns) saw(x.who, x.at);
  if (bench) saw(bench.by, bench.at);
  const order = [...first.values()].sort((a, b) => a.at - b.at || (a.p.id < b.p.id ? -1 : a.p.id > b.p.id ? 1 : 0));
  const firstOf = (p: Person) => firstName(p.name).slice(0, CREDIT_LIMITS.name);
  const counts = new Map<string, number>();
  for (const { p } of order) counts.set(firstOf(p), (counts.get(firstOf(p)) ?? 0) + 1);
  const credit = (p: Person): Credit => {
    const f = firstOf(p);
    const whole = p.name.replace(/\s+/g, " ").trim();
    return { id: p.id, name: p.name, short: (counts.get(f) ?? 0) > 1 ? whole.slice(0, CREDIT_LIMITS.name).trimEnd() : f };
  };
  const people = order.slice(0, CREDIT_LIMITS.names).map(({ p }) => credit(p));
  return { people, bench: bench ? credit(bench.by) : null };
}

/** The names the credits say, and the link's `credit` sends: words only, each once. */
export const creditNames = (c: Credits): string[] => [...new Set(c.people.map((p) => p.short).filter(Boolean))];

/** The finish entry, written by the bench person or the steerer at the log's last built turn. Null when nothing is built. */
export function doneOf(log: Log | null, by: Person, at: number): Done | null {
  const turn = log?.turns.at(-1)?.turn;
  return turn ? { t: TG.done, turn, by, at } : null;
}

/** Whether `me` may press Finish or Keep building: the bench person or the one who steers, where they can write. */
export const canFinish = (t: Pick<Together, "bench" | "wheel">, me: string, readOnly: boolean): boolean =>
  !readOnly && (t.bench?.by.id === me || t.wheel?.who.id === me);
