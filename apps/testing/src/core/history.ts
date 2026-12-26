// What is remembered of runs: small facts only (when, how long, which checks held), never an answer or what a check expected.
import { heldBack, type Outcome, type RunResult } from "./run";
import type { Collection } from "./types";

export const KEEP_RUNS = 20;
/** One request in a run: `ok`, and each check by its id. `not`: it was not sent. `skip`: a page check the Browser could not run. */
export interface Fact { r: string; ok: boolean; ms?: number; status?: number; checks?: [string, boolean][]; not?: true; skip?: true }
export interface Run { id: string; at: number; ms: number; set?: string; passed: number; total: number; /** Page checks that could not run. */ skipped?: number; /** Mini's Agent asked for it, and the person said yes. */ by?: "agent"; facts: Fact[] }
/** The newest result of each request, whether it was sent alone or in a run. */
export interface Last { at: number; ok: boolean; failed: number; status?: number; not?: true; skip?: true }
export interface Book { runs: Run[]; last: Record<string, Last> }
export const EMPTY_BOOK: Book = { runs: [], last: {} };

const unsent = (o: Outcome): { not?: true; skip?: true } => (heldBack(o) ? { not: true } : o.state === "notrun" ? { skip: true } : {});
export const factOf = (o: Outcome): Fact => ({
  r: o.id, ok: o.state === "passed", ...(o.ms !== undefined ? { ms: o.ms } : {}), ...(o.status !== undefined ? { status: o.status } : {}),
  ...(o.checks.length ? { checks: o.checks.map((c): [string, boolean] => [c.id, c.ok]) } : {}), ...unsent(o),
});
export const lastOf = (o: Outcome): Last => ({ at: o.at, ok: o.state === "passed", failed: o.checks.filter((c) => !c.ok).length, ...(o.status !== undefined ? { status: o.status } : {}), ...unsent(o) });

export const noteOne = (b: Book, o: Outcome): Book => ({ ...b, last: { ...b.last, [o.id]: lastOf(o) } });
/** The run added, the oldest dropped. Newest last. A run that was stopped is not a result, so only its requests are noted. */
export function noteRun(b: Book, c: Collection, res: RunResult, id: string, set?: string, by?: "agent"): Book {
  const last = { ...b.last };
  for (const o of res.outcomes) last[o.id] = lastOf(o);
  if (res.stopped || !res.outcomes.length) return { ...b, last };
  const facts = res.outcomes.map(factOf), skipped = facts.filter((f) => f.skip).length;
  const run: Run = { id, at: res.at, ms: res.ms, ...(set ? { set } : {}), passed: facts.filter((f) => f.ok).length, total: c.requests.length, ...(skipped ? { skipped } : {}), ...(by ? { by } : {}), facts };
  return { runs: [...b.runs, run].slice(-KEEP_RUNS), last };
}
/** What belongs to requests that are gone goes too. */
export function trim(b: Book, c: Collection): Book {
  const ids = new Set(c.requests.map((r) => r.id));
  return Object.keys(b.last).every((id) => ids.has(id)) ? b : { ...b, last: Object.fromEntries(Object.entries(b.last).filter(([id]) => ids.has(id))) };
}
export const runOk = (r: Run): boolean => r.passed === r.total;
/** Nothing failed, but something could not run: no result to hold against the runs before. */
export const runPart = (r: Run): boolean => !!r.skipped && r.passed + r.skipped === r.total;

const DAY = 86_400_000;
const startOf = (ms: number): number => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
/** "10:42" today, "yesterday", "Tuesday" this week, "3 Dec" before that. */
export function dayWord(at: number, now: number, locale?: string): string {
  const days = Math.round((startOf(now) - startOf(at)) / DAY);
  if (days <= 0) return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(at);
  if (days === 1) return "yesterday";
  return new Intl.DateTimeFormat(locale, days < 7 ? { weekday: "long" } : { day: "numeric", month: "short" }).format(at);
}

const every = (n: number): string => (n === 2 ? "Both runs" : `All ${n} runs`);
export interface Truth { ok: boolean; text: string; detail: string; part?: true }
/** What the kept runs say about how long this has been so: "Passed since Tuesday", "Started failing 10:42". Null when it never ran. */
export function truth(runs: readonly Run[], now: number, request?: string, locale?: string): Truth | null {
  const latest = runs[runs.length - 1];
  if (!request && latest && runPart(latest)) return { ok: false, part: true, text: `Partly run ${dayWord(latest.at, now, locale)}`, detail: `${latest.skipped === 1 ? "1 page check" : `${latest.skipped} page checks`} could not run. The rest passed.` };
  const seen = runs.flatMap((r) => {
    if (!request) return runPart(r) ? [] : [{ at: r.at, ok: runOk(r) }];
    const f = r.facts.find((x) => x.r === request);
    return f && !f.skip ? [{ at: r.at, ok: f.ok }] : [];
  });
  const newest = seen[seen.length - 1];
  if (!newest) return null;
  let i = seen.length - 1;
  while (i > 0 && seen[i - 1]?.ok === newest.ok) i--;
  const first = seen[i] ?? newest, n = seen.length - i, turned = i > 0, when = dayWord(first.at, now, locale);
  if (n === 1 && !turned) return { ok: newest.ok, text: `${newest.ok ? "Passed" : "Failed"} ${when}`, detail: "Run once so far." };
  if (newest.ok) return { ok: true, text: n === 1 ? `Passing again since ${when}` : `Passed since ${when}`, detail: n === 1 ? "The run before it failed." : `${every(n)} since then passed.` };
  return { ok: false, text: turned ? `Started failing ${when}` : `Failing since ${when}`, detail: n === 1 ? "The run before it passed." : `${every(n)} since then failed.` };
}
