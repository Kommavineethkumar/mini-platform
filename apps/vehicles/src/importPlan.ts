// What a file would add to a vehicle: which rows are new, which are here already, and which readings of the odometer do not fit
// with the days around them. The preview and the import itself both come from here. Pure.
import { distanceText, fuelWords, type Fill, numberText, plainly, type Paper, type VehicleRow, type Work } from "./core";
import { dateText } from "./days";
import type { FileRead, FromEntry, FromFill, FromPaper, FromWork, Left } from "./fromFile";
import { plainMoney, toDecimal, toKept } from "./money";

export interface Kept { fills: readonly Fill[]; works: readonly Work[]; papers: readonly Paper[] }
export interface Plan { fills: FromFill[]; works: FromWork[]; papers: FromPaper[]; known: number; left: Left[] }

const decimal = (kept: number | undefined): number | undefined => (kept === undefined ? undefined : toDecimal(kept));
const fold = (s: string): string => s.toLowerCase();
const markOf = (e: FromEntry): string => JSON.stringify(e.type === "fill" ? ["f", e.day, plainly(e.odometer), plainly(e.amount)] : e.type === "work" ? ["w", e.day, fold(e.what), e.odometer === undefined ? null : plainly(e.odometer), e.cost ?? null] : ["p", fold(e.what), e.until ?? null, e.atOdometer ?? null]);

/** The most readings that go up together. An odometer never goes back, so what is outside them is a slip, or of another vehicle. */
function risingOf<T extends { day: string; odometer: number }>(given: readonly T[]): Set<T> {
  const sorted = [...given].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.odometer - b.odometer)), ends: number[] = [], before: number[] = [];
  sorted.forEach((r, i) => {
    let lo = 0, hi = ends.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if ((sorted[ends[mid] ?? 0]?.odometer ?? 0) <= r.odometer) lo = mid + 1; else hi = mid; }
    before[i] = lo ? ends[lo - 1] ?? -1 : -1;
    ends[lo] = i;
  });
  const out = new Set<T>();
  for (let i = ends[ends.length - 1] ?? -1; i >= 0; i = before[i] ?? -1) { const r = sorted[i]; if (r) out.add(r); }
  return out;
}

export function planImport(file: Pick<FileRead, "entries" | "left">, kept: Kept): Plan {
  const pool = new Map<string, number>(), add = (m: string): void => { pool.set(m, (pool.get(m) ?? 0) + 1); };
  for (const f of kept.fills) add(markOf({ type: "fill", line: 0, day: f.day, odometer: f.odometer, amount: f.amount, full: f.full, missed: false }));
  for (const w of kept.works) add(markOf({ type: "work", line: 0, day: w.day, what: w.what, ...(w.odometer === undefined ? {} : { odometer: w.odometer }), ...(w.cost === undefined ? {} : { cost: decimal(w.cost) as number }) }));
  for (const p of kept.papers) add(markOf({ type: "paper", line: 0, what: p.what, ...(p.until ? { until: p.until } : {}), ...(p.atOdometer === undefined ? {} : { atOdometer: p.atOdometer }) }));
  const plan: Plan = { fills: [], works: [], papers: [], known: 0, left: [...file.left] };
  const there = (m: string): boolean => { const n = pool.get(m) ?? 0; if (n) { pool.set(m, n - 1); plan.known++; } return n > 0; };
  // Work whose reading did not fit was kept without it, and is found again that way.
  const fresh = file.entries.filter((e) => !there(markOf(e)) && !(e.type === "work" && e.odometer !== undefined && there(markOf({ ...e, odometer: undefined }))));

  const read = fresh.flatMap((e) => (e.type !== "paper" && e.odometer !== undefined ? [{ e, day: e.day, odometer: e.odometer }] : [])), rising = risingOf(read);
  // Beside what is here already: the highest number before a day, and the lowest after it.
  const here = [...kept.fills, ...kept.works].flatMap((e) => (e.odometer === undefined ? [] : [{ day: e.day, odometer: e.odometer }]));
  const fits = new Set<FromEntry>();
  for (const r of rising) if (here.every((h) => (h.day < r.day ? h.odometer <= r.odometer : h.day > r.day ? h.odometer >= r.odometer : true))) fits.add(r.e);
  for (const e of fresh) {
    if (e.type === "paper") { plan.papers.push(e); continue; }
    if (e.odometer !== undefined && !fits.has(e)) {
      // Work without its reading is still worth having; a fill-up without one says nothing.
      if (e.type === "work") { const { odometer: _slip, ...rest } = e; plan.works.push(rest); } else plan.left.push({ line: e.line, text: `${e.day}, ${numberText(e.odometer)}`, reason: "order" });
      continue;
    }
    if (e.type === "fill") plan.fills.push(e); else plan.works.push(e);
  }
  return plan;
}

const counted = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
/** "43 fill-ups, 5 entries of work and 2 papers" */
export function partsWord(p: { fills: number; works: number; papers: number }, electric: boolean): string {
  const parts = [...(p.fills ? [counted(p.fills, electric ? "charge" : "fill-up")] : []), ...(p.works ? [counted(p.works, "entry of work", "entries of work")] : []), ...(p.papers ? [counted(p.papers, "date to come", "dates to come")] : [])];
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] ?? "nothing";
}
export function sampleOf(plan: Plan, v: VehicleRow, today: string): string[][] {
  const cost = (n: number | undefined): string => (n === undefined ? "" : plainMoney(toKept(n), v.currency));
  return [
    ...[...plan.fills].sort((a, b) => (a.day < b.day ? 1 : -1)).slice(0, 4).map((f) => [`${numberText(f.amount, v.currency)} ${fuelWords(v.fuel).unit} at ${distanceText(f.odometer, v)}`, dateText(f.day, today), cost(f.cost)]),
    ...[...plan.works].sort((a, b) => (a.day < b.day ? 1 : -1)).slice(0, 2).map((w) => [w.what, dateText(w.day, today), cost(w.cost)]),
  ];
}
