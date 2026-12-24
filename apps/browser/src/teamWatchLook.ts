// A look at a page for a team's watch: the page watcher's own reading (watch/load.ts) and judging (watch/core/step.ts), within the same
// limits for the whole computer, the same list of sites whose pages Mini never keeps and the same rules of the organisation. This is the
// one place where the two meet. A page is read signed in nowhere, and no model is ever asked.
import { NEVER_KV_KEY, onNeverList, readNeverList } from "./core/lookAgain";
import { asWatch, askWords, markOf, sideBySide, type TeamWatchRow } from "./core/teamWatches";
import type { Looker, RunCtx } from "./teamWatchRun";
import { readingProblem } from "./watch/core/health";
import { cut, watchUrl } from "./watch/core/page";
import { lineWith, ruleOf } from "./watch/core/rule";
import { failed, look, settle } from "./watch/core/step";
import type { ProblemCode } from "./watch/core/types";
import { loadPage, type Loaded } from "./watch/load";
import { get } from "./watch/store";
import { blockedFor, withinLimits, type Ctx } from "./watch/worker";

const wait = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });

/** One load, as the limits allow. Undefined when they do not, now. Another page that is just open is waited for a little. */
async function within(ctx: RunCtx, id: string, ask: { dueAt?: number; byPerson: boolean }, load: (allowed: { loadMs: number; loadBytes: number }) => Promise<Loaded>): Promise<Loaded | undefined> {
  for (let i = 0; ; i++) {
    const r = await withinLimits(ctx as Ctx, id, ask, async (allowed) => { const out = await load(allowed); return { out, bytes: out.bytes }; });
    if (!("held" in r)) return r.out;
    if (r.why !== "open" || i >= 8) return undefined;
    await wait(5_000);
  }
}
const blocked = (ctx: RunCtx) => blockedFor(ctx, { kind: "person" });

/** Why Mini may not ask for this address by itself, on this computer. Null when it may. */
async function cannot(ctx: RunCtx, url: string): Promise<ProblemCode | null> {
  const at = watchUrl(url);
  if (!at || onNeverList(at, readNeverList(await get(ctx, NEVER_KV_KEY).catch(() => undefined)))) return at ? "never_kept" : "not_public";
  return blocked(ctx)(at) ? "blocked" : null;
}
/** Trouble of this computer and not of the page: nothing to tell the team, and another computer may do better. */
const OWN: ReadonlySet<ProblemCode> = new Set<ProblemCode>(["no_connection", "blocked", "never_kept", "not_allowed", "mini_error"]);

export const teamLooker = (ctx: RunCtx, byPerson = false): Looker => ({
  cannot: (r) => cannot(ctx, r.url),
  look: async (r: TeamWatchRow, seen) => {
    const from = Date.now(), w = asWatch(r, from), url = watchUrl(r.url) ?? r.url;
    const page = await within(ctx, `team:${r.id}`, { dueAt: r.state?.next ?? from, byPerson }, (allowed) => loadPage(ctx, url, { ...(w.via ? { via: w.via } : {}), allowed, blocked: blocked(ctx) }));
    if (!page || (page.ok ? blocked(ctx)(page.reading.url) : OWN.has(page.problem))) return null;
    const took = { now: Date.now(), ms: Date.now() - from };
    if (!page.ok) return failed(w, page.problem, { ...took, ...(page.retryAfter ? { retryAfter: page.retryAfter } : {}) });
    const { lines, via } = page.reading;
    // The very page the watch knows already, also when its lines could not be kept that time: nothing to tell again.
    const pair = r.state?.mark === markOf(lines) ? { memory: { lines, at: from, via, ...(seen?.home ? { url: seen.home } : {}) }, lines } : seen && sideBySide(seen, lines);
    const found = look({ ...w, url }, pair?.memory, pair ? { ...page.reading, lines: pair.lines } : page.reading);
    // What is remembered is the whole page, also when only its first part could be compared.
    return found.problem ? failed(w, found.problem, took) : settle(w, found, page.reading, found.verdict ?? null, took);
  },
});

export interface FirstLook { ok: boolean; problem?: ProblemCode; /** What Mini will look for, or why these words will not do. */ means: string; title?: string; says?: string; /** What was asked for is so already. */ already?: true }

/** The page as anybody would see it, before it is watched for a team. Nothing is kept. */
export async function firstLook(ctx: RunCtx, url: string, ask: string): Promise<FirstLook> {
  const means = askWords(ask), at = watchUrl(url), no = await cannot(ctx, url);
  if (!at || no) return { ok: false, problem: no ?? "not_public", means };
  const page = await within(ctx, "team:first", { byPerson: true }, (allowed) => loadPage(ctx, at, { allowed, blocked: blocked(ctx) }));
  if (!page) return { ok: true, means };
  const problem = !page.ok ? page.problem : blocked(ctx)(page.reading.url) ? "blocked" : readingProblem(page.reading, at);
  if (!page.ok || problem) return { ok: false, ...(problem ? { problem } : {}), means };
  const { lines, extra, title } = page.reading, rule = ruleOf(ask), there = rule.kind === "says" ? lineWith([...lines, ...extra], rule.words) : null;
  const so = rule.kind === "says" && !!there === !rule.not;
  return { ok: true, means, title, says: there ?? cut(lines.slice(0, 4).join(" · "), 160), ...(so ? { already: true } : {}) };
}
