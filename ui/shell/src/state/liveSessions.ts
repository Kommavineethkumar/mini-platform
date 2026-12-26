// Live sessions in the launcher's search (crossSearch.ts `searchWorkspace`), read from the rows their app already shows in Mini's
// sidebar. The shell holds those rows, so the app is not asked: a session is found while its app is closed, and no action of the app
// is needed for it (a read-only action would also be offered to the agent). A row's `about` says what the session came to, so it is
// found by what it decided too. Pure; state/sidebar.ts `searchRows` gives the rows.
import * as MINI from "@mini/types/appIds";
import type { CrossHit } from "./crossSearch";
import { MORE_PER_KIND, dayWords } from "./crossSources";
import { titleMatch } from "./rank";
import { rowSubtitle, rowWhen, timesOf } from "./rowTime";
import type { SbEntry } from "./sidebarModel";
import { findKindly, fold, hasWords } from "./words";

interface LiveApp {
  /** The view params that open the session with this id. */
  params: (id: string) => Record<string, unknown>;
  /** The most rows it shows. With that many, one that is not among them may still be there. */
  most: number;
}
/** The apps whose rows (kind "item") are live sessions. One line for each. */
const LIVE_APPS: Readonly<Record<string, LiveApp>> = {
  // What an invite link opens (apps/creative/src/invite.ts); `most` is MAX_ROWS in apps/creative/src/sideSessions.ts.
  [MINI.creative]: { params: (id) => ({ session: id }), most: 60 },
};
const appOf = (appId: string): LiveApp | undefined => (Object.hasOwn(LIVE_APPS, appId) ? LIVE_APPS[appId] : undefined);

/** Is an app that has live sessions on? With none, there are no rows worth reading. */
export const liveAppOn = (on: (appId: string) => boolean): boolean => Object.keys(LIVE_APPS).some(on);

/** A row that stands for a live session, and is nobody's secret. */
export const isSession = (e: SbEntry): boolean => e.kind === "item" && !!e.id && !!appOf(e.appId) && e.private !== true && e.redacted !== true;
const oneLine = (s: string): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim();

/** The longest point in a second line, which goes on to say what kind and when. */
const POINT_SHOWN = 80;
/** `text` cut to fit, from a few words before the first one that was typed when that would be cut off. */
function cutAt(text: string, typed: readonly string[]): string {
  const chars = [...text];
  if (chars.length <= POINT_SHOWN) return text;
  const words = text.split(" "), at = words.findIndex((w) => typed.some((t) => hasWords(t, [w])));
  const until = [...words.slice(0, at + 1).join(" ")].length;
  const from = until < POINT_SHOWN ? 0 : [...words.slice(0, Math.max(0, at - 3)).join(" ")].length + 1;
  const part = chars.slice(from);
  return `${from ? "…" : ""}${part.length > POINT_SHOWN ? `${part.slice(0, POINT_SHOWN - 1).join("").trimEnd()}…` : part.join("")}`;
}

/** The point a session was found by: the one with the most of the typed words. None when its title, kind and line have them all. */
function pointFor(q: string, said: readonly string[], points: readonly string[]): string {
  if (hasWords(q, said)) return "";
  const typed = fold(q).split(/\s+/).filter(Boolean);
  let best = "", most = 0;
  for (const p of points) {
    const n = typed.filter((t) => hasWords(t, [p])).length;
    if (n > most) { best = p; most = n; }
  }
  return best && cutAt(best, typed);
}

/** What is on now, then what comes next, then the rest; by its start while it is to come. */
function orderOf(e: SbEntry, now: number): { rank: 0 | 1 | 2; start: number } {
  const w = rowWhen(e, now);
  return { rank: !w || w.phase === "over" ? 2 : w.phase === "now" ? 0 : 1, start: timesOf(e)?.start ?? 0 };
}

/** The sessions that have the words in their title and kind, then those that have some of them in what they came to; in each the best
 *  title first, then what is on now, what comes next, and the most recent. */
export function hitsFromLiveRows(entries: readonly SbEntry[], q: string, now: number, max = MORE_PER_KIND): CrossHit[] {
  const rows = entries.filter(isSession).flatMap((e) => {
    const title = oneLine(e.title), kind = oneLine(e.subtitle ?? "");
    const line = oneLine(e.about?.line ?? ""), points = (e.about?.points ?? []).map(oneLine).filter(Boolean);
    return title ? [{ e, title, kind, line, points, away: e.archived === true, at: timesOf(e)?.start ?? e.lastActiveAt ?? e.openedAt ?? 0, ...orderOf(e, now) }] : [];
  });
  return findKindly(rows, q, (r) => [r.title, r.kind, r.line, ...r.points], (r) => r.title)
    .map(({ x, close }) => ({ ...x, close, own: !!close || hasWords(q, [x.title, x.kind]), named: titleMatch(q, x.title) }))
    .sort((a, b) => Number(b.own) - Number(a.own) || b.named - a.named || Number(a.away) - Number(b.away) || a.rank - b.rank || (a.rank === 1 && a.start !== b.start ? a.start - b.start : b.at - a.at))
    .slice(0, max)
    .map(({ e, title, at, rank, kind, line, points, close, away }) => {
      const t = timesOf(e), past = rank === 2 && at > 0 ? dayWords(at, now) : "", point = close ? "" : pointFor(q, [title, kind, line], points);
      const says = [...(point ? [point, kind] : [kind, line]), away ? "Archived" : ""].filter(Boolean).join(" · ");
      return {
        ...(close ? { close } : {}), id: `live:${e.appId}:${e.id}`, kind: "live" as const, title,
        sub: [rowSubtitle({ ...e, subtitle: says }, { value: now }), past].filter(Boolean).join(" · ") || "Session", appId: e.appId, ref: e.id,
        // What it was found by stays with it, so it is not dropped while the next letter is typed, and is shown beside the list.
        ...(line || points.length ? { hay: [line, ...points].join("\n"), about: { ...(line ? { line } : {}), points } } : {}),
        ...(rank === 0 && t ? { facts: { on: { from: t.start, until: t.end } } } : {}),
      };
    });
}

/**
 * The sessions of a stretch of time that have the words, each with the moment it goes by: its start, or when it was made. What is on
 * now and what is to come lead, the soonest first; then the rest, the latest first.
 */
export function sessionsWithin(entries: readonly SbEntry[], words: string, span: { from: number; to: number }, now: number): { hit: CrossHit; at: number }[] {
  return entries.filter(isSession)
    .map((e) => ({ e, at: timesOf(e)?.start ?? e.lastActiveAt ?? Number.NaN, over: orderOf(e, now).rank === 2 }))
    .filter(({ e, at }) => at >= span.from && at < span.to && hasWords(words, [e.title, e.subtitle]))
    .sort((a, b) => Number(a.over) - Number(b.over) || (a.over ? b.at - a.at : a.at - b.at))
    .flatMap(({ e, at }) => hitsFromLiveRows([e], "", now, 1).map((hit) => ({ hit, at })));
}

/** The view params that open a found session, made from its id alone so that one opened before opens the same way. */
export function liveParams(h: Pick<CrossHit, "appId" | "ref">): Record<string, unknown> | null {
  return h.ref ? appOf(h.appId)?.params(h.ref) ?? null : null;
}

/** Is it among its app's rows now? Yes too when the app shows as many as it can: then the app itself says whether it has it. */
export function liveStillThere(h: Pick<CrossHit, "appId" | "ref">, entries: readonly SbEntry[]): boolean {
  const mine = entries.filter((e) => e.appId === h.appId && isSession(e));
  return mine.some((e) => e.id === h.ref) || mine.length >= (appOf(h.appId)?.most ?? Infinity);
}
