// An answer that came on its schedule goes to the Answers list, also with no Browser view open: the watcher runs this for each event
// (watch/tell.ts SINKS). A view that is open hears the storage change and shows its card.
import { JOBS_KEPT, readJobs, type Job } from "../core/jobs";
import { tabWriter } from "../core/tabStore";
import { KV } from "../core/types";
import { everyWords } from "../watch/core/cadence";
import { problemWords } from "../watch/core/trouble";
import type { Watch, WatchEvent } from "../watch/core/types";
import { jobOfWatch, notRead, onTop, saidBy } from "./core/job";

interface Ctx { cap(capability: string, op: string, args?: Record<string, unknown>): Promise<any> }
const TRIES = 12;
export const ENDED = "The last day of this has passed. Ask again to go on.";

/** The list after an event, or the same list when it says nothing for it. */
export function listAfter(list: Job[], e: WatchEvent, w: Watch): Job[] {
  if (w.rule.kind !== "answer") return list;
  // A row the person removed comes back with the next answer: the watch is still theirs, and here it can be stopped.
  const row = jobOfWatch(list, w.id) ?? (e.kind === "match" ? { id: `p_${w.id}`, ask: w.ask, state: "working" as const, startedAt: w.createdAt, on: { url: w.url, title: w.title || w.url }, repeat: { watch: w.id, when: everyWords(w.every, w.at), speak: w.rule.speak } } : undefined);
  if (!row) return list;
  if (e.kind === "match" && e.answer) return onTop(list, saidBy(row, { said: e.answer, title: w.title, visitor: true, ...(e.was ? { was: e.was } : {}) }, e.at)).slice(0, JOBS_KEPT);
  if (e.kind === "trouble" && e.problem) return onTop(list, notRead(row, problemWords(e.problem), e.at, e.problem === "no_model" ? "model" : undefined));
  if (e.kind === "recovered") { const { problem: _p, needs: _n, ...rest } = row; return list.map((j) => (j.id === row.id ? rest : j)); }
  if (e.kind === "ended") { const { repeat: _r, ...rest } = row; return onTop(list, notRead(rest, ENDED, e.at)); }
  return list;
}

export async function showAnswer(ctx: Ctx, event: WatchEvent, watch: Watch): Promise<void> {
  if (watch.rule.kind !== "answer" || watch.owner.kind !== "person") return;
  const write = tabWriter((cap, op, args) => ctx.cap(cap, op, args), (key, value) => ctx.cap("storage.kv", "set", { key, value }));
  for (let i = 0; i < TRIES; i++) {
    const raw = (await ctx.cap("storage.kv", "get", { key: KV.jobs }))?.value ?? undefined, list = readJobs(raw);
    if (!list) return; // not a list Mini knows: nothing is written over it
    const next = listAfter(list, event, watch);
    if (next === list || (await write(KV.jobs, raw, next))) return;
  }
}
