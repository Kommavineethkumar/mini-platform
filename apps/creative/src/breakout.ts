// Breakout groups (Labs): whoever runs a session splits the room into a few small tables for a while, each with its own
// corner of the board and the same clock, then brings everyone back with what each table made.
//
// Taken from the live rooms of Vinny's "Apps made together" prototype (rooms you hop into, a peek of what is happening
// inside, faces at the door), and pushed somewhere that is Mini's own:
// - people are dealt to tables like cards, and the host can shuffle the deal before anyone moves;
// - each table can start from a card already on the board, so a long list of ideas is shared out, one idea a table;
// - while the tables are on, your board is your table's: what it writes, on top of what the room wrote before (a little
//   quieter), tinted in the table's colour; other tables' new cards wait at their own tables, never shown, only felt,
//   as faces and a row of pips that fills as they write;
// - a host who floats between tables sees every table at once, or hops into one;
// - the host can pass a one-line note to every table ("Two minutes, pick your best one"), and add time;
// - coming back is a moment: the tables' cards arrive one table after another, each card keeping a small mark of the
//   table it came from, and a strip says what each table brought back.
//
// A card holds no new field: its table is read from who wrote it and when (a card written at a table by someone sitting
// there). Keeping the other tables' cards out of sight is a courtesy, not a lock: anyone with the lab off sees them all.
import type { Card, Entry, Item, Person } from "./model";
import { inRoomTime, writtenAt } from "./roomTime";

/** Creative's own Labs switch, in its manifest (default off). */
export const BREAKOUT_SETTING = "labsBreakout";
/** The lab is on only when the setting is exactly `true`. */
export function breakoutLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[BREAKOUT_SETTING] === true;
}

/** The one place in a session that holds its breakout. */
export const BREAKOUT_ID = "breakout";
/** Where a person who moved themselves to a table says so: one entry per person, written by that person. */
export const JOIN_PREFIX = "bj:";
export const joinId = (person: string): string => `${JOIN_PREFIX}${person}`;
/** Where the moves a person made before their last one are, so the cards they wrote in between stay at the tables in between. An
 *  entry of its own: an older Mini passes over it, while it would refuse a move that held more than it knows. */
export const WAS_PREFIX = "bw:";
export const wasId = (person: string): string => `${WAS_PREFIX}${person}`;
/** The most earlier moves kept: the last ones. */
const MOVES_MAX = 30;

/** How long the tables can run, in minutes. */
export const BREAKOUT_MINUTES = [5, 10, 15] as const;
/** What "Add time" adds, in minutes. */
export const ADD_MINUTES = 2;
/** The longest a stored breakout may run: room for a later version to offer longer ones, and for added time. */
export const MAX_BREAKOUT_MS = 3 * 60 * 60_000;
/** How many tables the setup offers, and the most a stored breakout may hold. */
export const TABLE_COUNTS = [2, 3, 4, 5, 6] as const;
export const MAX_TABLES = 8;
/** The most people one breakout names, all tables together. */
export const MAX_SEATED = 200;
/** A table's starting card, the question for every table and the host's note: words, not essays. */
export const LIMITS = { name: 24, topic: 240, question: 160, note: 140 } as const;

/** The tables, in the order they are dealt: a name a person can say out loud, and a colour of the kit's presence palette. */
export const TABLES: readonly { name: string; hue: number }[] = [
  { name: "Ember", hue: 0 },
  { name: "Fern", hue: 2 },
  { name: "Tide", hue: 5 },
  { name: "Plum", hue: 6 },
  { name: "Dune", hue: 4 },
  { name: "Comet", hue: 1 },
  { name: "Petal", hue: 7 },
  { name: "Orchid", hue: 3 },
];

/** One table: its id, name and colour, who was dealt to it, and the card it starts from (words only). */
export interface Group { id: string; name: string; hue: number; people: Person[]; topic?: string }
/** The host's one-line note to every table, and when it was passed. */
export interface TableNote { text: string; at: number }
/**
 * A breakout: its tables, the question every table works on (optional), the host's latest note, when it starts and
 * ends, who wrote it and when. Adding time or bringing everyone back writes it again with another end.
 */
export interface Breakout {
  t: "breakout"; groups: Group[]; question?: string; note?: TableNote; starts: number; ends: number; by: Person; at: number;
}
/** A person who moved themselves to a table after the deal (someone who came late, or changed table). */
export interface BreakoutJoin { t: "bjoin"; group: string; by: Person; at: number }
interface Move { group: string; at: number }
/** The moves a person made before that one, the first one first. */
export interface BreakoutWas { t: "bwas"; moves: Move[]; by: Person; at: number }
/** A person's last move, with those before it where they are known. */
export type Joined = BreakoutJoin & { before?: readonly Move[] };

// ---------------------------------------------------------------- reading

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max;
const isLine = (x: unknown, max: number): x is string => isText(x, max) && !/[\n\r]/.test(x);
const isPerson = (x: unknown): x is Person =>
  isRecord(x) && Object.keys(x).length === 2 && isText(x.id, 256) && isText(x.name, 120);
const GROUP_ID = /^g[0-9]$/;
const onlyKeys = (x: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(x).every((k) => keys.includes(k));
const jsonChars = (v: unknown): number => { try { return JSON.stringify(v).length; } catch { return Infinity; } };

function isGroup(g: unknown): g is Group {
  if (!isRecord(g) || !onlyKeys(g, ["id", "name", "hue", "people", "topic"])) return false;
  if (typeof g.id !== "string" || !GROUP_ID.test(g.id) || !isLine(g.name, LIMITS.name)) return false;
  if (typeof g.hue !== "number" || !Number.isInteger(g.hue) || g.hue < 0 || g.hue > 7) return false;
  if (g.topic !== undefined && !isText(g.topic, LIMITS.topic)) return false;
  return Array.isArray(g.people) && g.people.every(isPerson);
}

/** Why a value cannot be stored as a breakout; null when it can. Only its own keys: nothing else rides along. */
export function breakoutProblem(x: Record<string, unknown>): string | null {
  if (!onlyKeys(x, ["t", "groups", "question", "note", "starts", "ends", "by", "at"])) return "The breakout cannot be read.";
  if (!isTime(x.starts) || !isTime(x.ends) || x.ends <= x.starts || x.ends - x.starts > MAX_BREAKOUT_MS) return "The breakout's times cannot be read.";
  if (!Array.isArray(x.groups) || x.groups.length < 2 || x.groups.length > MAX_TABLES || !x.groups.every(isGroup)) return "The breakout's tables cannot be read.";
  const ids = new Set<string>();
  const seated = new Set<string>();
  for (const g of x.groups as Group[]) {
    if (ids.has(g.id)) return "Two tables have the same place in the breakout.";
    ids.add(g.id);
    for (const p of g.people) {
      if (seated.has(p.id)) return "A person can sit at one table only.";
      seated.add(p.id);
    }
  }
  if (seated.size > MAX_SEATED) return `A breakout seats up to ${MAX_SEATED} people.`;
  if (x.question !== undefined && !isText(x.question, LIMITS.question)) return `Keep the question under ${LIMITS.question} characters.`;
  if (x.note !== undefined && !(isRecord(x.note) && Object.keys(x.note).length === 2 && isLine(x.note.text, LIMITS.note) && isTime(x.note.at))) return `Keep the note to every table on one line of up to ${LIMITS.note} characters.`;
  return jsonChars(x) <= 40_000 ? null : "The breakout is too large to keep.";
}

/** Why a value cannot be stored as a person moving to a table; null when it can. */
export function joinProblem(x: Record<string, unknown>): string | null {
  if (!onlyKeys(x, ["t", "group", "by", "at"])) return "The move to a table cannot be read.";
  return typeof x.group === "string" && GROUP_ID.test(x.group) ? null : "Choose a table to move to.";
}

/** Why a value cannot be stored as the moves a person made before; null when it can. */
export function wasProblem(x: Record<string, unknown>): string | null {
  const isMove = (m: unknown): m is Move => isRecord(m) && onlyKeys(m, ["group", "at"]) && typeof m.group === "string" && GROUP_ID.test(m.group) && isTime(m.at);
  return onlyKeys(x, ["t", "moves", "by", "at"]) && Array.isArray(x.moves) && x.moves.length <= MOVES_MAX && x.moves.every(isMove) ? null : "The moves between tables cannot be read.";
}

/** Whether `id` is the right place for `value`: the breakout under its own id, a move under its writer's. Null when it is. */
export function breakoutPlaceProblem(id: string, value: { t?: unknown; by?: unknown }): string | null {
  if ((value.t === "breakout") !== (id === BREAKOUT_ID)) return id === BREAKOUT_ID ? "This place holds the breakout." : "The breakout has its own place in a session.";
  const join = value.t === "bjoin";
  if (join !== id.startsWith(JOIN_PREFIX)) return join ? "A move to a table has its own place in a session." : "This place holds a move to a table.";
  if (join && id !== joinId((value.by as Person).id)) return "A person can move only themselves to a table.";
  if ((value.t === "bwas") !== id.startsWith(WAS_PREFIX) || (value.t === "bwas" && id !== wasId((value.by as Person).id))) return "The moves a person made have their own place in a session.";
  return null;
}

/** The session's breakout, read from its room: null when there is none. */
export function breakoutOf(entries: Iterable<Entry<Item>>): Breakout | null {
  for (const e of entries) if (e.id === BREAKOUT_ID && e.value.t === "breakout") return inRoomTime(e.value, e.at);
  return null;
}

/** The moves people made themselves, by person. */
export function joinsOf(entries: Iterable<Entry<Item>>): Map<string, Joined> {
  const out = new Map<string, Joined>(), was = new Map<string, readonly Move[]>();
  for (const e of entries) {
    if (e.value.t === "bjoin" && e.id === joinId(e.value.by.id)) out.set(e.value.by.id, e.value);
    else if (e.value.t === "bwas" && e.id === wasId(e.value.by.id)) was.set(e.value.by.id, e.value.moves);
  }
  for (const [person, before] of was) { const j = out.get(person); if (j) out.set(person, { ...j, before }); }
  return out;
}

/** What to keep of a person's moves in this breakout when they move once more; null when this is their first. */
export function movesBefore(b: Breakout, last: Joined | undefined, by: Person, now: number): BreakoutWas | null {
  if (!last || last.at < b.starts) return null;
  const moves = [...(last.before ?? []).filter((m) => m.at >= b.starts && m.at < last.at), { group: last.group, at: last.at }].slice(-MOVES_MAX);
  return { t: "bwas", moves, by: { id: by.id, name: by.name }, at: now };
}

/** Whether the tables are on at `now`: started and not yet back. */
export const breakoutOn = (b: Breakout | null, now: number): b is Breakout => b !== null && b.starts <= now && now < b.ends;

// ---------------------------------------------------------------- dealing

/** `items` in a new order. `random` gives numbers in [0, 1), so tests can pass their own. */
export function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * `count` tables with `people` dealt round them like cards, after a shuffle: table sizes differ by one at most. A host
 * who floats (`floating`, their id) sits at no table. The same person is dealt once, however often they are listed.
 */
export function deal(people: readonly Person[], count: number, random: () => number, floating: string | null = null): Group[] {
  const n = Math.max(2, Math.min(MAX_TABLES, Math.floor(count)));
  const seen = new Set<string>();
  const seat: Person[] = [];
  for (const p of people) {
    if (!p.id || seen.has(p.id) || p.id === floating) continue;
    seen.add(p.id);
    seat.push({ id: p.id, name: p.name });
  }
  const groups: Group[] = TABLES.slice(0, n).map((t, i) => ({ id: `g${i}`, name: t.name, hue: t.hue, people: [] }));
  shuffled(seat, random).slice(0, MAX_SEATED).forEach((p, i) => { groups[i % n]?.people.push(p); });
  return groups;
}

/** The same tables, each starting from one of `topics` in turn (the first table the first one); none left, none given. */
export function withTopics(groups: readonly Group[], topics: readonly string[]): Group[] {
  return groups.map((g, i) => {
    const { topic: _was, ...rest } = g;
    const t = topics[i]?.trim();
    return t ? { ...rest, topic: t.length > LIMITS.topic ? `${t.slice(0, LIMITS.topic - 1).trimEnd()}…` : t } : rest;
  });
}

/** A new breakout of `minutes`, starting now. */
export function newBreakout(groups: Group[], minutes: number, by: Person, now: number, question?: string): Breakout {
  const q = question?.trim().slice(0, LIMITS.question);
  return { t: "breakout", groups, ...(q ? { question: q } : {}), starts: now, ends: now + minutes * 60_000, by, at: now };
}

/** The same breakout with `ADD_MINUTES` more, counted from its end (or from now, if that has passed). */
export const addTime = (b: Breakout, by: Person, now: number): Breakout =>
  ({ ...b, ends: Math.min(b.starts + MAX_BREAKOUT_MS, Math.max(b.ends, now) + ADD_MINUTES * 60_000), by, at: now });

/** The same breakout, over now: everyone is back. One that is brought back before it began still ends after it starts. */
export const bringBack = (b: Breakout, by: Person, now: number): Breakout => ({ ...b, ends: Math.max(b.starts + 1, now), by, at: now });

/** The same breakout with a note to every table. */
export function withNote(b: Breakout, text: string, by: Person, now: number): Breakout {
  const line = text.replace(/\s+/g, " ").trim().slice(0, LIMITS.note);
  return line ? { ...b, note: { text: line, at: now }, by, at: now } : b;
}

// ---------------------------------------------------------------- who sits where

/**
 * Where each person sits: the deal, then the moves people made themselves since it (a move made before this breakout, or
 * to a table it does not have, is not counted).
 */
export function seatsOf(b: Breakout, joins: ReadonlyMap<string, BreakoutJoin>): Map<string, Group> {
  const byId = new Map(b.groups.map((g) => [g.id, g] as const));
  const seats = new Map<string, Group>();
  for (const g of b.groups) for (const p of g.people) seats.set(p.id, g);
  for (const [person, j] of joins) {
    const g = j.at >= b.starts ? byId.get(j.group) : undefined;
    if (g) seats.set(person, g);
  }
  return seats;
}

/** Each table's people now, in the order they sat down: the deal first, then those who moved there. */
export function peopleAt(b: Breakout, joins: ReadonlyMap<string, BreakoutJoin>): Map<string, Person[]> {
  const seats = seatsOf(b, joins);
  const out = new Map<string, Person[]>(b.groups.map((g) => [g.id, []]));
  const placed = new Set<string>();
  for (const g of b.groups) for (const p of g.people) if (seats.get(p.id)?.id === g.id) { out.get(g.id)!.push(p); placed.add(p.id); }
  const moved = [...joins.values()].filter((j) => !placed.has(j.by.id) && seats.get(j.by.id)?.id === j.group).sort((a, c) => a.at - c.at);
  for (const j of moved) out.get(j.group)!.push(j.by);
  return out;
}

/** The table a card was written at: by someone sitting there, while the tables were on. Null for any other card. `dealt`: who sat
 *  where before anyone moved. A move to another table leaves the cards written before it at the table they were written at. */
export function tableOfCard(card: Card, b: Breakout, seats: ReadonlyMap<string, Group>, dealt: ReadonlyMap<string, Group>, joins: ReadonlyMap<string, Joined>, taken?: number): Group | null {
  const at = writtenAt(card.at, taken);
  if (card.by === undefined || at < b.starts || at >= b.ends) return null;
  const who = card.by.id, seat = seats.get(who) ?? null, move = joins.get(who);
  // A move that gave no seat (of another breakout, or to a table this one does not have) changed nothing. Both times are of one clock.
  if (!move || seat?.id !== move.group || move.at < b.starts || card.at >= move.at) return seat;
  const last = move.before?.filter((m) => m.at >= b.starts && m.at <= card.at && b.groups.some((g) => g.id === m.group)).sort((x, y) => y.at - x.at)[0];
  return (last ? b.groups.find((g) => g.id === last.group) : dealt.get(who)) ?? null;
}

/** Every card written at a table, by card id. */
export function cardTables(entries: Iterable<Entry<Item>>, b: Breakout | null, joins: ReadonlyMap<string, Joined>): Map<string, Group> {
  const out = new Map<string, Group>();
  if (b === null) return out;
  const seats = seatsOf(b, joins), dealt = seatsOf(b, new Map());
  for (const e of entries) {
    if (e.value.t !== "card") continue;
    const g = tableOfCard(e.value, b, seats, dealt, joins, e.at);
    if (g) out.set(e.id, g);
  }
  return out;
}

/** What a person's board shows while the tables are on: their own table (a group id), or every table ("all"). */
export type TableView = string | "all";

/**
 * The room as this person reads it while the tables are on: the cards of the other tables left out (and so their votes,
 * reactions and stacks with them). The same array when nothing is left out, so nothing downstream redraws.
 */
export function withoutOtherTables<T extends Entry<Item>>(entries: T[], tables: ReadonlyMap<string, Group>, view: TableView): T[] {
  if (view === "all" || tables.size === 0) return entries;
  let out: T[] | null = null;
  for (let i = 0; i < entries.length; i++) {
    const g = tables.get(entries[i]!.id);
    const away = g !== undefined && g.id !== view;
    if (away && out === null) out = entries.slice(0, i);
    else if (!away && out !== null) out.push(entries[i]!);
  }
  return out ?? entries;
}

/** How full a table is: its cards, and how many of its people have written one. */
export interface TableFill { cards: number; writers: number }
export function fillOf(tables: ReadonlyMap<string, Group>, entries: Iterable<Entry<Item>>): Map<string, TableFill> {
  const cards = new Map<string, number>();
  const writers = new Map<string, Set<string>>();
  for (const e of entries) {
    const g = tables.get(e.id);
    if (!g || e.value.t !== "card") continue;
    cards.set(g.id, (cards.get(g.id) ?? 0) + 1);
    const w = writers.get(g.id) ?? new Set<string>();
    if (e.value.by) w.add(e.value.by.id);
    writers.set(g.id, w);
  }
  const out = new Map<string, TableFill>();
  for (const [id, n] of cards) out.set(id, { cards: n, writers: writers.get(id)?.size ?? 0 });
  return out;
}

/**
 * The order the tables' cards come back in: one table after another, as they were dealt, and inside a table in the order
 * they were written. Each card gets its place and its table's.
 */
export function backOrder(entries: Iterable<Entry<Item>>, tables: ReadonlyMap<string, Group>, b: Breakout): Map<string, { i: number; table: number }> {
  const rank = new Map(b.groups.map((g, i) => [g.id, i] as const));
  const list: { id: string; table: number; at: number }[] = [];
  for (const e of entries) {
    const g = tables.get(e.id);
    if (g && e.value.t === "card") list.push({ id: e.id, table: rank.get(g.id) ?? 0, at: e.value.at });
  }
  list.sort((a, c) => a.table - c.table || a.at - c.at || (a.id < c.id ? -1 : a.id > c.id ? 1 : 0));
  const inTable = new Map<number, number>();
  const out = new Map<string, { i: number; table: number }>();
  for (const c of list) {
    const i = inTable.get(c.table) ?? 0;
    inTable.set(c.table, i + 1);
    out.set(c.id, { i, table: c.table });
  }
  return out;
}

// ---------------------------------------------------------------- words

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** "Asha", "Asha and Ben", "Asha, Ben and Kai", "Asha, Ben and 3 others". */
export function namesText(names: readonly string[], most = 3): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  if (names.length <= most) return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names.slice(0, most - 1).join(", ")} and ${plural(names.length - (most - 1), "other", "others")}`;
}

/** Where this person sits, in words: "You're at Fern with Asha and Ben.", "You're at Fern on your own for now." */
export function seatText(g: Group, people: readonly Person[], me: string): string {
  const others = people.filter((p) => p.id !== me).map((p) => p.name);
  return others.length === 0 ? `You're at ${g.name} on your own for now.` : `You're at ${g.name} with ${namesText(others)}.`;
}

/** A table's fill, in words: "No cards yet", "4 cards from 2 people". */
export function fillText(f: TableFill | undefined): string {
  if (!f || f.cards === 0) return "No cards yet";
  return `${plural(f.cards, "card", "cards")} from ${plural(f.writers, "person", "people")}`;
}

/** What the session hears when the tables start, for this person. */
export function startText(b: Breakout, seat: Group | null, people: readonly Person[], me: string, floating = false): string {
  const mins = Math.max(1, Math.round((b.ends - b.starts) / 60_000));
  const head = `Breakout groups have started: ${plural(b.groups.length, "table", "tables")} for ${plural(mins, "minute", "minutes")}.`;
  return seat ? `${head} ${seatText(seat, people, me)}` : floating ? `${head} You're floating between the tables.` : `${head} Pick a table to join.`;
}

/** What the session hears when everyone is back: "Everyone is back. 3 tables brought 14 cards." */
export function backText(b: Breakout, fills: ReadonlyMap<string, TableFill>): string {
  let cards = 0;
  let brought = 0;
  for (const g of b.groups) {
    const n = fills.get(g.id)?.cards ?? 0;
    cards += n;
    if (n > 0) brought++;
  }
  if (cards === 0) return "Everyone is back. No table wrote a card.";
  return `Everyone is back. ${plural(brought, "table", "tables")} brought ${plural(cards, "card", "cards")}.`;
}

/** How long the tables run, for the setup: "10 minutes". */
export const minutesText = (n: number): string => plural(n, "minute", "minutes");
