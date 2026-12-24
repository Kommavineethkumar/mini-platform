// A trip a team shares, as its rooms hold it, and as the rest of the app knows it. One room lists the shared trips; each trip has a
// room of its own, with an entry for its head (`t`), one for each plan item (`p.<id>`) and booking (`b.<id>`) and one for each person
// who is going (`g.<user>`), so two people who write at the same moment do not touch the same entry. A packing list never goes there.
// What a teammate's Mini wrote is read here as carefully as what was stored: anything may be missing, too long or made up. Pure.
import {
  BOOKINGS_MAX, LINE_MAX, NAME_MAX, NOTE_MAX, PLAN_MAX, readContents, readTeammate, readTrip,
  type Booking, type Contents, type PlanItem, type Teammate, type Trip, type TripTeam,
} from "./core";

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
const cut = (v: unknown, most: number): string => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]/gu, "").slice(0, most).trim() : "");
const line = (v: unknown, most: number): string => cut(v, most * 2).replace(/\s+/g, " ").slice(0, most).trim();
const mate = (v: unknown): Teammate | undefined => { const t = readTeammate(v); return t && t.id.length <= 200 ? { id: t.id, name: line(t.name, NAME_MAX) || "Someone" } : undefined; };

/** An id becomes part of a room's name and of keys in storage, so only the kind this app makes will do. */
export const isId = (v: string): boolean => /^[a-z0-9]{6,40}$/.test(v);

// ------------------------------------------------------------------ a room's entries

/** What has to fit together (the two dates, a start and an end) goes as one list: the Portal puts two people's changes to one entry
 *  together field by field, but never inside a list. Every field is always there, so one that was emptied is seen as changed. */
const headRow = (t: Trip): Obj => ({ v: 1, name: t.name, dates: t.from ? [t.from, t.to ?? t.from] : [], when: t.when ?? "", places: t.places ?? "", note: t.note ?? "" });
const planRow = (p: PlanItem): Obj => ({ v: 1, text: p.text, at: [p.day ?? "", p.time ?? ""], note: p.note ?? "", by: p.by ?? null });
const bookingRow = (b: Booking): Obj => ({
  v: 1, type: b.type, title: b.title, at: [b.from ?? "", b.fromTime ?? "", b.to ?? "", b.toTime ?? ""], place: b.place ?? "", note: b.note ?? "",
  code: b.mine ? "" : (b.code ?? ""), phone: b.mine ? "" : (b.phone ?? ""), by: b.by ?? null, keeper: b.keeper ?? null,
});
const rowFor = (id: string, v: PlanItem | Booking): Obj => (id.startsWith("p.") ? planRow(v as PlanItem) : bookingRow(v as Booking));

function readHead(id: string, v: unknown): Trip | null {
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
  const [from, fromTime, to, toTime] = list(v.at), code = line(v.code, NAME_MAX), phone = line(v.phone, NAME_MAX);
  return readContents({ bookings: [{ ...bare(v), id, type: v.type, title: line(v.title, LINE_MAX), from, fromTime, to, toTime, place: line(v.place, LINE_MAX), code, phone, keeper: code || phone ? undefined : mate(v.keeper) }] }).bookings[0] ?? null;
}
const inner = (row: string): string | null => { const id = row.slice(2); return isId(id) ? id : null; };
const readRow = (row: string, v: unknown): PlanItem | Booking | null => { const id = inner(row); return !id ? null : row.startsWith("p.") ? readPlan(id, v) : row.startsWith("b.") ? readBooked(id, v) : null; };

export function readListed(id: string, v: unknown): Listed | null {
  const by = isObj(v) ? mate(v.by) : undefined, head = isId(id) ? readHead(id, v) : null;
  return isObj(v) && by && head ? { head, by, at: typeof v.at === "number" && Number.isFinite(v.at) ? v.at : 0 } : null;
}
/** The list says the name and the dates, for who has not read the trip yet. The note is only in the trip. */
export const listedFrom = (t: Trip, by: Teammate, at: number): Obj => ({ ...headRow(t), note: "", by, at });

/** Whether a room should take a value: a reason when it cannot be read at all. */
export const listProblem = (id: string, v: unknown): string | null => (readListed(id, v) ? null : "It is not a shared trip.");
export function tripProblem(id: string, v: unknown): string | null {
  const ok = id === "t" ? readHead(id, v) : id.startsWith("g.") ? isObj(v) : readRow(id, v);
  return ok ? null : "It is not part of a shared trip.";
}

// ------------------------------------------------------------------ the copy

export const goingIn = (rows: readonly Row[]): Teammate[] => rows.flatMap((r) => (r.id.startsWith("g.") && isObj(r.value) ? [{ id: r.id.slice(2), name: line(r.value.name, NAME_MAX) || "Someone" }] : []))
  .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
export const goingRow = (who: Teammate): { id: string; value: Obj } => ({ id: `g.${who.id}`, value: { v: 1, name: who.name } });

/** What only this person has of a booking stays with it: a code they did not share, until a teammate shares one. */
function withMine(b: Booking, was: Booking | undefined): Booking {
  if (b.code || b.phone || !was?.mine) return b;
  return { ...b, ...(was.code ? { code: was.code } : {}), ...(was.phone ? { phone: was.phone } : {}), mine: true };
}
const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : 1);

/** What a trip's room holds, with what this computer keeps for itself. Null when it holds no trip: its first entry has not come, or the
 *  sharing has ended. */
export function fromRoom(id: string, rows: readonly Row[], team: Omit<TripTeam, "going" | "unread">, own: Contents): Whole | null {
  const head = readHead(id, rows.find((r) => r.id === "t")?.value);
  if (!head) return null;
  const plan: PlanItem[] = [], bookings: Booking[] = [], had = new Map(own.bookings.map((b) => [b.id, b]));
  for (const r of rows) {
    const x = readRow(r.id, r.value);
    if (!x) continue;
    if (r.id.startsWith("p.")) plan.push(x as PlanItem); else bookings.push(withMine(x as Booking, had.get(x.id)));
  }
  return {
    trip: { ...head, team: { ...team, going: goingIn(rows) } },
    contents: { ...own, plan: plan.sort(byId).slice(0, PLAN_MAX), bookings: bookings.sort(byId).slice(0, BOOKINGS_MAX) },
  };
}
/** A shared trip nobody here has looked into yet. */
export const unreadCopy = (l: Listed, team: Omit<TripTeam, "going" | "unread">): Trip => ({ ...l.head, team: { ...team, going: [], unread: true } });

// ------------------------------------------------------------------ sharing, and back

/** A person's own trip as everyone may read it. Its codes and phone numbers go along only when the person said so. */
export function toShare({ trip, contents }: Whole, self: Teammate, codes: boolean): Whole {
  const book = (b: Booking): Booking => ({ ...b, by: self, ...(!codes && (b.code || b.phone) ? { mine: true, keeper: self } : {}) }), item = (p: PlanItem): PlanItem => ({ ...p, by: self });
  // What was taken out can be put back later, and by then it goes to everyone.
  const removed = contents.removed.map((r) => ({ ...r, plan: r.plan.map(item), bookings: r.bookings.map(book) }));
  return { trip, contents: { ...contents, plan: contents.plan.map(item), bookings: contents.bookings.map(book), removed } };
}
/** Everything a trip's room holds, for a trip from `toShare`. */
export const rowsFor = ({ trip, contents }: Whole): { id: string; value: Obj }[] => [
  { id: "t", value: headRow(trip) }, ...contents.plan.map((p) => ({ id: `p.${p.id}`, value: planRow(p) })), ...contents.bookings.map((b) => ({ id: `b.${b.id}`, value: bookingRow(b) })),
];
/** A shared trip as a person's own again, with nothing about who did what. */
export function toOwn({ trip, contents }: Whole): Whole {
  const { team: _team, ...head } = trip;
  const own = <T extends PlanItem | Booking>(x: T): T => { const { by: _by, keeper: _keeper, mine: _mine, ...rest } = x as Booking; return rest as unknown as T; };
  return { trip: head, contents: { ...contents, plan: contents.plan.map(own), bookings: contents.bookings.map(own), removed: contents.removed.map((r) => ({ ...r, plan: r.plan.map(own), bookings: r.bookings.map(own) })) } };
}

/** What stays with a person when a trip is not shared with them any more: what they added themselves, and what they packed. Null when
 *  that is nothing. */
export function leftWith(was: Whole, id: string): Whole | null {
  const me = was.trip.team?.self.id, ours = <T extends PlanItem | Booking>(all: T[]): T[] => all.filter((x) => x.by?.id === me);
  const contents: Contents = { ...was.contents, plan: ours(was.contents.plan), bookings: ours(was.contents.bookings), removed: [] };
  const { from, to, name, places, when } = was.trip;
  if (!contents.plan.length && !contents.bookings.length && !contents.packing.length) return null;
  return toOwn({ trip: { v: 1, id, name, ...(from ? { from, to } : {}), ...(when ? { when } : {}), ...(places ? { places } : {}) }, contents });
}

// ------------------------------------------------------------------ one change

/** A change to one entry of the room: its new value, or null to take it out. `was`: how it read before. */
export interface Change { id: string; was: string | null; value: Obj | null }

const say = (v: Obj | null | undefined): string | null => (v ? JSON.stringify(v) : null);
/** How one entry of the room reads, in a form that can be compared: the same for the same content, whatever else is in it. */
export function reads(id: string, value: unknown): string | null {
  if (value === undefined) return null;
  if (id === "t") { const h = readHead(id, value); return h && say(headRow(h)); }
  const x = readRow(id, value);
  return x && say(rowFor(id, x));
}
/** What a change to a trip comes to, entry by entry of its room. */
export function changesFrom(before: Whole, after: Whole): Change[] {
  const out: Change[] = [], put = (id: string, a: Obj | null, b: Obj | null): void => { if (say(a) !== say(b)) out.push({ id, was: say(a), value: b }); };
  put("t", headRow(before.trip), headRow(after.trip));
  const each = (kind: "p." | "b.", a: readonly (PlanItem | Booking)[], b: readonly (PlanItem | Booking)[]): void => {
    const had = new Map(a.map((x) => [x.id, x])), has = new Set(b.map((x) => x.id));
    for (const x of b) { const was = had.get(x.id); if (was !== x) put(kind + x.id, was ? rowFor(kind, was) : null, rowFor(kind, x)); }
    for (const x of a) if (!has.has(x.id)) put(kind + x.id, rowFor(kind, x), null);
  };
  each("p.", before.contents.plan, after.contents.plan);
  each("b.", before.contents.bookings, after.contents.bookings);
  return out;
}
/** Whether a change stays between the person and this computer: a tick, or something to pack. */
export const isOwn = (before: Whole, after: Whole): boolean => !changesFrom(before, after).length;

/** Whether two answers say the same, whatever order their fields came in. */
export function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!isObj(a) || !isObj(b)) return a === b;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => same(a[k], b[k]));
}
