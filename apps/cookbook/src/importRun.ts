// Adding the recipes of a file as dishes, and taking them back. The window reads the file and sends the dishes part by part; each
// was checked by the worker before it gets here. A part and the note of what it added (`import:<id>`) are written in one step, so
// whatever was added can always be taken back, also when a later part fails.
import type { WorkerCtx } from "@mini/sdk/worker";
import { dayOf } from "./days";
import { type Dish, flat } from "./dish";
import { counted } from "./sentences";
import { change, mark, plannedFrom, refuse } from "./store";

/** Dishes in one call. */
export const PART_MAX = 50;
const IMPORT = "import:";
/** How many imports can be taken back later. */
const KEEP = 5;
/** Dishes read and removed in one step. */
const STEP = 20;

export interface Imported { v: 1; id: string; name: string; at: number; /** A mark of each dish as it was added: while it is the same, nobody has changed it. */ dishes: [id: string, mark: string][] }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
function readImported(v: unknown): Imported | null {
  if (!isObj(v) || typeof v.id !== "string" || typeof v.name !== "string" || typeof v.at !== "number" || !Array.isArray(v.dishes)) return null;
  return { v: 1, id: v.id, name: v.name, at: v.at, dishes: v.dishes.filter((d): d is [string, string] => Array.isArray(d) && typeof d[0] === "string" && typeof d[1] === "string") };
}

/** The imports that can be taken back, the newest first. */
export async function imports(ctx: WorkerCtx): Promise<Imported[]> {
  const { entries } = await ctx.cap<{ entries: { value: unknown }[] }>("storage.kv", "getPrefix", { prefix: IMPORT, limit: 20 });
  return entries.flatMap((e) => readImported(e.value) ?? []).filter((i) => i.dishes.length > 0).sort((a, b) => b.at - a.at);
}

export async function addPart(ctx: WorkerCtx, part: { import?: string; name: string; dishes: readonly Dish[] }): Promise<{ /** Null when there is nothing to take back. */ id: string | null; added: number; known: number }> {
  if (part.import !== undefined && !/^i_[a-z0-9]{14}$/.test(part.import)) throw refuse("That import is not known.");
  const id = part.import ?? `i_${crypto.randomUUID().replaceAll("-", "").slice(0, 14)}`, key = IMPORT + id;
  if (part.import === undefined) for (const old of (await imports(ctx)).slice(KEEP - 1)) await ctx.cap("storage.kv", "deleteMany", { keys: [IMPORT + old.id] });
  const { out } = await change(ctx, { dishes: part.dishes.map((d) => d.id), beside: [key] }, (s) => {
    const was = readImported(s.beside[key]);
    if (part.import !== undefined && !was) throw refuse("That import was taken back meanwhile, so nothing more was added.", "conflict");
    const names = new Set([...s.rows.values()].map((r) => flat(r.name))), added: Imported["dishes"] = [];
    for (const d of part.dishes) {
      const name = flat(d.name);
      if (names.has(name)) continue;
      names.add(name);
      s.dishes[d.id] = d;
      added.push([d.id, mark(d)]);
    }
    if (added.length) s.beside[key] = { v: 1, id, name: part.name, at: was?.at ?? Date.now(), dishes: [...(was?.dishes ?? []), ...added] } satisfies Imported;
    return { added: added.length, known: part.dishes.length - added.length };
  }, false);
  return { id: part.import !== undefined || out.added ? id : null, ...out };
}

/** Takes off the shelf what an import added. A dish that was changed since stays, and so does one that is planned: its recipe is needed. */
export async function takeBackImport(ctx: WorkerCtx, wanted: string): Promise<{ removed: number; message: string }> {
  const found = (await imports(ctx)).find((i) => i.id === wanted);
  if (!found) throw refuse("That import can no longer be taken back.", "not_found");
  const key = IMPORT + found.id, planned = await plannedFrom(ctx, dayOf(new Date()));
  let removed = 0;
  for (let i = 0; i < found.dishes.length; i += STEP) {
    const step = found.dishes.slice(i, i + STEP), rest = found.dishes.slice(i + STEP);
    const { out } = await change(ctx, { dishes: step.map(([id]) => id), beside: [key] }, (s) => {
      const same = step.filter(([id, was]) => !planned.has(id) && s.dishes[id] && mark(s.dishes[id]) === was);
      for (const [id] of same) delete s.dishes[id];
      s.beside[key] = rest.length ? { ...found, dishes: rest } : undefined;
      return same.length;
    }, false);
    removed += out;
  }
  const stayed = found.dishes.length - removed;
  const left = stayed === 0 ? "" : stayed === 1 ? " 1 you planned, changed or deleted since was left as it is." : ` ${stayed} you planned, changed or deleted since were left as they are.`;
  return { removed, message: `Took back ${counted(removed, "dish", "dishes")} from ${found.name}.${left}` };
}
