// "Your own templates" (labs): where they are kept. On this device, in Notes' own storage and in the workspace they were made
// in, as the notes are; one key each (TEMPLATE_PREFIX in model.ts says why). Every call names its workspace, so the host
// refuses one that arrives after a switch; and a change is made only on the version the person was looking at.
import { mini } from "@mini/sdk";
import { DECLINED_KEY, MOST_TEMPLATES, TEMPLATE_PREFIX, templateOf, type Template } from "./model";

type Ws = string | undefined;
export const CHANGED = "This template was changed in another window. Close it and open it again to see that version.";

export async function readTemplates(ws: Ws): Promise<Template[]> {
  const rows = mini.kv.getPrefix ? (await mini.kv.getPrefix(TEMPLATE_PREFIX, MOST_TEMPLATES * 2, ws)).map((r) => r.value)
    : await Promise.all((await mini.kv.list(TEMPLATE_PREFIX, ws)).map((k) => mini.kv.get(k, ws)));
  return rows.map(templateOf).filter((t): t is Template => t !== null);
}

/** Put `next` where `was` stands (nothing, for a new one). Throws when something else stands there now. */
export async function writeTemplate(next: Template, was: Template | null, ws: Ws): Promise<void> {
  const key = TEMPLATE_PREFIX + next.id, stored = await mini.kv.get(key, ws) ?? undefined, now = templateOf(stored);
  if ((now?.updatedAt ?? null) !== (was?.updatedAt ?? null)) throw new Error(CHANGED);
  const swapped = mini.kv.compareExchange ? await mini.kv.compareExchange(key, stored, next, ws) : undefined;
  if (swapped === false) throw new Error(CHANGED);
  if (swapped === undefined) await mini.kv.set(key, next, ws);
}
export const removeTemplate = (id: string, ws: Ws): Promise<void> => mini.kv.delete(TEMPLATE_PREFIX + id, ws);

export async function readDeclined(ws: Ws): Promise<string[]> {
  const v = await mini.kv.get(DECLINED_KEY, ws);
  return Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : [];
}
export async function decline(key: string, ws: Ws): Promise<void> {
  const had = await readDeclined(ws);
  if (!had.includes(key)) await mini.kv.set(DECLINED_KEY, [...had, key].slice(-200), ws);
}
