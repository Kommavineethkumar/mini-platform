// The steps that come before a record is finished, in an app made in Builder (docs/design/builder-app-records.md, "Steps before a
// record is finished"). Its table names them ("steps"), and anyone who may change a record can add one that only that record needs.
// Who did each and when stands in the record itself, one key a step, so two people who tick at once keep both. Everything that can
// finish a record goes by these rules: the app's page, its worker and Mini's own window. Pure.
import { saysDone, type StatusFieldFrom, statusFieldOf } from "./recordLinks";

/** What a step's key begins with, beside the fields of its record. No field can be called this. */
export const STEP_KEY = "~:s.";
export const STEP_LIMITS = { list: 20, text: 100, added: 20 } as const;

export interface Step { id: string; text: string }
/** How the records of one table are finished, worked out once from its declaration. Plain data: it goes into the page and the worker. */
export interface StepPlan {
  list: Step[];
  /** The field that says how far a record is, and what it says when finished. */
  status: string;
  done: (string | boolean)[];
}
/** What a record keeps of one step. `x`: added to that record alone. Without `at` it is still to do. */
export interface StepNote { t: string; x?: 1; by?: string; at?: number }
export interface StepNow extends Step { by: string; at: number | null; added: boolean }

const line = (v: unknown) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, STEP_LIMITS.text) : "");
/** "Photos taken" is `photos-taken`: the same step while its words stay, in whatever order the list is. */
const idOf = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 40);

/** The steps a table names: a list of texts, or {"photos": "Photos taken"} where the words may change later. What is none is passed over. */
export function readSteps(v: unknown): Step[] {
  const given: [string, unknown][] = Array.isArray(v) ? v.map((t) => [idOf(line(t)), t]) : typeof v === "object" && v !== null ? Object.entries(v).map(([k, t]) => [idOf(k), t]) : [];
  const out = new Map<string, Step>();
  for (const [id, t] of given) if (id && line(t) && !out.has(id) && out.size < STEP_LIMITS.list) out.set(id, { id, text: line(t) });
  return [...out.values()];
}

/** The plan of a table, or null where its records have no way to be finished, or start as finished ones. */
export function stepPlanOf(fields: readonly (StatusFieldFrom & { works?: unknown })[], list: readonly Step[] = []): StepPlan | null {
  const status = statusFieldOf(fields.filter((f) => !f.works));
  if (!status || (status.kind === "choice" && saysDone(status.options[0] ?? ""))) return null;
  return { list: [...list], status: status.name, done: status.kind === "yesno" ? [true] : status.options.filter(saysDone) };
}

/** The rules as one function that needs nothing around it: serialised into made apps with `toString()`. `KEY` is `STEP_KEY`. */
export function stepRules(planOf: (table: string) => StepPlan | null | undefined, KEY: string) {
  type Rec = Record<string, unknown>;
  const note = (v: unknown): Partial<StepNote> | null => (v && typeof v === "object" ? (v as Partial<StepNote>) : null);
  /** The steps of one record: those of its table, then its own in the order they were added. Null: such a record is never finished. */
  const of = (table: string, r: Rec | null): StepNow[] | null => {
    const plan = planOf(table);
    if (!plan) return null;
    const now = (id: string, text: unknown, n: Partial<StepNote> | null, added: boolean): StepNow => ({ id, text: String(text).slice(0, 100), by: typeof n?.by === "string" ? n.by : "", at: typeof n?.at === "number" ? n.at : null, added });
    const own = Object.keys(r ?? {}).filter((k) => k.startsWith(KEY) && note(r?.[k])?.x && note(r?.[k])?.t).map((k) => k.slice(KEY.length)).sort();
    return [...plan.list.map((s) => now(s.id, s.text, note(r?.[KEY + s.id]), false)), ...own.map((id) => now(id, note(r?.[KEY + id])?.t, note(r?.[KEY + id]), true))];
  };
  const finished = (table: string, r: Rec | null): boolean => !!r && (planOf(table)?.done.includes(r[planOf(table)?.status ?? ""] as string) ?? false);
  /**
   * The words of the steps in the way of `to`, which `from` was before. One that is finished already is not looked at again. `was`: as
   * it stood before the last change, so that an Undo makes it finished again although steps were open then too. Newer ones still count.
   */
  const left = (table: string, from: Rec | null, to: Rec, was?: Rec | null): string[] => {
    if (!finished(table, to) || finished(table, from)) return [];
    const open = (r: Rec) => (of(table, r) ?? []).filter((s) => s.at === null), then = was && finished(table, was) ? open(was).map((s) => s.id) : [];
    return open(from ?? to).flatMap((s) => (then.includes(s.id) ? [] : [s.text]));
  };
  /** What is said when it cannot be finished yet. */
  const why = (one: string, list: string[]) => `Still to do before this ${one} is finished: ${list.slice(0, 5).join(", ")}${list.length > 5 ? `, and ${list.length - 5} more` : ""}.`;
  /** What the next record of one that comes back starts with: the steps that were added to this one, none of them done. */
  const again = (r: Rec): Rec => Object.fromEntries(Object.keys(r).flatMap((k) => { const n = k.startsWith(KEY) && note(r[k]); return n && n.x ? [[k, { t: n.t, x: 1 }]] : []; }));
  return { plan: planOf, of, finished, left, why, again, key: (id: string) => KEY + id };
}
export type StepRules = ReturnType<typeof stepRules>;

/** What a change of a record did to its steps, for its history: `Ticked “Photos taken”`. */
export function stepsTold(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  const of = (r: Record<string, unknown>, k: string) => (typeof r[k] === "object" && r[k] !== null ? (r[k] as Partial<StepNote>) : null);
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => k.startsWith(STEP_KEY)).sort().flatMap((k) => {
    const was = of(before, k), now = of(after, k), text = line((now ?? was)?.t);
    if (!text) return [];
    if (typeof now?.at === "number" && typeof was?.at !== "number") return [`Ticked “${text}”`];
    if (now && typeof was?.at === "number" && typeof now.at !== "number") return [`Took the tick off “${text}”`];
    return now?.x && !was ? [`Added the step “${text}”`] : was?.x && !now ? [`Removed the step “${text}”`] : [];
  });
}
