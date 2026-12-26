// "Keep a PDF's dates" (Labs, `labsKeepDates`): the view's way to what is kept (model.ts). Each change is made on top of what is
// stored now, as another Reader pane, or Schedule through the worker, may have written too.
import { mini } from "@mini/sdk";
import { datesKey, readDates, writeDatesOver, type Kept } from "./model";

export const workspaceNow = (): string => { try { return mini.context?.workspace ?? ""; } catch { return ""; } };
export const loadDates = async (workspace: string): Promise<Kept> => readDates(await mini.kv.get(datesKey(workspace), workspace));

const TRIES = 5;
/** `fn` answers what to keep, the same object for no change, or null when it can't be done: nothing is written then. */
export async function changeDates(workspace: string, fn: (k: Kept) => Kept | null): Promise<Kept | null> {
  const key = datesKey(workspace);
  for (let i = 0; i < TRIES; i++) {
    const raw = await mini.kv.get(key, workspace), was = readDates(raw), next = fn(was);
    if (!next || next === was) return next;
    const swapped = mini.kv.compareExchange ? await mini.kv.compareExchange(key, raw ?? undefined, writeDatesOver(raw, next), workspace) : undefined;
    if (swapped === undefined) { await mini.kv.set(key, writeDatesOver(raw, next), workspace); return next; }
    if (swapped) return next;
  }
  throw new Error("busy");
}
