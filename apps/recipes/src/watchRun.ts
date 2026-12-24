// One check of a watched page, on its routine's schedule or by Check now (worker.ts `fireRoutine`). The same two Browser actions
// as the "Watch a web page" recipe, called as Recipes under the person's rules and approvals: open the page in a tab of its own,
// compare it. The Browser judges, tells the person what changed and closes the tab; here is what surrounds that: politeness
// between checks, a second look before a change counts, and failures told once.
import type { WorkerCtx } from "@mini/sdk/worker";
import { type Routine, type RunRecord, newId } from "./core";
import { GIVE_UP_MS, lookLine, type Missed, missedBy, type PageWatch, readState, stateKey, tellFailure, watchIdOf, watchTitle, whyOf, WATCH_RECIPE, type WatchState } from "./pageWatch";

const OPEN = "browser.navigate.v1", COMPARE = "browser.page.compare.v1";
const GATE = "watch-gate";
/** Waits, short in tests. `apart`: between two pages, so a morning's catch-up opens them one after another, not at once. */
export const pace = { apart: 15_000, longest: 5 * 60_000, second: 4_000, retry: 20_000, tries: 3 };
const wait = (ms: number) => new Promise<void>((resolve) => { if (ms > 0 && typeof setTimeout === "function") setTimeout(resolve, ms); else resolve(); });

interface Looked { verdict?: string; problem?: string; status?: number; line?: string; present?: boolean }
interface Compared { ok?: boolean; error?: { code?: string }; watch?: Looked }

const get = async <T>(ctx: WorkerCtx, key: string): Promise<T | null> => (await ctx.cap<{ value?: T | null }>("storage.kv", "get", { key }))?.value ?? null;
const set = (ctx: WorkerCtx, key: string, value: unknown) => ctx.cap("storage.kv", "set", { key, value });

/** Take the next turn, and how long to wait for it. A gate that can't be read holds nobody back. */
async function turn(ctx: WorkerCtx, now: number): Promise<number> {
  for (let i = 0; i < 25; i++) {
    try {
      const last = await get<number>(ctx, GATE);
      // A gate far ahead is a clock that was wrong, not a queue.
      const at = typeof last === "number" && last + pace.apart > now && last - now < pace.longest ? last + pace.apart : now;
      const r = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", { key: GATE, expected: last === null ? { present: false } : { present: true, value: last }, replacement: { present: true, value: at } });
      if (r?.swapped !== false) return Math.min(at - now, pace.longest);
    } catch { return 0; }
  }
  return pace.longest;
}

async function lookOnce(ctx: WorkerCtx, routine: Routine, watch: PageWatch): Promise<Looked> {
  const watchId = watchIdOf(routine.id), runId = `page-watch:${watchId}`, url = routine.inputs.url ?? "";
  let settled = false;
  const look = async (confirm: boolean, tabId?: string): Promise<{ out: Compared; tabId?: string }> => {
    const nav = await ctx.invoke(OPEN, { url, runId, watch: true, ...(tabId ? { tabId } : { newTab: true }) }) as { tabId?: string; error?: unknown };
    if (nav?.error || typeof nav?.tabId !== "string") return { out: { ok: false, error: {} } };
    return { tabId: nav.tabId, out: await ctx.invoke(COMPARE, { watchId, tabId: nav.tabId, runId, watch: { look: watch.look, words: watch.words ?? "", title: watchTitle(routine), notify: routine.notify !== "none", confirm, from: url } }) as Compared };
  };
  try {
    let { out, tabId } = await look(false);
    if (out?.watch?.verdict === "maybe") {
      await wait(pace.second);
      ({ out } = await look(true, tabId));
    }
    if (!out?.watch) return { problem: out?.error ? "dialog" : "other" };
    settled = true;
    return out.watch;
  } finally {
    // The Browser closes the tab with its answer. A check that ended any other way asks for it.
    if (!settled) await ctx.invoke(COMPARE, { watchId, watch: { end: true } }).catch(() => undefined);
  }
}

const errOf = (e: unknown): Missed => missedBy(String((e as { code?: unknown })?.code ?? ""), String((e as { message?: unknown })?.message ?? e));

/** Let the Browser go of what it kept for this watch. Never fails what was asked for: the Browser also lets go of it with time. */
export async function forgetWatch(ctx: WorkerCtx, routineId: string): Promise<void> {
  await ctx.cap("storage.kv", "delete", { key: stateKey(routineId) }).catch(() => undefined);
  await ctx.invoke(COMPARE, { watchId: watchIdOf(routineId), watch: { forget: true } }).catch(() => undefined);
}

async function tell(ctx: WorkerCtx, routine: Routine, text: string, action: string, params: Record<string, unknown> = {}): Promise<void> {
  if (routine.notify === "none") return;
  await ctx.cap("notify", "toast", { text: text.slice(0, 300), action, view: { viewId: "main", params: { tab: "routines", routineId: routine.id, ...params } }, deliver: true }).catch(() => undefined);
}

/** `pause`: checking should stop, and why. A check that was not made is "skipped", so the host counts no failure and never switches it off. */
export async function checkWatch(ctx: WorkerCtx, routine: Routine, watch: PageWatch, manual: boolean): Promise<{ rec: RunRecord; pause?: string }> {
  const queued = await turn(ctx, Date.now());
  if (!manual) await wait(queued);
  const at = Date.now();
  const title = watchTitle(routine);
  const was = readState(await get<unknown>(ctx, stateKey(routine.id)).catch(() => null));
  const done = async (status: RunRecord["status"], summary: string, state: WatchState, pause?: string) => {
    // Stopped while the page was being read: nothing of it is kept, and there is nothing left to pause.
    if ((await get(ctx, `routine:${routine.id}`)) === null) { await forgetWatch(ctx, routine.id); pause = undefined; }
    else await set(ctx, stateKey(routine.id), state);
    const rec: RunRecord = { id: newId("run"), recipeId: WATCH_RECIPE, routineId: routine.id, at, durationMs: Date.now() - at, via: manual ? "manual" : "schedule", status, summary, steps: [] };
    return { rec, ...(pause ? { pause } : {}) };
  };

  let missed: Missed | undefined;
  for (let i = 1; ; i++) {
    missed = undefined;
    try {
      const l = await lookOnce(ctx, routine, watch);
      if (l.problem) missed = { kind: "failed", why: whyOf(l.problem, l.status) };
      else {
        const line = lookLine(watch, l.verdict ?? "same", l), found = l.verdict === "found" || l.verdict === "noisy";
        const now = Date.now();
        const state: WatchState = { at: now, ...(l.present === undefined ? {} : { present: l.present }), ...(found ? { line, foundAt: now } : was.line ? { line: was.line, foundAt: was.foundAt } : {}) };
        if (l.verdict !== "noisy") return await done("ok", line, state);
        const why = watch.look === "any" ? "This page changes at almost every look." : `“${watch.words}” keeps coming and going on this page.`;
        await tell(ctx, routine, `${title}: ${why} Mini stopped looking until you choose what to look for.`, "Choose", { watchWords: true });
        return await done("ok", line, { ...state, noisy: true }, why);
      }
    } catch (e) { missed = errOf(e); }
    if (missed.kind !== "again" || i >= pace.tries) break;
    await wait(pace.retry);
  }

  const summary = `Not checked: ${missed.why}.`;
  if (missed.kind === "left_out") return done("skipped", summary, was);
  const state: WatchState = { ...was, why: missed.why, failing: was.failing ?? at, fails: (was.fails ?? 0) + 1 };
  if (missed.kind === "refused") {
    if (!manual) await tell(ctx, routine, `Mini stopped looking at “${title}”: ${missed.why}.`, "See the page");
    return done("skipped", summary, { ...state, toldFail: true }, `Not checked: ${missed.why}`);
  }
  if (at - (state.failing ?? at) > GIVE_UP_MS) {
    await tell(ctx, routine, `Mini stopped looking at “${title}”: for a week, ${missed.why}.`, "See the page");
    return done("skipped", summary, state, `For a week, ${missed.why}`);
  }
  // Check now says it on screen; a scheduled check says it once, until the page can be read again.
  if (!manual && tellFailure(state, routine.schedule)) {
    await tell(ctx, routine, `Mini can’t check “${title}”: ${missed.why}. It keeps trying.`, "See the page");
    state.toldFail = true;
  }
  return done("skipped", summary, state);
}
