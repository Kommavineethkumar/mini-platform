// A trip a team shares, as its rooms hold it, and as the rest of the app knows it. One room lists the shared trips; each trip has a
// room of its own, with an entry for its head (`t`), one for each plan item (`p.<id>`), booking (`b.<id>`) and thing that one of them
// brings for everyone (`k.<id>`), one for each suggestion of dates (`d.<id>`) and each thing to do before it (`j.<id>`), one for each person
// who is going (`g.<user>`), and four with the ideas that a person wants (`w.<user>`), the dates that suit them (`c.<user>`), what they sit
// out (`s.<user>`) and what they did of the things that everyone does for themselves (`e.<user>`), so two people who write at the same moment do not touch the same entry. A person's own packing list never goes there.
// What a teammate's Mini wrote is read here as carefully as what was stored: anything may be missing, too long or made up. Pure.
import {
  AMOUNT_MAX, BOOKINGS_MAX, BRING_MAX, clip, DATES_MAX, FOR_MAX, keptOf, LINE_MAX, NAME_MAX, NO_DATES, NOTE_MAX, PACKING_MAX, PLAN_MAX, readContents, readTeammate, readTrip, TODO_MAX,
  type Booking, type Bring, type Contents, type DateIdea, type PackItem, type PlanItem, type Teammate, type Todo, type Trip, type TripTeam,
} from "./core";
import { isDay, localDay } from "./days";
import { freeSeats } from "./seats";

export const LIST_ROOM = "trips";
export const roomOf = (trip: string): string => `trip.${trip}`;

type Obj = Record<string, unknown>;
/** An entry of a room, as much of it as matters here. */
export interface Row { id: string; value: unknown }
/** A trip with what is in it. */
export interface Whole { trip: Trip; contents: Contents }
/** A shared trip in the list of them. */
export interface Listed { head: Trip; by: Teammate; at: number }

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const cut = (v: unknown, most: number): string => (typeof v === "string" ? clip(v.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]/gu, ""), most).trim() : "");
const line = (v: unknown, most: number): string => clip(cut(v, most * 2).replace(/\s+/g, " "), most).trim();
const mate = (v: unknown): Teammate | undefined => { const t = readTeammate(v); return t && t.id.length <= 200 ? { id: t.id, name: line(t.name, NAME_MAX) || "Someone" } : undefined; };

/** An id becomes part of a room's name and of keys in storage, so only the kind this app makes will do. */
export const isId = (v: string): boolean => /^[a-z0-9]{6,40}$/.test(v);

// ------------------------------------------------------------------ a room's entries

/** What has to fit together (the two dates, a start and an end) goes as one list: the Portal puts two people's changes to one entry
 *  together field by field, but never inside a list. Every field is always there, so one that was emptied is seen as changed. */
const headRow = (t: Trip): Obj => ({ v: 1, name: t.name, dates: t.from ? [t.from, t.to ?? t.from] : [], when: t.when ?? "", places: t.places ?? "", note: t.note ?? "" });
const planRow = (p: PlanItem): Obj => ({ v: 1, text: p.text, at: [p.day ?? "", p.time ?? ""], note: p.note ?? "", by: p.by ?? null });
/** What of a booking only this person has. */
type Private = "code" | "phone";
const ownOf = (b: Booking | undefined, k: Private): string | undefined => (b?.mine === true || b?.mine === k ? b[k] : undefined);
const bookingRow = (b: Booking): Obj => ({
  v: 1, type: b.type, title: b.title, at: [b.from ?? "", b.fromTime ?? "", b.to ?? "", b.toTime ?? ""], place: b.place ?? "", note: b.note ?? "",
  code: ownOf(b, "code") ? "" : (b.code ?? ""), phone: ownOf(b, "phone") ? "" : (b.phone ?? ""), by: b.by ?? null, keeper: b.keeper ?? null,
  // Together in one list: "nobody yet", who will do it, and who did are never put next to each other. A Trips before 0.13 writes the list
  // without who will do it, so a change made there leaves the thing with nobody until someone takes it again.
  booked: b.open ? ["open", ...(b.taker ? [b.taker] : [])] : b.who ? ["by", b.who] : [], for: b.for ?? [], seats: b.seats ?? 0,
});
const bringRow = (b: Bring): Obj => ({ v: 1, name: b.name, amount: b.amount, by: b.by ?? null, brought: b.who ? [b.who, b.packed] : [] });
const datesRow = (d: DateIdea): Obj => ({ v: 1, dates: [d.from, d.to], by: d.by ?? null });
/** Who does it, together with whether it is done, in one list like that of a booking. */
const todoRow = (t: Todo): Obj => ({ v: 1, text: t.text, day: t.day ?? "", by: t.by ?? null, doing: t.all ? ["all"] : t.who ? ["by", t.who, !!t.done] : [] });
/** What has an entry of its own. */
export type Part = PlanItem | Booking | Bring | DateIdea | Todo;
const rowFor = (id: string, v: Part): Obj => (id.startsWith("p.") ? planRow(v as PlanItem) : id.startsWith("b.") ? bookingRow(v as Booking) : id.startsWith("d.") ? datesRow(v as DateIdea) : id.startsWith("j.") ? todoRow(v as Todo) : bringRow(v as Bring));

export function readHead(id: string, v: unknown): Trip | null {
  if (!isObj(v)) return null;
  const [from, to] = list(v.dates);
  return readTrip({ id, name: line(v.name, NAME_MAX), from, to, when: line(v.when, NAME_MAX), places: line(v.places, LINE_MAX), note: cut(v.note, NOTE_MAX) });
}
const bare = (v: Obj): Obj => ({ note: cut(v.note, NOTE_MAX), by: mate(v.by) });
function readPlan(id: string, v: unknown): PlanItem | null {
  if (!isObj(v)) return null;
  const [day, time] = list(v.at);
  return readContents({ plan: [{ ...bare(v), id, text: line(v.text, LINE_MAX), day, time }] }).plan[0] ?? null;
}
function readBooked(id: string, v: unknown): Booking | null {
  if (!isObj(v)) return null;
  const [from, fromTime, to, toTime] = list(v.at), [how, who] = list(v.booked), code = line(v.code, NAME_MAX), phone = line(v.phone, NAME_MAX);
  return readContents({ bookings: [{ ...bare(v), id, type: v.type, title: line(v.title, LINE_MAX), from, fromTime, to, toTime, place: line(v.place, LINE_MAX), code, phone, keeper: code ? undefined : mate(v.keeper), open: how === "open", who: how === "by" ? mate(who) : undefined, taker: how === "open" ? mate(who) : undefined, for: list(v.for).slice(0, FOR_MAX).map(mate), seats: v.seats }] }).bookings[0] ?? null;
}
function readBrought(id: string, v: unknown): Bring | null {
  if (!isObj(v)) return null;
  const [who, packed] = list(v.brought), amount = typeof v.amount === "number" ? Math.min(v.amount, AMOUNT_MAX) : 1;
  return readContents({ bring: [{ id, name: line(v.name, NAME_MAX), amount, by: mate(v.by), who: mate(who), packed }] }).bring[0] ?? null;
}
function readDates(id: string, v: unknown): DateIdea | null {
  if (!isObj(v)) return null;
  const [from, to] = list(v.dates);
  return readContents({ dates: [{ id, from, to, by: mate(v.by) }] }).dates[0] ?? null;
}
/** Whether an entry is a thing that everyone who goes does for themselves. */
export const isForAll = (v: unknown): boolean => isObj(v) && list(v.doing)[0] === "all";
function readToDo(id: string, v: unknown): Todo | null {
  if (!isObj(v)) return null;
  const [how, who, done] = list(v.doing), doer = how === "by" ? mate(who) : undefined;
  return readContents({ todo: [{ id, text: line(v.text, LINE_MAX), day: v.day, by: mate(v.by), who: doer, done: !!doer && done, all: how === "all" }] }).todo[0] ?? null;
}
const READERS: Record<string, (id: string, v: unknown) => Part | null> = { "p.": readPlan, "b.": readBooked, "k.": readBrought, "d.": readDates, "j.": readToDo };
const inner = (row: string): string | null => { const id = row.slice(2); return isId(id) ? id : null; };
/** What an entry of the room stands for: a thing on the plan, a booking, something to bring or to do, or suggested dates. */
export const readRow = (row: string, v: unknown): Part | null => { const id = inner(row), kind = row.slice(0, 2); return id && Object.hasOwn(READERS, kind) ? (READERS[kind]?.(id, v) ?? null) : null; };

export function readListed(id: string, v: unknown): Listed | null {
  const by = isObj(v) ? mate(v.by) : undefined, head = isId(id) ? readHead(id, v) : null;
  return isObj(v) && by && head ? { head, by, at: typeof v.at === "number" && Number.isFinite(v.at) ? v.at : 0 } : null;
}
/** The list says the name and the dates, for who has not read the trip yet. The note is only in the trip. */
export const listedFrom = (t: Trip, by: Teammate, at: number): Obj => ({ ...headRow(t), note: "", by, at });

/** Whether a room should take a value: a reason when it cannot be read at all. */
export const listProblem = (id: string, v: unknown): string | null => (readListed(id, v) ? null : "It is not a shared trip.");
/** An entry about one person, which only they write. A Trips before 0.14 does not know `s.`, nor one before 0.15 `e.` and `j.`, and passes them over. */
export const isPersons = (row: string): boolean => /^[gwcse]\./.test(row);
export function tripProblem(id: string, v: unknown): string | null {
  const ok = id === "t" ? readHead(id, v) : isPersons(id) ? isObj(v) : readRow(id, v);
  return ok ? null : "It is not part of a shared trip.";
}

// ------------------------------------------------------------------ the copy

const byName = (a: Teammate, b: Teammate): number => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1);
export const goingIn = (rows: readonly Row[]): Teammate[] => rows.flatMap((r) => (r.id.startsWith("g.") && isObj(r.value) ? [{ id: r.id.slice(2), name: line(r.value.name, NAME_MAX) || "Someone" }] : []))
  .sort(byName);
/** What a person says of many things at once, in one entry that only they write: which ideas they want, which dates suit them, what they sit out, or what they did of the things that everyone does. */
export type Vote = "w" | "c" | "s" | "e";
/** Who said so of what, by the thing's id. */
export function votesIn(rows: readonly Row[], vote: Vote): Map<string, Teammate[]> {
  const out = new Map<string, Teammate[]>();
  for (const r of rows) {
    if (!r.id.startsWith(`${vote}.`) || !isObj(r.value)) continue;
    const who = { id: r.id.slice(2), name: line(r.value.name, NAME_MAX) || "Someone" };
    for (const id of votesOf(r.value)) out.set(id, [...(out.get(id) ?? []), who]);
  }
  for (const all of out.values()) all.sort(byName);
  return out;
}
/** The things that a person's entry names. */
export const votesOf = (v: unknown): string[] => (isObj(v) ? [...new Set(list(v.ids).filter((id): id is string => typeof id === "string" && isId(id)))].slice(0, PLAN_MAX) : []);
export const votesRow = (vote: Vote, who: Teammate, ids: readonly string[]): { id: string; value: Obj } => ({ id: `${vote}.${who.id}`, value: { v: 1, name: who.name, ids } });
/** Whether an entry of the plan is on a day: what is only an idea is not there to be sat out. */
export const onDay = (v: unknown): boolean => isObj(v) && isDay(list(v.at)[0]);
export const goingRow = (who: Teammate): { id: string; value: Obj } => ({ id: `g.${who.id}`, value: { v: 1, name: who.name } });

/** A booking as the team has it, with what only this person knows: a code they did not share, until a teammate shares one. The same for the phone number. */
function withOwn(b: Booking, own: (k: Private) => string | undefined): Booking {
  const code = b.code ? undefined : own("code"), phone = b.phone ? undefined : own("phone");
  return code || phone ? { ...b, ...(code ? { code } : {}), ...(phone ? { phone } : {}), mine: b.code ? "phone" : b.phone ? "code" : true } : b;
}
/** The key in `removed` of the bookings that left the room and had something of this person's own: a teammate may bring them back. */
const LEFT = "left";
const leftIn = (c: Contents) => c.removed.find((r) => r.key === LEFT);
const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : 1);

/** What a trip's room holds, with what this computer keeps for itself. Null when it holds no trip: its first entry has not come, or the
 *  sharing has ended. */
export function fromRoom(id: string, rows: readonly Row[], team: Omit<TripTeam, "going" | "unread">, own: Contents, today = localDay(Date.now())): Whole | null {
  const head = readHead(id, rows.find((r) => r.id === "t")?.value);
  if (!head) return null;
  const plan: PlanItem[] = [], bookings: Booking[] = [], bring: Bring[] = [], dates: DateIdea[] = [], todo: Todo[] = [], old = leftIn(own), had = new Map([...(old?.bookings ?? []), ...own.bookings].map((b) => [b.id, b])), wanted = votesIn(rows, "w"), suited = votesIn(rows, "c"), out = votesIn(rows, "s"), done = votesIn(rows, "e"), going = goingIn(rows);
  for (const r of rows) {
    const x = readRow(r.id, r.value);
    if (!x) continue;
    if (r.id.startsWith("p.")) {
      // Who does not go has nothing to sit out. What they said waits, for when they go after all.
      const wants = wanted.get(x.id), sit = out.get(x.id)?.filter((w) => going.some((g) => g.id === w.id));
      plan.push({ ...(x as PlanItem), ...(wants ? { wants } : {}), ...(sit?.length ? { out: sit } : {}) });
    } else if (r.id.startsWith("b.")) bookings.push(withOwn(x as Booking, (k) => ownOf(had.get(x.id), k))); else if (r.id.startsWith("d.")) { const can = suited.get(x.id); dates.push({ ...(x as DateIdea), ...(can ? { can } : {}) }); } else if (r.id.startsWith("j.")) {
      const t = x as Todo, did = t.all ? (done.get(t.id) ?? []).filter((w) => going.some((g) => g.id === w.id)) : [];
      todo.push({ ...t, ...(did.length ? { did } : {}) });
    } else bring.push(x as Bring);
  }
  // A thing the person put on the list for everyone is not on their own one too.
  const all = new Set(bring.map((b) => b.id)), packing = own.packing.some((p) => all.has(p.id)) ? own.packing.filter((p) => !all.has(p.id)) : own.packing;
  const here = new Set(bookings.map((b) => b.id)), gone = own.bookings.filter((b) => b.mine && !here.has(b.id)), left = [...(old?.bookings ?? []).filter((b) => !here.has(b.id) && !gone.some((g) => g.id === b.id)), ...gone];
  const removed = old || gone.length ? [...(left.length ? [{ key: LEFT, on: old && !gone.length ? old.on : today, plan: [], bookings: left, packing: [], bring: [], dates: [], todo: [] }] : []), ...own.removed.filter((r) => r !== old)] : own.removed;
  return {
    trip: { ...head, team: { ...team, going } },
    contents: { ...own, removed, plan: plan.sort(byId).slice(0, PLAN_MAX), bookings: bookings.sort(byId).slice(0, BOOKINGS_MAX), packing, bring: bring.sort(byId).slice(0, BRING_MAX), dates: dates.sort(byId).slice(0, DATES_MAX), todo: todo.sort(byId).slice(0, TODO_MAX) },
  };
}
/** A shared trip nobody here has looked into yet. */
export const unreadCopy = (l: Listed, team: Omit<TripTeam, "going" | "unread">): Trip => ({ ...l.head, team: { ...team, going: [], unread: true } });

// ------------------------------------------------------------------ sharing, and back

/** A person's own trip as everyone may read it. Its codes and phone numbers go along only when the person said so. */
export function toShare({ trip, contents }: Whole, self: Teammate, codes: boolean): Whole {
  const book = (b: Booking): Booking => ({ ...b, by: self, ...(!codes && (b.code || b.phone) ? { mine: true, keeper: self } : {}) }), item = (p: PlanItem): PlanItem => ({ ...p, by: self });
  // What they had to do themselves they still do, until somebody else says so.
  const todo = (t: Todo): Todo => ({ ...t, by: self, who: self });
  // What was taken out can be put back later, and by then it goes to everyone.
  const removed = contents.removed.map((r) => ({ ...r, plan: r.plan.map(item), bookings: r.bookings.map(book), todo: r.todo.map(todo) }));
  return { trip, contents: { ...contents, plan: contents.plan.map(item), bookings: contents.bookings.map(book), todo: contents.todo.map(todo), removed } };
}
/** Everything a trip's room holds, for a trip from `toShare`. */
export const rowsFor = ({ trip, contents }: Whole): { id: string; value: Obj }[] => [
  { id: "t", value: headRow(trip) }, ...contents.plan.map((p) => ({ id: `p.${p.id}`, value: planRow(p) })), ...contents.bookings.map((b) => ({ id: `b.${b.id}`, value: bookingRow(b) })),
  ...contents.bring.map((b) => ({ id: `k.${b.id}`, value: bringRow(b) })), ...contents.dates.map((d) => ({ id: `d.${d.id}`, value: datesRow(d) })), ...contents.todo.map((t) => ({ id: `j.${t.id}`, value: todoRow(t) })),
];
/** A shared trip as a person's own again, with nothing about who did what. What is still to book stays so. What they were to bring for everyone, and what nobody was,
 *  goes on their own packing list. What was to be done stays to be done, by them, whoever would have. Suggested dates were for the others to answer, so they go. */
export function toOwn({ trip, contents }: Whole): Whole {
  const { team, ...head } = trip;
  const own = <T extends PlanItem | Booking>(x: T): T => { const { by: _by, keeper: _keeper, mine: _mine, who: _who, taker: _taker, for: _for, seats: _seats, wants: _wants, out: _out, ...rest } = x as Booking & PlanItem; return rest as unknown as T; };
  const todo = ({ by: _by, who: _who, all, did, done, ...t }: Todo): Todo => ({ ...t, ...((all ? did?.some((p) => p.id === team?.self.id) : done) ? { done: true as const } : {}) });
  const pack = (c: Pick<Contents, "packing" | "bring">): PackItem[] => { const kept = keptOf(c.bring, team?.self.id), has = new Set(kept.map((k) => k.id)); return [...c.packing.filter((p) => !has.has(p.id)), ...kept].slice(0, PACKING_MAX); };
  return { trip: head, contents: { ...contents, plan: contents.plan.map(own), bookings: contents.bookings.map(own), packing: pack(contents), bring: [], dates: [], todo: contents.todo.map(todo), removed: contents.removed.map((r) => ({ ...r, plan: r.plan.map(own), bookings: r.bookings.map(own), packing: pack(r), bring: [], dates: [], todo: r.todo.map(todo) })) } };
}

/** What stays with a person when a trip is not shared with them any more: what they added or booked themselves or said that they will book or do, a code that only they have, and what they packed. Null when
 *  that is nothing, but whoever shared the trip always keeps it, with its note. */
export function leftWith(was: Whole, id: string, /** They wrote about the trip. */ told = false, /** The bookings they keep a ticket for. */ held: ReadonlySet<string> = new Set()): Whole | null {
  const me = was.trip.team?.self.id, sharer = was.trip.team?.by.id === me, ours = <T extends Part>(all: T[]): T[] => all.filter((x) => x.by?.id === me);
  const contents: Contents = { ...was.contents, plan: ours(was.contents.plan), bookings: was.contents.bookings.filter((b) => !!b.mine || held.has(b.id) || b.who?.id === me || (b.taker ?? b.by)?.id === me), bring: was.contents.bring.filter((b) => (b.who ?? b.by)?.id === me), dates: [], todo: was.contents.todo.filter((t) => (t.who ?? t.by)?.id === me), removed: [] };
  const { from, to, name, places, when, note } = was.trip;
  if (!sharer && !told && !contents.plan.length && !contents.bookings.length && !contents.packing.length && !contents.bring.length && !contents.todo.length) return null;
  return toOwn({ trip: { v: 1, id, name, ...(from ? { from, to } : {}), ...(when ? { when } : {}), ...(places ? { places } : {}), ...(sharer && note ? { note } : {}), team: was.trip.team }, contents });
}

// ------------------------------------------------------------------ one change

/** A change to one entry of the room: its new value, or null to take it out. `was`: how it read before. */
export interface Change { id: string; was: string | null; value: Obj | null; /** Who does it changes: of two people who say so at once, only the first is right. */ claims?: true }

const say = (v: Obj | null | undefined): string | null => (v ? JSON.stringify(v) : null);
/** How one entry of the room reads, in a form that can be compared: the same for the same content, whatever else is in it. */
export function reads(id: string, value: unknown): string | null {
  if (value === undefined) return null;
  if (id === "t") { const h = readHead(id, value); return h && say(headRow(h)); }
  const x = readRow(id, value);
  return x && say(rowFor(id, x));
}
const idOf = (v: unknown): unknown => (isObj(v) ? v.id : v);
/** The fields of each kind of entry that its form shows. */
const SHOWN: Record<string, readonly string[]> = { t: ["name", "from", "to", "places", "note"], p: ["text", "day", "time", "note"], b: ["type", "title", "from", "fromTime", "to", "toTime", "code", "place", "phone", "note", "open"], k: ["name", "amount"], j: ["text", "day"] };
/** What the form of an entry shows of it, to be compared: the same for the thing as it is kept and as the view got it. */
export function shownOf(id: string, thing: object): string {
  const x = thing as Obj, kind = id.charAt(0), who = x.who ?? (kind === "b" && !x.open ? x.by : undefined);
  return JSON.stringify([...(SHOWN[kind] ?? []).map((k) => x[k]), kind === "t" && !x.from && x.when !== NO_DATES ? x.when : null, idOf(who), kind === "b" && x.for ? list(x.for).map(idOf) : null, kind === "b" ? (x.freeSeats ?? freeSeats(x as unknown as Booking) ?? null) : null, idOf(x.taker), kind === "j" ? !!(x.all ?? x.everyone) : null, kind === "j" && !(x.all ?? x.everyone) ? !!x.done : null]);
}
/** The thing that an entry stands for. */
export const thingOf = ({ trip, contents: c }: Whole, id: string): object | undefined => (id === "t" ? trip : [...c.plan, ...c.bookings, ...c.bring, ...c.todo].find((x) => x.id === id.slice(2)));
/** What a change to a trip comes to, entry by entry of its room. */
export function changesFrom(before: Whole, after: Whole): Change[] {
  const out: Change[] = [], put = (id: string, a: Obj | null, b: Obj | null): void => { if (say(a) !== say(b)) out.push({ id, was: say(a), value: b, ...(a && b && (["booked", "brought", "for", "doing"].some((k) => say({ k: a[k] }) !== say({ k: b[k] }))) ? { claims: true as const } : {}) }); };
  put("t", headRow(before.trip), headRow(after.trip));
  const each = (kind: "p." | "b." | "k." | "d." | "j.", a: readonly Part[], b: readonly Part[]): void => {
    const had = new Map(a.map((x) => [x.id, x])), has = new Set(b.map((x) => x.id));
    for (const x of b) { const was = had.get(x.id); if (was !== x) put(kind + x.id, was ? rowFor(kind, was) : null, rowFor(kind, x)); }
    for (const x of a) if (!has.has(x.id)) put(kind + x.id, rowFor(kind, x), null);
  };
  each("p.", before.contents.plan, after.contents.plan);
  each("b.", before.contents.bookings, after.contents.bookings);
  each("k.", before.contents.bring, after.contents.bring);
  each("d.", before.contents.dates, after.contents.dates);
  each("j.", before.contents.todo, after.contents.todo);
  return out;
}
/** What a person's own part of a trip is once a change went to the team and the copy has it: `now`, with what this change did to that part. Another change of theirs may have landed meanwhile. */
export function ownAfter(before: Contents, after: Contents, now: Contents): Contents {
  const had = new Map(before.bookings.map((b) => [b.id, b])), has = new Map(after.bookings.map((b) => [b.id, b]));
  const bookings = now.bookings.map((b): Booking => {
    const was = had.get(b.id), is = has.get(b.id), { code, phone, mine: _mine, ...rest } = b;
    if (!is || (ownOf(was, "code") === ownOf(is, "code") && ownOf(was, "phone") === ownOf(is, "phone"))) return b;
    const team = { ...rest, ...(code && !ownOf(b, "code") ? { code } : {}), ...(phone && !ownOf(b, "phone") ? { phone } : {}) };
    return withOwn(team, (k) => ownOf(ownOf(was, k) === ownOf(is, k) ? b : is, k));
  });
  const packed = new Map(before.packing.map((p) => [p.id, p])), put = after.packing.filter((p) => !same(packed.get(p.id), p)), off = new Set([...put, ...before.packing.filter((p) => !after.packing.some((x) => x.id === p.id))].map((p) => p.id));
  const kept = (all: Contents, key: string): boolean => all.removed.some((r) => r.key === key);
  return {
    ...now, bookings, packing: off.size ? [...now.packing.filter((p) => !off.has(p.id)), ...put].sort(byId) : now.packing,
    removed: [...after.removed.filter((r) => !kept(before, r.key)), ...now.removed.filter((r) => !kept(before, r.key) || kept(after, r.key))],
  };
}
/** Whether a change stays between the person and this computer: a tick, or something of their own to pack. */
export const isOwn = (before: Whole, after: Whole): boolean => !changesFrom(before, after).length;

/** Whether two answers say the same, whatever order their fields came in. */
export function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!isObj(a) || !isObj(b)) return a === b;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => same(a[k], b[k]));
}
