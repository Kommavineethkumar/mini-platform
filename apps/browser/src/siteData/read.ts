// One read of a source: the ways to its data in the order they cost least, each answer held against what the data looked like when it was
// right, and when none is right any more, the page looked at afresh and the same data found in its new place. What cannot be confirmed is
// never handed out as new: the caller gets the last good rows with their age and the reason (docs/design/website-data.md, "When a site changes").
import { lasting } from "../watch/core/health";
import { MINUTE, type ProblemCode } from "../watch/core/types";
import { ask, bring, openPage, pageProblem, type Got, type Site } from "./bring";
import { filled, slotted } from "./core/address";
import { check, lookOf, same, type Verdict } from "./core/check";
import { rawRows, rowsFrom, type Answer } from "./core/extract";
import { findSets, renamed, type Brought, type DataSet } from "./core/find";
import { matchFields } from "./core/mend";
import type { Recipe } from "./core/source";
import { leastEvery, type DataProblem, type Kept, type Look, type Row, type Way, type WayKind } from "./core/types";
import { fitRows } from "./store";

export type Subject = Recipe & { shy?: true };
export type Read =
  | { ok: true; rows: Row[]; way: WayKind; at: number; more?: true; etag?: string; modified?: string; /** It says what it said before. */ same: boolean; /** The data was found in a new place: the source from now on. */ mended?: { ways: Way[]; look: Look }; bytes: number; ms: number }
  | { ok: false; problem: DataProblem; retryAt?: number; retryAfter?: number; bytes: number; ms: number };

const PATIENCE = 3;
const asOf = (w: Way): "json" | "feed" | "page" => (w.from === "json" || w.from === "feed" ? w.from : "page");
const blamed = (v: Extract<Verdict, { ok: false }>): DataProblem => (v.why === "money" ? "other_money" : "site_changed");

/** The rows one way finds in an answer, or why they are not the data. */
export function judge(s: Pick<Subject, "fields" | "look" | "one">, w: Way, a: Answer): { ok: true; rows: Row[]; more?: true } | { ok: false; problem: DataProblem } {
  const raw = rawRows(w, a, s.one);
  if (!raw.ok) return { ok: false, problem: "site_changed" };
  // A way that has only some of the fields is held to those.
  const has = "pick" in w ? s.fields.filter((f) => f.id in w.pick) : s.fields;
  const { rows, other } = rowsFrom(raw.rows, s.fields, a), v = check(rows, other, has, s.look, raw.rows, s.one);
  return v.ok ? { ok: true, rows, ...(raw.more ? { more: true } : {}) } : { ok: false, problem: blamed(v) };
}

/** `kept`: what was read last with these inputs; `like`: rows of any inputs, to know the data by. */
export async function readNow(site: Site, s: Subject, input: Readonly<Record<string, string>>, kept: Kept | undefined, like: readonly Row[] = kept?.rows ?? []): Promise<Read> {
  // A list that has been far shorter for some reads in a row is a shorter list by now, and not half a page.
  if ((kept?.problem?.n ?? 0) >= PATIENCE) s = { ...s, look: { ...s.look, few: 0 } };
  const from = Date.now(), pages = new Map<string, Got>(), brought: Brought = {};
  let bytes = 0, why: DataProblem | undefined, retry: { retryAt?: number; retryAfter?: number } = {};
  const no = (problem: DataProblem): Read => ({ ok: false, problem, ...retry, bytes, ms: Date.now() - from });
  const yes = (rows: Row[], w: Way, more: true | undefined, tags: { etag?: string; modified?: string } = {}, mended?: { ways: Way[]; look: Look }): Read => {
    const fit = fitRows(rows);
    return { ok: true, rows: fit.rows, way: w.from, at: Date.now(), same: !!kept && same(kept.rows, fit.rows), bytes, ms: Date.now() - from, ...(more || fit.more ? { more: true } : {}), ...tags, ...(mended ? { mended } : {}) };
  };
  /** The way that worked last time goes first: when a lighter one stopped working, it is not tried again on every read. */
  const ways = [...s.ways].sort((a, b) => Number(b.from === kept?.way) - Number(a.from === kept?.way));
  let drawn: Answer | undefined;
  for (const w of ways) {
    const url = filled(w.url, input), opens = "drawn" in w && w.drawn;
    if (opens) {
      if (!drawn) {
        const p = await openPage(site, url);
        bytes += p.bytes;
        if (!p.ok) { why = worse(why, p.problem); if (p.retryAt) retry = { retryAt: p.retryAt }; if (stops(p.problem)) return no(p.problem); continue; }
        drawn = p.answer;
        brought.drawn = drawn;
      }
      const got = judge(s, w, drawn);
      if (got.ok) return yes(got.rows, w, got.more);
      why = worse(why, got.problem);
      continue;
    }
    const as = asOf(w), key = `${as} ${url}`;
    // Only the way that brought what is kept may answer "nothing is different".
    const tags = kept && w.from === kept.way && w === ways[0] && !kept.problem ? kept : undefined;
    let got = pages.get(key);
    if (!got) { got = await ask(site, url, as, tags); pages.set(key, got); bytes += got.bytes; }
    if (got.ok === "same") { if (kept && tags) return { ...(yes(kept.rows, w, kept.more, { ...(kept.etag ? { etag: kept.etag } : {}), ...(kept.modified ? { modified: kept.modified } : {}) }) as Extract<Read, { ok: true }>), same: true }; continue; }
    if (got.ok === false) { why = worse(why, got.problem); if (got.retryAfter) retry = { retryAfter: got.retryAfter }; if (stops(got.problem)) return no(got.problem); continue; }
    const bad = as === "page" ? pageProblem(got.answer, url) : null;
    if (bad && bad !== "empty") { why = worse(why, bad); if (stops(bad)) return no(bad); continue; }
    if (as === "page" && !bad) brought.page = got.answer;
    const r = judge(s, w, got.answer);
    if (r.ok) return yes(r.rows, w, r.more, { ...(got.etag ? { etag: got.etag } : {}), ...(got.modified ? { modified: got.modified } : {}) });
    why = worse(why, bad ?? r.problem);
  }
  // Nothing came that could be looked at: the site is down, or there is no page any more.
  if (why !== "site_changed" && why !== "empty" && why !== "part_gone" && why !== "gone") return no(why ?? "site_changed");
  const found = await mend(site, s, input, like, brought);
  bytes += found.bytes;
  if (found.ok) return yes(found.rows, found.ways[0] as Way, found.more, {}, { ways: found.ways, look: lookOf(found.rows, s.fields, s.look) });
  return no(why === "empty" ? "site_changed" : why);
}
/** After this the site is asked for nothing more: it said so, or it would say the same again. */
const stops = (p: DataProblem): boolean => p === "human_check" || p === "slow_down" || p === "blocked" || p === "never_kept" || p === "no_connection";
/** The problem to tell of several: that the site answered and has changed says more than that one address of it is gone. */
const worse = (a: DataProblem | undefined, b: DataProblem): DataProblem => (a === "other_money" || a === "site_changed" ? a : b);

// ------------------------------------------------------------------ mending

type Mended = { ok: true; rows: Row[]; ways: Way[]; more?: true; bytes: number } | { ok: false; bytes: number };
/**
 * The same data in its new place. A set on the page is it only when every field that always had a value is found again, by the rows both
 * have or by the site's own words for it (core/mend.ts). First in what the read brought anyway, then in the page opened out of sight.
 */
async function mend(site: Site, s: Subject, input: Readonly<Record<string, string>>, like: readonly Row[], had: Brought): Promise<Mended> {
  if (s.ways.every((w) => w.from === "part") || !like.length) return { ok: false, bytes: 0 };
  const now = (had.page || had.drawn) ? fits(s, input, like, findSets(had)) : null;
  if (now) return { ...now, bytes: 0 };
  const url = filled(s.page, input), b = await bring(site, url, true, () => false);
  const then = b.ok ? fits(s, input, like, findSets(b.brought)) : null;
  return then ? { ...then, bytes: b.bytes } : { ok: false, bytes: b.bytes };
}
function fits(s: Subject, input: Readonly<Record<string, string>>, like: readonly Row[], sets: DataSet[]): { ok: true; rows: Row[]; ways: Way[]; more?: true } | null {
  let best: { rows: Row[]; ways: Way[]; more?: true; n: number } | null = null;
  for (const set of sets) {
    if (!!set.one !== !!s.one) continue;
    const as = matchFields(s, like, set);
    if (!as) continue;
    const rows = set.rows.map((r) => Object.fromEntries(s.fields.map((f) => [f.id, as[f.id] ? r[as[f.id] as string] ?? null : null])) as Row);
    if (!check(rows, {}, s.fields, s.look, [], s.one).ok) continue;
    // The addresses it was found at hold this read's inputs; the source keeps the place for them.
    const ways = set.ways.map((w) => renamed(w, as)).filter((w) => "pick" in w && Object.keys(w.pick).length > 0).map((w) => s.inputs.reduce<Way>((x, i) => ({ ...x, url: slotted(x.url, input[i.id] ?? i.example, i.id) }), w)).filter((w) => s.inputs.every((i) => w.url.includes(`{${i.id}}`)));
    const n = Object.keys(as).length;
    if (ways.length && n > (best?.n ?? 0)) best = { rows, ways, n, ...(set.more ? { more: true } : {}) };
  }
  return best && { ok: true, rows: best.rows, ways: best.ways, ...(best.more ? { more: true } : {}) };
}

// ------------------------------------------------------------------ what is kept after a read, and when the site may be asked again

/** The least minutes until the next read, as the way that works now costs. */
export const least = (s: Pick<Subject, "ways">, k: Kept | undefined): number => leastEvery(s.ways.find((w) => w.from === k?.way) ?? (s.ways[0] as Way));
const DAY = 1440 * MINUTE;
export function keptAfter(s: Subject, was: Kept | undefined, r: Read, now: number): Kept | undefined {
  if (r.ok) {
    return { rows: r.same && was ? was.rows : r.rows, at: r.at, changedAt: r.same && was ? was.changedAt : r.at, way: r.way, ...(r.more ? { more: true } : {}), ...(r.etag ? { etag: r.etag } : {}), ...(r.modified ? { modified: r.modified } : {}) };
  }
  // Its own waits say nothing of the site.
  const code = r.problem, n = (was?.problem?.n ?? 0) + 1, own = code === "held" || code === "only_you" || code === "too_many" || code === "no_window" || code === "blocked";
  const wait = own ? MINUTE : code === "slow_down" ? 60 * MINUTE * 2 ** Math.min(n - 1, 4) : code === "site_changed" || code === "other_money" || lasting(code as ProblemCode) ? Math.min(60 * MINUTE * 2 ** Math.min(n - 1, 5), DAY) : Math.min(2 * MINUTE * 2 ** Math.min(n - 1, 7), 180 * MINUTE);
  const next = Math.max(now + Math.max(wait, least(s, was) * MINUTE, Math.min(r.retryAfter ?? 0, 7 * DAY)), r.retryAt ?? 0);
  const problem = { code, since: was?.problem?.since ?? now, n, tried: now, next };
  return was ? { ...was, problem } : { rows: [], at: 0, changedAt: 0, way: (s.ways[0] as Way).from, problem };
}
