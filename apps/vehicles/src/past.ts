// What Car and bike keeps of its past (developer/version-history.md): every change to a vehicle and to what is written down about it.
import { keepHistory, type HistoryKind } from "@mini/sdk/history";
import type { WorkerCtx } from "@mini/sdk/worker";
import { type Economy, ENTRIES_MAX, fuelWords, numberText, problem, readFill, readPaper, readVehicle, readWork, type Fill, type Fuel, type Paper, type Vehicle, type Work, VEHICLES_MAX } from "./core";
import { dateText, localDay } from "./days";
import { toDecimal } from "./money";

const day = (v?: string) => (v ? dateText(v, localDay(Date.now())) : "");
const number = (v?: number) => (v === undefined ? "" : numberText(v));
// A record does not know its vehicle's currency, so a cost is told as its number.
const cost = (v?: number) => (v === undefined ? "" : numberText(toDecimal(v)));
const keys = async (ctx: WorkerCtx, prefix: string) => (await ctx.cap<{ keys: string[] }>("storage.kv", "list", { prefix })).keys;

/** An entry goes back only beside its vehicle, and while there is room. */
async function besideItsVehicle(ctx: WorkerCtx, key: string, there: boolean): Promise<void> {
  const [type = "", vehicle = ""] = key.split(":");
  if (!readVehicle((await ctx.cap<{ value: unknown }>("storage.kv", "get", { key: `car:${vehicle}` })).value)) throw problem("The vehicle this belongs to is deleted. Bring the vehicle back first.", "conflict");
  if (!there && (await keys(ctx, `${type}:${vehicle}:`)).length >= ENTRIES_MAX) throw problem(`There is room for ${ENTRIES_MAX} of these for each vehicle. Delete some you no longer need.`);
}
const mayPut = (ctx: WorkerCtx, key: string, _item: unknown, there: boolean) => besideItsVehicle(ctx, key, there);

const vehicle: HistoryKind<Vehicle> = {
  kind: "Vehicle", name: (v) => v.name, read: readVehicle,
  fields: {
    name: { label: "Name" }, kind: { label: "Kind", say: (v?: string) => (v ? v.charAt(0).toUpperCase() + v.slice(1) : "") },
    distance: { label: "Distances in", say: (v?: string) => (v === "mi" ? "Miles" : v ?? "") }, fuel: { label: "Fuel in", say: (v?: Fuel) => (v ? fuelWords(v).many : "") }, currency: { label: "Currency" },
    economy: { label: "Fuel use shown as", say: (v?: Economy) => (v === "per_100" ? "Used for each 100" : v === "uk_mpg" ? "Miles per UK gallon" : v ? "Distance for each unit" : "") },
  },
  async mayPut(ctx, key, v, there) {
    const others = (await ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix: "car:", limit: ENTRIES_MAX })).entries.filter((e) => e.key !== key);
    if (!there && others.length >= VEHICLES_MAX) throw problem(`There is room for ${VEHICLES_MAX} vehicles.`);
    if (others.some((e) => readVehicle(e.value)?.name.toLowerCase() === v.name.toLowerCase())) throw problem(`There is already a vehicle called “${v.name}”. Give that one another name first.`, "conflict");
  },
  async mayTake(ctx, key) {
    const own = key.slice("car:".length);
    for (const type of ["fill", "work", "paper"]) if ((await keys(ctx, `${type}:${own}:`)).length) throw problem("Something is written down about this vehicle now. Delete the vehicle instead.", "conflict");
  },
};
const fill: HistoryKind<Fill> = {
  kind: "Fill-up", name: (f) => `Fill-up, ${day(f.day)}`, read: readFill, mayPut,
  fields: { day: { label: "Day", say: day }, odometer: { label: "Odometer", say: number }, amount: { label: "How much", say: number }, cost: { label: "Cost", say: cost }, full: { label: "Filled to the top", say: (v?: boolean) => (v ? "Yes" : "No") }, missed: { label: "Fill-ups before it not written down", say: (v?: boolean) => (v ? "Yes" : "") } },
};
const work: HistoryKind<Work> = {
  kind: "Work", name: (w) => w.what, read: readWork, mayPut,
  fields: { what: { label: "What" }, day: { label: "Day", say: day }, odometer: { label: "Odometer", say: number }, cost: { label: "Cost", say: cost }, note: { label: "Note" } },
};
const paper: HistoryKind<Paper> = {
  kind: "Paper", name: (p) => p.what, read: readPaper, mayPut,
  fields: { what: { label: "What" }, until: { label: "Runs out", say: day }, atOdometer: { label: "Due at", say: number } },
};
export const past = keepHistory({ app: "dev.mini.vehicles", kinds: { "car:": vehicle, "fill:": fill, "work:": work, "paper:": paper } });
