// Whether a stored value is what its key holds. A value that was cut short, or that a newer Recipes wrote in another shape, counts as
// not there for reading, so the other recipes and routines go on without it. Pure.
import { KEY } from "./core";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const LISTS: readonly string[] = [KEY.history, KEY.recent, KEY.hidden, KEY.listRuns, KEY.next];

export function canRead(key: string, v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (key.startsWith(KEY.recipe) || key.startsWith(KEY.routine)) return isObj(v) && typeof v.id === "string" && v.id !== "";
  return LISTS.some((k) => (k.endsWith(":") ? key.startsWith(k) : key === k)) ? Array.isArray(v) : true;
}
