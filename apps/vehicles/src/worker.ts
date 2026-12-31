import type { LauncherAnswer, WidgetData, WidgetItem } from "@mini/types";
import { type DatesInput, type DatesList, datesInRange, datesRefused, mayReadDates, parseDatesInput } from "@mini/sdk/dates";
import { linkedItems, mineKey, whoAsksLinked, type LinkedItem } from "@mini/sdk/linked";
import type { HistoryActions } from "@mini/sdk/history";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import {
  type Book, bookOf, checkOdometer, type DueState, ENTRIES_MAX, type Entry, type EntryType, type Fill, findVehicle, type Given, makeFill, makePaper, makeVehicle, makeWork, odometerNow, paceOf, type Paper, paperRows,
  problem, readFill, readPaper, readVehicle, readWork, rowOf, type Vehicle, type VehicleRow, VEHICLES_MAX, type Work,
} from "./core";
import { guessCurrency } from "@mini/types/currencies";
import { bookCsv } from "./fromFile";
import { type FileInput, type Hands, type ImportedOut, type LastImport, lastImport, preview, type PreviewOut, run, takeBack } from "./importActions";
import { localDay } from "./days";
import { past } from "./past";
import { type CostsOut, costsOut } from "./overAnswer";
import { findScreen } from "./launcher";
import { paperDates } from "./forSchedule";
import { follow, followGone, putThere, SPENT, type SpendingState, stateOf, takeOut, written, writtenBy } from "./spending";

/** How to take a change back: one of these actions with its input. The view's toast runs it too. */
export interface Undo { action: string; input: Record<string, unknown>; title: string }
export interface Changed { id: string; vehicle: string; text: string; undo: Undo; /** This change in its history, for Undo and Redo (@mini/past). */ version?: string; /** What became of its cost in Spending, when it was written there. */ spending?: string }
/** What a call that adds answers: `already` when it was there, and nothing was added. */
export type Added = Omit<Changed, "undo"> & { undo: Undo | null; already?: true };
export interface Coming { id: string; vehicle: string; what: string; state: DueState; text: string }

interface VehicleIn { id?: string; name?: string; kind?: string; distance?: string; fuel?: string; currency?: string; economy?: string }
interface FillIn { id?: string; vehicle?: string; odometer?: number; amount?: number; cost?: number; full?: boolean; missed?: boolean; day?: string; without?: string[] }
interface WorkIn { id?: string; vehicle?: string; what?: string; day?: string; odometer?: number; cost?: number; note?: string; without?: string[] }
interface PaperIn { id?: string; vehicle?: string; what?: string; until?: string; atOdometer?: number; without?: string[] }

export type Actions = {
  "vehicles.vehicle.v1": { input: VehicleIn; output: Changed };
  "vehicles.fill.v1": { input: FillIn; output: Added };
  "vehicles.work.v1": { input: WorkIn; output: Added };
  "vehicles.paper.v1": { input: PaperIn; output: Added };
  "vehicles.list.v1": { input: Record<string, never>; output: { today: string; vehicles: VehicleRow[]; coming: Coming[] } };
  "vehicles.get.v1": { input: { vehicle?: string }; output: { today: string } & Book };
  "vehicles.costs.v1": { input: { vehicle?: string; year?: number }; output: CostsOut };
  "vehicles.delete.v1": { input: { id: string }; output: Changed };
  "vehicles.restore.v1": { input: { id: string }; output: { id: string; spending?: string } };
  "vehicles.spending.state.v1": { input: { vehicle?: string }; output: SpendingState };
  "vehicles.spending.set.v1": { input: { id: string; there?: boolean }; output: { id: string; message: string; /** Left out where nothing changed. */ undo?: Undo } };
  "vehicles.dates.list.v1": { input: DatesInput; output: DatesList };
  "vehicles.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number }; output: { items: LinkedItem[] } };
  "vehicles.export.v1": { input: { vehicle?: string }; output: { name: string; csv: string; rows: number } };
  "vehicles.import.preview.v1": { input: FileInput; output: PreviewOut };
  "vehicles.import.v1": { input: FileInput & { name?: string }; output: ImportedOut };
  "vehicles.import.undo.v1": { input: { id: string }; output: { removed: number; message: string } };
  "vehicles.import.last.v1": { input: Record<string, never>; output: { last?: LastImport } };
  "vehicles.launcher.find.v1": { input: { query?: string }; output: LauncherAnswer };
  "vehicles.widget.next.v1": { input: Record<string, never>; output: WidgetData };
} & { [K in keyof HistoryActions<"vehicles">]: { input: Parameters<HistoryActions<"vehicles">[K]>[0]; output: Awaited<ReturnType<HistoryActions<"vehicles">[K]>> } };

// A record's id is its key: `car:<vehicle>`, and `fill:`, `work:` or `paper:<vehicle>:<own>`, so one vehicle's are read in one go.
const CAR = "car:", PAPERS = "paper:";
/** The way back from a change or a delete: what was there, and what took its place. */
const BIN = "bin:";
const BIN_DAYS = 30;
const DAY_MS = 86_400_000;
const WIDGET_ROWS = 8;
interface Kept { v: 1; at: number; key: string; was: unknown; now: unknown }

const today = () => localDay(Date.now());
/** Asked by an assistant. The same asked for twice is there once then; a person who types it twice gets two. */
const assists = (ctx: WorkerCtx): boolean => !!ctx.task || ctx.actor?.kind === "agent" || ctx.actor?.kind === "external";
const plain = (e: Entry): string => JSON.stringify(Object.entries({ ...e, id: "", at: 0 }).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)));
/** What is there with all of the same in it, when an assistant adds it again. */
const thereAs = <T extends Entry>(ctx: WorkerCtx, was: T | undefined, have: readonly T[], now: T): T | undefined => (!was && assists(ctx) ? have.find((x) => plain(x) === plain(now)) : undefined);
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const part = (vehicle: string) => vehicle.slice(CAR.length);
const notThere = () => problem("That is not here any more.", "not_found");
const changedSince = () => problem("This was changed again since, so it cannot be taken back.", "conflict");

const get = async (ctx: WorkerCtx, key: string): Promise<unknown> => (await ctx.cap<{ value: unknown }>("storage.kv", "get", { key })).value ?? null;
const prefix = async (ctx: WorkerCtx, at: string): Promise<{ key: string; value: unknown }[]> =>
  (await ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: at, limit: ENTRIES_MAX })).entries;
const all = async <T>(ctx: WorkerCtx, at: string, read: (x: unknown) => T | null): Promise<T[]> => (await prefix(ctx, at)).flatMap((e) => read(e.value) ?? []);

const vehiclesIn = async (ctx: WorkerCtx): Promise<Vehicle[]> => (await all(ctx, CAR, readVehicle)).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
const fillsOf = (ctx: WorkerCtx, v: Vehicle) => all(ctx, `fill:${part(v.id)}:`, readFill);
const worksOf = (ctx: WorkerCtx, v: Vehicle) => all(ctx, `work:${part(v.id)}:`, readWork);
const papersOf = (ctx: WorkerCtx, v: Vehicle) => all(ctx, `${PAPERS}${part(v.id)}:`, readPaper);

/** Lets go of what can no longer be brought back, with everything written down about a vehicle deleted that long ago. A way back without a readable day may be of today: it stays. */
async function prune(ctx: WorkerCtx): Promise<void> {
  const bin = await prefix(ctx, BIN), old = bin.filter(({ value }) => { const at = (value as Kept | null)?.at; return typeof at === "number" && at <= Date.now() - BIN_DAYS * DAY_MS; });
  // Deleted, brought back and deleted again: what is written down about it goes by the last time.
  const again = new Set(bin.filter((e) => !old.includes(e)).flatMap(({ value }) => { const k = value as Kept | null; return k && !k.now ? [k.key] : []; }));
  const keys = old.map((e) => e.key);
  for (const { value } of old) {
    const k = value as Kept | null;
    if (typeof k?.key !== "string" || k.now || again.has(k.key) || (await get(ctx, k.key))) continue;
    if (k.key.startsWith(CAR)) for (const type of ["fill:", "work:", PAPERS, `${SPENT}fill:`, `${SPENT}work:`]) keys.push(...(await prefix(ctx, `${type}${part(k.key)}:`)).map((e) => e.key));
    else keys.push(SPENT + k.key);
  }
  for (let i = 0; i < keys.length; i += 400) await ctx.cap("storage.kv", "deleteMany", { keys: keys.slice(i, i + 400) });
}

/** What a change left alone stays as it is stored, also what cannot be read here. Only the import an entry came from is let go. */
function over(raw: unknown, was: Entry | Vehicle | undefined, now: Entry | Vehicle): Entry | Vehicle {
  const before = { ...was } as Record<string, unknown>, out = { ...now } as Record<string, unknown>;
  for (const [k, v] of Object.entries(raw ?? {})) if (k !== "from" && before[k] === out[k]) out[k] = v;
  return out as unknown as Entry | Vehicle;
}

/** Writes one record, or takes it away, together with the way back. Somebody quicker is never written over. */
async function write(ctx: WorkerCtx, key: string, was: unknown, now: Entry | Vehicle | null, vehicle: string, text: string, title: string): Promise<Changed> {
  await prune(ctx);
  const back = `${BIN}${newId()}`, kept: Kept = { v: 1, at: Date.now(), key, was, now };
  const { versions: [version] } = await past.change(ctx, [{ key, was, now }], { entries: { [back]: kept } });
  return { id: key, vehicle, text, ...(version ? { version } : {}), undo: { action: "vehicles.restore.v1", input: { id: back }, title } };
}

/** The answer to a change of an entry, once Spending has followed it. */
async function followed(ctx: WorkerCtx, c: Changed): Promise<Changed> {
  const says = await follow(ctx, c.id);
  return says ? { ...c, spending: says } : c;
}

/** The entry an input means, when it changes one, and its vehicle. */
async function target<T extends Entry>(ctx: WorkerCtx, type: EntryType, i: { id?: string; vehicle?: string }, read: (x: unknown) => T | null): Promise<{ v: Vehicle; key: string; raw: unknown; was: T | undefined }> {
  const cars = await vehiclesIn(ctx);
  if (!i.id) { const v = findVehicle(cars, i.vehicle); return { v, key: `${type}:${part(v.id)}:${newId()}`, raw: null, was: undefined }; }
  const raw = i.id.startsWith(`${type}:`) ? await get(ctx, i.id) : null, was = read(raw), v = cars.find((c) => part(c.id) === i.id?.split(":")[1]);
  if (!was || !v) throw notThere();
  return { v, key: i.id, raw, was };
}
const room = (was: Entry | undefined, have: readonly Entry[], what: string) => { if (!was && have.length >= ENTRIES_MAX) throw problem(`There is room for ${ENTRIES_MAX} ${what} for each vehicle. Delete some you no longer need.`); };
const hereCurrency = (): string => { try { return guessCurrency([], new Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { return guessCurrency([], undefined); } };

/** Every paper of the given vehicles, next first. The odometer is only read for a vehicle that has something due by it. */
async function coming(ctx: WorkerCtx, cars: readonly Vehicle[], day: string): Promise<(Coming & { name: string })[]> {
  const papers = await all(ctx, PAPERS, readPaper), states: DueState[] = ["over", "soon", "later"], out: (Coming & { name: string; until?: string })[] = [];
  for (const v of cars) {
    const own = papers.filter((p) => p.id.split(":")[1] === part(v.id));
    const driven = own.some((p) => p.atOdometer !== undefined) ? [await fillsOf(ctx, v), await worksOf(ctx, v)] as const : undefined;
    out.push(...paperRows(own, driven && odometerNow(...driven), day, v, driven && paceOf(...driven, day)).map((r) => ({ id: r.id, vehicle: v.id, name: v.name, what: r.what, state: r.state, text: r.text, ...(r.until ? { until: r.until } : {}) })));
  }
  return out.sort((a, b) => states.indexOf(a.state) - states.indexOf(b.state) || ((a.until ?? "9") < (b.until ?? "9") ? -1 : (a.until ?? "9") > (b.until ?? "9") ? 1 : 0))
    .map(({ until: _, ...c }) => c);
}

const hands = (ctx: WorkerCtx): Hands => ({
  vehicles: () => vehiclesIn(ctx), kept: async (v) => ({ fills: await fillsOf(ctx, v), works: await worksOf(ctx, v), papers: await papersOf(ctx, v) }), newId, part, currency: hereCurrency,
});

const history = past.actions("vehicles");

export default defineWorker<Actions>({
  ...history,
  // Undo and Redo go by the history: what was written into Spending follows them too.
  async "vehicles.history.restore.v1"(i, ctx) {
    const back = await history["vehicles.history.restore.v1"](i, ctx), said = new Set<string>();
    for (const { item } of back.items) { const says = await follow(ctx, item); if (says) said.add(says); }
    return said.size ? { ...back, text: `${back.text}. ${[...said].join(" ")}` } : back;
  },
  async "vehicles.vehicle.v1"(i, ctx) {
    const cars = await vehiclesIn(ctx), was = i.id ? cars.find((c) => c.id === i.id) : undefined;
    if (i.id && !was) throw notThere();
    if (!was && cars.length >= VEHICLES_MAX) throw problem(`There is room for ${VEHICLES_MAX} vehicles.`);
    const now = makeVehicle(i as Given, was, `${CAR}${newId()}`, Math.max(Date.now(), ...cars.map((c) => c.at + 1)), hereCurrency());
    if (cars.some((c) => c.id !== now.id && c.name.toLowerCase() === now.name.toLowerCase())) throw problem(`There is already a vehicle called “${now.name}”. Give this one another name.`);
    const raw = was ? await get(ctx, now.id) : null;
    return write(ctx, now.id, raw, over(raw, was, now), now.id, now.name, was ? `Change ${now.name} back` : `Take ${now.name} away again`);
  },
  async "vehicles.fill.v1"(i, ctx) {
    const { v, key, raw, was } = await target<Fill>(ctx, "fill", i, readFill), fills = await fillsOf(ctx, v), day = today();
    const now = makeFill(i as Given, was, key, Date.now(), day, v), there = thereAs(ctx, was, fills, now);
    if (there) return { id: there.id, vehicle: v.id, text: `${v.name}: ${bookOf(v, fills, [], [], day).fills.find((f) => f.id === there.id)?.text ?? ""}`, already: true, undo: null };
    room(was, fills, "fill-ups");
    const works = await worksOf(ctx, v);
    checkOdometer(now, fills, works, v, day);
    const book = bookOf(v, [...fills.filter((f) => f.id !== key), now], works, [], day), row = book.fills.find((f) => f.id === key);
    return followed(ctx, await write(ctx, key, raw, over(raw, was, now), v.id, `${v.name}: ${row?.text ?? ""}`, was ? "Change the fill-up back" : "Take the fill-up away again"));
  },
  async "vehicles.work.v1"(i, ctx) {
    const { v, key, raw, was } = await target<Work>(ctx, "work", i, readWork), works = await worksOf(ctx, v), day = today();
    const now = makeWork(i as Given, was, key, Date.now(), day, v), there = thereAs(ctx, was, works, now), text = `${v.name}: ${bookOf(v, [], [now], [], day).works[0]?.text ?? now.what}`;
    if (there) return { id: there.id, vehicle: v.id, text, already: true, undo: null };
    room(was, works, "entries of work");
    checkOdometer(now, now.odometer === undefined ? [] : await fillsOf(ctx, v), works, v, day);
    return followed(ctx, await write(ctx, key, raw, over(raw, was, now), v.id, text, was ? "Change the work back" : "Take the work away again"));
  },
  async "vehicles.paper.v1"(i, ctx) {
    const { v, key, raw, was } = await target<Paper>(ctx, "paper", i, readPaper), papers = await papersOf(ctx, v), day = today();
    const now = makePaper(i as Given, was, key, Date.now(), day), there = thereAs(ctx, was, papers, now);
    const driven = now.atOdometer === undefined ? undefined : [await fillsOf(ctx, v), await worksOf(ctx, v)] as const;
    const text = `${v.name}: ${now.what}, ${paperRows([now], driven && odometerNow(...driven), day, v, driven && paceOf(...driven, day))[0]?.text ?? ""}`;
    if (there) return { id: there.id, vehicle: v.id, text, already: true, undo: null };
    room(was, papers, "papers");
    return write(ctx, key, raw, over(raw, was, now), v.id, text, was ? `Change ${now.what} back` : `Take ${now.what} away again`);
  },
  async "vehicles.list.v1"(_i, ctx) {
    const cars = await vehiclesIn(ctx), day = today();
    return { today: day, vehicles: cars.map(rowOf), coming: (await coming(ctx, cars, day)).map(({ name: _, ...c }) => c) };
  },
  async "vehicles.get.v1"(i, ctx) {
    const v = findVehicle(await vehiclesIn(ctx), i?.vehicle), day = today();
    return { today: day, ...bookOf(v, await fillsOf(ctx, v), await worksOf(ctx, v), await papersOf(ctx, v), day) };
  },
  async "vehicles.costs.v1"(i, ctx) {
    const v = findVehicle(await vehiclesIn(ctx), i?.vehicle), day = today();
    return costsOut(bookOf(v, await fillsOf(ctx, v), await worksOf(ctx, v), [], day), i?.year, day);
  },
  async "vehicles.delete.v1"(i, ctx) {
    const id = typeof i?.id === "string" ? i.id : "", car = `${CAR}${id.split(":")[1] ?? ""}`;
    const raw = /^(car|fill|work|paper):/.test(id) ? await get(ctx, id) : null;
    const v = readVehicle(await get(ctx, car));
    if (raw === null || !v) throw notThere();
    const fill = id.startsWith("fill:"), text = id === car ? v.name : fill ? "Fill-up" : (raw as { what?: string }).what ?? "Entry";
    // A vehicle that is let go was still paid for: what was written about it stays there.
    const stays = id === car && (await written(ctx, car)).length > 0, gone = await write(ctx, id, raw, null, v.id, text, `Bring back: ${text}`);
    return id === car ? { ...gone, ...(stays ? { spending: "What is in Spending stays there." } : {}) } : followed(ctx, gone);
  },
  async "vehicles.restore.v1"(i, ctx) {
    const id = typeof i?.id === "string" && i.id.startsWith(BIN) ? i.id : "", kept = id ? ((await get(ctx, id)) as Kept | null) : null;
    if (!kept) throw problem("That can no longer be brought back.", "not_found");
    if (typeof kept.key !== "string" || kept.was === undefined || kept.now === undefined) throw problem("What was there before could not be read. Nothing was changed, and what was kept is still there. An update of Car and bike may bring it back.", "conflict");
    // Taking back a vehicle just added must not take along what was written down about it since.
    if (kept.was === null && kept.key.startsWith(CAR) && (await Promise.all(["fill:", "work:", PAPERS].map((type) => prefix(ctx, `${type}${part(kept.key)}:`)))).some((e) => e.length)) throw problem("Something is written down about this vehicle now. Delete the vehicle instead.", "conflict");
    const here = await get(ctx, kept.key);
    if (JSON.stringify(here) !== JSON.stringify(kept.now)) throw changedSince();
    await past.change(ctx, [{ key: kept.key, was: here, now: kept.was }], { deleteKeys: [id] });
    const says = await follow(ctx, kept.key);
    return { id: kept.key, ...(says ? { spending: says } : {}) };
  },
  async "vehicles.spending.state.v1"(i, ctx) { return stateOf(ctx, findVehicle(await vehiclesIn(ctx), i?.vehicle)); },
  async "vehicles.spending.set.v1"(i, ctx) {
    const id = typeof i?.id === "string" ? i.id : "";
    if (!/^(fill|work):/.test(id)) throw problem("Give the id of a fill-up or of work done.");
    const back = (there: boolean, title: string): { undo: Undo } => ({ undo: { action: "vehicles.spending.set.v1", input: { id, there }, title } });
    if (i.there === false) {
      const { result, said } = await takeOut(ctx, id);
      if (result === "kept") return { id, message: "It stays in Spending, because you changed it there." };
      return result === "removed" ? { id, message: `Taken out of Spending: ${said}`, ...back(true, "Write it in Spending again") } : { id, message: "It is not in Spending any more." };
    }
    const { fresh, said } = await putThere(ctx, id);
    return fresh ? { id, message: `Written in Spending: ${said}`, ...back(false, "Take it out of Spending") } : { id, message: `In Spending already: ${said}` };
  },
  async "vehicles.dates.list.v1"(input, ctx) {
    if (!mayReadDates(ctx.actor, ctx.task)) throw datesRefused();
    const range = parseDatesInput(input), [cars, papers] = await Promise.all([vehiclesIn(ctx), all(ctx, PAPERS, readPaper)]);
    return { icon: "cal", dates: datesInRange(paperDates(cars.map((vehicle) => ({ vehicle, papers: papers.filter((p) => p.id.split(":")[1] === part(vehicle.id)) })), today()), range) };
  },
  // What runs out next goes along for the preview, by its name and its day: never a cost.
  async "vehicles.linked.items.v1"(input, ctx) {
    whoAsksLinked(ctx.actor, ctx.task);
    const cars = await vehiclesIn(ctx), next = await coming(ctx, cars, today());
    return linkedItems(input, cars.map((v): LinkedItem => {
      const first = next.find((c) => c.vehicle === v.id);
      return { key: mineKey(v.id), title: v.name, kind: "Vehicle", detail: { car: "Car", scooter: "Scooter", bike: "Bike" }[v.kind],
        ...(first && first.state !== "later" ? { state: first.state === "over" ? { label: "Overdue", tone: "warn" as const } : { label: "Due soon", tone: "progress" as const } } : {}),
        ...(first ? { facts: [{ label: "Runs out next", value: `${first.what}: ${first.text}`.slice(0, 80) }] } : {}) };
    }));
  },
  async "vehicles.export.v1"(i, ctx) {
    const v = findVehicle(await vehiclesIn(ctx), i?.vehicle), name = v.name.replace(/[^\p{L}\p{N} _-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);
    return { name: `${name || "vehicle"}.csv`, ...bookCsv(bookOf(v, await fillsOf(ctx, v), await worksOf(ctx, v), await papersOf(ctx, v), today())) };
  },
  async "vehicles.import.preview.v1"(i, ctx) { return preview(hands(ctx), i, today()); },
  async "vehicles.import.v1"(i, ctx) { return run(ctx, hands(ctx), i, today()); },
  async "vehicles.import.undo.v1"(i, ctx) {
    const there = typeof i?.id === "string" ? await writtenBy(ctx, i.id) : [], done = await takeBack(ctx, hands(ctx), i?.id), says = await followGone(ctx, there);
    return says ? { ...done, message: `${done.message} ${says}` } : done;
  },
  async "vehicles.import.last.v1"(_i, ctx) { return lastImport(ctx); },
  // Every vehicle and what runs out: Mini picks the ones that have the words.
  async "vehicles.launcher.find.v1"(_i, ctx) {
    const cars = await vehiclesIn(ctx);
    return findScreen(cars.map(rowOf), await coming(ctx, cars, today()));
  },
  async "vehicles.widget.next.v1"(_i, ctx) {
    const cars = await vehiclesIn(ctx), next = await coming(ctx, cars, today()), near = next.filter((c) => c.state !== "later").length;
    const glance = { icon: "cal", text: near ? `${near} due or soon` : "Nothing due soon" };
    if (!next.length) return { kind: "empty", title: "Runs out next", glance, empty: { text: cars.length ? "Nothing with a last day yet. Add the insurance or the next service in Car and bike." : "Nothing here yet. Open Car and bike to add your car, scooter or bike." } };
    const items: WidgetItem[] = next.slice(0, WIDGET_ROWS).map((c) => ({ id: c.id, title: cars.length > 1 ? `${c.name}: ${c.what}` : c.what, subtitle: `${c.state === "over" ? "Overdue · " : ""}${c.text}`, icon: c.state === "later" ? "cal" : "warn", open: { app: "dev.mini.vehicles", view: "main", params: { vehicle: c.vehicle } } }));
    return { kind: "list", title: "Runs out next", value: next.length, subtitle: "coming up", glance, items, ...(next.length > WIDGET_ROWS ? { footer: { text: "Open Car and bike", open: { app: "dev.mini.vehicles", view: "main" } } } : {}) };
  },
});
