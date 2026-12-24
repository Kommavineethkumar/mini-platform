// The Browser offers to watch a page by itself (docs/design/watch-offers.md): when that is worth a line, and how seldom. The rules
// only. The page's own answers come from core/watchOfferPage.ts, and the live half is watchOffer.ts in src/.
//
// Two things are worth an offer. The page says its one thing is sold out or not open yet. Or the person keeps coming back to it and
// goes away again. The second is read from History as it stands: nothing new is counted or kept, so clearing History clears it.
// What people open for pleasure looks the same from far away, so four things tell it apart: a front page never counts, a page that
// leads on to others on its site is being read, a page of news, articles, videos, weather or games is no check, and once a day is a
// habit while several times a day is waiting for something. Pure.
import { skipped, type OfferState } from "./cardOffer";
import { historyUrlKey } from "./history";
import { looksSignedIn, onNeverList, siteOf } from "./lookAgain";
import type { HistoryEntry } from "./types";
import { isWebUrl } from "./url";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

// ---------------------------------------------------------------- where it may look at all

/** Whether a tab's page may be looked at for an offer. Never a private or an agent's tab, an account page, or a never-store site. */
export function mayWatchOffer(tab: { url: string; private?: boolean; agent?: unknown; sleeping?: boolean } | null | undefined, never: readonly string[]): boolean {
  return !!tab && !tab.private && !tab.agent && !tab.sleeping && isWebUrl(tab.url) && !looksSignedIn(tab.url) && !onNeverList(tab.url, never);
}

/** A site's front page, also in a language of its own ("/", "/en", "/en-gb/home"). People open those out of habit. */
export function isFrontPage(url: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return true; }
  return !u.search && /^\/(?:[a-z]{2}(?:[-_][a-z]{2})?\/?)?(?:(?:home|index|default|start)(?:\.[a-z]{3,5})?\/?)?$/i.test(u.pathname);
}

/** Whole pieces of an address that name something people open for its own sake, every day or many times a day. */
const PASTIME = /(?:^|[./])(?:news|blog|feed|timeline|trending|explore|weather|forecast|wetter|meteo|radar|horoscopes?|crosswords?|sudoku|wordle|puzzles?|comics?|games?|scores|livescore|podcasts?|radio)(?:\.[a-z]{2,5})?(?=[./]|$)/i;
export function isPastime(url: string): boolean {
  try { const u = new URL(url); return PASTIME.test(u.hostname) || PASTIME.test(u.pathname); } catch { return true; }
}

// ---------------------------------------------------------------- coming back to check

/** Two visits nearer than this are one: going back and forth between tabs is not coming back. */
export const CHECK_GAP = 20 * MIN;
/** This many separate visits in one day. */
export const TODAY = 3;
/** Or visits on this many different days of the last two weeks, on one of them more than once. */
export const DAYS = 4, DAYS_BACK = 14 * DAY;
/** Another page of the same site this soon after means the visit led on to it. */
export const LED_ON = 10 * MIN;
/** At most this share of the visits may lead on; more than that is reading. */
export const MAX_LED = 0.25;

export interface Checks { today: number; days: number; /** On one day the page was opened more than once. */ again: boolean; /** The share of visits that led on to more of the site. */ led: number }

/** How somebody has come back to a page, out of History's own rows (oldest first). The visit they are on now counts as one. */
export function checksOf(history: readonly HistoryEntry[], page: { url: string; profile?: string }, now: number): Checks {
  const key = historyUrlKey(page.url), site = siteOf(page.url);
  const mine = history.filter((h) => h.by === "you" && h.profile === page.profile && h.visitedAt <= now && now - h.visitedAt < DAYS_BACK);
  const at: number[] = [];
  let past = 0, led = 0;
  mine.forEach((h, i) => {
    if (historyUrlKey(h.url) !== key) return;
    const last = at[at.length - 1];
    if (last === undefined || h.visitedAt - last >= CHECK_GAP) at.push(h.visitedAt);
    const next = mine[i + 1];
    // The visit going on now has not led anywhere yet.
    if (!next && now - h.visitedAt < LED_ON) return;
    past++;
    if (next && next.visitedAt - h.visitedAt < LED_ON && historyUrlKey(next.url) !== key && siteOf(next.url) === site) led++;
  });
  const last = at[at.length - 1];
  if (last === undefined || now - last >= CHECK_GAP) at.push(now);
  const perDay = new Map<string, number>();
  for (const t of at) { const d = new Date(t).toDateString(); perDay.set(d, (perDay.get(d) ?? 0) + 1); }
  return { today: perDay.get(new Date(now).toDateString()) ?? 0, days: perDay.size, again: [...perDay.values()].some((n) => n > 1), led: past ? led / past : 0 };
}

/** Whether that is somebody waiting for a page to change. `thing`: the page is about one thing with a price or a state. */
export function keepsChecking(c: Checks, thing: boolean): boolean {
  if (c.led > MAX_LED) return false;
  return c.today >= TODAY || (c.days >= DAYS && (c.again || thing));
}

// ---------------------------------------------------------------- what the page is

/**
 * What the page said of itself. `thing`: one product, event, job or parcel. `feed`: a list that is new on every visit. `reading`: an
 * article. `play`: a video, music or a game. `plain`: none of these.
 */
export type PageKind = "thing" | "feed" | "reading" | "play" | "plain";
export type Waiting = "soldout" | "notyet";
export interface PageFacts {
  kind: PageKind; waiting?: Waiting;
  /** The short phrase that says so ("sold out"), when it stands exactly once on the page: a watch can wait for it to go. */
  words?: string;
  /** The page asks for a password. */
  signIn: boolean;
  /** The person is signed in here. A watch opens the page without them, so only a page about one thing is the same for both. */
  signedIn: boolean;
  /** They are typing, or something plays: not the moment. */
  busy: boolean;
}

export type WatchWhy = Waiting | "checking";

/** Why a watch is worth offering here and now, or null, which it nearly always is. */
export function whyWatch(url: string, facts: PageFacts, checks: Checks): WatchWhy | null {
  if (facts.signIn || facts.busy || facts.kind === "feed" || facts.kind === "reading" || facts.kind === "play") return null;
  const thing = facts.kind === "thing";
  if (facts.signedIn && !thing) return null;
  if (facts.waiting) return facts.waiting;
  return !isFrontPage(url) && !isPastime(url) && keepsChecking(checks, thing) ? "checking" : null;
}

/** The line, and why it is there. It says what Mini would do, never how often somebody was here. */
export const WATCH_WORDS: Record<WatchWhy, { ask: string; why: string }> = {
  soldout: { ask: "Sold out for now. Want to know when it's back?", why: "This page says it is sold out." },
  notyet: { ask: "Not open yet. Want to know when it is?", why: "This page says it is not open yet." },
  checking: { ask: "Checking back here? Mini can look for you and tell you what changed.", why: "You came back to this page a few times." },
};
/** Follows the reason, where the line explains itself (its tooltip). */
export const WATCH_LOCAL = "Mini noticed this on this device. Nothing was sent.";

// ---------------------------------------------------------------- how seldom

/** One offer a day at most, whatever it is about: a card Mini suggests (core/cardOffer.ts) uses up the same day. */
export const EVERY = DAY;
/** The wait after this many offers in a row that nobody took, whether they said no or left the line alone. */
const AFTER = [EVERY, 2 * DAY, 7 * DAY, 30 * DAY, 90 * DAY] as const;
/** A line left alone: this page is not asked about again for a month. After a no, never. */
export const UNSAID_FOR = 30 * DAY;
const NEVER = Number.MAX_SAFE_INTEGER;
/** What `parseOffers` reads back. */
const MAX_SKIPS = 200;

// What is kept (KV.watchOffers) has the shape of the card offers' own state, and `parseOffers` reads it: when Mini last asked, how
// many in a row nobody took (`noes`), whether it is off, and the pages not to ask about, as marks that say no address.
export function mayAskWatch(s: OfferState, page: string, now: number, cardAskedAt = 0): boolean {
  const wait = AFTER[Math.min(Math.max(s.noes - 1, 0), AFTER.length - 1)] ?? EVERY;
  return !s.off && now - s.last >= wait && now - cardAskedAt >= EVERY && !skipped(s, page, now);
}
const withSkip = (s: OfferState, m: string, until: number, now: number): OfferState["skip"] => {
  const rest = s.skip.filter((x) => x.m !== m && x.until > now);
  // Newest first, but a page that got a no outlasts one that was only left alone.
  const keep = rest.length < MAX_SKIPS ? rest : [...rest.filter((x) => x.until === NEVER), ...rest.filter((x) => x.until !== NEVER)];
  return [{ m, until }, ...keep].slice(0, MAX_SKIPS);
};
/** The line is shown. It counts as not taken until somebody takes it. */
export const watchAsked = (s: OfferState, m: string, now: number): OfferState => ({ ...s, last: now, noes: Math.min(s.noes + 1, 99), skip: withSkip(s, m, now + UNSAID_FOR, now) });
/** "Not for this page": never again here. */
export const watchRefused = (s: OfferState, m: string, now: number): OfferState => ({ ...s, skip: withSkip(s, m, NEVER, now) });
