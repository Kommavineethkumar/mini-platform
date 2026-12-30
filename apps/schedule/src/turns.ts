// Take turns: who leads each date of a repeating shared event, in the room of its agenda (talk.ts). Pure: useTurns.ts writes,
// TurnsView.tsx draws, the worker reads its copy for the Agent. Three more kinds of entry:
//
//   g~<event>                 the turns of one series. One entry, so a change of them is made whole or not at all
//   v~<key>~<author>          one swap: two turns trade their people. Only the person who passed theirs on makes one
//   n~<event>~<start>         a date that was deleted after it had begun, so its turn was taken
//
// The rule. An order (`Order`) holds from its first date until the first date of the next one. Its dates are counted from there,
// by the calendar and never by hours, and turn n belongs to person n of the order, round and round. So:
//   - a date deleted while it was ahead is not counted: everyone after it moves up by one, and nobody leads twice in a row for it
//   - a date deleted after it began keeps its number (`n~`), so the dates after it stay as they were
//   - a date changed alone (`l~`, talk.ts) keeps its number and who leads it, whenever it is now
//   - a series that moves takes its turns along; from "this and later" on, the new series counts on with the same order
//   - changing the order, or somebody leaving, starts a new order at the next date that has not begun: what has passed stays
//   - a swap is about two turns of one order, taken in the sequence the Portal stored them. It counts only while each of the two
//     still leads the turn they give, so of two that cross only the first does; and never beyond the order it was made in
import { dayOfReply } from "./replies";
import { dayLabel, samePerson } from "./freeTime";
import { addDays, dayFromKey, dayKey, dayOn, firstIndexFrom, indexOfDay, lastDay, nthDay, startOfDay, startOnDay, type Person, type ScheduleEvent } from "./model";
import { BATCH_MAX, DAY, KEEP_DAYS, KEEP_LEFT_DAYS, NAME_MAX, cut, homesOf, isPlace, isRecord, oneLine, type Link, type Place, type TalkEntry } from "./talk";

export const TAKERS_MAX = 30;
/** How many orders one series remembers: the one that holds, and those the last dates went by. */
const ORDERS_MAX = 12;

/** `team`: they could change things in this workspace when they were chosen, so once they cannot they have left. */
export interface Taker extends Person { team?: true }
export interface Order { key: string; /** The first date it holds for, and when the series began then. */ start: number; of: number; /** The number of that date's turn. */ first: number; people: Taker[] }
export interface TurnsKept { name: string; at: number; orders: Order[] }
export interface Swap { turns: string; a: number; b: number; from: Person; to: Person; name: string; at: number }
export type TurnsValue = TurnsKept | Swap | Place;
export type TurnsOp = { op: "set"; id: string; value: TurnsValue; ifSeq?: number } | { op: "del"; id: string; ifSeq?: number };

const TURNS_ID = /^[gvn]~/, KEY = /^[A-Za-z0-9-]{8,64}$/, SWAP_ID = /^v~[A-Za-z0-9-]{8,64}~/;
export const isTurnsId = (id: string): boolean => TURNS_ID.test(id);
export const turnsId = (event: string): string => `g~${event}`;
export const swapId = (key: string, author: string): string => `v~${key}~${author}`;
export const heldId = (event: string, start: number): string => `n~${event}~${Math.abs(start).toString(36)}`;
const isSwapOf = (id: string, by: string): boolean => !!by && SWAP_ID.exec(id)?.[0].length === id.length - by.length && id.endsWith(by);

const isCount = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0;
const isName = (x: unknown): boolean => typeof x === "string" && x.length <= NAME_MAX;
const isPerson = (x: unknown): x is Person => isRecord(x) && typeof x.id === "string" && x.id.length > 0 && x.id.length <= 200 && isName(x.name);
const isOrder = (x: unknown): x is Order => isRecord(x) && typeof x.key === "string" && KEY.test(x.key) && Number.isSafeInteger(x.start) && Number.isSafeInteger(x.of) && isCount(x.first)
  && Array.isArray(x.people) && x.people.length <= TAKERS_MAX && x.people.every(isPerson) && new Set(x.people.map((p) => p.id)).size === x.people.length;

export function turnsProblem(id: string, value: unknown): string | null {
  if (!isRecord(value)) return "This must be an object.";
  if (id.startsWith("n~")) return isPlace(value) ? null : "This date is not valid.";
  if (!isName(value.name) || !Number.isFinite(value.at)) return "These turns are not valid.";
  if (id.startsWith("g~")) return Array.isArray(value.orders) && value.orders.length > 0 && value.orders.length <= ORDERS_MAX && value.orders.every(isOrder) ? null : "These turns are not valid.";
  return typeof value.turns === "string" && KEY.test(value.turns) && isCount(value.a) && isCount(value.b) && value.a !== value.b && isPerson(value.from) && isPerson(value.to) ? null : "This swap is not valid.";
}

// ------------------------------------------------------------------ reading

/** One date of a series that is there: `event` and `day` are where it is now, which for one changed alone is its own event. */
export interface TurnDate { event: string; day: string; start: number }
export interface Offer { person: Person; turn: number; date: TurnDate }
/** Who leads one date, and what can be done with it. */
export interface Turn {
  /** The series whose turns these are, and the number of this one in its order. */
  series: string; key: string; n: number; date: TurnDate;
  leader: Taker | null;
  /** The leader is not on this date's own event. */
  absent: boolean;
  /** Has not begun. */
  ahead: boolean;
  swap: { id: string; seq: number; pending: boolean; by: string; from: Person; to: Person; /** The other of the two dates, when it is there. */ other: TurnDate | null; /** Both are ahead and nothing was built on it. */ undo: boolean } | null;
}
export interface Series {
  event: string;
  /** What is stored: null while nobody turned it on. */
  kept: { value: TurnsKept; seq: number; pending: boolean } | null;
  /** The next date that has not begun: from here on the order can change. Null when there is none. */
  next: TurnDate | null;
  /** That date as the series has it, which is what an order begins with. */
  from: Pick<Place, "start" | "of"> | null;
  /** Everyone who takes turns, whoever is next first. */
  people: readonly Taker[];
  /** Somebody in the stored order is gone: this is what goes in its place. */
  gone: readonly Taker[];
  /** When the first date with a turn is still to come. */
  begins: TurnDate | null;
}
export interface Turns {
  /** The turns of the series an event is or was one date of; null when it is neither. */
  series: (event: string) => Series | null;
  of: (event: string, day: string) => Turn | null;
  /** The others who could take this turn, each with the date they would give for it: their next one. */
  offers: (turn: Turn) => Offer[];
  /** The next dates of a series that have not begun, at most `count`: what an order would give to whom. */
  ahead: (event: string, count: number) => TurnDate[];
  /** The series that take turns. */
  all: readonly Series[];
  /** The series one event is a single date of, and which. */
  alone: (event: string) => { series: string; day: string; place: Place } | null;
  /** Whether a swap still says who leads something. */
  counts: (swap: string) => boolean;
}

interface Read { id: string; event: ScheduleEvent; whole: ScheduleEvent; kept: Series["kept"]; orders: (Order & { at: number })[]; /** Deleted dates that have no turn, by index, in order. */ out: number[]; alone: Map<string, string>; next: number | null; gone: Taker[]; last: number }
interface Trade { id: string; seq: number; pending: boolean; by: string; swap: Swap }

const repeats = (e: ScheduleEvent): boolean => (e.repeat ?? "none") !== "none";
const people = (e: ScheduleEvent): Person[] => [e.host, ...e.attendees];
const isOn = (e: ScheduleEvent, p: Person): boolean => people(e).some((q) => samePerson(p, q));

/** Which date of a series something kept for one of its dates is about; the one that comes there, when the series now falls on other days. */
function indexNear(e: ScheduleEvent, place: Pick<Place, "start" | "of">): number {
  const day = dayFromKey(dayOfReply(e, place) ?? ""), k = day === null ? null : indexOfDay(e, day);
  // The length of a month can put a moved date a day or three from where its first one went.
  return k ?? firstIndexFrom(e, addDays(dayOn(e, place.start + (e.start - place.of)), e.repeat === "monthly" || e.repeat === "yearly" ? -3 : 0));
}

/** `left`: people who are no longer in the workspace, when that is known. `now` decides which dates have begun. */
export function readTurns(entries: readonly TalkEntry[], events: ReadonlyMap<string, ScheduleEvent>, o: { now: number; left?: (p: Taker) => boolean; names?: ReadonlyMap<string, string> }): Turns {
  const { now } = o, left = o.left ?? (() => false);
  const good = entries.filter((e) => isTurnsId(e.id) && turnsProblem(e.id, e.value) === null);
  const kept = new Map(good.filter((e) => e.id.startsWith("g~")).map((e) => [e.id.slice(2), e]));

  // Where a date stands in its series, wherever the series went; not where it went by itself.
  const home = homesOf(entries.filter((e) => !e.id.startsWith("l~") || (e.value as Link | null)?.onwards), events);
  const alone = new Map<string, { series: string; day: string; place: Place }>(), counted = new Map<string, Set<string>>(), aloneOn = new Map<string, Map<string, string>>();
  const count = (series: string, day: string) => counted.set(series, (counted.get(series) ?? new Set()).add(day));
  for (const e of entries) {
    const id = e.id.slice(2), mark = e.id.startsWith("n~");
    if (!isRecord(e.value) || !isPlace(e.value) || !(mark || e.id.startsWith("l~"))) continue;
    const link = e.value as unknown as Link, itself = events.get(id);
    if (!mark && (link.onwards || !itself || repeats(itself))) continue;
    const at = home(link);
    // One that is back in its series is no date by itself.
    if (!at || (!mark && at.on)) continue;
    count(at.event, at.day);
    if (mark) continue;
    alone.set(id, { series: at.event, day: at.day, place: { event: link.event, start: link.start, of: link.of } });
    aloneOn.set(at.event, (aloneOn.get(at.event) ?? new Map()).set(at.day, id));
  }

  const trades = new Map<string, Trade[]>();
  for (const e of good) {
    const swap = e.value as Swap;
    // A typed name belongs to nobody the Portal knows, so whoever leads under it may pass it on.
    if (!isSwapOf(e.id, e.by) || (swap.from.id !== e.by && !swap.from.id.startsWith("name:"))) continue;
    trades.set(swap.turns, [...(trades.get(swap.turns) ?? []), { id: e.id, seq: e.seq, pending: !!e.pending, by: e.by, swap }]);
  }
  // What was not stored yet comes last.
  for (const list of trades.values()) list.sort((x, y) => Number(x.pending) - Number(y.pending) || x.seq - y.seq || (x.id < y.id ? -1 : 1));
  const settled = new Map<string, { who: Map<number, Taker>; by: Map<number, Trade>; used: Set<string> }>();
  /** Who leads which turn of an order after its swaps, and the last swap that said so. */
  const settle = (order: Order) => {
    const had = settled.get(order.key);
    if (had) return had;
    const who = new Map<number, Taker>(), by = new Map<number, Trade>(), used = new Set<string>();
    settled.set(order.key, { who, by, used });
    for (const t of trades.get(order.key) ?? []) {
      const { a, b, from, to } = t.swap, pa = leads(order, a, who), pb = leads(order, b, who);
      if (!pa || !pb || pa.id !== from.id || pb.id !== to.id) continue;
      who.set(a, pb).set(b, pa);
      by.set(a, t).set(b, t);
      used.add(t.id);
    }
    return { who, by, used };
  };
  const leads = (order: Order, n: number, who: ReadonlyMap<number, Taker> = settle(order).who): Taker | null => who.get(n) ?? order.people[n % order.people.length] ?? null;
  const called = (p: Taker): Taker => { const name = o.names?.get(p.id); return name && name !== p.name ? { ...p, name } : p; };

  function build(id: string, event: ScheduleEvent): Read {
    const { skipped: _skipped, ...whole } = event, entry = kept.get(id), value = entry?.value as TurnsKept | undefined;
    const last = lastDay(event) ?? Infinity, takes = counted.get(id), singles = aloneOn.get(id) ?? new Map<string, string>();
    const indexOf = (day: string) => { const at = dayFromKey(day); return at === null ? null : indexOfDay(event, at); };
    const out = [...new Set(event.skipped)].filter((d) => !takes?.has(d)).map(indexOf).filter((k): k is number => k !== null).sort((x, y) => x - y);
    const r: Read = { id, event, whole, kept: entry && value ? { value, seq: entry.seq, pending: !!entry.pending } : null, orders: [], out, alone: singles, next: null, gone: [], last };
    // The next date nobody has led yet, nor any after it: one changed alone can have been held before its turn came.
    let k = Math.max(0, firstIndexFrom(event, dayOn(event, now)));
    const begun = (i: number) => { const d = dateAt(r, i); return !!d && d.start <= now; };
    if (begun(k)) k++;
    for (const day of singles.keys()) { const i = indexOf(day); if (i !== null && i >= k && begun(i)) k = i + 1; }
    for (let tries = 0; tries <= out.length + (takes?.size ?? 0); tries++, k++) {
      if (nthDay(event, k) > last) break;
      if (dateAt(r, k)) { r.next = k; break; }
    }
    if (!value) return r;
    // An order that begins no later than the one before it has taken its place.
    for (const order of value.orders) {
      const at = indexNear(whole, order);
      r.orders = [...r.orders.filter((x) => x.at < at), { ...order, at }];
    }
    const holds = r.orders[r.orders.length - 1];
    if (!holds || r.next === null) return r;
    r.gone = holds.people.filter((p) => !isOn(event, p) || left(p));
    // Until somebody's Schedule has written it down, everyone's reads it the same way.
    if (r.gone.length > 0) r.orders = [...r.orders.filter((x) => x.at < (r.next as number)), { key: `${holds.key}/`, start: 0, of: 0, first: 0, at: r.next, people: inTurn(r, holds).filter((p) => !r.gone.includes(p)) }];
    return r;
  }

  /** The date at an index of the series: where it is now, or null when it was deleted or the series is over. */
  function dateAt(r: Read, k: number): TurnDate | null {
    const at = nthDay(r.event, k), day = dayKey(at);
    if (k < 0 || at > r.last) return null;
    const single = r.alone.get(day), itself = single && events.get(single);
    if (single && itself) return { event: single, day: dayKey(itself.start), start: itself.start };
    const start = startOnDay(r.event, day);
    return start === null ? null : { event: r.id, day, start };
  }
  const orderAt = (r: Read, k: number) => { for (let i = r.orders.length - 1; i >= 0; i--) { const x = r.orders[i]; if (x && x.at <= k) return x; } return null; };
  const numberOf = (r: Read, order: Read["orders"][number], k: number): number => order.first + (k - order.at) - r.out.filter((x) => x >= order.at && x < k).length;
  /** Where a turn of an order falls, while that order holds. */
  function dateOf(r: Read, order: Read["orders"][number], n: number): TurnDate | null {
    if (n < order.first) return null;
    let k = order.at + (n - order.first);
    for (const x of r.out) if (x >= order.at && x <= k) k++;
    return orderAt(r, k) === order ? dateAt(r, k) : null;
  }
  /** Everyone in an order, by who leads next. */
  function inTurn(r: Read, order: Read["orders"][number]): Taker[] {
    const found: Taker[] = [], from = r.next === null ? order.first : Math.max(order.first, numberOf(r, order, r.next));
    for (let i = 0; i < order.people.length * 4 && found.length < order.people.length; i++) {
      const p = leads(order, from + i);
      if (p && !found.some((q) => q.id === p.id)) found.push(p);
    }
    return [...found, ...order.people.filter((p) => !found.some((q) => q.id === p.id))];
  }
  function view(r: Read): Series {
    const holds = r.orders[r.orders.length - 1], first = r.orders[0], start = r.next === null ? null : startOnDay(r.whole, dayKey(nthDay(r.event, r.next)));
    return {
      event: r.id, kept: r.kept, next: r.next === null ? null : dateAt(r, r.next), from: start === null ? null : { start, of: r.event.start }, people: holds ? inTurn(r, holds).map(called) : [], gone: r.gone.map(called),
      begins: first && r.next !== null && first.at > r.next ? dateOf(r, first, first.first) : null,
    };
  }

  const built = new Map<string, Read | null>();
  const read = (id: string): Read | null => {
    const had = built.get(id);
    if (had !== undefined) return had;
    const e = events.get(id), r = e && repeats(e) ? build(id, e) : null;
    built.set(id, r);
    return r;
  };
  const rootOf = (event: string) => alone.get(event)?.series ?? event;
  const seen = [...kept.keys()].map(read).filter((r): r is Read => r !== null);
  return {
    series: (event) => { const r = read(rootOf(event)); return r && view(r); },
    all: seen.map(view),
    ahead: (event, count) => {
      const r = read(event), out: TurnDate[] = [];
      if (!r || r.next === null) return out;
      for (let k = r.next, i = 0; out.length < count && i < count + r.out.length + 1 && nthDay(r.event, k) <= r.last; i++, k++) { const d = dateAt(r, k); if (d) out.push(d); }
      return out;
    },
    alone: (event) => alone.get(event) ?? null,
    counts: (id) => [...settled.values()].some((s) => s.used.has(id)) || seen.some((r) => r.orders.some((x) => settle(x).used.has(id))),
    of: (event, day) => {
      const single = alone.get(event), r = read(single?.series ?? event), at = dayFromKey(single?.day ?? day);
      if (!r || at === null) return null;
      const k = indexOfDay(r.event, at), order = k === null ? null : orderAt(r, k), date = k === null ? null : dateAt(r, k);
      if (k === null || !order || !date) return null;
      const n = numberOf(r, order, k), who = leads(order, n), its = single ? events.get(event) : r.event, by = settle(order).by, t = by.get(n);
      const other = t ? dateOf(r, order, t.swap.a === n ? t.swap.b : t.swap.a) : null;
      return {
        series: r.id, key: order.key, n, date, leader: who && called(who), absent: !!who && !!its && !isOn(its, who), ahead: date.start > now,
        swap: !t ? null : {
          id: t.id, seq: t.seq, pending: t.pending, by: t.by, from: called(t.swap.from), to: called(t.swap.to), other,
          undo: date.start > now && !!other && other.start > now && by.get(t.swap.a) === t && by.get(t.swap.b) === t,
        },
      };
    },
    offers: (turn) => {
      const r = read(turn.series), order = r?.orders.find((x) => x.key === turn.key), who = turn.leader;
      if (!r || !order || r.next === null || !who) return [];
      const out: Offer[] = [], from = Math.max(order.first, numberOf(r, order, r.next));
      for (let i = 0; i < order.people.length * 4 && out.length < order.people.length - 1; i++) {
        const n = from + i, person = leads(order, n), date = dateOf(r, order, n);
        if (!person || person.id === who.id || out.some((x) => x.person.id === person.id)) continue;
        // What lies past the end of the series is no date, and nobody trades into an event they are not on.
        const [mine, its] = [events.get(turn.date.event), date && events.get(date.event)];
        if (date && its && mine && date.start > now && isOn(mine, person) && isOn(its, who)) out.push({ person: called(person), turn: n, date });
      }
      return out;
    },
  };
}

// ------------------------------------------------------------------ writing

const named = (name: string): string => cut(name, NAME_MAX) || "Someone";
const takerOf = (p: Taker): Taker => ({ id: p.id, name: named(p.name), ...(p.team ? { team: true as const } : {}) });

/** The turns with `people` from the date at `place` on, the first of them leading it. What came before keeps the order it went by. */
export function withOrder(series: Series, event: ScheduleEvent, people: readonly Taker[], o: { key: string; name: string; now: number; place: Pick<Place, "start" | "of"> }): TurnsKept {
  const { skipped: _skipped, ...whole } = event, at = indexNear(whole, o.place);
  const before = (series.kept?.value.orders ?? []).filter((x) => indexNear(whole, x) < at);
  // An order whose last date is long past says nothing any more: the one after it began before then.
  const long = o.now - KEEP_LEFT_DAYS * DAY, needed = before.filter((_, i) => { const next = before[i + 1]; return !next || startOfDay(nthDay(whole, indexNear(whole, next))) > long; });
  return { name: named(o.name), at: o.now, orders: [...needed.slice(1 - ORDERS_MAX), { key: o.key, start: o.place.start, of: o.place.of, first: 0, people: people.map(takerOf) }] };
}

/** What a series that began as "this and later" of another counts on with. `day`: the date it starts from, in the old one; `start`: where that date is in the new one. */
export function countedOn(turns: Turns, from: { event: string; series: ScheduleEvent; day: string }, start: number, key: string): TurnsKept | null {
  const old = turns.series(from.event), kept = old?.kept?.value, turn = turns.of(from.event, from.day), { skipped: _skipped, ...whole } = from.series;
  const day = dayFromKey(from.day), at = day === null ? null : indexOfDay(whole, day), was = startOnDay(whole, from.day);
  if (!kept || !old || at === null || was === null) return null;
  const holds = turn && kept.orders.find((x) => x.key === turn.key);
  const orders: Order[] = kept.orders.filter((x) => indexNear(whole, x) > at).map((x) => ({ ...x, start: start + (x.start + (whole.start - x.of) - was), of: start }));
  // The same key and numbers, so the swaps that were made count there too. Somebody who is gone is not in the new one from the start.
  if (turn) orders.unshift(holds ? { ...holds, start, of: start, first: turn.n } : { key, start, of: start, first: turn.n, people: old.people.map(takerOf) });
  return orders.length > 0 ? { ...kept, orders } : null;
}

/** This person's entries here that say nothing any more, and what somebody who may be gone left without its turns long ago. */
export function staleTurns(entries: readonly TalkEntry[], me: string, now: number, turns: Turns, exists: (event: string) => boolean): string[] {
  const kept = new Map(entries.filter((e) => e.id.startsWith("g~") && turnsProblem(e.id, e.value) === null).map((e) => [e.id.slice(2), e.value as TurnsKept]));
  const keys = new Set([...kept].filter(([event]) => exists(event)).flatMap(([, v]) => v.orders.map((x) => x.key)));
  // A series that split off still counts the dates that were deleted from the one before it.
  const counting = new Set([...kept.keys(), ...entries.filter((e) => e.id.startsWith("l~") && isRecord(e.value) && e.value.onwards).map((e) => (e.value as Link).event)]);
  return entries.filter((e) => {
    if (!isTurnsId(e.id) || e.pending || turnsProblem(e.id, e.value) !== null) return false;
    const mine = e.by === me, old = e.at !== undefined && e.at + KEEP_DAYS * DAY < now;
    if (e.id.startsWith("g~")) return (mine || old) && !exists(e.id.slice(2));
    if (e.id.startsWith("n~")) return (mine || old) && !counting.has((e.value as Place).event);
    const swap = e.value as Swap;
    // One that never counted, or whose order nobody goes by any more. Every other stays: later ones are built on it.
    return (mine || old) && (!keys.has(swap.turns) || (old && !turns.counts(e.id)));
  }).map((e) => e.id).slice(0, BATCH_MAX);
}

/** The `l~` entries that the numbers are counted with: they stay as long as the turns do. */
export function countedLinks(entries: readonly TalkEntry[], turns: Turns): Set<string> {
  return new Set(entries.filter((e) => e.id.startsWith("l~") && isRecord(e.value) && !e.value.onwards && !!turns.series(e.id.slice(2))?.kept).map((e) => e.id));
}

// ------------------------------------------------------------------ words

/** "Tue, Feb 6". */
export const onDay = dayLabel;
export const nameOf = (p: Pick<Person, "name">): string => cut(oneLine(p.name) || "Someone", NAME_MAX);
/** "Asha", "Asha and Ben", "Asha, Ben and 2 others". */
export function namesSaid(list: readonly Person[]): string {
  const [a, b, c] = list.map(nameOf);
  if (list.length <= 1) return a ?? "";
  return list.length === 2 ? `${a} and ${b}` : list.length === 3 ? `${a}, ${b} and ${c}` : `${a}, ${b} and ${list.length - 2} others`;
}
export const YOU_LEAD = "You lead";
