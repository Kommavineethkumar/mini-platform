// Chores shared with the team workspace or project in front: the rules, without a page or a room.
//
// The room "chores" holds small entries, and nobody writes over somebody else's:
//   c:<chore>              what the chore is; anyone may correct it, and fields merge
//   d:<chore>:<day>:<me>   "I did it on that day"
//   t:<chore>:<me>         "I take turns on it", whom I passed this turn to, and "I ask for a hand with this turn"
//   y:<chore>:<me>         "I do it this time" for whoever asked
//   h:<chore>:<day>:<me>   "Thank you" to whoever did it that day
//   p:<chore>:<me>         "I did these parts of it", for the time it is being done now
//   n:<chore>:<me>         "Whoever does it next should know this"
//   o:<chore>:<me>         "I am on it now", for that day
//   a:<me>                 "I am away on these days", for every chore here
// So two people can press Done in the same moment and both count, and whose word an entry is comes from the `by` the Portal
// recorded, not from the name written in it.
//
// Nobody is put in line by someone else: a person takes turns once they press the button. Anyone can take out somebody who is not
// there any more, whose turn would else stand for good, and who comes back presses the button again. The line is not kept anywhere. It follows
// from who did it: whoever did it longest ago is next, so doing it out of turn counts too, and nothing has to be moved along.
// Someone who is away is passed over, and a time it was done while they were away counts as if they had done it. So their turns do
// not wait in a heap for the day they are back.
// Whoever has the turn can ask for a hand. The first to offer has this turn, whether they take turns or not, and the line stays as it
// is: whoever asked did it longest ago, so they are soon next again. Both words are about one turn and count no more once it is done.
// A chore can have parts, so that several people do it together. Each ticks what they did, for this time only; with the last part it is
// done. Whoever finishes it writes down who did the other parts, and those have had their turn too, just before whoever finished it.
// Anyone can leave a note for next time ("The filter is nearly empty"), before or after they did it. It stands until the chore is done
// again: on a later day by anyone, or on the same day by somebody else after it was written.
// Whoever begins can say so, so that two people do not do the same thing. It is about now, not about the line: it moves no turn, and it
// counts no more once the chore is done or the day is over, so nobody has to take it back.
import { compareRows, problem, readChore, rowOf, type Chore, type ChoreRow, type PutOff } from "./core";
import { addDays, agoText, daysBetween, isDay, localDay } from "./days";

export const ROOM = "chores";
/** With DONES_KEPT entries each this stays under the 2,000 a room holds. */
export const SHARED_MAX = 60;
export const DONES_KEPT = 16;
/** Days from before it was shared that go along, so "usually every 5 weeks" still holds. Only days: notes stay with their writer. */
export const PAST_KEPT = 24;
const GONE_DAYS = 30;
/** How many days a thank-you is kept. */
const THANKS_KEPT = 60;
/** "Say thanks" is offered this long. */
export const THANKS_DAYS = 7;
const NAME_LENGTH = 200;
export const TIMES_KEPT = 6;
const LONGEST_AWAY = 366;
export const PARTS_MAX = 12;
const PART_LENGTH = 60;
const BEFORE_KEPT = 8;

export interface Person { id: string; name: string }
/** `log` is the days from before it was shared. */
export interface FactsValue { v: 1; name: string; every: number; unit: Chore["unit"]; fixed?: Chore["fixed"]; place?: string; notes?: string; months?: number[]; putOff?: PutOff; log: string[]; gone?: string; /** What it takes, each of which someone can do. */ parts?: string[]; /** Due for nobody until someone turns it on again. */ paused?: boolean; pausedBy?: PausedBy; /** Taken out of the turns by somebody else: whoever joined at that moment. With another one they joined again since. */ out?: { id: string; since: number }[] }
/** Who paused it, and the day they did. */
export interface PausedBy extends Person { day: string }
export interface DoneValue { name: string; note?: string; /** Who did the other parts. */ with?: Person[]; /** When it was marked done, for one that was written again since: a correction is not another time it was done. */ at?: number; /** The days it said before it was corrected. What others said of those days they said of this one. */ before?: string[] }
/** `round`: the last day it was done when these were ticked. Done since: they count no more. */
export interface PartsValue { name: string; round: string; parts: string[] }
export interface TurnValue { name: string; /** When they joined: the first of those who never did it goes first. */ since: number; /** `round`: the last day it was done when it was passed on. Done since: it counts no more. */ to?: Person & { round: string; at: number }; /** `round`: as in `to`. */ ask?: { round: string; note?: string } }
export interface ThanksValue { name: string }
/** `day`: when it was written. */
export interface NoteValue { name: string; day: string; note: string }
/** `round`: as in `to`. */
export interface OnItValue { name: string; day: string; round: string }
/** `for`: who asked. */
export interface HandValue { name: string; for: string; round: string }
/** Away from the first day until the day they are back, which is not one of the days away. */
export interface Away { from: string; until: string }
export interface AwayValue { name: string; /** Oldest first. The ones that are over say which turns passed them by. */ times: Away[] }
export type SharedValue = FactsValue | DoneValue | TurnValue | ThanksValue | AwayValue | HandValue | PartsValue | NoteValue | OnItValue;
export interface SharedEntry { id: string; value: SharedValue; by: string; at: number; pending?: true }

/** Beside this prefix and the id one's own chore had, this device keeps the id it got when it went to the team (shareOwn.ts). */
export const MOVED = "moved:";

export const factsId = (chore: string) => `c:${chore}`;
export const doneId = (chore: string, day: string, me: string) => `d:${chore}:${day}:${me}`;
export const turnId = (chore: string, me: string) => `t:${chore}:${me}`;
export const handId = (chore: string, me: string) => `y:${chore}:${me}`;
export const partsId = (chore: string, me: string) => `p:${chore}:${me}`;
export const noteId = (chore: string, me: string) => `n:${chore}:${me}`;
export const onItId = (chore: string, me: string) => `o:${chore}:${me}`;
export const awayId = (me: string) => `a:${me}`;
export const thanksId = (chore: string, day: string, me: string) => `h:${chore}:${day}:${me}`;

// ---------------------------------------------------------------- reading what others wrote

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const CHORE_ID = /^[a-z0-9]{4,40}$/;
const isName = (v: unknown): v is string => typeof v === "string" && v.length <= NAME_LENGTH;
// Control characters, and those that turn the text after them about.
const STEER = /[\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;
export const cleanName = (name: string): string => name.replace(STEER, " ").replace(/\s+/g, " ").trim() || "Someone";
export const myName = (name: string): string => name.slice(0, NAME_LENGTH).replace(/[\uD800-\uDBFF]$/, "");

const isAway = (v: unknown): v is Away => isObj(v) && isDay(v.from) && isDay(v.until) && v.from < v.until;

interface Key { kind: "a" | "c" | "d" | "t" | "h" | "y" | "p" | "n" | "o"; chore: string; day: string; who: string }
/** What an entry's id says. The person's own id comes last and may hold anything. */
export function keyOf(id: string): Key | null {
  const [kind, chore = "", ...rest] = id.split(":");
  if (kind === "a") return id.length > 2 ? { kind, chore: "", day: "", who: id.slice(2) } : null;
  if (!CHORE_ID.test(chore)) return null;
  if (kind === "c") return rest.length ? null : { kind, chore, day: "", who: "" };
  if (kind === "t" || kind === "y" || kind === "p" || kind === "n" || kind === "o") return rest.length ? { kind, chore, day: "", who: rest.join(":") } : null;
  if (kind !== "d" && kind !== "h") return null;
  const [day = "", ...who] = rest;
  return isDay(day) && who.length ? { kind, chore, day, who: who.join(":") } : null;
}

const isPausedBy = (v: unknown): boolean => isObj(v) && typeof v.id === "string" && isName(v.name) && typeof v.day === "string" && isDay(v.day);
const areParts = (v: unknown): v is string[] => Array.isArray(v) && v.length <= PARTS_MAX && v.every((p) => typeof p === "string" && p.length <= PART_LENGTH);
const isPerson = (v: unknown): v is Person => isObj(v) && typeof v.id === "string" && isName(v.name);

/** For the room: why a value is not one of ours, or null. An older Portal leaves `null` where one of two changes took a field out. */
export function entryProblem(id: string, value: unknown): string | null {
  const key = keyOf(id);
  if (!key) return "id";
  if (!isObj(value) || !isName(value.name)) return "name";
  if (key.kind === "c") return readChore({ ...value, id: key.chore, logNotes: {} }) && value.name.length <= 80 && (value.gone == null || isDay(value.gone)) && (value.parts == null || areParts(value.parts)) && (value.pausedBy == null || isPausedBy(value.pausedBy)) ? null : "not a chore";
  if (key.kind === "d") return value.note !== undefined && !(typeof value.note === "string" && value.note.length <= 300) ? "note" : value.at !== undefined && typeof value.at !== "number" ? "at" : value.before !== undefined && !(Array.isArray(value.before) && value.before.length <= BEFORE_KEPT && value.before.every(isDay)) ? "before" : value.with === undefined || (Array.isArray(value.with) && value.with.length <= PARTS_MAX && value.with.every(isPerson)) ? null : "with";
  if (key.kind === "p") return typeof value.round === "string" && areParts(value.parts) ? null : "parts";
  if (key.kind === "h") return null;
  if (key.kind === "n") return isDay(value.day) && typeof value.note === "string" && value.note.trim() && value.note.length <= 300 ? null : "note";
  if (key.kind === "o") return isDay(value.day) && typeof value.round === "string" ? null : "day";
  if (key.kind === "a") return Array.isArray(value.times) && value.times.length <= TIMES_KEPT && value.times.every(isAway) ? null : "times";
  if (key.kind === "y") return typeof value.for === "string" && typeof value.round === "string" ? null : "for";
  if (typeof value.since !== "number" || !Number.isFinite(value.since)) return "since";
  const { to, ask } = value;
  if (ask !== undefined && !(isObj(ask) && typeof ask.round === "string" && (ask.note === undefined || (typeof ask.note === "string" && ask.note.length <= 300)))) return "ask";
  return to === undefined || (isObj(to) && typeof to.id === "string" && isName(to.name) && typeof to.round === "string" && typeof to.at === "number") ? null : "to";
}

// ---------------------------------------------------------------- one shared chore

export interface SharedDone { day: string; /** Absent for a day from before it was shared. */ by?: Person; /** Who did the other parts of it. */ with?: Person[]; note?: string; mine: boolean; thanks: Person[] }
export interface SharedChore {
  chore: Chore; facts: FactsValue; row: ChoreRow;
  /** Newest first. */
  history: SharedDone[];
  /** Those who take turns, whoever is next first, and those who are away last. */
  line: Person[];
  /** Nobody while everyone who takes turns is away. */
  turn?: Person;
  /** The day each of the line who is away today is back. */
  back: ReadonlyMap<string, string>;
  /** Who passed this turn on. */
  passedBy?: Person;
  /** Whoever has the turn asks for a hand, and nobody has offered yet. */
  asks?: { by: Person; note?: string };
  /** Whom `turn` does it for this time, after they asked, and what they said with it. */
  helps?: Person & { note?: string };
  /** Who is doing it now. */
  on?: Person;
  /** The last day it was done, or "". */
  round: string;
  /** What it takes, and who did which this time. Empty for a chore without parts. */
  parts: { name: string; by: Person[] }[];
  /** Nobody has the turn, asks for a hand or is on it while it is paused. */
  pausedBy?: PausedBy;
  /** What people left for whoever does it next, the first to write first. */
  notes: { by: Person; day: string; note: string }[];
}

const awayOn = (times: readonly Away[] | undefined, day: string): Away | undefined => times?.find((t) => t.from <= day && day < t.until);

/** Whoever did it longest ago is first; someone who never did is ahead of those who have, the first to join before the others. A day
 *  somebody else did it while a person was away counts for that person too, just behind whoever really did it, and so it does for
 *  whoever did a part of it. */
function lineOf(turns: readonly (Person & { since: number })[], dones: readonly { day: string; who: string; with: readonly string[] }[], away: ReadonlyMap<string, readonly Away[]>): Person[] {
  const last = (p: Person) => dones.map((e) => (e.who === p.id ? `${e.day}+` : e.with.includes(p.id) ? `${e.day}*` : awayOn(away.get(p.id), e.day) ? e.day : "")).sort().pop() ?? "";
  return turns.map((p) => ({ p, last: last(p) })).sort((a, b) => (a.last < b.last ? -1 : a.last > b.last ? 1 : a.p.since - b.p.since || (a.p.id < b.p.id ? -1 : 1))).map(({ p }) => ({ id: p.id, name: p.name }));
}

/** The days away that a person has told the others about and that are not over: now, or still to come. */
export function awayOf(entries: readonly SharedEntry[], who: string | undefined, today: string): Away | undefined {
  const e = who === undefined ? undefined : entries.find((x) => x.id === awayId(who) && x.by === who);
  return (e?.value as AwayValue | undefined)?.times.find((t) => t.until > today);
}
/** What to write for the days away, or for none: the ones that are over stay, for the turns that passed by then. */
export function awayTimes(was: AwayValue | undefined, next: Away | null, today: string): Away[] {
  const over = (was?.times ?? []).flatMap((t) => (t.until <= today ? [t] : !next && t.from < today ? [{ from: t.from, until: today }] : []));
  if (!next) return over;
  if (!isAway(next)) throw problem("The day you are back comes after the day you leave.");
  if (next.until <= today) throw problem("Pick a day after today to be back.");
  if (daysBetween(next.from, next.until) > LONGEST_AWAY) throw problem("Pick days within one year.");
  return [...over, next].slice(-TIMES_KEPT);
}

const isOut = (f: FactsValue, who: string, since: number): boolean => Array.isArray(f.out) && f.out.some((o) => o?.id === who && o.since === since);
/** What to write to take a person out of the turns of a chore. Those before them who left or joined again since are let go of. */
export const outWith = (f: FactsValue, who: string, sinceOf: (who: string) => number | undefined): FactsValue["out"] =>
  [...(Array.isArray(f.out) ? f.out : []).filter((o) => o?.id !== who && o?.since !== undefined && sinceOf(o.id) === o.since), { id: who, since: sinceOf(who) ?? 0 }];

export function readShared(entries: readonly SharedEntry[], me: string | undefined, today: string): SharedChore[] {
  const facts = new Map<string, FactsValue>(), rest = new Map<string, { key: Key; e: SharedEntry }[]>(), away = new Map<string, readonly Away[]>();
  for (const e of entries) {
    const key = keyOf(e.id);
    if (!key) continue;
    if (key.kind === "c") facts.set(key.chore, e.value as FactsValue);
    // An entry in someone's name that somebody else wrote is nobody's word.
    else if (key.who !== e.by) continue;
    else if (key.kind === "a") away.set(key.who, (e.value as AwayValue).times);
    else rest.set(key.chore, [...(rest.get(key.chore) ?? []), { key, e }]);
  }
  return [...facts].flatMap(([id, f]) => {
    if (f.gone) return [];
    const own = rest.get(id) ?? [];
    const person = (x: { key: Key; e: SharedEntry }): Person => ({ id: x.key.who, name: cleanName(x.e.value.name) });
    // A clock ahead of this one may have written tomorrow; it counts once that day is here.
    const helpers = (x: { key: Key; e: SharedEntry }): Person[] => ((x.e.value as DoneValue).with ?? []).filter((p) => p.id !== x.key.who).map((p) => ({ id: p.id, name: cleanName(p.name) }));
    const dones = own.filter((x) => x.key.kind === "d" && x.key.day <= addDays(today, 1));
    const thanks = own.filter((x) => x.key.kind === "h");
    const past = f.log.filter((d) => isDay(d) && d <= today);
    const days = [...new Set([...past, ...dones.map((x) => (x.key.day > today ? today : x.key.day))])].sort();
    // Whole, also when it is tomorrow already where somebody did it: everybody has to mean the same time.
    const round = [...past, ...dones.map((x) => x.key.day)].sort().pop() ?? "", before = (x: { e: SharedEntry }): readonly string[] => (x.e.value as DoneValue).before ?? [];
    // Whether something was said about the time it was last done. The day of that may have been corrected since, or go before another one now.
    const isRound = (r: string | null | undefined): boolean => r === round || (!!r && dones.some((x) => before(x).includes(r) && (x.key.day === round || r > round)));
    const putOff = f.putOff && round && isRound(f.putOff.from) ? { ...f.putOff, from: days[days.length - 1] ?? null } : f.putOff;
    const chore = readChore({ ...f, putOff, id, log: days, logNotes: {} });
    if (!chore) return [];
    const history: SharedDone[] = [
      ...dones.map((x) => ({
        day: x.key.day, by: person(x), mine: x.key.who === me, ...((x.e.value as DoneValue).note ? { note: (x.e.value as DoneValue).note } : {}), ...(helpers(x).length ? { with: helpers(x) } : {}),
        thanks: thanks.filter((t) => (t.key.day === x.key.day || before(x).includes(t.key.day)) && t.key.who !== x.key.who).sort((a, b) => a.e.at - b.e.at).map(person),
      })),
      ...past.filter((d) => !dones.some((x) => x.key.day === d)).map((day) => ({ day, mine: false, thanks: [] })),
    ].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
    const turns = own.filter((x) => x.key.kind === "t" && !isOut(f, x.key.who, (x.e.value as TurnValue).since));
    const line = lineOf(turns.map((x) => ({ ...person(x), since: (x.e.value as TurnValue).since })), dones.map((x) => ({ day: x.key.day, who: x.key.who, with: helpers(x).map((p) => p.id) })), away);
    const back = new Map(line.flatMap((p) => { const t = awayOn(away.get(p.id), today); return t ? [[p.id, t.until] as const] : []; })), here = line.filter((p) => !back.has(p.id));
    // Only whoever has the turn can pass it on, so the newest word about this round is the one that holds.
    const passed = turns.flatMap((x) => { const to = (x.e.value as TurnValue).to; return to && isRound(to.round) && here.some((p) => p.id === to.id) ? [{ from: person(x), to }] : []; }).sort((a, b) => b.to.at - a.to.at)[0];
    const holder = (passed && here.find((p) => p.id === passed.to.id)) ?? here[0];
    const ask = (turns.find((x) => x.key.who === holder?.id)?.e.value as TurnValue | undefined)?.ask, asked = holder && isRound(ask?.round) ? ask : undefined;
    // Two may offer in the same moment: the Portal's clock says who was first.
    const helper = asked && own.filter((x) => x.key.kind === "y" && x.key.who !== holder?.id && (x.e.value as HandValue).for === holder?.id && isRound((x.e.value as HandValue).round)).sort((a, b) => a.e.at - b.e.at || (a.key.who < b.key.who ? -1 : 1))[0];
    const turn = helper ? person(helper) : holder;
    // Of two who began in the same moment, the Portal's clock says who was first. Further east it is tomorrow already, and further west still
    // yesterday: it holds for as long as it is the same day here as when it was said.
    const on = own.filter((x) => x.key.kind === "o" && isRound((x.e.value as OnItValue).round) && ((x.e.value as OnItValue).day >= today || localDay(x.e.at) >= today)).sort((a, b) => a.e.at - b.e.at || (a.key.who < b.key.who ? -1 : 1))[0];
    const ticked = own.filter((x) => x.key.kind === "p" && isRound((x.e.value as PartsValue).round)).sort((a, b) => a.e.at - b.e.at);
    const parts = [...new Set((f.parts ?? []).filter((n) => n.trim()).map(cleanName))].map((name) => ({ name, by: ticked.filter((x) => (x.e.value as PartsValue).parts.includes(name)).map(person) }));
    const markedAt = ({ e }: { e: SharedEntry }) => Math.min((e.value as DoneValue).at ?? e.at, e.at);
    const doneSince = (x: { key: Key; e: SharedEntry }, day: string) => dones.some((d) => d.key.day > day || (d.key.day === day && d.key.who !== x.key.who && markedAt(d) > x.e.at));
    const notes = own.filter((x) => x.key.kind === "n" && !doneSince(x, (x.e.value as NoteValue).day)).sort((a, b) => a.e.at - b.e.at).map((x) => ({ by: person(x), day: (x.e.value as NoteValue).day, note: (x.e.value as NoteValue).note }));
    const still = { chore, facts: f, row: rowOf(chore, today), history, back, round, parts, notes };
    if (chore.paused) return [{ ...still, line, ...(f.pausedBy ? { pausedBy: { ...f.pausedBy, name: cleanName(f.pausedBy.name) } } : {}) }];
    return [{ ...still, line: [...here.filter((p) => p.id === turn?.id), ...here.filter((p) => p.id !== turn?.id), ...line.filter((p) => back.has(p.id))], ...(turn ? { turn } : {}), ...(passed && !helper && passed.from.id !== turn?.id ? { passedBy: passed.from } : {}),
      ...(helper && holder ? { helps: { ...holder, ...(asked?.note ? { note: asked.note } : {}) } } : asked && holder ? { asks: { by: holder, ...(asked.note ? { note: asked.note } : {}) } } : {}), ...(on ? { on: person(on) } : {}) }];
  }).sort((a, b) => compareRows(a.row, b.row));
}

/** It is due, it is this person's turn, and nobody else is on it. */
export const waitsFor = (c: SharedChore, me: string): boolean => c.row.status === "due" && c.turn?.id === me && (!c.on || c.on.id === me);
/** How many are due and wait for this person, for the morning reminder. */
export const waitingFor = (entries: readonly SharedEntry[], me: string, today: string): number =>
  readShared(entries, me, today).filter((c) => waitsFor(c, me)).length;

// ---------------------------------------------------------------- words

const youOr = (p: Person, me: string | undefined, you = "you") => (p.id === me ? you : p.name);
/** "Asha", "Asha and you", "Asha, Ben and 2 others". */
export function namesText(people: readonly Person[], me: string | undefined): string {
  const names = [...people].sort((a, b) => Number(a.id === me) - Number(b.id === me)).map((p) => youOr(p, me));
  if (names.length <= 3) return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} others`;
}
/** "Ben is on it", "Your turn", "Ben's turn", "Ben asks for a hand", "Asha does it for Ben", or nothing: with one person in the line there is nobody to take turns with. */
export function turnText(c: Pick<SharedChore, "turn" | "line" | "asks" | "helps" | "on">, me: string | undefined): string | undefined {
  const { turn, asks, helps, on } = c;
  if (on) return on.id === me ? "You are on it" : `${on.name} is on it`;
  if (asks) return asks.by.id === me ? "You asked for a hand" : `${asks.by.name} asks for a hand`;
  if (turn && helps) return turn.id === me ? `You do it for ${helps.name}` : `${turn.name} does it for ${youOr(helps, me)}`;
  return !turn || c.line.length < 2 ? undefined : turn.id === me ? "Your turn" : `${turn.name}'s turn`;
}
/** Whether this person can ask for a hand with it, or give one. */
export const handFor = (c: SharedChore | undefined, me: string): "ask-hand" | "help" | undefined =>
  !c || c.helps ? undefined : c.asks ? (c.asks.by.id === me ? undefined : "help") : c.turn?.id === me ? "ask-hand" : undefined;
/** Whether this person can say that they are on it, or take that back. For whoever asked for a hand there is "I'll do it". */
export const onItFor = (c: SharedChore | undefined, me: string): "on-it" | "not-on-it" | undefined =>
  !c || c.row.status === "paused" || c.row.doneToday || (c.asks && !c.on) ? undefined : !c.on ? "on-it" : c.on.id === me ? "not-on-it" : undefined;
/** "Paused by Ben, 3 days ago", for a paused one. */
export const pausedText = ({ pausedBy: p }: Pick<SharedChore, "pausedBy">, me: string | undefined, today: string): string => (p ? `Paused by ${youOr(p, me)}, ${doneWhen(p.day, today)}` : "Paused");
export const helping = (c: SharedChore): string => `You do it for ${c.asks?.by.name ?? "them"} this time: ${c.chore.name}`;
/** "last done yesterday by Ben" */
export function lastText(c: SharedChore, me: string | undefined): string | undefined {
  if (!c.row.last) return undefined;
  const all = c.history.filter((h) => h.day >= c.round).flatMap((h) => [...(h.by ? [h.by] : []), ...(h.with ?? [])]), who = [...new Map(all.map((p) => [p.id, p])).values()];
  return who.length ? `${c.row.last} by ${namesText(who, me)}` : c.row.last;
}
/** "2 of 4 parts done", or nothing while nobody has begun or once it is done. */
export function partsText(c: SharedChore): string | undefined {
  const done = c.parts.filter((p) => p.by.length).length;
  return !done || c.row.doneToday ? undefined : done === c.parts.length ? "All parts done" : `${done} of ${c.parts.length} parts done`;
}
/** "Note from Ben", for a note that someone else left for next time. */
export function noteText(c: SharedChore, me: string | undefined): string | undefined {
  const from = c.notes.filter((n) => n.by.id !== me).map((n) => n.by);
  return from.length ? `Note from ${namesText(from, me)}` : undefined;
}
/** Who did a part of it this time, besides this person. */
export const partners = (c: SharedChore, me: string): Person[] => [...new Map(c.parts.flatMap((p) => p.by).filter((p) => p.id !== me).map((p) => [p.id, p])).values()];
/** What the others said about the last time this person did it, for a week. */
export function thanksForMe(c: SharedChore, me: string | undefined, today: string): string | undefined {
  const mine = c.history.find((h) => h.mine);
  return mine?.thanks.length && daysBetween(mine.day, today) <= THANKS_DAYS ? `${namesText(mine.thanks, me)} said thank you` : undefined;
}
/** The times someone else did it that this person may still thank them for: the newest day only. */
export const mayThank = (h: SharedDone, c: SharedChore, me: string | undefined, today: string): boolean =>
  !!h.by && !h.mine && h.day >= c.round && daysBetween(h.day, today) <= THANKS_DAYS && !h.thanks.some((p) => p.id === me);
export const doneWhen = (day: string, today: string): string => (day >= today ? "today" : agoText(day, today));

// ---------------------------------------------------------------- what a change writes

export type SharedOp = { op: "set"; id: string; value: SharedValue; base?: SharedValue; ifSeq?: number } | { op: "del"; id: string; ifSeq?: number };

export function factsOf(c: Chore): FactsValue {
  const { v, name, every, unit, fixed, place, notes, months, putOff, paused, log } = c;
  return { v, name, every, unit, log: log.slice(-PAST_KEPT), ...(fixed ? { fixed } : {}), ...(place ? { place } : {}), ...(notes ? { notes } : {}), ...(months ? { months } : {}), ...(putOff ? { putOff } : {}), ...(paused ? { paused } : {}) };
}

const KNOWN: ReadonlySet<string> = new Set(["v", "name", "every", "unit", "fixed", "place", "notes", "months", "putOff", "log", "gone", "parts"]);
/** What a newer version wrote there: it stays when this one changes the rest. */
export const unknownOf = (f: FactsValue): object => Object.fromEntries(Object.entries(f).filter(([k]) => !KNOWN.has(k)));

export function checkRoom(have: number, adding = 1): void {
  if (have + adding > SHARED_MAX) throw problem(`At most ${SHARED_MAX} chores can be shared in one place. Take one off the shared list first.`, "conflict");
}

/** One part on each line, as a person types them. */
export function readParts(text: string): string[] {
  const lines = text.split("\n").map((l) => l.replace(STEER, " ").replace(/^\s*[-*•]\s+/, "").replace(/\s+/g, " ").trim()).filter(Boolean);
  const all = lines.filter((l, i) => lines.findIndex((x) => x.toLowerCase() === l.toLowerCase()) === i);
  const long = all.find((l) => l.length > PART_LENGTH);
  if (long) throw problem(`A part can be ${PART_LENGTH} letters long at most. Shorten “${long.slice(0, 20)}…”.`);
  if (all.length > PARTS_MAX) throw problem(`A chore can have ${PARTS_MAX} parts at most. Put some of them together.`);
  return all;
}

/** Marks it done, and lets go of this person's own entries that are too old to matter. */
export function doneOps(entries: readonly SharedEntry[], chore: string, day: string, me: Person, note: string, others: readonly Person[] = []): SharedOp[] {
  const old = entries.flatMap((e) => { const k = keyOf(e.id); return k && k.chore === chore && k.who === me.id && e.by === me.id && (k.kind === "d" || k.kind === "h") ? [k] : []; });
  const kept = old.filter((k) => k.kind === "d" && k.day !== day).map((k) => k.day).sort().slice(-(DONES_KEPT - 1));
  const stale = old.filter((k) => (k.kind === "d" ? k.day !== day && !kept.includes(k.day) : daysBetween(k.day, day) > THANKS_KEPT));
  const before = (entries.find((e) => e.id === doneId(chore, day, me.id) && e.by === me.id)?.value as DoneValue | undefined)?.before;
  return [
    { op: "set", id: doneId(chore, day, me.id), value: { name: myName(me.name), ...(note ? { note } : {}), ...(others.length ? { with: others.slice(0, PARTS_MAX) } : {}), ...(before ? { before } : {}) } },
    ...stale.map((k): SharedOp => ({ op: "del", id: k.kind === "d" ? doneId(chore, k.day, me.id) : thanksId(chore, k.day, me.id) })),
  ];
}

// The Portal gives fields back in its own order.
const said = (x: unknown): string | undefined => JSON.stringify(x ?? undefined, (_, v: unknown) => (isObj(v) ? Object.fromEntries(Object.entries(v).sort(([p], [q]) => (p < q ? -1 : 1))) : v));
type Field = keyof FactsValue;
/** Fields that only say something together. */
const TOGETHER: readonly (readonly Field[])[] = [["every", "unit"], ["paused", "pausedBy"]];
const reads = (f: FactsValue, fields: readonly Field[]): string => fields.map((k) => said(f[k]) ?? "").join();
/** What a change touched, and which of that someone else changed since. */
export function factsSince(was: FactsValue, made: FactsValue, now: FactsValue): { mine: (readonly Field[])[]; theirs: (readonly Field[])[] } {
  const single = ([...new Set([...Object.keys(was), ...Object.keys(made)])] as Field[]).filter((k) => !TOGETHER.some((t) => t.includes(k)));
  const mine = [...single.map((k) => [k]), ...TOGETHER].filter((k) => reads(was, k) !== reads(made, k));
  return { mine, theirs: mine.filter((k) => reads(now, k) !== reads(made, k) && reads(now, k) !== reads(was, k)) };
}
/** Takes one change back, field by field: what someone else changed since stays theirs. */
export function factsBack(was: FactsValue, made: FactsValue, now: FactsValue): FactsValue {
  const next: Record<string, unknown> = { ...now }, { mine, theirs } = factsSince(was, made, now);
  for (const k of mine.filter((x) => !theirs.includes(x)).flat()) if (was[k] == null) delete next[k]; else next[k] = was[k];
  return next as unknown as FactsValue;
}
/** An entry as it goes back in, or to another day: when it was marked done, and what day it said, go along. */
export function doneAgain({ value, at }: Pick<SharedEntry, "value" | "at">, day?: { was: string; now: string }): DoneValue {
  const done = value as DoneValue, before = [...new Set([...(done.before ?? []), ...(day ? [day.was] : [])])].filter((d) => d !== day?.now).slice(-BEFORE_KEPT), first = done.at ?? at;
  return { name: done.name, ...(done.note ? { note: done.note } : {}), ...(done.with ? { with: done.with } : {}), ...(first ? { at: first } : {}), ...(before.length ? { before } : {}) };
}

/** From this many entries on, the oldest days go: a room holds 2,000, and then nobody could mark anything done. */
const FULL_FROM = 1500;
/** What nobody needs any more: everything of the chores that were taken off the list a month ago, thanks of two months ago, and in a
 *  room that is nearly full all but the last days each chore was done, whoever did it. */
export function goneOps(entries: readonly SharedEntry[], today: string): SharedOp[] {
  const gone = new Set(entries.flatMap((e) => { const k = keyOf(e.id), f = e.value as FactsValue; return k?.kind === "c" && f.gone && daysBetween(f.gone, today) > GONE_DAYS ? [k.chore] : []; }));
  const last = new Map<string, string[]>();
  if (entries.length >= FULL_FROM) for (const e of entries) { const k = keyOf(e.id); if (k?.kind === "d") last.set(k.chore, [...(last.get(k.chore) ?? []), k.day]); }
  for (const [chore, days] of last) last.set(chore, days.sort().slice(-DONES_KEPT));
  const over = (k: Key): boolean => gone.has(k.chore) || (k.kind === "h" && daysBetween(k.day, today) > THANKS_KEPT) || (k.kind === "d" && k.day < (last.get(k.chore)?.[0] ?? ""));
  return entries.filter((e) => { const k = keyOf(e.id); return !!k && over(k); }).map((e) => ({ op: "del", id: e.id }));
}
