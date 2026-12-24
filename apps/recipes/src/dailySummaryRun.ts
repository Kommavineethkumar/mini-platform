// The worker's side of the daily summary (dailySummary.ts): put a run into the day's rows, and tell them when the host's
// schedule comes round.
import type { WorkerCtx } from "@mini/sdk/worker";
import type { Routine, RunRecord } from "./core";
import { awayWords } from "./away";
import { SUMMARY, type SummedRow, addRun, inSummary, needsPerson, readRow, readSummary, sinceOf, summaryEntry, summaryText } from "./dailySummary";
import { type Listing, didOf } from "./runDid";

const get = async (ctx: WorkerCtx, key: string): Promise<unknown> => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value ?? null;
const set = (ctx: WorkerCtx, key: string, value: unknown) => ctx.cap("storage.kv", "set", { key, value });
const sentAt = async (ctx: WorkerCtx): Promise<number> => { const v = await get(ctx, SUMMARY.sent); return typeof v === "number" ? v : 0; };

/**
 * Count a run that nobody watched. True: it waits for the summary, so nothing is said now. False: say it now, because the
 * summary is off, the routine is not part of it, or the run needs the person.
 */
export async function gather(ctx: WorkerCtx, routine: Routine, rec: RunRecord): Promise<boolean> {
  try {
    if (!inSummary(routine) || readSummary(await get(ctx, SUMMARY.key)) === null) return false;
    const key = SUMMARY.row + routine.id, now = Date.now();
    await set(ctx, key, addRun(readRow(await get(ctx, key)), rec, await whatItDid(ctx, routine, rec, now), routine, await sentAt(ctx), now));
    return !needsPerson(rec);
  } catch {
    return false; // it could not be kept for later, so it is said now
  }
}

/** What the run did as "Since you last looked" says it ("Save a note: “Standup”."), else the run's own words. */
async function whatItDid(ctx: WorkerCtx, routine: Routine, rec: RunRecord, now: number): Promise<string> {
  if (needsPerson(rec)) return "";
  const actions = (await ctx.cap<{ actions?: Listing[] }>("actions.invoke", "list", {}).catch(() => null))?.actions ?? [];
  return awayWords({ routine: { ...routine, enabled: true, history: [] }, runs: [rec], more: false }, (r) => didOf(r, actions, now));
}

/** The host's schedule came round: one message for what ran since the last, and none on a day nothing did. */
export async function tellSummary(ctx: WorkerCtx, refreshOnly = false): Promise<void> {
  const s = readSummary(await get(ctx, SUMMARY.key));
  if (!s) { await ctx.cap("schedule", "remove", { id: SUMMARY.entry }).catch(() => undefined); return; }
  // Its next times first, so a message that cannot be shown does not end the summaries.
  const now = Date.now();
  await ctx.cap("schedule", "set", summaryEntry(s, now));
  if (refreshOnly) return;
  const last = await sentAt(ctx);
  await set(ctx, SUMMARY.sent, now); // from here on, a run that ends counts for tomorrow's
  const keys = (await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: SUMMARY.row }))?.keys ?? [];
  const rows: SummedRow[] = [];
  for (const key of keys) {
    const row = readRow(await get(ctx, key));
    if (row && row.from > last) rows.push(row);
    else await ctx.cap("storage.kv", "delete", { key }); // told already: that routine has been quiet for a day, or is gone
  }
  const text = summaryText(rows);
  if (!text) return;
  await ctx.cap("notify", "toast", { text, deliver: true, action: "See the runs", view: { viewId: "main", params: { tab: "routines", since: sinceOf(last, now) } } });
}
