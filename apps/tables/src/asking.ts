// What is asked of one sheet and which rows that leaves on screen. The table's own conditions and the question's are one list
// (`only`), so a chip over the table and a word of the sentence can never disagree. Pure: the desk holds it, the view draws it.
import type { Answer, Filter, Group, Question, Sheet } from "@mini/tables";
// Straight from the engine, not through parts.ts: the worker takes this file too, and has no use for what draws.
import { fits } from "@mini/tables/ask";

export type Asked = Omit<Question, "only">;
/** The group whose rows are shown. By its name, for its place changes when a cell does. */
export type Chosen = "all" | { label: string; rest?: true };

/** The part of a question that is kept with the sheet's place (keep.ts). */
export interface AskPlace {
  /** The conditions on the rows, whoever set them. */
  only: Filter[];
  asked: Asked | null;
  chosen: Chosen | null;
  /** The conditions there were before the question: putting the answer away brings them back. */
  was: Filter[];
  /** The question was worked out from the person's words by their model, and not changed since. */
  byModel?: boolean;
}
export const NOTHING: AskPlace = { only: [], asked: null, chosen: null, was: [] };

export const questionOf = (v: Pick<AskPlace, "asked" | "only">): Question | null => (v.asked ? { ...v.asked, only: v.only } : null);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
export const has = (list: readonly Filter[], f: Filter): boolean => list.some((x) => same(x, f));

/** A new question over rows the person had narrowed by hand: their conditions stay, unless the question says otherwise of the same column. */
export function together(hand: readonly Filter[], q: Question): Question {
  return { ...q, only: [...hand.filter((f) => !q.only.some((x) => x.column === f.column)), ...q.only] };
}
/** The conditions set by hand after a change: those there were, still there, and those that are new. */
export const handAfter = (hand: readonly Filter[], before: readonly Filter[], after: readonly Filter[]): Filter[] => after.filter((f) => !has(before, f) || has(hand, f));

/** Which condition was changed, where nothing else was: the same one again is still the same change. "" for anything else. */
export function turnOf(before: Question | null, after: Question): string {
  if (!before || !same({ ...before, only: [] }, { ...after, only: [] })) return "";
  const moved = new Set([...before.only.filter((f) => !has(after.only, f)), ...after.only.filter((f) => !has(before.only, f))].map((f) => f.column));
  return moved.size === 1 ? `only ${[...moved][0]}` : "";
}
/** The rows an answer leaves in the table: the few it picked in their own order, and without those of groups that a limit left out. */
export const rowsOf = (a: Answer): readonly number[] => (a.dropped ? a.groups.flatMap((g) => g.rows).sort((x, y) => x - y) : a.rows);
/** Which group of the answer is the chosen one now, or -1. */
export const placeOfGroup = (a: Answer, chosen: Chosen | null): number => (chosen && chosen !== "all" ? a.groups.findIndex((g) => g.label === chosen.label && !!g.rest === !!chosen.rest) : -1);
export const groupOf = (a: Answer, chosen: Chosen | null): Group | null => (chosen === "all" ? a.all : a.groups[placeOfGroup(a, chosen)] ?? null);
export const chosenAt = (a: Answer, at: number | "all" | null): Chosen | null => { if (at === null || at === "all") return at; const g = a.groups[at]; return g ? { label: g.label, ...(g.rest ? { rest: true as const } : {}) } : null; };

// ---------------------------------------------------------------------------------------------- kept for later

/** A place with more than this is a list of everything there is, and is not worth keeping. */
const MOST = 12_000;
export interface KeptAsk extends AskPlace {
  /** The names of the columns meant, by their place: a file whose columns moved must not be asked about other ones. */
  names: Record<string, string>;
}
export function packAsk(sheet: Sheet, v: AskPlace): KeptAsk | undefined {
  if (!v.asked && !v.only.length) return undefined;
  const names: Record<string, string> = {}, columns = [...[...v.only, ...v.was].map((f) => f.column), ...(v.asked?.by ? [v.asked.by.column] : []), ...(v.asked?.pick ? [v.asked.pick.column] : []), ...(v.asked?.compare ? [v.asked.compare.column] : []), ...(v.asked && v.asked.measure.of !== "rows" ? [v.asked.measure.column] : [])];
  for (const c of columns) names[c] = sheet.columns[c]?.name ?? "";
  const out: KeptAsk = { only: v.only, asked: v.asked, chosen: v.chosen, was: v.was, ...(v.byModel ? { byModel: true } : {}), names };
  return JSON.stringify(out).length <= MOST ? out : undefined;
}
const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** What was kept, when this very sheet can still be asked it. Otherwise nothing: half a question would answer something else. */
export function unpackAsk(sheet: Sheet, raw: unknown): AskPlace {
  const k = record(raw), names = record(k?.names);
  if (!k || !names || Object.entries(names).some(([c, name]) => sheet.columns[Number(c)]?.name !== name)) return NOTHING;
  const list = (only: unknown): Filter[] | null => fits(sheet, { measure: { of: "rows" }, only })?.only ?? null;
  const only = list(k.only), was = list(k.was);
  if (!only || !was || [...only, ...was].some((f) => !(f.column in names))) return NOTHING;
  if (k.asked === null || k.asked === undefined) return { ...NOTHING, only };
  const q = fits(sheet, { ...record(k.asked), only });
  if (!q || (q.by && !(q.by.column in names)) || (q.measure.of !== "rows" && !(q.measure.column in names)) || [q.pick, q.compare].some((p) => p && !(p.column in names))) return NOTHING;
  const { only: checked, ...asked } = q, c = record(k.chosen);
  const chosen: Chosen | null = k.chosen === "all" ? "all" : typeof c?.label === "string" ? { label: c.label.slice(0, 1000), ...(c.rest === true ? { rest: true as const } : {}) } : null;
  return { only: checked, asked, chosen, was, ...(k.byModel === true ? { byModel: true } : {}) };
}
