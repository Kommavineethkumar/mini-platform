// Agent runs a teammate offers: what waits for this person's decision, and the answer to an offer they made, said once.
// Pure; waiting.tsx reads the offers and keeps on this device which answers were seen.
import type { HandoffInbox, RunHandoff } from "./runHandoffs";
import { bare } from "./util";

/** An answer older than this is history: it stays in Requests, Handed-over work. */
export const ANSWER_MS = 14 * 86_400_000;
/** Seen answers remembered; older ones are past `ANSWER_MS` long before this many. */
export const SEEN_CAP = 200;

/** Offers waiting for this person, the one that runs out first at the top. */
export const offersWaiting = (inbox: HandoffInbox | undefined, now: number): RunHandoff[] =>
  (inbox?.received ?? []).filter(o => o.status === "offered" && o.expiresAt > now).sort((a, b) => a.expiresAt - b.expiresAt);

/** Offers this person made that were accepted or declined lately and not seen yet, newest first. */
export const offersAnswered = (inbox: HandoffInbox | undefined, now: number, seen: ReadonlySet<string>): RunHandoff[] =>
  (inbox?.sent ?? []).filter(o => (o.status === "accepted" || o.status === "declined") && !seen.has(o.id) && !!o.decidedAt && now - o.decidedAt < ANSWER_MS)
    .sort((a, b) => (b.decidedAt ?? 0) - (a.decidedAt ?? 0));

/** When the first waiting offer runs out, so its row can leave by itself. */
export const nextExpiry = (offers: readonly RunHandoff[]): number => offers.reduce((t, o) => Math.min(t, o.expiresAt), Infinity);

export const seenKey = (s: { account: string; user: string; org: string }): string =>
  `portal.offers.seen.${[s.account, bare(s.user), bare(s.org)].map(encodeURIComponent).join("/")}`;
export const seenOf = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : []);
export const withSeen = (kept: readonly string[], ids: readonly string[]): string[] => [...new Set([...kept, ...ids])].slice(-SEEN_CAP);
