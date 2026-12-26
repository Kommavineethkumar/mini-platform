// The runs of the last list of a recipe ("Run for a list", "Run a recipe on these"), kept apart from the runs by hand: those keep
// the newest 20, and a list has up to 50, each of which can be undone. Only a recipe's latest list is kept. Pure.
import type { ListPart, RunRecord } from "./core";
import { LIST_MAX, type ListRow, rowAfter } from "./runList";

/** How much of what a step gave is kept, in characters: enough for the line that says it. */
export const LIST_OUTPUT_MAX = 400;
const NAME_MAX = 200;
/** The most kept of one list: every value once, or as many that were tried again. */
const KEEP = LIST_MAX * 2;

/** The list a run says it is one of, checked. */
export function readListPart(raw: unknown): ListPart | undefined {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  if (typeof r.id !== "string" || !/^[\w-]{1,80}$/.test(r.id) || !Number.isInteger(r.n) || Number(r.n) < 0 || typeof r.name !== "string") return undefined;
  return { id: r.id, n: Number(r.n), name: r.name.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, NAME_MAX) || "This one" };
}

/** `runs`, newest first: only those of the list the newest one is of. */
export const keepListRuns = (runs: readonly RunRecord[]): RunRecord[] => runs.filter((r) => r.list?.id !== undefined && r.list.id === runs[0]?.list?.id).slice(0, KEEP);

const isPart = (r: RunRecord | null | undefined): r is RunRecord & { list: ListPart } => typeof r?.id === "string" && Number.isFinite(r.at) && Array.isArray(r.steps) && typeof r.list?.id === "string";

/** The kept runs of a list, newest first, from what storage gave back; with no `id`, of the last one. */
export function runsOfList(raw: unknown, id?: string): (RunRecord & { list: ListPart })[] {
  const runs = (Array.isArray(raw) ? raw as RunRecord[] : []).filter(isPart), want = id ?? runs[0]?.list.id;
  return runs.filter((r) => r.list.id === want);
}

/** The last list as rows, in its order. A thing that was tried again shows how its last try went. */
export function lastList(raw: unknown): { id: string; at: number; rows: ListRow[] } | null {
  const runs = runsOfList(raw), latest = new Map<number, RunRecord & { list: ListPart }>();
  for (const r of runs) if (!latest.has(r.list.n)) latest.set(r.list.n, r);
  const first = runs[runs.length - 1];
  return first ? { id: first.list.id, at: first.at, rows: [...latest.values()].sort((a, b) => a.list.n - b.list.n).map((run) => ({ ...rowAfter({ n: run.list.n, value: run.id, name: run.list.name, inputs: {} }, run), past: true as const })) } : null;
}

/** The rows with their runs as they are kept now: what was undone since shows. What a step gave stays as the row has it, since only its start is kept. */
export function rowsAsKept(rows: readonly ListRow[], runs: readonly RunRecord[]): ListRow[] {
  const kept = new Map(runs.map((r) => [r.id, r]));
  return rows.map((row) => { const k = row.run && kept.get(row.run.id); return k ? { ...row, run: { ...k, steps: k.steps.map((s, i) => { const was = row.run?.steps[i]; return was?.output === undefined ? s : { ...s, output: was.output }; }) } } : row; });
}
