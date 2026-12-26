// Whether a stored value is what its key holds. A value that was cut short, or that a newer Recipes wrote in another shape, counts as
// not there for reading, also when it has its id and is broken inside, so the other recipes and routines go on without it. Pure.
import { KEY } from "./core";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v !== "";
const rows = (v: unknown): boolean => Array.isArray(v) && v.every(isObj);
const LISTS: readonly string[] = [KEY.history, KEY.recent, KEY.hidden, KEY.listRuns, KEY.next, KEY.runLog, KEY.retryRuns];

export function canRead(key: string, v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (key.startsWith(KEY.recipe)) return isObj(v) && isText(v.id) && isText(v.title) && rows(v.steps ?? []) && rows(v.inputs ?? []) && typeof (v.prompt ?? "") === "string" && Array.isArray(v.apps ?? []);
  if (key.startsWith(KEY.routine)) return isObj(v) && isText(v.id) && isObj(v.schedule);
  return LISTS.some((k) => (k.endsWith(":") ? key.startsWith(k) : key === k)) ? Array.isArray(v) : true;
}

/** A value that can be read, as the rest of Recipes takes it: a recipe that lacks its steps, inputs, prompt or apps has none. */
export function filled<T>(key: string, v: T): T {
  if (!key.startsWith(KEY.recipe) || !isObj(v) || (v.steps && v.inputs && v.apps && typeof v.prompt === "string")) return v;
  return { ...v, steps: v.steps ?? [], inputs: v.inputs ?? [], prompt: v.prompt ?? "", apps: v.apps ?? [] };
}
