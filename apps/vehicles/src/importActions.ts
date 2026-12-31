// Bringing in what another app kept, for the worker: what a file would add, adding it to a vehicle that is here or to a new one, and
// taking it back. Each entry it writes says which import it is from until the person changes it. Reading a file is fromFile.ts.
import { type Found, leftParts } from "@mini/bring/found";
import type { WorkerCtx } from "@mini/sdk/worker";
import { economyOf, type Fill, type Given, makeFill, makePaper, makeVehicle, makeWork, type Paper, problem, rowOf, type Vehicle, type Work, ENTRIES_MAX, VEHICLES_MAX, cleanText } from "./core";
import { currencyOf } from "@mini/types/currencies";
import { toKept } from "./money";
import { type FileRead, type LeftReason, readFile } from "./fromFile";
import { type Kept, partsWord, planImport, sampleOf } from "./importPlan";

export interface FileInput { text: string; /** A vehicle's id, or "new". */ vehicle?: string; dayFirst?: boolean }
export interface PreviewOut extends Found { from?: string; /** What a new vehicle would be called. */ newName: string; dayFirst: boolean; dayExample?: { text: string; date: string } }
export interface ImportedOut { id: string; vehicle: string; added: number; alreadyHere: number; leftOut: number; message: string; undo?: { action: string; input: Record<string, unknown>; title: string } }
export interface LastImport { id: string; name: string; count: number; at: number }

/** What the worker's own storage calls give this file, so both read and write in the same way. */
export interface Hands {
  vehicles: () => Promise<Vehicle[]>;
  kept: (v: Vehicle) => Promise<Kept>;
  newId: () => string;
  part: (id: string) => string;
  currency: () => string;
}
interface Import { v: 1; id: string; name: string; at: number; count: number; vehicle: string; made: boolean }

const IMPORT = "import:", KEEP = 5, STEP = 400;
const REASONS: Record<LeftReason, readonly [string, string]> = {
  date: ["has a date that was not understood", "have a date that was not understood"], future: ["is of a day still to come", "are of a day still to come"], odometer: ["does not say what the odometer showed", "do not say what the odometer showed"],
  amount: ["does not say how much went in", "do not say how much went in"], income: ["is money coming in", "are money coming in"], empty: ["does not say what it is about", "do not say what they are about"],
  order: ["has an odometer that does not fit the days around it", "have an odometer that does not fit the days around it"],
};
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

interface Seen { file: FileRead; vehicle: Vehicle; made: boolean; kept: Kept; plan: ReturnType<typeof planImport> }
async function see(hands: Hands, i: Partial<FileInput> | undefined, today: string, now: number): Promise<Seen> {
  const cars = await hands.vehicles(), chosen = i?.vehicle && i.vehicle !== "new" ? cars.find((c) => c.id === i.vehicle) : undefined;
  if (i?.vehicle && i.vehicle !== "new" && !chosen) throw problem("That vehicle is not here any more.", "not_found");
  const home = chosen?.currency ?? hands.currency();
  const file = readFile(i?.text, today, home !== "USD", currencyOf(home).digits, typeof i?.dayFirst === "boolean" ? i.dayFirst : undefined);
  if ("help" in file) throw problem(file.help);
  if (chosen) {
    const other = file.distance && file.distance !== chosen.distance ? (file.distance === "km" ? "kilometres" : "miles") : file.fuel && file.fuel !== chosen.fuel ? { l: "litres", gal: "gallons", kg: "kilograms", kwh: "kWh" }[file.fuel] : file.currency && file.currency !== chosen.currency ? currencyOf(file.currency).name : "";
    if (other) throw problem(`This file counts in ${other}, and ${chosen.name} does not. Add it as a new vehicle.`);
    const kept = await hands.kept(chosen);
    return { file, vehicle: chosen, made: false, kept, plan: planImport(file, kept) };
  }
  if (cars.length >= VEHICLES_MAX) throw problem(`There is room for ${VEHICLES_MAX} vehicles.`);
  const taken = new Set(cars.map((c) => c.name.toLowerCase())), wanted = cleanText(file.name) || "My vehicle";
  let name = wanted;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${wanted} ${n}`;
  const units = { distance: file.distance ?? "km", fuel: file.fuel ?? "l", currency: file.currency ?? home } as const, own = economyOf({ ...units, economy: file.economy });
  const vehicle = makeVehicle({ name, ...units, ...(own === economyOf(units) ? {} : { economy: own }) }, undefined, `car:${hands.newId()}`, now, home), kept: Kept = { fills: [], works: [], papers: [] };
  return { file, vehicle, made: true, kept, plan: planImport(file, kept) };
}

export async function preview(hands: Hands, i: FileInput, today: string): Promise<PreviewOut> {
  const { file, vehicle, made, plan } = await see(hands, i, today, 0), v = rowOf(vehicle), adds = plan.fills.length + plan.works.length + plan.papers.length;
  const parts = partsWord({ fills: plan.fills.length, works: plan.works.length, papers: plan.papers.length }, v.fuel === "kwh");
  return {
    adds, message: adds ? `${parts} to add to ${made ? `a new vehicle, ${v.name}` : v.name}.` : "Nothing to add.", sample: sampleOf(plan, v, today),
    notes: [...(plan.known ? [plan.known === 1 ? "1 row is already here, so it is not added again." : `${plan.known} rows are already here, so they are not added again.`] : []), ...(file.costless ? [file.costless === 1 ? "1 row has a cost that was not understood. It comes without it." : `${file.costless} rows have a cost that was not understood. They come without it.`] : []), ...(file.from === "Fuelio" ? ["Places, pictures and reminders do not come along."] : [])],
    ...leftParts(plan.left, REASONS), newName: made ? v.name : cleanText(file.name) || "My vehicle", ...(file.from ? { from: file.from } : {}), dayFirst: file.dayFirst, ...(file.dayExample ? { dayExample: file.dayExample } : {}),
  };
}

const imports = async (ctx: WorkerCtx): Promise<{ key: string; value: Import }[]> => {
  const { entries } = await ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: IMPORT, limit: 50 });
  return entries.filter((e): e is { key: string; value: Import } => isObj(e.value) && typeof e.value.id === "string" && typeof e.value.name === "string" && typeof e.value.at === "number" && typeof e.value.count === "number" && typeof e.value.vehicle === "string").sort((a, b) => b.value.at - a.value.at);
};

export async function run(ctx: WorkerCtx, hands: Hands, i: FileInput & { name?: string }, today: string): Promise<ImportedOut> {
  const now = Date.now(), { vehicle: v, made, kept, plan } = await see(hands, i, today, now), id = hands.newId(), at = hands.part(v.id), name = cleanText(typeof i.name === "string" ? i.name.slice(0, 500) : "").slice(0, 120) || "a file";
  if ([kept.fills.length + plan.fills.length, kept.works.length + plan.works.length, kept.papers.length + plan.papers.length].some((n) => n > ENTRIES_MAX)) throw problem(`There is room for ${ENTRIES_MAX} fill-ups and as much work for each vehicle. This file has more, so nothing was added.`, "conflict");
  const entries: [string, Fill | Work | Paper][] = [];
  // The order inside a day is the file's own. Every value passes the same checks as one that was typed.
  const put = (type: "fill" | "work" | "paper", n: number, make: (key: string, moment: number) => Fill | Work | Paper): void => { const key = `${type}:${at}:${id}${n.toString(36).padStart(4, "0")}`; entries.push([key, make(key, now + n / 1000)]); };
  // A cost is checked by the file's reader already, and can be from before the vehicle's currency was changed (core.ts).
  const costed = <T extends Fill | Work>(e: T, cost: number | undefined): T => (cost === undefined ? e : { ...e, cost: toKept(cost) });
  plan.fills.forEach(({ cost, ...f }, n) => { put("fill", n, (key, t) => costed(makeFill(f as unknown as Given, undefined, key, t, today, v), cost)); });
  plan.works.forEach(({ cost, ...w }, n) => { put("work", n, (key, t) => costed(makeWork(w as unknown as Given, undefined, key, t, today, v), cost)); });
  plan.papers.forEach((p, n) => { put("paper", n, (key, t) => makePaper(p as unknown as Given, undefined, key, t, today)); });
  const leftOut = plan.left.length, answer = { id, vehicle: v.id, alreadyHere: plan.known, leftOut };
  if (!entries.length) return { ...answer, added: 0, message: "Nothing was added." };
  const mark: Import = { v: 1, id, name, at: now, count: entries.length, vehicle: v.id, made };
  for (let n = 0; n < entries.length; n += STEP) {
    // The first step brings the vehicle and says that an import is here, so also one that stops halfway can be taken back.
    const first = n === 0 ? { [IMPORT + id]: mark, ...(made ? { [v.id]: { ...v, from: id } } : {}) } : {};
    const { swapped } = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks: made && n === 0 ? { [v.id]: { present: false } } : { [v.id]: { present: true, value: made ? { ...v, from: id } : await keptAt(ctx, v.id) } }, entries: { ...first, ...Object.fromEntries(entries.slice(n, n + STEP).map(([key, e]) => [key, { ...e, from: id }])) }, deleteKeys: [] });
    if (!swapped) throw problem("The vehicle was changed somewhere else meanwhile. Look at what is here, then import the file again: nothing is added twice.", "conflict");
  }
  const old = (await imports(ctx)).slice(KEEP).map((e) => e.key);
  if (old.length) await ctx.cap("storage.kv", "deleteMany", { keys: old });
  const parts = partsWord({ fills: plan.fills.length, works: plan.works.length, papers: plan.papers.length }, v.fuel === "kwh");
  return { ...answer, added: entries.length, message: `Added ${parts} to ${v.name}.`, undo: { action: "vehicles.import.undo.v1", input: { id }, title: `Take back what came from ${name}`.slice(0, 80) } };
}
const keptAt = async (ctx: WorkerCtx, key: string): Promise<unknown> => (await ctx.cap<{ value: unknown }>("storage.kv", "get", { key })).value ?? null;

export async function takeBack(ctx: WorkerCtx, hands: Hands, id: unknown): Promise<{ removed: number; message: string }> {
  const found = (await imports(ctx)).find((e) => e.value.id === id);
  if (!found) throw problem("That import can no longer be taken back.", "not_found");
  const { value: file } = found, at = hands.part(file.vehicle), mine: { key: string; value: unknown }[] = [];
  let others = 0;
  for (const type of ["fill", "work", "paper"]) {
    const { entries } = await ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: `${type}:${at}:`, limit: ENTRIES_MAX });
    for (const e of entries) if (isObj(e.value) && e.value.from === file.id) mine.push(e); else others++;
  }
  // Each goes only as it is now, so a change made at this moment is not lost.
  for (let n = 0; n < mine.length; n += STEP / 2) {
    const some = mine.slice(n, n + STEP / 2);
    const { swapped } = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks: Object.fromEntries(some.map((e) => [e.key, { present: true, value: e.value }])), entries: {}, deleteKeys: some.map((e) => e.key) });
    if (!swapped) throw problem("Something of this is being changed somewhere else. Try again in a moment.", "conflict");
  }
  const car = await keptAt(ctx, file.vehicle), carToo = file.made && !others && isObj(car) && car.from === file.id;
  await ctx.cap("storage.kv", "deleteMany", { keys: [found.key, ...(carToo ? [file.vehicle] : [])] });
  const stayed = file.count - mine.length;
  return { removed: mine.length, message: `Took back ${mine.length} ${mine.length === 1 ? "entry" : "entries"} from ${file.name}.${stayed > 0 ? ` ${stayed === 1 ? "1 you changed or deleted since stays as it is" : `${stayed} you changed or deleted since stay as they are`}.` : ""}` };
}
export async function lastImport(ctx: WorkerCtx): Promise<{ last?: LastImport }> {
  const [one] = await imports(ctx);
  return one ? { last: { id: one.value.id, name: one.value.name, count: one.value.count, at: one.value.at } } : {};
}
