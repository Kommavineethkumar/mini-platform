// The actions that read calendar files into trips and write a trip as a file. What a file means is in files.ts; the file's own text
// is read here again, whatever the window showed.
import { type Found, leftParts, short } from "@mini/bring/found";
import { icsFile } from "@mini/bring/ics";
import { ICS_READ_MAX, isIcs, readIcs } from "@mini/bring/icsRead";
import type { WorkerCtx } from "@mini/sdk/worker";
import { type Booking, clip, compareTrips, type Contents, emptyContents, full, type PlanItem, plural, problem, rowOf, type Trip, TRIPS_MAX, type TripRow } from "./core";
import { localDay, rangeText } from "./days";
import { bestTrip, type CalendarRead, partsWord, type Plan, planCalendar, readCalendar, REASONS, sampleOf, tripEvents, tripMarkdown, type Where } from "./files";
import { change, deleteTrip, getMany, newId, readOne, readTripById, readTrips, rewrite, tripEntries, type Values } from "./store";
import type { Undo } from "./worker";

export const ICS_CHARS_MAX = 1_000_000;

export interface LastImport { id: string; name: string; trip: string; what: string; at: number }
interface FileInput { text: string; /** Where it goes: a trip's id, "new", or "new:0" for the first trip the file names. */ target?: string }
export type FileActions = {
  "trips.export.v1": { input: { trip?: string; format?: "ics" | "md"; bookings?: boolean }; output: { name: string; text: string; count: number; ideas: number } };
  "trips.import.preview.v1": { input: FileInput; output: Found & { targets: { value: string; label: string }[]; target: string } };
  "trips.import.v1": { input: FileInput & { name?: string }; output: { id: string; added: number; trip?: { id: string; name: string }; message: string; undo?: Undo } };
  "trips.import.undo.v1": { input: { id: string }; output: { removed: number; deletedTrip?: string; message: string } };
  "trips.import.last.v1": { input: Record<string, never>; output: { last: LastImport | null } };
};

const IMPORTS = "imports", CAME = "came:";
const IMPORTS_KEPT = 5;
const TARGETS_MAX = 40;
/** `items`: what was added, by id, with a mark of how it was, so that what the person changed since is told apart. */
interface Kept extends LastImport { tripId: string; items: [string, string][]; /** The mark of a trip this import made. */ made?: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isPair = (v: unknown): v is [string, string] => Array.isArray(v) && typeof v[0] === "string" && typeof v[1] === "string";
function readKept(v: unknown): Kept[] {
  const files: unknown[] = isObj(v) && Array.isArray(v.files) ? v.files : [];
  return files.flatMap((f) => (isObj(f) && typeof f.id === "string" && typeof f.name === "string" && typeof f.trip === "string" && typeof f.what === "string" && typeof f.at === "number" && typeof f.tripId === "string" && Array.isArray(f.items)
    ? [{ id: f.id, name: f.name, trip: f.trip, what: f.what, at: f.at, tripId: f.tripId, items: f.items.filter(isPair), ...(typeof f.made === "string" ? { made: f.made } : {}) }] : []));
}
const readCame = (v: unknown): Map<string, string> => new Map(isObj(v) && Array.isArray(v.ids) ? v.ids.filter(isPair) : []);

/** The same words give the same short mark (FNV-1a, twice). It only tells things apart; it protects nothing. */
function hash(text: string): string {
  const one = (seed: number): string => { let h = seed; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193); return (h >>> 0).toString(36); };
  return `${one(0x811c9dc5)}.${one(0x2f0b4a17)}`;
}
/** Whatever order the fields come back from storage in. */
const markOf = (x: PlanItem | Booking | Trip): string => hash(JSON.stringify(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))));

export function fileActions(which: (ctx: WorkerCtx, ref: unknown) => Promise<TripRow>) {
  const today = (): string => localDay(Date.now());

  function read(input: FileInput | undefined): CalendarRead {
    if (typeof input?.text !== "string") throw problem("text must be the content of a calendar file.");
    if (input.text.length > ICS_CHARS_MAX) throw problem("This file is too large. Export a shorter time from your calendar, then choose that file.");
    if (!isIcs(input.text)) throw problem("This is not a calendar file. Its name should end in .ics.");
    const file = readCalendar(readIcs(input.text));
    if (!file.pieces.length && !file.named.length && !file.left.length) throw problem("There are no events in this file.");
    return file;
  }
  function targetsOf(file: CalendarRead, trips: readonly Trip[], given: unknown): { targets: { value: string; label: string }[]; target: string } {
    const day = today(), rows = trips.map((t) => rowOf(t, day)).sort(compareTrips);
    const loose = file.pieces.some((p) => !file.named.some((n) => p.from <= n.to && p.to >= n.from));
    const news = [...file.named.map((n, i) => ({ value: `new:${i}`, label: `New trip: ${n.name} (${rangeText(n.from, n.to, day)})` })), ...(loose || !file.named.length ? [{ value: "new", label: "New trip" }] : [])];
    const best = bestTrip(file, trips)?.id, ahead = file.named.findIndex((n) => n.to >= day);
    const known = (v: unknown): v is string => typeof v === "string" && (news.some((n) => n.value === v) || rows.some((r) => r.id === v));
    const target = known(given) ? given : best ?? (ahead >= 0 ? `new:${ahead}` : news[0]?.value ?? "new");
    const shown = rows.filter((r, i) => i < TARGETS_MAX || r.id === target);
    return { target, targets: [...news, ...shown.map((r) => ({ value: r.id, label: r.dates ? `${r.name} (${r.dates})` : r.name }))] };
  }
  const newOf = (file: CalendarRead, target: string): Where => { const named = file.named[Number(target.slice(4))]; return { kind: "new", ...(target.startsWith("new:") && named ? { named } : {}) }; };

  // An import and its way back are written in one step, which only a trip of the person's own allows.
  const ownTrips = async (ctx: WorkerCtx): Promise<Trip[]> => (await readTrips(ctx)).filter((t) => !t.team);

  return {
    async "trips.export.v1"(input: FileActions["trips.export.v1"]["input"], ctx: WorkerCtx) {
      const { trip: ref, format = "ics", bookings = false } = input ?? {};
      if (format !== "ics" && format !== "md") throw problem("format is ics or md.");
      const day = today(), { id } = await which(ctx, ref), trip = (await readTrips(ctx)).find((t) => t.id === id);
      if (!trip) throw problem("That trip is not there any more.", "not_found");
      const c = await readOne(ctx, id), ideas = c.plan.filter((p) => !p.day).length + c.bookings.filter((b) => !b.from).length, name = trip.name;
      if (format === "md") return { name, text: tripMarkdown(trip, c, bookings === true, day), count: c.plan.length + c.bookings.length, ideas };
      return { name, text: icsFile(tripEvents(trip, c, bookings === true)), count: c.plan.length + c.bookings.length - ideas, ideas };
    },

    async "trips.import.preview.v1"(input: FileInput, ctx: WorkerCtx) {
      const file = read(input), trips = await ownTrips(ctx), { target, targets } = targetsOf(file, trips, input.target), trip = trips.find((t) => t.id === target);
      const came = trip ? readCame((await getMany(ctx, [CAME + trip.id]))[CAME + trip.id]) : new Map<string, string>();
      const where: Where = trip ? { kind: "trip", trip, contents: await readOne(ctx, trip.id), came: (uid) => came.get(hash(uid)) } : newOf(file, target);
      const plan = planCalendar(file, where), { pieces, known } = plan, n = pieces.length, count = (fits: (p: Plan["pieces"][number]) => boolean): number => pieces.filter(fits).length;
      const utc = count((p) => p.utc), repeats = count((p) => p.repeats), cut = count((p) => p.cut);
      const notes = [
        n && plan.trip?.from && plan.trip.to ? `The new trip is called “${plan.trip.name}”, ${rangeText(plan.trip.from, plan.trip.to, today())}. You can change that afterwards.` : "",
        known ? (known === 1 ? "1 is already here, so it is not added again." : `${known} are already here, so they are not added again.`) : "",
        utc ? `${utc === 1 ? "1 has its time" : `${utc} have their times`} in world time (UTC), so ${utc === 1 ? "it shows" : "they show"} as the time on this computer. Check ${utc === 1 ? "it" : "them"} against your ticket.` : "",
        repeats ? `${repeats === 1 ? "1 event repeats" : `${repeats} events repeat`}. Only the first time is added.` : "",
        cut ? `${cut === 1 ? "1 long text is" : `${cut} long texts are`} cut short.` : "",
        file.more ? `The file has more events than the ${ICS_READ_MAX.toLocaleString("en")} that were read.` : "",
        n ? "Guests, reminders and attached files do not come along." : "",
      ].filter(Boolean);
      return { adds: n, message: plan.spread ? "These events are more than a year apart, so they do not fit in one trip. Choose a trip to add to." : n ? `${partsWord(pieces)} to add.` : "Nothing to add.", sample: sampleOf(pieces), notes, ...leftParts(plan.left, REASONS, ["event", "events"]), targets, target };
    },

    async "trips.import.v1"(input: FileInput & { name?: string }, ctx: WorkerCtx) {
      const file = read(input), trips = await ownTrips(ctx), { target } = targetsOf(file, trips, input.target), from = short(typeof input.name === "string" ? input.name : "", 80) || "a file";
      const at = Date.now(), id = newId();
      const made = (pieces: Plan["pieces"]): { plan: PlanItem[]; bookings: Booking[]; came: [string, string][] } => {
        const out: { plan: PlanItem[]; bookings: Booking[]; came: [string, string][] } = { plan: [], bookings: [], came: [] };
        for (const p of pieces) {
          const x = newId();
          if (p.kind === "item") out.plan.push({ id: x, ...p.item }); else out.bookings.push({ id: x, ...p.booking });
          if (p.uid) out.came.push([hash(p.uid), x]);
        }
        return out;
      };
      const record = (before: Values, k: Omit<Kept, "id" | "name" | "at">): unknown => ({ v: 1, files: [{ id, name: from, at, ...k }, ...readKept(before[IMPORTS])].slice(0, IMPORTS_KEPT) });
      const itemsOf = (m: ReturnType<typeof made>): [string, string][] => [...m.plan, ...m.bookings].map((x) => [x.id, markOf(x)]);
      const done = (trip: Trip, pieces: Plan["pieces"], isNew: boolean) => ({
        id, added: pieces.length, trip: { id: trip.id, name: trip.name }, message: `Added ${partsWord(pieces)} to ${isNew ? "a new trip, " : ""}“${trip.name}”.`,
        undo: { action: "trips.import.undo.v1", input: { id }, title: clip(`Take back what came from ${from}`, 80) },
      });
      const none = { id: "", added: 0, message: "Nothing was added." };

      if (!trips.some((t) => t.id === target)) {
        const plan = planCalendar(file, newOf(file, target));
        if (!plan.trip || !plan.pieces.length) return none;
        if (trips.length >= TRIPS_MAX) throw problem(`Trips holds at most ${TRIPS_MAX}. Delete some old ones first.`, "conflict");
        const trip: Trip = { ...plan.trip, id: newId() }, m = made(plan.pieces), contents: Contents = full({ ...emptyContents(), plan: m.plan, bookings: m.bookings });
        await rewrite(ctx, [IMPORTS], (before) => ({ ...tripEntries(trip, contents), [IMPORTS]: record(before, { trip: trip.name, tripId: trip.id, what: partsWord(plan.pieces), items: itemsOf(m), made: markOf(trip) }), [CAME + trip.id]: { v: 1, ids: m.came } }));
        return done(trip, plan.pieces, true);
      }
      // Worked out again on what is in the trip at the moment of writing.
      return change(ctx, target, (trip, contents, also) => {
        const came = readCame(also[CAME + target]), plan = planCalendar(file, { kind: "trip", trip, contents, came: (uid) => came.get(hash(uid)) });
        if (!plan.pieces.length) return { out: none };
        const m = made(plan.pieces);
        for (const [uid, x] of m.came) came.set(uid, x);
        return {
          contents: full({ ...contents, plan: [...contents.plan, ...m.plan], bookings: [...contents.bookings, ...m.bookings] }), out: done(trip, plan.pieces, false),
          also: { [IMPORTS]: record(also, { trip: trip.name, tripId: target, what: partsWord(plan.pieces), items: itemsOf(m) }), [CAME + target]: { v: 1, ids: [...came] } },
        };
      }, [IMPORTS, CAME + target]);
    },

    async "trips.import.undo.v1"(input: { id: string }, ctx: WorkerCtx) {
      const file = readKept((await getMany(ctx, [IMPORTS]))[IMPORTS]).find((f) => f.id === input?.id);
      if (!file) throw problem("That import can no longer be taken back.", "not_found");
      const mark = new Map(file.items), rest = (before: Values): Values => ({ [IMPORTS]: { v: 1, files: readKept(before[IMPORTS]).filter((f) => f.id !== file.id) } });
      const same = (x: PlanItem | Booking): boolean => mark.get(x.id) === markOf(x);

      const [trip, c] = await Promise.all([readTripById(ctx, file.tripId), readOne(ctx, file.tripId)]);
      if (!trip) { await rewrite(ctx, [IMPORTS], rest); throw problem(`The trip “${file.trip}” was deleted, so there is nothing to take back.`, "not_found"); }
      if (trip.team) throw problem(`“${trip.name}” is shared with ${trip.team.place} now, so what came from ${file.name} stays. Delete what is not needed one by one.`, "conflict");
      if (file.made === markOf(trip) && !c.packing.length && !c.todo.length && [...c.plan, ...c.bookings].every(same)) {
        await deleteTrip(ctx, trip.id);
        await rewrite(ctx, [IMPORTS], rest);
        return { removed: c.plan.length + c.bookings.length, deletedTrip: trip.id, message: `Took back the trip “${trip.name}”. It waits under Deleted trips for 30 days.` };
      }
      return change(ctx, trip.id, (now, contents, also) => {
        const gone = [...contents.plan, ...contents.bookings].filter(same), left = new Set(gone.map((x) => x.id)), stayed = file.items.length - gone.length;
        return {
          contents: { ...contents, plan: contents.plan.filter((x) => !left.has(x.id)), bookings: contents.bookings.filter((x) => !left.has(x.id)) }, also: rest(also),
          out: { removed: gone.length, message: `Took back ${plural(gone.length, "thing")} from “${now.name}”.${stayed ? ` ${stayed === 1 ? "1 you changed or deleted since was left as it is." : `${stayed} you changed or deleted since were left as they are.`}` : ""}` },
        };
      }, [IMPORTS]);
    },

    async "trips.import.last.v1"(_input: Record<string, never>, ctx: WorkerCtx) {
      const [f] = readKept((await getMany(ctx, [IMPORTS]))[IMPORTS]);
      return { last: f ? { id: f.id, name: f.name, trip: f.trip, what: f.what, at: f.at } : null };
    },
  };
}
