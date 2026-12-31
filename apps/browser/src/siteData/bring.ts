// Asking a site for its data, as a polite visitor: with plain requests that carry no cookie, never closer together than a person would
// click, and only where the site's own rules for programs (robots.txt) let one in. A page that has to be opened to show its data is
// opened out of sight the way the page watcher does it (../watch/load.ts), one at a time, signed in nowhere. Never round a check, a
// sign-in or a "slow down": those are answers too.
import { feedLinks } from "../../../articles/src/core/feed";
import { finished, emptyLedger, type Ledger } from "../core/backgroundLimits";
import { readingProblem, worthOpening } from "../watch/core/health";
import { readHtml } from "../watch/core/page";
import type { ProblemCode } from "../watch/core/types";
import { askedFor, opened, type LoadCtx, type Rules } from "../watch/load";
import { get, WATCH_KV } from "../watch/stored";
import { mayAsk, robotsAllow } from "./core/address";
import { answerOf, jsonOf, type Answer } from "./core/extract";
import type { Brought } from "./core/find";
import type { DataProblem } from "./core/types";
import { DATA_KV } from "./store";

/** `within`: opening a page within what the computer and the day's data allow (the watcher's `withinLimits`). */
export interface Site { ctx: LoadCtx; rules: Rules; /** The person pressed for it and waits. */ byPerson: boolean; within: Within }
export type Within = <T>(load: (allowed: { loadMs: number; loadBytes: number }) => Promise<{ out: T; bytes: number }>) => Promise<{ out: T } | { held: number }>;
export type Got = { ok: true; answer: Answer; kind: string; etag?: string; modified?: string; bytes: number } | { ok: "same"; bytes: number } | { ok: false; problem: DataProblem; retryAfter?: number; bytes: number };

// ------------------------------------------------------------------ manners

/** A site gets a handful of requests at once, as one page view makes them, and after that one a second. */
const APART_MS = 1000, AT_ONCE = 6, TAG_MAX = 300;
const next = new Map<string, number>();
const hostOf = (url: string): string => { try { return new URL(url).host; } catch { return ""; } };
async function turn(url: string): Promise<void> {
  const host = hostOf(url), now = Date.now(), at = Math.max(now, next.get(host) ?? 0) + APART_MS;
  if (next.size > 500) next.clear();
  next.set(host, at);
  const wait = at - now - AT_ONCE * APART_MS;
  if (wait > 0) await new Promise((done) => setTimeout(done, wait));
}

const DAY = 86_400_000, ROBOTS_KEPT = 40, ROBOTS_MAX = 60_000;
type Said = { at: number; text: string; /** It gave no answer. */ down?: true };
const robots = new Map<string, Said>();
/** Whether the site's rules let a program in at this address. One that is down says no for the moment, as the standard has it (RFC 9309 § 2.3.1.4). */
export async function letsPrograms(site: Site, url: string): Promise<boolean> {
  const m = /^(https?:\/\/[^/?#]+)/i.exec(url), origin = m?.[1]?.toLowerCase();
  if (!origin) return false;
  const now = Date.now(), fresh = (s: Said | undefined): boolean => !!s && now - s.at < (s.down ? DAY / 24 : DAY);
  let said = robots.get(origin);
  if (!fresh(said)) {
    const all = (await get<Record<string, Said>>(site.ctx, DATA_KV.robots).catch(() => undefined)) ?? {}, old = said ?? all[origin];
    said = all[origin];
    if (!fresh(said)) {
      await turn(origin);
      const a = await askedFor(site.ctx, `${origin}/robots.txt`, site.rules, { accept: "text/plain" });
      if (a.ok) said = { at: now, text: /^\s*</.test(a.text) ? "" : a.text.slice(0, ROBOTS_MAX) };
      // No such file is a yes. No answer is one only as long as an earlier answer stands.
      else if (a.problem === "site_error" || a.problem === "slow" || a.problem === "offline" || a.problem === "slow_down") said = old && !old.down && now - old.at < 30 * DAY ? { ...old, at: now - DAY + DAY / 24 } : { at: now, text: "", down: true };
      else said = { at: now, text: "" };
      const keep = Object.entries({ ...all, [origin]: said }).sort((x, y) => y[1].at - x[1].at).slice(0, ROBOTS_KEPT);
      await site.ctx.cap("storage.kv", "set", { key: DATA_KV.robots, value: Object.fromEntries(keep) }).catch(() => {});
    }
    if (said) robots.set(origin, said);
  }
  return !!said && !said.down && robotsAllow(said.text, url);
}
/** For tests: nothing is known of any site. */
export const forgetSites = (): void => { next.clear(); robots.clear(); };

// ------------------------------------------------------------------ one request

const ACCEPT = { json: "application/json, */*;q=0.5", feed: "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.5", page: "text/html, application/xhtml+xml;q=0.9, */*;q=0.5" };
/** What one address answers. `was`: what the last answer named itself, so that an unchanged one costs next to nothing. */
export async function ask(site: Site, url: string, as: keyof typeof ACCEPT, was: { etag?: string; modified?: string } = {}): Promise<Got> {
  if (!mayAsk(url)) return { ok: false, problem: "not_public", bytes: 0 };
  if (site.rules.blocked(url)) return { ok: false, problem: "blocked", bytes: 0 };
  const never = site.rules.never(url);
  if (never) return { ok: false, problem: never, bytes: 0 };
  if (!site.byPerson && !(await letsPrograms(site, url))) return { ok: false, problem: "only_you", bytes: 0 };
  await turn(url);
  const a = await askedFor(site.ctx, url, site.rules, { accept: ACCEPT[as], ...(was.etag ? { "if-none-match": was.etag } : {}), ...(was.modified ? { "if-modified-since": was.modified } : {}) });
  await count(site.ctx, a.bytes);
  if (!a.ok) return { ok: false, problem: a.problem, bytes: a.bytes, ...(a.retryAfter ? { retryAfter: a.retryAfter } : {}) };
  if (a.unchanged) return { ok: "same", bytes: a.bytes };
  const etag = a.headers.etag, modified = a.headers["last-modified"];
  return { ok: true, answer: answerOf(a.at, a.text), kind: a.kind, bytes: a.bytes, ...(etag && etag.length <= TAG_MAX ? { etag } : {}), ...(modified && modified.length <= TAG_MAX ? { modified } : {}) };
}
/** On the same books as the watched pages: a day has one allowance. */
async function count(ctx: LoadCtx, bytes: number): Promise<void> {
  if (!bytes) return;
  const now = Date.now(), l = (await get<Ledger>(ctx, WATCH_KV.ledger).catch(() => undefined)) ?? emptyLedger(now);
  await ctx.cap("storage.kv", "set", { key: WATCH_KV.ledger, value: finished(l, "data", now, bytes) }).catch(() => {});
}

/** Whether what came is the page, or a check, a sign-in or an empty shell in its place. */
export function pageProblem(a: Answer, asked: string): ProblemCode | null {
  return readingProblem(readHtml(a.text.slice(0, 1_500_000), a.url), asked);
}

export type Opened = { ok: true; answer: Answer; asked: string[]; bytes: number } | { ok: false; problem: DataProblem; retryAt?: number; bytes: number };
/** The page as its own script draws it, opened out of sight. */
export async function openPage(site: Site, url: string, calls = false): Promise<Opened> {
  if (!site.byPerson && !(await letsPrograms(site, url))) return { ok: false, problem: "only_you", bytes: 0 };
  await turn(url);
  const r = await site.within(async (allowed) => {
    const page = await opened(site.ctx, url, allowed, { html: true, ...(calls ? { asked: true } : {}), waiting: site.byPerson, rules: site.rules });
    return { out: page, bytes: page?.bytes ?? 0 };
  });
  if ("held" in r) return { ok: false, problem: "held", retryAt: r.held, bytes: 0 };
  if (!r.out) return { ok: false, problem: "no_window", bytes: 0 };
  if (!r.out.ok) return { ok: false, problem: r.out.problem, bytes: r.out.bytes };
  const bad = readingProblem(r.out.reading, url);
  if (bad || !r.out.html) return { ok: false, problem: bad ?? "empty", bytes: r.out.bytes };
  return { ok: true, answer: answerOf(r.out.reading.url, r.out.html), asked: r.out.asked ?? [], bytes: r.out.bytes };
}

// ------------------------------------------------------------------ everything a page has, for finding its data

const FEEDS = 2, CALLS = 6;
/** What visitors are counted and shown advertisements by. */
const TRACKERS = /google-analytics|googletagmanager|doubleclick|segment\.(?:io|com)|sentry|hotjar|mixpanel|amplitude|facebook|clarity\.ms|newrelic|nr-data|datadog|optimizely|cookielaw|onetrust|criteo|adservice|\/(?:collect|beacon|telemetry|analytics|track(?:ing)?|metrics|log|events?)(?:[/?]|$)/i;
export type Fetched = { ok: true; brought: Brought; url: string; shy: boolean; bytes: number; /** The page was opened. */ drawn: boolean } | { ok: false; problem: DataProblem; retryAt?: number; retryAfter?: number; bytes: number };

/**
 * A page and what comes with it. `deep`: also open it out of sight, for what its script draws, and ask once more, without a cookie, for
 * what its script asked for: when the same rows come from there, later reads need neither the page nor its script. `enough` says whether
 * the plain page will do.
 */
export async function bring(site: Site, url: string, deep: boolean, enough: (b: Brought) => boolean): Promise<Fetched> {
  const shy = !(await letsPrograms(site, url));
  const got = await ask(site, url, "page");
  let bytes = got.bytes;
  const plain = got.ok === true ? got : null, brought: Brought = {};
  let bad: DataProblem | null = plain ? null : got.ok === false ? got.problem : ("empty" as const);
  if (plain) {
    const { answer, kind } = plain;
    if (/json$/.test(kind) || (jsonOf(answer) !== undefined && !/html/.test(kind))) return { ok: true, brought: { calls: [answer] }, url: answer.url, shy, bytes, drawn: false };
    if (/<(?:rss|feed|rdf:RDF)[\s>]/i.test(answer.text.slice(0, 2000)) && !/<html/i.test(answer.text.slice(0, 2000))) return { ok: true, brought: { feeds: [answer] }, url: answer.url, shy, bytes, drawn: false };
    bad = pageProblem(answer, url);
    // A short page is one all the same when the data is on it.
    if (bad === "empty" && enough({ page: answer })) bad = null;
    if (!bad) {
      brought.page = answer;
      for (const l of feedLinks(answer.text, answer.url).filter((x) => !x.comments && mayAsk(x.url)).slice(0, FEEDS)) {
        const f = await ask(site, l.url, "feed");
        bytes += f.bytes;
        if (f.ok === true) brought.feeds = [...(brought.feeds ?? []), f.answer];
      }
    }
  }
  if (bad && !worthOpening(bad as ProblemCode)) return { ok: false, problem: bad, bytes, ...(got.ok === false && got.retryAfter ? { retryAfter: got.retryAfter } : {}) };
  if (!deep && !bad && enough(brought)) return { ok: true, brought, url: plain?.answer.url ?? url, shy, bytes, drawn: false };
  const page = await openPage(site, url, true);
  bytes += page.bytes;
  if (!page.ok) return bad ? { ok: false, problem: page.problem === "no_window" ? bad : page.problem, bytes, ...(page.retryAt ? { retryAt: page.retryAt } : {}) } : { ok: true, brought, url: plain?.answer.url ?? url, shy, bytes, drawn: false };
  brought.drawn = page.answer;
  const near = (u: string): number => (siteName(u) === siteName(page.answer.url) ? 0 : 1);
  const calls = [...new Set(page.asked)].filter((u) => mayAsk(u) && !TRACKERS.test(u)).sort((a, b) => near(a) - near(b)).slice(0, CALLS);
  for (const u of calls) {
    const a = await ask(site, u, "json");
    bytes += a.bytes;
    if (a.ok === true && jsonOf(a.answer) !== undefined) brought.calls = [...(brought.calls ?? []), a.answer];
  }
  return { ok: true, brought, url: page.answer.url, shy, bytes, drawn: true };
}
/** `shop.example` of `api.shop.example`: near enough to ask a site's own addresses first. */
const siteName = (url: string): string => hostOf(url).split(".").slice(-2).join(".");
