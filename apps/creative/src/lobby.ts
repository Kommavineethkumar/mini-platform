// Waiting room (Labs): what a live session from the Schedule looks like before it starts, worked out here as plain data.
//
// The room is a table. The people here sit round it, the host's seat is marked, and the people the event invited who
// have not come in yet wait on the outer ring, on their way. In the middle is the time: how long until the start, and a
// ring that closes as it nears. Each person can say they are ready and wave at someone. When the host starts, the room
// opens into the board (WaitingRoom.tsx).
//
// Who was invited and who hosts come from the event (Schedule's "Join in Mini" sends them, ids and names only). Waves and
// "ready" are presence, never stored: they go when the person leaves, and nobody can read them afterwards.

import type { Person } from "./model";

/** Creative's own setting for this lab. */
export const LOBBY_SETTING = "labsLobby";
export function lobbyLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[LOBBY_SETTING] === true;
}

/** The key inside a person's presence `live` that holds what they say in the waiting room. */
export const LOBBY_KEY = "creative.lobby";

/** At most this many invited people are read from the event; the rest are a count. */
export const INVITED_MAX = 40;
/** Seats drawn round the table; the rest are "+N". */
export const SEATS_MAX = 12;
/** How long a wave stays on someone's seat. */
export const WAVE_MS = 2600;
/** A person waves at most this often, so a wave stays a nice thing and never becomes noise. */
export const WAVE_GAP_MS = 1500;
/** The ring in the middle closes over the last quarter of an hour before the start. */
export const RING_MS = 15 * 60_000;

const ID_MAX = 256;
const NAME_MAX = 120;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;

/** A person as another app or client wrote them, or null. A name is trimmed and cut; an empty one is not a person. */
export function personOf(x: unknown): Person | null {
  if (!isRecord(x) || typeof x.id !== "string" || typeof x.name !== "string") return null;
  const id = x.id.trim(), name = x.name.trim().slice(0, NAME_MAX);
  return id && id.length <= ID_MAX && name ? { id, name } : null;
}

export interface Invite { host?: Person; invited?: Person[] }

/**
 * The host and the invited people a request carries, each read on its own: one that cannot be read is left out, never
 * the whole request. The host is not counted among the invited, and each person is there once.
 */
export function inviteOf(params: unknown): Invite {
  if (!isRecord(params)) return {};
  const out: Invite = {};
  const host = personOf(params.host);
  if (host) out.host = host;
  if (Array.isArray(params.invited)) {
    const seen = new Set<string>(host ? [host.id] : []);
    const invited: Person[] = [];
    for (const x of params.invited) {
      if (invited.length >= INVITED_MAX) break;
      const p = personOf(x);
      if (!p || seen.has(p.id)) continue;
      seen.add(p.id);
      invited.push(p);
    }
    if (invited.length) out.invited = invited;
  }
  return out;
}

// ---------------------------------------------------------------- what each person says in the room

/** What one person says in the waiting room, carried by their presence. */
export interface LobbySignal {
  ready?: boolean;
  /** A wave at someone (their id), or at the whole room (null). `at` makes each wave new. */
  wave?: { to: string | null; at: number };
}

export function lobbySignalOf(live: unknown): LobbySignal {
  const x = isRecord(live) ? live[LOBBY_KEY] : undefined;
  if (!isRecord(x)) return {};
  const out: LobbySignal = {};
  if (x.ready === true) out.ready = true;
  if (isRecord(x.wave) && isTime(x.wave.at) && (x.wave.to === null || (typeof x.wave.to === "string" && x.wave.to.length <= ID_MAX))) {
    out.wave = { to: x.wave.to as string | null, at: x.wave.at };
  }
  return out;
}

// ---------------------------------------------------------------- seats

/** One person here, as the live session counts them (kit LivePerson, the few fields the room needs). */
export interface HerePerson { id: string; name: string; hue: number | null; me: boolean }

export type SeatState = "here" | "coming";
export interface Seat {
  id: string;
  name: string;
  hue: number | null;
  me: boolean;
  /** The event's host. */
  host: boolean;
  state: SeatState;
  ready: boolean;
}

export interface Table {
  /** The people here, host first, then the invited in the event's order, then anyone else by name. */
  here: Seat[];
  /** Invited people not here yet, in the event's order. */
  coming: Seat[];
  /** Seats not drawn: here and coming together, past SEATS_MAX. */
  more: number;
  /** The event's host is here. */
  hostHere: boolean;
  /** How many of the people here said they are ready (the host does not need to). */
  ready: number;
}

/**
 * The table: who is at it and who is on the way. `ready` is the people here who said so (by id). Seats are capped at
 * SEATS_MAX: everyone here comes first, so someone who has come in is never left off for someone who has not.
 */
export function tableOf(input: { here: readonly HerePerson[]; host?: Person | undefined; invited?: readonly Person[] | undefined; ready?: ReadonlySet<string> }): Table {
  const { host, invited = [], ready = new Set<string>() } = input;
  const order = new Map<string, number>();
  if (host) order.set(host.id, -1);
  invited.forEach((p, i) => { if (!order.has(p.id)) order.set(p.id, i); });
  const hereIds = new Set(input.here.map((p) => p.id));
  const here: Seat[] = input.here.map((p) => ({
    id: p.id, name: p.name, hue: p.hue, me: p.me, host: !!host && p.id === host.id, state: "here", ready: ready.has(p.id),
  }));
  here.sort((a, b) => {
    const oa = order.get(a.id) ?? Infinity, ob = order.get(b.id) ?? Infinity;
    return oa - ob || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });
  const coming: Seat[] = [];
  const pending = host && !hereIds.has(host.id) ? [host, ...invited] : invited;
  const added = new Set<string>();
  for (const p of pending) {
    if (hereIds.has(p.id) || added.has(p.id)) continue;
    added.add(p.id);
    coming.push({ id: p.id, name: p.name, hue: null, me: false, host: !!host && p.id === host.id, state: "coming", ready: false });
  }
  const shownHere = here.slice(0, SEATS_MAX);
  const shownComing = coming.slice(0, Math.max(0, SEATS_MAX - shownHere.length));
  return {
    here: shownHere, coming: shownComing,
    more: here.length - shownHere.length + coming.length - shownComing.length,
    hostHere: !!host && hereIds.has(host.id),
    ready: here.filter((s) => s.ready && !s.host).length,
  };
}

// ---------------------------------------------------------------- the time

export type Clock = "none" | "early" | "soon" | "now" | "late";
export interface Countdown {
  clock: Clock;
  /** The words under the table: "Starts in 12 min", "Starts in 40 s", "Starting time", "Started 4 min ago". */
  text: string;
  /** The big figure in the middle: "12", "0:40", "Now"; empty with no start time. */
  figure: string;
  /** What the figure counts, under it: "min", "to go", "". */
  unit: string;
  /** How closed the ring is, 0 to 1. */
  share: number;
}

const MIN = 60_000;

/**
 * How long until `starts`. Over a minute it counts whole minutes (rounded up, so "1 min" never means "now"); in the last
 * minute it counts seconds; at the time it says so; after it, how long ago, while nobody has started.
 */
export function countdownOf(starts: number | undefined, now: number): Countdown {
  if (starts === undefined) return { clock: "none", text: "", figure: "", unit: "", share: 0 };
  const left = starts - now;
  const share = Math.min(1, Math.max(0, 1 - left / RING_MS));
  if (left > MIN) {
    const mins = Math.ceil(left / MIN);
    if (mins > 120) {
      const at = new Date(starts).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
      return { clock: "early", text: `Starts at ${at}`, figure: at, unit: "", share };
    }
    return { clock: left > 5 * MIN ? "early" : "soon", text: `Starts in ${mins} min`, figure: String(mins), unit: mins === 1 ? "minute" : "minutes", share };
  }
  if (left > 0) {
    const secs = Math.ceil(left / 1000);
    return { clock: "soon", text: `Starts in ${secs} s`, figure: `0:${String(secs).padStart(2, "0")}`, unit: "to go", share };
  }
  const past = Math.floor(-left / MIN);
  if (past < 1) return { clock: "now", text: "It's time to start", figure: "Now", unit: "", share: 1 };
  return { clock: "late", text: `${past} min past the start time`, figure: "Now", unit: "", share: 1 };
}

/** Milliseconds until the countdown's words change, or null when they no longer change on their own. */
export function nextCountdownTick(starts: number | undefined, now: number): number | null {
  if (starts === undefined) return null;
  const left = starts - now;
  if (left > 120 * MIN) return left - 120 * MIN + 1;
  if (left > MIN) return ((left - 1) % MIN) + 1;
  if (left > 0) return ((left - 1) % 1000) + 1;
  // After the start, once a minute (the "min past" words), from the moment the start time passed.
  return MIN - (-left % MIN);
}

// ---------------------------------------------------------------- the words

export interface RoomWords {
  /** The one line under the title: what is happening in this room now. */
  line: string;
  /** "3 here · 2 on the way". */
  count: string;
}

const list = (names: readonly string[]): string =>
  names.length <= 1 ? names.join("") : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** First names, so a line stays short. */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] || name;

export function roomWords(t: Table, o: { host?: Person | undefined; meId: string; clock: Clock }): RoomWords {
  const count = [`${t.here.length} here`, t.coming.length ? `${t.coming.length} on the way` : ""].filter(Boolean).join(" · ");
  const others = t.here.filter((s) => !s.me);
  const hostName = o.host ? firstName(o.host.name) : "";
  const iHost = !!o.host && o.host.id === o.meId;
  let line: string;
  if (o.host && !t.hostHere && !iHost) {
    line = o.clock === "now" || o.clock === "late" ? `Waiting for ${hostName}, who hosts this session.` : `${hostName} hosts this session and isn't here yet.`;
  } else if (!others.length) {
    line = "You're the first one here.";
  } else if (iHost) {
    line = o.clock === "now" || o.clock === "late" ? "Everyone is waiting for you to start." : `${list(others.slice(0, 3).map((s) => firstName(s.name)))}${others.length > 3 ? ` and ${others.length - 3} more` : ""} ${others.length === 1 ? "is" : "are"} here with you.`;
  } else if (o.host) {
    line = `${hostName} is here and will start the session.`;
  } else {
    line = "Whoever starts the session hosts it.";
  }
  return { line, count };
}

/** "3 of 5 ready", for the host; empty when nobody else is here. */
export function readyWords(t: Table): string {
  const others = t.here.filter((s) => !s.host && !s.me).length + (t.here.some((s) => s.me && !s.host) ? 1 : 0);
  return others ? `${t.ready} of ${others} ready` : "";
}

/**
 * What a screen reader hears when someone comes in or a wave lands: said once, never each tick. `before` is the table
 * the last time it was heard.
 */
export function arrivalsSaid(before: Table | null, now: Table): string {
  if (!before) return "";
  const was = new Set(before.here.map((s) => s.id));
  const came = now.here.filter((s) => !was.has(s.id) && !s.me);
  if (!came.length) return "";
  return came.length === 1 ? `${came[0]?.name} is here.` : `${list(came.map((s) => s.name))} are here.`;
}

/** The line read out when someone waves at this person, or at everyone. */
export function waveSaid(from: string, toMe: boolean): string {
  return toMe ? `${from} waved at you.` : `${from} waved at everyone.`;
}

// ---------------------------------------------------------------- walking in late

export interface LateIn {
  /** "Rico started 12 min ago." */
  lead: string;
  /** The rest, in plain words: who is here, the timer, the card on screen. */
  rest: string;
}

/**
 * What someone who opens a session that is already running needs to know at once: who started it and when, how many
 * are here, and what everyone is looking at. Null in the first minute, when nothing much has happened yet.
 */
export function lateInOf(o: { host: string; startedAt: number; now: number; people: number; timerLeft: number | null; onScreen: string | null; hands: number; meHost: boolean }): LateIn | null {
  const mins = Math.floor((o.now - o.startedAt) / MIN);
  if (mins < 1) return null;
  const ago = mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min ago` : `${mins} min ago`;
  const lead = o.meHost ? `You started this session ${ago}.` : `${firstName(o.host)} started this session ${ago}.`;
  const bits: string[] = [];
  bits.push(o.people <= 1 ? "Nobody else is here right now." : `${o.people} people are here.`);
  if (o.timerLeft !== null) bits.push(o.timerLeft > 0 ? `A timer has ${Math.max(1, Math.ceil(o.timerLeft / MIN))} min left.` : "The timer has run out.");
  if (o.onScreen) bits.push(`On screen now: "${o.onScreen}".`);
  if (o.hands) bits.push(o.hands === 1 ? "One hand is up." : `${o.hands} hands are up.`);
  return { lead, rest: bits.join(" ") };
}
