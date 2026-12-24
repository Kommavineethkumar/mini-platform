// Mini suggests a live card by itself (Labs, `labs.sitecards`; docs/design/live-cards.md, "Cards Mini suggests"). When is it worth
// offering one, which parts of the page go on it, and how seldom it asks: the rules. The live half is cardOffer.ts in src/.
//
// What it goes by: short looks at one page, and History's own days. The looks are counted in memory only. What is kept is when Mini
// last asked, how that went and the pages it was turned down for, as marks that say no address (`markOf`). Pure.
import { line, MAX_NAME, type CardData } from "./siteCards";
import type { PageCopy } from "@mini/types/pageCopy";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** A look: long enough to have read something, short enough to have been only a check. */
export const LOOK_MIN_MS = 1_500, LOOK_MAX_MS = 90_000;
/** This many short looks at one page inside a day are a habit a card would save. */
export const LOOKS = 5;
/** Or a page opened on this many different days of the last two weeks, with a couple of short looks today. */
export const DAYS = 4, DAYS_LOOKS = 2, DAYS_BACK = 14 * DAY;
/** From this many looks on, the page's likely parts are compared from look to look, to see which one the person checks. */
export const WATCH_FROM = 2;
/** At most one suggestion a day; a week between them after two times Not now in a row, a month after three. */
export const EVERY = DAY;
const AFTER_NO = [EVERY, EVERY, 7 * DAY, 30 * DAY] as const;
/** A page turned down is not suggested again for this long; one that got no answer, for a week. */
export const NO_FOR = 90 * DAY, UNSAID_FOR = 7 * DAY;
const MAX_SKIPS = 200;

export interface Looks { at: number[]; }
/** Count one look at a page. A longer one is no check: it counts for nothing and takes nothing away. */
export function withLook(l: Looks | undefined, ms: number, now: number): Looks {
  const at = (l?.at ?? []).filter((t) => now - t < DAY);
  return { at: ms >= LOOK_MIN_MS && ms <= LOOK_MAX_MS ? [...at, now].slice(-50) : at };
}
/** On how many different days a page was opened by the person, in the last two weeks. */
export function daysOf(visits: readonly number[], now: number): number {
  return new Set(visits.filter((t) => t <= now && now - t < DAYS_BACK).map((t) => new Date(t).toDateString())).size;
}
/** Why a card is worth offering for a page, or null when it isn't. */
export type Why = { kind: "looks"; times: number } | { kind: "days"; days: number };
export function whyOffer(l: Looks, days: number): Why | null {
  if (l.at.length >= LOOKS) return { kind: "looks", times: l.at.length };
  return days >= DAYS && l.at.length >= DAYS_LOOKS ? { kind: "days", days } : null;
}
/** The line under the offer: what Mini noticed, in plain words. */
export function whyWords(w: Why, changes: boolean): string {
  const seen = w.kind === "looks" ? `You looked at this page ${w.times} times today` : `You opened this page on ${w.days} days lately`;
  return changes ? `${seen}, and this part kept changing.` : `${seen}.`;
}

// ---------------------------------------------------------------- which parts

/** A likely part of a page, as the page script answers it (cardPicksScript.ts): a place, a number that changes when its words do, a weight. */
export interface Pick { path: string; words: number; score: number }
/** What was seen of a page's likely parts from look to look: the last number of each, and how often it was another one. */
export type Watched = Map<string, { words: number; changed: number }>;
export function withPicks(was: Watched | undefined, picks: readonly Pick[]): Watched {
  const next: Watched = new Map();
  for (const p of picks) { const b = was?.get(p.path); next.set(p.path, { words: p.words, changed: (b?.changed ?? 0) + (b && b.words !== p.words ? 1 : 0) }); }
  return next;
}
/** The least a part must weigh when nothing was seen to change. */
export const ENOUGH = 6;
export const MAX_OFFER_PARTS = 2;
/** The parts to offer: what changed between looks first, then what weighs most. None when nothing on the page stands out. */
export function bestPicks(picks: readonly Pick[], seen: Watched | undefined): { paths: string[]; changed: boolean } {
  const changes = (p: Pick): number => Math.min(seen?.get(p.path)?.changed ?? 0, 3);
  const order = [...picks].sort((a, b) => changes(b) * 4 + b.score - changes(a) * 4 - a.score);
  const top = order[0];
  if (!top || (!changes(top) && top.score < ENOUGH)) return { paths: [], changed: false };
  const changed = changes(top) > 0, paths: string[] = [];
  for (const p of order) {
    if (paths.length >= MAX_OFFER_PARTS) break;
    // One that changed leads, and only others that did, or that weigh enough by themselves, stand beside it.
    if (!changes(p) && p.score < ENOUGH) continue;
    if (!paths.includes(p.path)) paths.push(p.path);
  }
  return { paths, changed };
}
/** A name for the card out of the page's title: its first piece, else the site. */
export function offerName(title: string, host: string): string {
  const first = title.replace(/^\(\d[\d,.+]*\)\s*/, "").split(/\s+[|·•–—-]\s+|\s*[|·•]\s*/).map((s) => s.trim()).find((s) => /\p{L}/u.test(s));
  return line(first ?? host, MAX_NAME) || line(host, MAX_NAME);
}

// ---------------------------------------------------------------- how seldom, and the answers

/** What is kept (storage.kv, KV.cardOffers). `skip`: marks of pages not to offer again before a time. */
export interface OfferState { v: 1; off?: true; last: number; noes: number; skip: { m: string; until: number }[] }
export const NO_OFFERS: OfferState = { v: 1, last: 0, noes: 0, skip: [] };
export function parseOffers(raw: unknown): OfferState {
  const r = raw as Partial<Record<keyof OfferState, unknown>> | null;
  if (!r || typeof r !== "object" || r.v !== 1) return NO_OFFERS;
  const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
  const skip = (Array.isArray(r.skip) ? r.skip : []).flatMap((s: unknown) => {
    const x = s as { m?: unknown; until?: unknown } | null;
    return x && typeof x === "object" && typeof x.m === "string" && /^[0-9a-f]{16}$/.test(x.m) && n(x.until) ? [{ m: x.m, until: n(x.until) }] : [];
  });
  return { v: 1, ...(r.off === true ? { off: true as const } : {}), last: n(r.last), noes: Math.min(Math.floor(n(r.noes)), 99), skip: skip.slice(0, MAX_SKIPS) };
}
/** May Mini ask at all now? */
export const mayAsk = (s: OfferState, now: number): boolean =>
  !s.off && now - s.last >= (AFTER_NO[Math.min(s.noes, AFTER_NO.length - 1)] ?? EVERY);
export const skipped = (s: OfferState, m: string, now: number): boolean => s.skip.some((x) => x.m === m && x.until > now);
const withSkip = (s: OfferState, m: string, until: number, now: number): OfferState["skip"] => [{ m, until }, ...s.skip.filter((x) => x.m !== m && x.until > now)].slice(0, MAX_SKIPS);
/** It was shown: the day's one is used, and this page waits a week unless an answer says otherwise. */
export const asked = (s: OfferState, m: string, now: number): OfferState => ({ ...s, last: now, skip: withSkip(s, m, now + UNSAID_FOR, now) });
export const saidNo = (s: OfferState, m: string, now: number): OfferState => ({ ...s, noes: s.noes + 1, skip: withSkip(s, m, now + NO_FOR, now) });
/** Kept: the noes in a row are over. */
export const saidYes = (s: OfferState): OfferState => ({ ...s, noes: 0 });
export const withOffersOn = (s: OfferState, on: boolean): OfferState => { const { off: _off, ...rest } = s; return on ? { ...rest, noes: 0 } : { ...rest, off: true }; };

// ---------------------------------------------------------------- what the sidebar and the Browser say to each other

/**
 * The shell's own words to the Browser about a tab, over `sidebar.action {id, action}`: the person left it after `ms` (answers an offer
 * or null), keep the offered card, change it first, not now, and stop suggesting. Not actions of the app: agents can't send them.
 */
export const OFFER_ACTION = "site:offer", OFFER_KEEP = "site:offer:keep", OFFER_CHANGE = "site:offer:change", OFFER_NO = "site:offer:no", OFFER_OFF = "site:offer:off";
export const isOfferAction = (a: unknown): a is string => typeof a === "string" && (a === OFFER_ACTION || a.startsWith(`${OFFER_ACTION}:`));
export interface OfferAnswer { name: string; host: string; why: string; at: number; data: CardData; copies: PageCopy[] }
