// A look at a page for a team's watch: the page watcher's own reading (watch/load.ts) and judging (watch/core/step.ts), within the same
// limits for the whole computer (core/backgroundLimits.ts) and the same list of sites whose pages Mini never keeps. This is the one place
// where the two meet. A page is read signed in nowhere, and no model is ever asked.
import { admit, emptyLedger, finished, started, type Ledger } from "./core/backgroundLimits";
import { NEVER_KV_KEY, onNeverList, readNeverList } from "./core/lookAgain";
import { asWatch, askWords, markOf, sideBySide, type TeamWatchRow } from "./core/teamWatches";
import type { Looker, RunCtx } from "./teamWatchRun";
import { readingProblem } from "./watch/core/health";
import { cut, watchUrl } from "./watch/core/page";
import { lineWith, ruleOf } from "./watch/core/rule";
import { failed, look, settle } from "./watch/core/step";
import type { ProblemCode } from "./watch/core/types";
import { loadPage } from "./watch/load";
import { get, WATCH_KV } from "./watch/store";

type Allowed = { loadMs: number; loadBytes: number };
const wait = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });

/** Run one load as the limits allow. Undefined when they do not, now. Another page that is just open is waited for a little. */
async function within<T extends { bytes: number }>(ctx: RunCtx, id: string, ask: { dueAt: number; byPerson?: boolean }, load: (allowed: Allowed) => Promise<T>): Promise<T | undefined> {
  const ledger = async () => (await get<Ledger>(ctx, WATCH_KV.ledger)) ?? emptyLedger(Date.now());
  const save = (value: Ledger) => ctx.cap("storage.kv", "set", { key: WATCH_KV.ledger, value });
  let may = admit(await ledger(), ask, Date.now());
  for (let i = 0; i < 8 && !may.go && may.why === "open"; i++) { await wait(5_000); may = admit(await ledger(), ask, Date.now()); }
  if (!may.go) return undefined;
  await save(started(await ledger(), id, Date.now()));
  let bytes: number | undefined;
  try { const r = await load(may); bytes = r.bytes; return r; } finally { await save(finished(await ledger(), id, Date.now(), bytes)).catch(() => {}); }
}

/** The address Mini may ask for by itself, on this computer. Null for one that is not public, or a site this person never keeps. */
export async function mayLook(ctx: RunCtx, url: string): Promise<string | null> {
  const at = watchUrl(url);
  return at && !onNeverList(at, readNeverList(await get(ctx, NEVER_KV_KEY).catch(() => undefined))) ? at : null;
}

export const teamLooker = (ctx: RunCtx, byPerson = false): Looker => ({
  may: async (r) => (await mayLook(ctx, r.url)) !== null,
  look: async (r: TeamWatchRow, seen) => {
    const from = Date.now(), w = asWatch(r, from), url = (await mayLook(ctx, r.url)) ?? r.url;
    const page = await within(ctx, `team:${r.id}`, { dueAt: r.state?.next ?? from, byPerson }, (allowed) => loadPage(ctx, url, { ...(w.via ? { via: w.via } : {}), allowed }));
    if (!page) return null;
    const took = { now: Date.now(), ms: Date.now() - from };
    if (!page.ok) return failed(w, page.problem, { ...took, ...(page.retryAfter ? { retryAfter: page.retryAfter } : {}) });
    const { lines } = page.reading;
    // The very page the watch knows already, also when its lines could not be kept that time: nothing to tell again.
    const pair = r.state?.mark === markOf(lines) ? { memory: { lines, at: from, via: page.reading.via }, lines } : seen && sideBySide(seen, lines);
    const found = look({ ...w, url }, pair?.memory, pair ? { ...page.reading, lines: pair.lines } : page.reading);
    // What is remembered is the whole page, also when only its first part could be compared.
    return found.problem ? failed(w, found.problem, took) : settle(w, found, page.reading, found.verdict ?? null, took);
  },
});

export interface FirstLook { ok: boolean; problem?: ProblemCode; /** What Mini will look for, or why these words will not do. */ means: string; title?: string; says?: string; /** What was asked for is so already. */ already?: true }

/** The page as anybody would see it, before it is watched for a team. Nothing is kept. */
export async function firstLook(ctx: RunCtx, url: string, ask: string): Promise<FirstLook> {
  const means = askWords(ask), at = await mayLook(ctx, url);
  if (!at) return { ok: false, problem: "not_public", means };
  const page = await within(ctx, "team:first", { dueAt: Date.now(), byPerson: true }, (allowed) => loadPage(ctx, at, { allowed }));
  if (!page) return { ok: true, means };
  const problem = page.ok ? readingProblem(page.reading, at) : page.problem;
  if (!page.ok || problem) return { ok: false, ...(problem ? { problem } : {}), means };
  const { lines, extra, title } = page.reading, rule = ruleOf(ask), there = rule.kind === "says" ? lineWith([...lines, ...extra], rule.words) : null;
  const so = rule.kind === "says" && !!there === !rule.not;
  return { ok: true, means, title, says: there ?? cut(lines.slice(0, 4).join(" · "), 160), ...(so ? { already: true } : {}) };
}
