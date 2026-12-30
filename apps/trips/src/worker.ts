import type { KeptList, KeptListInput } from "@mini/sdk/kept";
import { type DatesInput, type DatesList, datesInRange, datesRefused, mayReadDates, parseDatesInput } from "@mini/sdk/dates";
import { linkedItems, whoAsksLinked, type LinkedItem } from "@mini/sdk/linked";
import type { LauncherAnswer, WidgetChoice, WidgetData } from "@mini/types";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { isStill, leftAs } from "@mini/sdk/undo";
import { type Also, besideChanged, besideGone, besideNew, follow, type Invoke, NOT_BACK, putOn, takeOff } from "./alongside";
import { nextWidget, findScreen, openScreen, tripChoices, type Glimpse } from "./cards";
import {
  compareTrips, duplicate, emptyContents, findTrip, full, isAhead, isTheirs, line, linkKey, movedAlong, NAME_MAX, parseDay, parsePackLine, parsePlanLine, noteChanged, pickByName, plural, problem, rowOf, setAside, takeOut, TRIPS_MAX, turnBack, withBooking, withPack, withPlan, withTrip, written,
  bringsOf, FOR_MAX, forSelf, type Booking, type BookingFields, type Contents, type PackFields, type PackItem, type PlanFields, type PlanItem, type Teammate, type Trip, type TripFields, type TripRow, type TripTeam, type Todo,
} from "./core";
import { dateText, daysBetween, dayTitle, localDay, localTime } from "./days";
import { type FileActions, fileActions } from "./fileActions";
import { comingOf, type Coming } from "./coming";
import { foundIn, watcherOf } from "./browserWatch";
import { datesOut, type DatesOut } from "./dates";
import { tripDates } from "./forSchedule";
import { keptTrips } from "./kept";
import { nextTrip, type NextOut } from "./nextTrip";
import { nightsOf, type Nights } from "./nights";
import { EXTRAS, groupsOf, missing, NIGHTS_MAX, progressOf, suggest, usualGroup, type Answers, type Packable, type PackGroup, type Progress } from "./packs";
import { fromBrowser, linkPage, newsSeen, onlyItself, onlyPerson, type PageOut, pagesFor, tellOfPages } from "./pageStore";
import { peopleOf, type Someone } from "./people";
import { byStart, isOver, layOut, nextEntries, reminderText, whenText, type Entry, type Layout } from "./plan";
import { remind } from "./remind";
import { freeSeats, withMe, withSeats } from "./seats";
import { leftToBook, withTaker } from "./toBook";
import { byDue, dueNear, leftToDo, todoOut, withDoer, withDone, withTodo, type TodoOut } from "./todo";
import { same } from "./team";
import { addTrip, change, deleteTrip, newId, readGone, readIn, readLists, readOne, readSeen, readTrips, removeList, restoreTrip, markScheduled, openTrip, writeList } from "./store";

/** How to take a change back: one of these actions with its input (CONTRACT, "Undo from the bar"). The view's toast runs it too. */
export interface Undo { action: string; input: Record<string, unknown>; title: string }
/** Which trip: its id or its name. Left out: the one that is on, else the next one. */
/** How a trip stands, for a link's preview. */
const TRIP_STATE = { now: { label: "On now", tone: "ok" }, ahead: { label: "Ahead", tone: "progress" }, open: { label: "No dates yet" }, past: { label: "Over" } } as const;
interface Which { trip?: string }
export type BookingOut = Omit<Booking, "by" | "keeper" | "mine" | "who" | "taker" | "for" | "seats"> & {
  when: string; over: boolean; hasCode: boolean;
  /** On a shared trip: the teammate who added it, the one who has its code, and whether the code here is known to the person alone. */
  addedBy?: string; codeWith?: string; onlyYou?: true;
  /** With `onlyYou`, when the team knows the other one: whether the code or the phone number is the person's alone. */
  onlyYours?: "code" | "phone";
  /** On a shared trip: who booked it, by their id among the trip's people. */
  who?: string;
  /** On a shared trip: who will book it, by their id. Left out: nobody yet, or it is booked. */
  taker?: string;
  /** On a shared trip: whom it is for, by their ids. Left out: everyone who goes. */
  for?: string[];
  /** On a shared trip, for a car whose driver offers seats: how many are left. */
  freeSeats?: number;
};
/** What one person brings for everyone on a shared trip. `who`: their id among the trip's people; left out while nobody does. */
export interface BringOut { id: string; name: string; amount: number; packed: boolean; who?: string }
type Covered = Omit<BookingOut, "code" | "place" | "phone" | "note">;
/** Who booked it (an id, a name or "me"; "" for nobody yet, on any trip) and, on a shared trip, who will while nobody did, whether the code
 *  and phone number stay with the person, and whom it is for (none for everyone who goes). `forMe` adds the person to those, or takes
 *  them off; `instead` takes it from somebody else who said that they will book it. */
interface OnShared { onlyMe?: boolean; bookedBy?: string; willBook?: string; for?: string[]; freeSeats?: number }
export interface TripOut extends Layout { today: string; trip: TripRow; bookings: BookingOut[]; packing: Progress & { groups: PackGroup[] }; /** Where the person sleeps, once a stay or a night on the way is booked. */ nights?: Nights[]; /** What has to be done before it, when there is any. */ todo?: TodoOut[]; /** On a shared trip. */ people?: Someone[]; bring?: BringOut[]; /** On a shared trip that has none yet: the ones that were suggested. */ dates?: DatesOut[]; /** On a shared trip: how each of them gets there, or home. */ coming?: Coming }
export interface TripList { today: string; trips: TripRow[]; next?: { id: string; plan: Entry[]; packing: Progress; /** How many things the person still has to book. */ toBook?: number; /** The same for what has to be done before it. */ toDo?: number }; deleted: { id: string; name: string; when: string }[] }
export interface Lists { lists: { id: string; name: string; count: number }[]; trips: { id: string; name: string; dates?: string; count: number }[] }
export type StartFrom = { from: "questions"; nights?: number; weather?: Answers["weather"]; plane?: boolean; extras?: string[] } | { from: "trip" | "list"; source: string };
interface Added { id: string; name: string; amount: number; group: string }
/** What a new trip can start with, so that one request makes it whole or not at all. A booking with an empty `bookedBy` is still to book. */
export interface StartWith { plan?: PlanFields[]; bookings?: (BookingFields & { bookedBy?: string })[]; todo?: { text?: string; day?: string }[]; packing?: Omit<Extract<StartFrom, { from: "questions" }>, "from"> & { items?: string[]; /** The ready list for its nights, too. */ usual?: boolean } }
/** For an assistant: what stands in other apps because of the trip and is not in step with it yet. The person's own change takes the days on
 *  their Schedule along by itself, and says so (`schedule`). */
interface Beside { also?: Also[]; schedule?: string; /** Schedule did not take it: the view offers to try again. */ missed?: true }

export type Actions = FileActions & {
  "trips.list.v1": { input: { filter?: "ahead" | "past" | "all" }; output: TripList };
  "trips.get.v1": { input: Which & { bookings?: boolean }; output: TripOut };
  "trips.next.v1": { input: Record<string, never>; output: NextOut };
  "trips.add.v1": { input: TripFields & StartWith; output: { trip: TripRow; with?: Record<"plan" | "bookings" | "todo" | "packing", number>; undo: Undo | null } & Already & Beside };
  "trips.update.v1": { input: TripFields & { trip: string; expected?: Record<string, unknown>; movePlan?: boolean; moveOnly?: string[]; /** Its days go back on the person's Schedule: the change that this undoes took them off. */ onSchedule?: boolean }; output: { trip: TripRow; moved?: number; /** Bookings that are not on the days of the trip any more, each with its day. */ outside?: string[]; undo: Undo } & Beside };
  "trips.duplicate.v1": { input: { trip: string; name?: string; from?: string }; output: { trip: TripRow; undo: Undo } };
  "trips.delete.v1": { input: { trip: string }; output: { deleted: { id: string; name: string }; undo: Undo } & Beside };
  "trips.restore.v1": { input: { id: string }; output: { trip: TripRow; undo: Undo } & Beside };
  "trips.plan.add.v1": { input: Which & PlanFields; output: { item: PlanItem; where: string; undo: Undo | null } & Already };
  "trips.plan.update.v1": { input: Which & PlanFields & { item: string }; output: { item: PlanItem; where: string; undo: Undo } };
  "trips.booking.add.v1": { input: Which & BookingFields & OnShared; output: { booking: Covered; undo: Undo | null } & Already };
  "trips.booking.update.v1": { input: Which & BookingFields & OnShared & { item: string; forMe?: boolean; instead?: boolean }; output: { booking: Covered; undo: Undo } };
  "trips.todo.add.v1": { input: Which & { text?: string; day?: string; who?: string }; output: { item: TodoOut; undo: Undo | null } & Already };
  "trips.todo.update.v1": { input: Which & { item: string; text?: string; day?: string; who?: string; done?: boolean; instead?: boolean }; output: { item: TodoOut; undo?: Undo } };
  "trips.packing.add.v1": { input: Which & { item?: string; items?: string[]; group?: string }; output: { added: Added[]; there: string[]; progress: Progress; undo?: Undo } };
  "trips.packing.update.v1": { input: Which & PackFields & { item: string }; output: { item: PackItem; undo: Undo } };
  "trips.packing.tick.v1": { input: Which & { item?: string; items?: string[]; all?: boolean; packed?: boolean }; output: { changed: string[]; /** What was asked for and fits nothing on the list. */ missing?: string[]; progress: Progress; /** Null: they were so already. */ undo: Undo | null } };
  "trips.packing.start.v1": { input: Which & StartFrom; output: { added: number; there: number; progress: Progress; undo?: Undo } };
  "trips.packing.lists.v1": { input: Record<string, never>; output: Lists };
  "trips.packing.save.v1": { input: Which & { name: string; items?: Packable[]; expected?: Record<string, unknown> }; output: { list: { id: string; name: string; count: number }; replaced: boolean; undo: Undo } };
  "trips.packing.forget.v1": { input: { list: string }; output: { forgotten: { id: string; name: string }; undo: Undo } };
  "trips.remove.v1": { input: Which & { items: string[] }; output: { removed: string[]; undo: Undo } };
  "trips.putback.v1": { input: { trip: string; key: string; again?: boolean }; output: { trip: string; undo: Undo } };
  "trips.kept.list.v1": { input: KeptListInput; output: KeptList };
  "trips.dates.list.v1": { input: DatesInput; output: DatesList };
  "trips.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number }; output: { items: LinkedItem[] } };
  "trips.remind.v1": { input: Record<string, never>; output: { sent: boolean } };
  "trips.pages.list.v1": { input: { /** Left out: only whether pages can be watched. */ trip?: string }; output: { /** Whether this Mini can watch a page. */ can: boolean; pages: PageOut[] } };
  "trips.page.set.v1": { input: { trip: string; item: string; url: string; /** For a flight, train or bus: a notice may come at any hour in the last 4 hours before it leaves. */ anyHour?: boolean; /** False: only the address is kept, as the way back to the page. */ watch?: boolean }; output: { page?: PageOut; undo: Undo } };
  "trips.page.seen.v1": { input: { trip: string; item: string }; output: { seen: boolean } };
  "trips.pages.keep.v1": { input: { event?: unknown }; output: { pages: number } };
  "trips.widget.next.v1": { input: { trip?: string }; output: WidgetData };
  "trips.widget.trips.v1": { input: { trip?: string }; output: { choices: WidgetChoice[]; none?: string } };
  "trips.launcher.open.v1": { input: { query?: string }; output: LauncherAnswer };
  "trips.launcher.find.v1": { input: { query?: string }; output: LauncherAnswer };
};

const LISTS_MAX = 30;
/** How many things one call adds to a packing list. */
const ADD_MAX = 99;
/** How many earlier trips are offered as a start for a packing list, and how many trips the launcher opens. */
const RECENT = 40;
const NEXT_SHOWN = 5;
const today = () => localDay(Date.now());

/** The trip an input names. Its row, since most callers only need its id. */
async function which(ctx: WorkerCtx, ref: unknown): Promise<TripRow> {
  const day = today();
  return findTrip((await readTrips(ctx)).map((t) => rowOf(t, day)), ref);
}
/** The same, for a step that must not go to a trip nobody named. */
function named(ctx: WorkerCtx, ref: unknown): Promise<TripRow> {
  if (typeof ref !== "string" || !ref.trim()) throw problem("Say which trip, by its name.");
  return which(ctx, ref);
}

/** An assistant at work for the person: a run of the Agent, or one connected from outside. */
/** The same asked for twice by an assistant: the answer is what is there, and nothing was added. */
interface Already { already?: true }
/** What is there with all of the same in it, for an assistant that asks again. A person who types it twice gets two. */
const thereAs = <T extends { id: string }>(ctx: WorkerCtx, all: readonly T[], made: T): T | undefined => (assists(ctx) ? all.find((x) => same({ ...x, id: "" }, { ...made, id: "" })) : undefined);
const assists = (ctx: WorkerCtx): boolean => !!ctx.task || ctx.actor?.kind === "agent" || ctx.actor?.kind === "external";
/** The way to other apps. Left out where the action runs for a team's trip in the view, which follows it by itself (schedule.ts `andFollow`). */
const otherApps = (ctx: WorkerCtx): Invoke | undefined => (typeof ctx.invoke === "function" ? (action, input) => ctx.invoke(action, input) : undefined);
/** What to say once a trip's days should be on the person's Schedule again. */
const putBack = async (invoke: Invoke | undefined, trip: Trip): Promise<Beside> => (await putOn(invoke, trip, today()) ? { schedule: "Back on your Schedule too" } : { schedule: NOT_BACK, missed: true });
const also = (all: Also[]): Beside => (all.length ? { also: all } : {});

const list = <T,>(v: T[] | undefined, what: string): T[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.some((x) => typeof x !== "object" || x === null)) throw problem(`Give ${what} as a list, each with its own fields.`);
  return v;
};
/** Everything a new trip starts with, checked before any of it is written. */
function startWith(trip: Trip, { plan, bookings, todo, packing }: StartWith): Contents {
  const c = emptyContents();
  c.plan = list(plan, "the plan").map((f) => withPlan({ id: newId(), text: "" }, f.time ? { ...f, text: f.text ?? "" } : { ...f, ...parsePlanLine(typeof f.text === "string" ? f.text : "") }));
  c.bookings = list(bookings, "the bookings").map(({ bookedBy, ...f }) => withWho(withBooking({ id: newId(), type: "other", title: "" }, { ...f, title: f.title ?? "" }), trip, c, bookedBy));
  c.todo = list(todo, "what to do").map((f) => withTodo({ id: newId(), text: "" }, { ...f, text: f.text ?? "" }));
  if (packing) {
    const { items = [], usual, ...asked } = packing;
    if (!Array.isArray(items) || items.length > ADD_MAX) throw problem(`Give what to pack as a list of up to ${ADD_MAX} things.`);
    c.packing = newItems(missing([], toPackable(items)).add);
    // The ready list only when it was asked for: by saying so, or by answering one of its questions.
    if (usual ?? Object.values(asked).some((v) => v !== undefined)) c.packing.push(...newItems(missing(c.packing, suggest(answers({ from: "questions", ...asked }, rowOf(trip, today()), c))).add));
  }
  return full(c);
}

/** Changes what is in a trip. What `ids` names is kept as it was, and the undo brings it back. */
async function edit<T>(ctx: WorkerCtx, ref: unknown, title: string, work: (c: Contents, trip: Trip, keep: (ids: readonly string[]) => Contents) => { contents: Contents; out: T }): Promise<T & { undo: Undo }> {
  const { id } = await which(ctx, ref), key = newId(), day = today();
  const out = await change(ctx, id, (trip, c) => { const r = work(c, trip, (ids) => setAside(c, ids, key, day)); return { contents: noteChanged(full(r.contents), key), out: r.out }; });
  return { ...out, undo: { action: "trips.putback.v1", input: { trip: id, key }, title } };
}
const undoAdded = (trip: string, items: readonly string[], title: string): Undo => ({ action: "trips.remove.v1", input: { trip, items }, title });

/** One of `all` by its id, else by its name. */
function pick<T extends { id: string }>(all: readonly T[], ref: unknown, what: string, nameOf: (t: T) => string): T {
  if (typeof ref !== "string" || !ref.trim()) throw problem(`Say which ${what}, by its name.`);
  const byId = all.find((x) => x.id === ref);
  return byId ?? pickByName(all.map((x) => ({ name: nameOf(x), x })), ref, what).x;
}
const swap = <T extends { id: string }>(all: readonly T[], next: T): T[] => all.map((x) => (x.id === next.id ? next : x));

/** Where a plan item went, in words. */
function whereOf(trip: Trip, item: PlanItem): string {
  if (!item.day) return "Ideas";
  return trip.from && trip.to && item.day >= trip.from && item.day <= trip.to ? dayTitle(item.day) : `${dateText(item.day, today())}, which is not one of the trip's days`;
}
/** `self`: who the person is on a shared trip. What they did themselves is not said back to them. */
function outOf({ by, keeper, mine, who, taker, for: its, seats, ...b }: Booking, day: string, self?: string): BookingOut {
  return {
    ...b, when: whenText(b), over: isOver(b, day), hasCode: !!b.code,
    ...(by && by.id !== self ? { addedBy: by.name } : {}), ...(keeper && keeper.id !== self ? { codeWith: keeper.name } : {}), ...(mine ? { onlyYou: true as const } : {}), ...(typeof mine === "string" ? { onlyYours: mine } : {}),
    ...(self && !b.open && (who ?? by) ? { who: (who ?? by)?.id } : {}), ...(self && taker ? { taker: taker.id } : {}), ...(self && its ? { for: its.map((p) => p.id) } : {}), ...(self && seats ? { freeSeats: freeSeats({ seats, for: its }) } : {}),
  };
}
const itemOut = ({ by: _by, wants: _wants, out: _out, ...p }: PlanItem): PlanItem => p;
/** On a shared trip a code or phone number stays with the person who types it, until they say otherwise. */
function held(b: Booking, { team }: Trip, onlyMe: boolean | undefined, was?: Booking): Booking {
  if (!team) return b;
  const { mine: _mine, keeper, ...rest } = b, next: Booking = { ...rest, by: was ? was.by : team.self };
  // A code typed beside a phone number that everyone sees, or the other way round, is a new one of the person's own.
  const added = was && !was.mine ? (["code", "phone"] as const).filter((k) => b[k] && !was[k]) : [], beside = added.length === 1 && b.code && b.phone ? added[0] : undefined;
  const own = onlyMe ?? (was && (was.code || was.phone) && !added.length ? !!was.mine : true);
  // Who else has the code still does, whatever becomes of the phone number. So does the person, on another computer of theirs, when this one never had it.
  const theirs = !b.code && keeper && (keeper.id !== team.self.id || (was && !was.code && !was.phone)) ? { keeper } : {};
  if (!own || (!b.code && !b.phone)) return { ...next, ...theirs };
  if (beside) return { ...next, keeper: team.self, ...theirs, mine: beside };
  // Of the two, one that the team knows already and that stays as it is stays with the team.
  const known = was?.mine === "code" ? "phone" : was?.mine === "phone" ? "code" : null;
  if (known && was && b[known] && b[known] === was[known]) return b[known === "code" ? "phone" : "code"] ? { ...next, keeper: team.self, ...theirs, mine: was.mine } : { ...next, ...theirs };
  return { ...next, keeper: team.self, ...theirs, mine: true };
}
/** One of the trip's people, by an id, a name or "me". */
function someone(trip: Trip, c: Contents, ref: unknown): Teammate {
  const { id, name } = pick(peopleOf(trip, c), typeof ref === "string" && ref.trim().toLowerCase() === "me" ? trip.team?.self.id : ref, "person", (p) => p.name);
  return { id, name };
}
/** Whom it is for, as `refs` says: nobody named is everyone who goes. */
function withFor(b: Booking, trip: Trip, c: Contents, refs: unknown): Booking {
  if (!trip.team || refs === undefined) return b;
  if (!Array.isArray(refs) || refs.length > FOR_MAX) throw problem("Say whom it is for, by their names.");
  const { for: _for, ...rest } = b, its = new Map(refs.map((r) => someone(trip, c, r)).map((p) => [p.id, p]));
  return its.size ? { ...rest, for: [...its.values()] } : rest;
}
/** Who booked it, as `ref` says: an id or a name, or "" for nobody yet. */
function withWho(b: Booking, trip: Trip, c: Contents, ref: unknown): Booking {
  if (ref === undefined || (ref === "" && b.open)) return b;
  const { who: _who, open: _open, taker: _taker, ...rest } = b;
  if (ref === "") return { ...rest, open: true };
  return trip.team ? { ...rest, who: someone(trip, c, ref) } : rest;
}
/** Who will book it, as `ref` says. On a trip of one's own there is nobody else to say it to. */
const withWill = (b: Booking, trip: Trip, c: Contents, ref: unknown, instead?: boolean): Booking =>
  !trip.team || ref === undefined ? b : withTaker(b, ref === "" ? null : someone(trip, c, ref), trip.team.self.id, instead === true);
/** Who does a thing: an id, a name or "me", "everyone" for themselves, or "" for nobody yet. */
const doer = (trip: Trip, c: Contents, ref: unknown): Teammate | "everyone" | null => (ref === "" ? null : typeof ref === "string" && ref.trim().toLowerCase() === "everyone" ? "everyone" : someone(trip, c, ref));
/** Whether there still is a before: once a trip is on, there is none. */
const isBefore = (row: TripRow): boolean => row.status === "ahead" || row.status === "open";
/** What is left to do before a trip, the first due first. */
const toDoIn = (row: TripRow, c: Contents, team: TripTeam | undefined): Todo[] => (isBefore(row) ? leftToDo(c.todo, team).sort(byDue) : []);
/** A booking without what only the person should see unless they ask: its code, place, phone and note. */
function covered(b: BookingOut): Covered {
  const { code: _code, place: _place, phone: _phone, note: _note, ...rest } = b;
  return rest;
}
function bare(e: Entry): Entry {
  if (e.kind === "item") { const { addedBy: _addedBy, ...rest } = e; return rest; }
  const { code: _code, place: _place, ...rest } = e;
  return rest;
}
/** `team`: for a shared trip. What the person brings for everyone is theirs to pack too, and a booking for others alone, or a thing they sit out, is not theirs. */
function glimpse(row: TripRow, all: Contents, day: string, team?: TripTeam): Glimpse {
  const self = team?.self.id, c = forSelf(all, self);
  const forAll = bringsOf(c.bring, self).map((p) => ({ ...p, forAll: true as const })), packs = [...c.packing, ...forAll];
  return { row, next: nextEntries(layOut(row, c, day), day, localTime(Date.now()), NEXT_SHOWN), packing: progressOf(packs), bookings: c.bookings, toBook: leftToBook(all.bookings, self).length, toDo: toDoIn(row, all, team), toPack: packs.filter((p) => !p.packed) };
}
const teamsOf = (trips: readonly Trip[]): Map<string, TripTeam> => new Map(trips.flatMap((t) => (t.team ? [[t.id, t.team] as const] : [])));

const listOut = (l: { id: string; name: string; items: readonly unknown[] }) => ({ id: l.id, name: l.name, count: l.items.length });
const toPack = (items: readonly PackItem[]): Packable[] => items.map(({ name, group, amount }) => ({ name, group, amount }));
/** Things to pack as they are typed, "3 socks", in `group` or where each usually goes. */
const toPackable = (items: readonly string[], group?: string): Packable[] => items.map((typed) => {
  const p = parsePackLine(typed);
  const { name, amount, group: into } = withPack({ id: "", name: "", group: "", amount: 1, packed: false }, { ...p, group: group || usualGroup(p.name) });
  return { name, amount, group: into };
});
const newItems = (wanted: readonly Packable[]): PackItem[] => wanted.map((w) => ({ id: newId(), name: w.name, group: w.group, amount: w.amount, packed: false }));

function answers(i: Extract<StartFrom, { from: "questions" }>, trip: TripRow, c: Contents): Answers {
  const nights = i.nights ?? (trip.days ? trip.days - 1 : 7);
  if (!Number.isInteger(nights) || nights < 0 || nights > NIGHTS_MAX) throw problem(`Nights can be from 0 to ${NIGHTS_MAX}.`);
  const weather = i.weather ?? "mixed";
  if (!["warm", "mixed", "cold"].includes(weather)) throw problem("Say if it will be warm, cold or mixed.");
  const extras = i.extras ?? [];
  if (!Array.isArray(extras) || extras.some((x) => !EXTRAS.some((e) => e.id === x))) throw problem("Extras can be beach, hiking, work and baby.");
  return { nights, weather, plane: i.plane ?? c.bookings.some((b) => b.type === "flight"), extras: EXTRAS.map((e) => e.id).filter((x) => extras.includes(x)) };
}

export default defineWorker<Actions>({
  async "trips.list.v1"(input, ctx) {
    const day = today(), [all, gone] = await Promise.all([readTrips(ctx), readGone(ctx)]);
    const rows = all.map((t) => rowOf(t, day)).sort(compareTrips), first = rows[0], filter = input?.filter || "all";
    if (!["ahead", "past", "all"].includes(filter)) throw problem("“filter” is ahead, past or all.");
    const main = first && isAhead(first) ? glimpse(first, await readOne(ctx, first.id), day, teamsOf(all).get(first.id)) : null;
    return {
      today: day, trips: rows.filter((r) => filter === "all" || (r.status === "past") === (filter === "past")),
      ...(main && filter !== "past" ? { next: { id: main.row.id, plan: main.next.map(bare), packing: main.packing, ...(main.toBook ? { toBook: main.toBook } : {}), ...(main.toDo.length ? { toDo: main.toDo.length } : {}) } } : {}),
      deleted: gone.map((g) => ({ id: g.trip.id, name: g.trip.name, when: g.on === day ? "deleted today" : `deleted ${dateText(g.on, day)}` })),
    };
  },

  async "trips.get.v1"(input, ctx) {
    const day = today(), row = await which(ctx, input?.trip), open = input?.bookings === true;
    const { trip, contents: c } = await openTrip(ctx, row.id), self = trip.team?.self.id;
    // What the person put on the plan themselves goes without their name.
    const coming = comingOf(trip, c, day), nights = !trip.team || trip.team.going.some((g) => g.id === self) ? nightsOf(trip, c.bookings, self) : [], l = layOut(row, { ...c, plan: c.plan.map(({ by, ...p }) => (by && by.id !== self ? { ...p, by } : p)) }, day, self), show = open ? (e: Entry) => e : (e: Entry) => (e.kind === "item" ? e : bare(e));
    return {
      today: day, trip: row, days: l.days.map((d) => ({ ...d, entries: d.entries.map(show) })), outside: l.outside.map(show), ideas: l.ideas,
      bookings: [...c.bookings].sort(byStart).map((b) => outOf(b, day, self)).map((b) => (open ? b : covered(b))),
      packing: { ...progressOf(c.packing), groups: groupsOf(c.packing) },
      ...(nights.length ? { nights } : {}),
      ...(c.todo.length ? { todo: [...c.todo].sort(byDue).map((t) => todoOut(t, trip.team)) } : {}),
      ...(trip.team ? { people: peopleOf(trip, c), bring: c.bring.map(({ by: _by, who, ...b }): BringOut => ({ ...b, ...(who ? { who: who.id } : {}) })), ...(!trip.from && c.dates.length ? { dates: datesOut(c.dates, trip.team.self.id, day) } : {}), ...(coming ? { coming } : {}) } : {}),
    };
  },

  async "trips.next.v1"(_input, ctx) {
    const day = today(), all = await readTrips(ctx), first = all.map((t) => rowOf(t, day)).sort(compareTrips)[0], row = isAhead(first) ? first : undefined;
    const team = row && teamsOf(all).get(row.id), self = team?.self.id, whole = row ? await readOne(ctx, row.id) : emptyContents(), c = forSelf(whole, self), l = layOut(row ?? {}, c, day);
    const packs = [...c.packing, ...bringsOf(c.bring, self)];
    return nextTrip(row, { days: l.days.map((d) => ({ ...d, entries: d.entries.map(bare) })), outside: l.outside.map(bare), ideas: l.ideas.map(bare) }, groupsOf(packs), progressOf(packs), day, leftToBook(whole.bookings, self).length, row ? toDoIn(row, whole, team) : []);
  },

  async "trips.add.v1"(input, ctx) {
    const { plan, bookings, todo, packing, ...fields } = input ?? {}, trip = withTrip({ v: 1, id: newId(), name: "" }, { ...fields, name: fields.name ?? "" });
    const start = startWith(trip, { plan, bookings, todo, packing } as StartWith);
    const trips = await readTrips(ctx), there = assists(ctx) ? trips.find((t) => t.name === trip.name && t.from === trip.from && t.to === trip.to && t.when === trip.when) : undefined;
    if (there) return { trip: rowOf(there, today()), already: true, undo: null };
    if (trips.length >= TRIPS_MAX) throw problem(`Trips holds at most ${TRIPS_MAX}. Delete some old ones first.`, "conflict");
    await addTrip(ctx, trip, start);
    const count = { plan: start.plan.length, bookings: start.bookings.length, todo: start.todo.length, packing: start.packing.length };
    return { trip: rowOf(trip, today()), ...(Object.values(count).some(Boolean) ? { with: count } : {}), ...(assists(ctx) ? also(await besideNew(otherApps(ctx), trip, today())) : {}), undo: { action: "trips.delete.v1", input: { trip: trip.id }, title: `Remove “${trip.name}” again` } };
  },

  async "trips.update.v1"(input, ctx) {
    const { trip: ref, movePlan, moveOnly, onSchedule, expected, ...fields } = input ?? {}, { id } = await named(ctx, ref);
    if (moveOnly !== undefined && !Array.isArray(moveOnly)) throw problem("Give what to move as a list of ids.");
    const { before, after, moved, outside } = await change(ctx, id, (trip, c) => {
      if (!isStill(expected, { name: trip.name, from: trip.from ?? "", to: trip.to ?? "", when: trip.when ?? "", places: trip.places ?? "", note: trip.note ?? "" })) throw problem(`“${trip.name}” was changed again since, so it was left as it is.`, "conflict");
      const next = withTrip(trip, fields), days = movePlan === true && trip.from && next.from ? daysBetween(trip.from, next.from) : 0;
      const r = movedAlong(c, days, moveOnly);
      const beyond = (t: Trip, x: Contents) => new Map(layOut(t, x, today()).outside.flatMap((e) => (e.kind === "booking" && e.day ? [[e.id, `${e.text}, ${dateText(e.day, today())}`] as const] : []))), had = beyond(trip, c);
      return { trip: next, ...(r.moved.length ? { contents: r.contents } : {}), out: { before: trip, after: next, moved: r.moved, outside: [...beyond(next, r.contents)].flatMap(([b, said]) => (trip.from && !had.has(b) ? [said] : [])) } };
    });
    // Only what this changed goes back, so that what is changed later stays. When it is goes as one.
    const groups = [["name"], ["from", "to", "when"], ["places"], ["note"]] as const;
    const held = (t: Trip) => Object.fromEntries(groups.filter((g) => g.some((k) => before[k] !== after[k])).flatMap((g) => g.map((k) => [k, t[k] ?? ""])));
    const apps = otherApps(ctx), person = !assists(ctx) && !after.team, followed = person ? await follow(apps, before, after, today()) : undefined;
    const back = person && !followed && onSchedule === true && isAhead(rowOf(after, today())) ? await putBack(apps, after) : {};
    const beside: Beside = assists(ctx) ? also(await besideChanged(apps, before, after, today())) : followed ? { schedule: followed.schedule, ...(followed.missed ? { missed: true } : {}) } : back;
    return { trip: rowOf(after, today()), ...(moved.length ? { moved: moved.length } : {}), ...(outside.length ? { outside } : {}), ...beside, undo: { action: "trips.update.v1", input: { trip: id, ...held(before), expected: leftAs(held(after)), ...(moved.length ? { movePlan: true, moveOnly: moved } : {}), ...(followed?.off ? { onSchedule: true } : {}) }, title: `Change “${before.name}” back` } };
  },

  async "trips.duplicate.v1"(input, ctx) {
    const [row, all] = await Promise.all([named(ctx, input?.trip), readTrips(ctx)]), source = all.find((t) => t.id === row.id) as Trip;
    if (all.length >= TRIPS_MAX) throw problem(`Trips holds at most ${TRIPS_MAX}. Delete some old ones first.`, "conflict");
    const name = line(input?.name, NAME_MAX, "The name") || source.name, from = parseDay(input?.from, "The first day");
    const copy = duplicate(source, await readOne(ctx, row.id), newId(), name, from, () => newId());
    await addTrip(ctx, copy.trip, copy.contents);
    return { trip: rowOf(copy.trip, today()), undo: { action: "trips.delete.v1", input: { trip: copy.trip.id }, title: "Remove the copy again" } };
  },

  async "trips.delete.v1"(input, ctx) {
    const { id, name } = await deleteTrip(ctx, (await named(ctx, input?.trip)).id);
    let beside: Beside = {};
    if (assists(ctx)) beside = also(await besideGone(otherApps(ctx), id));
    else {
      const { were, off } = await takeOff(otherApps(ctx), id);
      // Marked also when they are still there: they may be taken off with a second try, and come back with the trip all the same.
      if (were) { await markScheduled(ctx, id); beside = off ? { schedule: "Taken off your Schedule too" } : { schedule: "Its days on your Schedule could not be taken off", missed: true }; }
    }
    return { deleted: { id, name }, ...beside, undo: { action: "trips.restore.v1", input: { id }, title: `Bring back “${name}”` } };
  },
  async "trips.restore.v1"(input, ctx) {
    const { scheduled, ...trip } = await restoreTrip(ctx, input?.id ?? "");
    const beside = assists(ctx) ? also(await besideNew(otherApps(ctx), trip, today())) : scheduled ? await putBack(otherApps(ctx), trip) : {};
    return { trip: rowOf(trip, today()), ...beside, undo: { action: "trips.delete.v1", input: { trip: trip.id }, title: `Delete “${trip.name}” again` } };
  },

  async "trips.plan.add.v1"(input, ctx) {
    const { trip: ref, ...f } = input ?? {}, { id } = await which(ctx, ref);
    const typed = parsePlanLine(typeof f.text === "string" ? f.text : "");
    const item = withPlan({ id: newId(), text: "" }, f.time ? { ...f, text: f.text ?? "" } : { ...f, ...typed });
    const { where, there } = await change(ctx, id, (trip, c) => {
      const made = trip.team ? { ...item, by: trip.team.self } : item, there = thereAs(ctx, c.plan, made);
      return { ...(there ? {} : { contents: full({ ...c, plan: [...c.plan, made] }) }), out: { where: whereOf(trip, item), there } };
    });
    if (there) return { item: itemOut(there), where, already: true, undo: null };
    return { item, where, undo: undoAdded(id, [item.id], `Take “${item.text}” off the plan again`) };
  },

  async "trips.plan.update.v1"(input, ctx) {
    const { trip: ref, item, ...f } = input ?? {};
    return edit(ctx, ref, "Change the plan back", (c, trip, keep) => {
      const old = pick(c.plan, item, "plan item", (p) => p.text), next = withPlan(old, f);
      return { contents: { ...keep([old.id]), plan: swap(c.plan, next) }, out: { item: itemOut(next), where: whereOf(trip, next) } };
    });
  },

  async "trips.booking.add.v1"(input, ctx) {
    const { trip: ref, onlyMe, willBook, bookedBy = willBook ? "" : undefined, for: its, freeSeats: free, ...f } = input ?? {}, { id } = await which(ctx, ref);
    const typed = withBooking({ id: newId(), type: "other", title: "" }, { ...f, title: f.title ?? "" });
    const { booking, there } = await change(ctx, id, (trip, c) => {
      const b = withSeats(withFor(withWill(withWho(held(typed, trip, onlyMe), trip, c, bookedBy), trip, c, willBook || undefined), trip, c, its), trip, free), there = thereAs(ctx, c.bookings, b);
      return { ...(there ? {} : { contents: full({ ...c, bookings: [...c.bookings, b] }) }), out: { booking: outOf(there ?? b, today(), trip.team?.self.id), there: !!there } };
    });
    if (there) return { booking: covered(booking), already: true, undo: null };
    return { booking: covered(booking), undo: undoAdded(id, [booking.id], `Remove “${booking.title}” again`) };
  },

  async "trips.booking.update.v1"(input, ctx) {
    const { trip: ref, item, onlyMe, bookedBy, willBook, instead, for: its, forMe, freeSeats: free, ...f } = input ?? {};
    return edit(ctx, ref, "Change the booking back", (c, trip, keep) => {
      const old = pick(c.bookings, item, "booking", (b) => b.title), next = withSeats(withMe(withFor(withWill(withWho(held(withBooking(old, f), trip, onlyMe, old), trip, c, bookedBy), trip, c, willBook, instead), trip, c, its), trip, forMe), trip, free);
      return { contents: { ...keep([old.id]), bookings: swap(c.bookings, next) }, out: { booking: covered(outOf(next, today(), trip.team?.self.id)) } };
    });
  },

  async "trips.todo.add.v1"(input, ctx) {
    const { trip: ref, who, ...f } = input ?? {}, { id } = await which(ctx, ref), typed = withTodo({ id: newId(), text: "" }, { ...f, text: f.text ?? "" });
    const { item, there } = await change(ctx, id, (trip, c) => {
      const { team } = trip, made = { ...typed, text: written(typed.text) }, t = team ? withDoer({ ...made, by: team.self }, doer(trip, c, who ?? ""), team.self.id) : made, there = thereAs(ctx, c.todo, t);
      return { ...(there ? {} : { contents: full({ ...c, todo: [...c.todo, t] }) }), out: { item: todoOut(there ?? t, team), there: !!there } };
    });
    if (there) return { item, already: true, undo: null };
    return { item, undo: undoAdded(id, [item.id], `Take “${item.text}” off the list again`) };
  },

  async "trips.todo.update.v1"(input, ctx) {
    const { trip: ref, item, who, done, instead, ...f } = input ?? {}, { id } = await which(ctx, ref), key = newId(), day = today();
    if (done !== undefined && typeof done !== "boolean") throw problem("“done” is true or false.");
    const { out, undo } = await change(ctx, id, (trip, c): { contents?: Contents; out: { out: TodoOut; undo?: Undo } } => {
      const { team } = trip, old = pick(c.todo, item, "thing to do", (t) => t.text), said = withTodo(old, f), given = team && who !== undefined ? withDoer(said, doer(trip, c, who), team.self.id, instead === true) : said;
      // Each person's own tick is in an entry of theirs, which only the open app reaches.
      if (done !== undefined && given.all) throw problem("Everyone does this for themselves. Open Trips to tick your own.", "conflict");
      const next = done === undefined ? given : withDone(given, done, team?.self), ticked = same(given, old) && old.who?.id === next.who?.id;
      if (same(old, next)) return { out: { out: todoOut(old, team) } };
      return {
        // A tick is its own way back, so a list ticked quickly does not push out what else can be brought back.
        contents: ticked ? { ...c, todo: swap(c.todo, next) } : noteChanged({ ...setAside(c, [old.id], key, day), todo: swap(c.todo, next) }, key),
        out: { out: todoOut(next, team), undo: ticked ? { action: "trips.todo.update.v1", input: { trip: id, item: old.id, done: !done }, title: done ? "Untick again" : "Tick again" } : { action: "trips.putback.v1", input: { trip: id, key }, title: "Change it back" } },
      };
    });
    return { item: out, ...(undo ? { undo } : {}) };
  },

  async "trips.packing.add.v1"(input, ctx) {
    const { trip: ref, item, items = item === undefined ? [] : [item], group } = input ?? {};
    if (!Array.isArray(items) || !items.length || items.length > ADD_MAX) throw problem("Say what to pack, like “3 socks”.");
    const { id } = await which(ctx, ref);
    const wanted = toPackable(items, group);
    const { added, there, progress } = await change(ctx, id, (_trip, c) => {
      const { add, there } = missing(c.packing, wanted), made = newItems(add), packing = [...c.packing, ...made];
      return { ...(made.length ? { contents: full({ ...c, packing }) } : {}), out: { added: made.map(({ packed: _packed, ...rest }) => rest), there, progress: progressOf(packing) } };
    });
    return { added, there, progress, ...(added.length ? { undo: undoAdded(id, added.map((a) => a.id), `Take ${added.length === 1 ? `“${added[0]?.name}”` : plural(added.length, "thing")} off the packing list again`) } : {}) };
  },

  async "trips.packing.update.v1"(input, ctx) {
    const { trip: ref, item, ...f } = input ?? {};
    return edit(ctx, ref, "Change the packing list back", (c, _trip, keep) => {
      const old = pick(c.packing, item, "thing on the packing list", (p) => p.name), next = withPack(old, f);
      if (missing(c.packing.filter((p) => p !== old), [next]).there.length) throw problem(`“${next.name}” is on the list already.`, "conflict");
      return { contents: { ...keep([old.id]), packing: swap(c.packing, next) }, out: { item: next } };
    });
  },

  async "trips.packing.tick.v1"(input, ctx) {
    const { trip: ref, item, items, all, packed = true } = input ?? {};
    if (typeof packed !== "boolean") throw problem("“packed” is true or false.");
    if (items !== undefined && !Array.isArray(items)) throw problem("Give the things as a list of their names or ids.");
    const { id } = await which(ctx, ref);
    const { ids, missing, changed, progress } = await change(ctx, id, (_trip, c) => {
      const one = (ref: unknown): string => pick(c.packing, ref, "thing on the packing list", (p) => p.name).id;
      const missing: string[] = [], some = (items ?? []).flatMap((ref) => { try { return [one(ref)]; } catch { missing.push(String(ref)); return []; } });
      if (missing.length && !some.length) one(items?.[0]);
      const wanted = new Set(all ? c.packing.map((p) => p.id) : items ? some : [one(item)]);
      const turned = c.packing.filter((p) => wanted.has(p.id) && p.packed !== packed), turn = new Set(turned);
      const packing = c.packing.map((p) => (turn.has(p) ? { ...p, packed } : p));
      return { ...(turned.length ? { contents: { ...c, packing } } : {}), out: { ids: turned.map((p) => p.id), missing, changed: turned.map((p) => p.name), progress: progressOf(packing) } };
    });
    const undo = { action: "trips.packing.tick.v1", input: { trip: id, items: ids, packed: !packed }, title: packed ? "Untick again" : "Tick again" };
    return { changed, ...(missing.length ? { missing } : {}), progress, undo: ids.length ? undo : null };
  },

  async "trips.packing.start.v1"(input, ctx) {
    const row = await which(ctx, input?.trip);
    if (!input || !["questions", "trip", "list"].includes(input.from)) throw problem("Say where the list comes from: questions, an earlier trip, or a list of your own.");
    let source: Packable[] | null = null;
    if (input.from === "trip") { const { id } = await named(ctx, input.source); source = toPack((await readOne(ctx, id)).packing); }
    if (input.from === "list") source = pick(await readLists(ctx), input.source, "list", (l) => l.name).items;
    if (source && !source.length) throw problem("There is nothing on that packing list.");
    const out = await change(ctx, row.id, (trip, c) => {
      const wanted = source ?? suggest(answers(input as Extract<StartFrom, { from: "questions" }>, row, forSelf(c, trip.team?.self.id)));
      const { add, there } = missing(c.packing, wanted), made = newItems(add), packing = [...c.packing, ...made];
      return { ...(made.length ? { contents: full({ ...c, packing }) } : {}), out: { ids: made.map((m) => m.id), there: there.length, progress: progressOf(packing) } };
    });
    const { ids, ...rest } = out;
    return { added: ids.length, ...rest, ...(ids.length ? { undo: undoAdded(row.id, ids, `Take these ${ids.length} off the packing list again`) } : {}) };
  },

  async "trips.packing.lists.v1"(_input, ctx) {
    const day = today(), [lists, trips] = await Promise.all([readLists(ctx), readTrips(ctx)]);
    // The latest first: the trip before this one is the likeliest.
    const rows = trips.map((t) => rowOf(t, day)).sort((a, b) => ((a.from ?? "") < (b.from ?? "") ? 1 : -1)).slice(0, RECENT);
    const inside = await readIn(ctx, rows.map((r) => r.id));
    return {
      lists: lists.map(listOut).sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1)),
      trips: rows.map((r) => ({ id: r.id, name: r.name, ...(r.dates ? { dates: r.dates } : {}), count: inside.get(r.id)?.packing.length ?? 0 })).filter((r) => r.count > 0),
    };
  },

  async "trips.packing.save.v1"(input, ctx) {
    const name = line(input?.name, NAME_MAX, "The name");
    if (!name) throw problem("Give the list a name, like “Weekend away”.");
    let items = input.items;
    if (items === undefined) { const { id } = await which(ctx, input.trip); items = toPack((await readOne(ctx, id)).packing); }
    if (!Array.isArray(items) || !items.length) throw problem("There is nothing on the packing list to save yet.");
    const checked = items.map((i) => { const { name: n, group, amount } = withPack({ id: "", name: "", group: "Other", amount: 1, packed: false }, i ?? {}); return { name: n, group, amount }; });
    const lists = await readLists(ctx), old = lists.find((l) => l.name.toLowerCase() === name.toLowerCase());
    if (old && !isStill(input.expected, { items: old.items })) throw problem(`The list “${old.name}” was changed again since, so it was left as it is.`, "conflict");
    if (!old && lists.length >= LISTS_MAX) throw problem(`You can keep ${LISTS_MAX} lists. Delete one first.`, "conflict");
    const list = { v: 1 as const, id: old?.id ?? newId(), name, items: checked };
    await writeList(ctx, list);
    return {
      list: listOut(list), replaced: !!old,
      undo: old ? { action: "trips.packing.save.v1", input: { name: old.name, items: old.items, expected: leftAs({ items: checked }) }, title: `Bring back the old “${old.name}”` } : { action: "trips.packing.forget.v1", input: { list: list.id }, title: `Delete the list “${name}” again` },
    };
  },
  async "trips.packing.forget.v1"(input, ctx) {
    const { id, name, items } = pick(await readLists(ctx), input?.list, "list", (l) => l.name);
    await removeList(ctx, id);
    return { forgotten: { id, name }, undo: { action: "trips.packing.save.v1", input: { name, items }, title: `Bring back the list “${name}”` } };
  },

  async "trips.remove.v1"(input, ctx) {
    const { trip: ref, items } = input ?? {};
    if (!Array.isArray(items) || !items.length || items.some((i) => typeof i !== "string")) throw problem("Give the ids of what to take out of the trip.");
    const { id } = await which(ctx, ref), key = newId();
    const removed = await change(ctx, id, (_trip, c) => { const { contents, names } = takeOut(c, items, key, today()); return { contents, out: names }; });
    return { removed, undo: { action: "trips.putback.v1", input: { trip: id, key }, title: removed.length === 1 ? `Bring back “${removed[0]}”` : `Bring back these ${removed.length}` } };
  },
  async "trips.putback.v1"(input, ctx) {
    const { id } = await named(ctx, input?.trip), { key } = input, again = input.again === true;
    const undo: Undo = { action: "trips.putback.v1", input: { trip: id, key, ...(again ? {} : { again: true }) }, title: again ? "Take the change back" : "Make the change again" };
    return change(ctx, id, (_trip, c) => ({ contents: turnBack(c, key, again, today()), out: { trip: id, undo } }));
  },

  ...fileActions(which),
  async "trips.kept.list.v1"(input, ctx) {
    const day = today();
    return keptTrips((await readTrips(ctx)).map((t) => rowOf(t, day)).sort(compareTrips), input);
  },

  async "trips.dates.list.v1"(input, ctx) {
    if (!mayReadDates(ctx.actor, ctx.task)) throw datesRefused();
    const range = parseDatesInput(input);
    // Only what is inside the trips that are not over by then is opened: what has to be done before one has days of its own. One that only
    // others go on is not among the person's days.
    const day = today(), trips = (await readTrips(ctx)).filter((t) => (!t.to || t.to >= range.from) && !isTheirs(rowOf(t, day))), inside = await readIn(ctx, trips.map((t) => t.id));
    return { icon: "map", dates: datesInRange(tripDates(trips.map((trip) => ({ trip, contents: forSelf(inside.get(trip.id) ?? emptyContents(), trip.team?.self.id) })), day), range) };
  },

  // By name and dates alone: the list it is shown in may be on a shared screen.
  async "trips.linked.items.v1"(input, ctx) {
    whoAsksLinked(ctx.actor, ctx.task);
    const day = today(), rows = (await readSeen(ctx)).map((t) => rowOf(t, day)).sort(compareTrips);
    // A trip of the person's own that they share here answers to the team's key too: "Copy link" gives that one.
    return linkedItems(input, rows.map((r) => ({ key: linkKey(r), ...(r.shared?.mine ? { was: [r.id] } : {}), title: r.name, kind: "Trip", detail: r.dates ?? r.when,
      state: TRIP_STATE[r.status], ...(r.dates ? { facts: [{ label: "When", value: r.when }] } : {}) })));
  },

  async "trips.remind.v1"(_input, ctx) {
    return remind(ctx, async (day) => {
      const all = await readTrips(ctx), teams = teamsOf(all), rows = all.map((t) => rowOf(t, day)).filter((r) => r.status !== "past"), near = rows.filter((r) => isAhead(r) && r.status !== "open"), inside = await readIn(ctx, rows.map((r) => r.id));
      // What the person said they would do for a trip is theirs to do, also when only others go on it.
      const due = rows.filter(isBefore).flatMap((r) => dueNear(inside.get(r.id)?.todo ?? [], teams.get(r.id), day));
      return reminderText(near.map((row) => { const team = teams.get(row.id), self = team?.self.id, whole = inside.get(row.id) ?? emptyContents(), c = forSelf(whole, self); return { row, toBook: leftToBook(whole.bookings, self).length, toDo: toDoIn(row, whole, team).length, contents: { ...c, packing: [...c.packing, ...bringsOf(c.bring, self)] } }; }), day, due);
    });
  },

  // The pages of bookings are the person's own, on this computer: pageStore.ts.
  async "trips.pages.list.v1"(input, ctx) {
    onlyPerson(ctx);
    const watcher = await watcherOf(ctx);
    if (input?.trip === undefined) return { can: !!watcher, pages: [] };
    const { id } = await named(ctx, input.trip);
    return { can: !!watcher, pages: await pagesFor(ctx, watcher, (await readOne(ctx, id)).bookings) };
  },
  async "trips.page.set.v1"(input, ctx) {
    onlyPerson(ctx);
    const { id } = await named(ctx, input?.trip), b = pick((await readOne(ctx, id)).bookings, input.item, "booking", (x) => x.title), { page, was, hadAnyHour, watched } = await linkPage(ctx, await watcherOf(ctx), b, input.url, typeof input.anyHour === "boolean" ? input.anyHour : undefined, input.watch !== false);
    return { ...(page ? { page } : {}), undo: { action: "trips.page.set.v1", input: { trip: id, item: b.id, url: was, ...(watched ? { anyHour: hadAnyHour } : was ? { watch: false } : {}) }, title: watched ? "Watch the page again" : was ? "Keep the link to the page again" : "Take the page off" } };
  },
  async "trips.page.seen.v1"(input, ctx) {
    onlyPerson(ctx);
    const { id } = await named(ctx, input?.trip);
    await newsSeen(ctx, pick((await readOne(ctx, id)).bookings, input.item, "booking", (x) => x.title).id);
    return { seen: true };
  },
  async "trips.pages.keep.v1"(input, ctx) {
    onlyItself(ctx);
    return { pages: await tellOfPages(ctx, await watcherOf(ctx), fromBrowser(ctx) ? foundIn(input?.event) : undefined) };
  },

  async "trips.widget.next.v1"(input, ctx) {
    const day = today(), all = await readTrips(ctx), rows = all.map((t) => rowOf(t, day)).sort(compareTrips);
    // One trip the person chose, until it is over or deleted: then the next one again, and the card says so.
    const one = input?.trip ? rows.find((r) => r.id === input.trip && isAhead(r)) : undefined, first = one ?? rows[0];
    const w = first && isAhead(first) ? nextWidget(glimpse(first, await readOne(ctx, first.id), day, teamsOf(all).get(first.id)), day, !!one) : nextWidget(null, day);
    return input?.trip && !one ? { ...w, chosen: { gone: "trip" } } : w;
  },

  /** What "Choose what it shows…" offers for that widget. */
  async "trips.widget.trips.v1"(_input, ctx) {
    const day = today(), choices = tripChoices((await readTrips(ctx)).map((t) => rowOf(t, day)).sort(compareTrips));
    return { choices, ...(choices.length ? {} : { none: "Plan a trip in Trips, and you can keep that one in view." }) };
  },

  async "trips.launcher.open.v1"(_input, ctx) {
    const day = today(), all = await readTrips(ctx), teams = teamsOf(all), rows = all.map((t) => rowOf(t, day)).sort(compareTrips).slice(0, RECENT);
    const inside = await readIn(ctx, rows.map((r) => r.id));
    return openScreen(rows.map((r) => glimpse(r, inside.get(r.id) ?? emptyContents(), day, teams.get(r.id))), day, ctx.actor.kind === "user");
  },

  // Every trip, however long ago, and what is in it.
  async "trips.launcher.find.v1"(input, ctx) {
    const day = today(), all = await readTrips(ctx), teams = teamsOf(all), rows = all.map((t) => rowOf(t, day)).sort(compareTrips), inside = await readIn(ctx, rows.map((r) => r.id));
    const trips = rows.map((r) => { const c = inside.get(r.id) ?? emptyContents(); return { glimpse: glimpse(r, c, day, teams.get(r.id)), plan: c.plan }; });
    return findScreen(trips, typeof input?.query === "string" ? input.query.slice(0, 200) : "", day, ctx.actor.kind === "user");
  },
});
