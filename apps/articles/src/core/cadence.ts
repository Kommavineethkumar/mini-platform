// How often a site posts, in numbers and in words, what counts as new, and the order of New: the site that posts least comes first.
// Pure, no imports: the worker, the widget and the view all use it, so the order a person sees explains itself everywhere.

const DAY = 86_400_000;
const WEEK = 7 * DAY;

/**
 * Posts a week, from the dates a feed gives. Undefined with fewer than two dated posts.
 *
 * What is recent counts: the last 90 days when they hold enough, else the last year, else the last few posts. The time since the last post
 * counts too, so a site that went quiet reads as quiet. A day on which a site posted far more than it usually does (an old blog moved
 * in one go) counts as a few posts.
 */
export function postsPerWeek(dates: readonly number[], now = Date.now()): number | undefined {
  const all = dates.filter((d) => Number.isFinite(d) && d <= now + DAY).map((d) => Math.min(d, now)).sort((a, b) => b - a);
  if (all.length < 2) return undefined;
  const since = (days: number) => all.filter((d) => d >= now - days * DAY);
  let used = since(90);
  if (used.length < 5) used = since(365);
  if (used.length < 5) used = all.slice(0, 8);
  const perDay = new Map<number, number>();
  for (const d of used) { const day = Math.floor(d / DAY); perDay.set(day, (perDay.get(day) ?? 0) + 1); }
  const counts = [...perDay.values()].sort((a, b) => a - b);
  const usual = counts[Math.floor((counts.length - 1) / 2)] ?? 1;
  const n = counts.reduce((sum, c) => sum + Math.min(c, usual * 3), 0);
  // Half a post off: the oldest one starts the time being measured, and the next one may be due any moment.
  const span = Math.max(now - (used[used.length - 1] ?? now), DAY / 2);
  return Math.round(((n - 0.5) / span) * WEEK * 1000) / 1000;
}

/**
 * When a post is from, as a moment whose day here is the day its site wrote. "18 December" without a time is kept as the start of
 * that day in UTC, which is still the 17th in America. A post at that very second was all but surely given a day alone.
 */
export function dayOfPost(at: number): Date {
  const d = new Date(at);
  return at % DAY === 0 ? new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12) : d;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const times = (n: number): string => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);

/** "About twice a month", "About 40 a day", "Has not posted since March". Undefined when nothing is known yet. */
export function cadenceWords(perWeek: number | undefined, lastAt?: number, now = Date.now()): string | undefined {
  if (lastAt !== undefined && now - lastAt > Math.max(90 * DAY, perWeek ? (3 * WEEK) / perWeek : 0)) {
    const d = dayOfPost(lastAt), sameYear = d.getFullYear() === new Date(now).getFullYear();
    return `Has not posted since ${MONTHS[d.getMonth()]}${sameYear ? "" : ` ${d.getFullYear()}`}`;
  }
  if (perWeek === undefined || !(perWeek > 0)) return undefined;
  const day = perWeek / 7, month = perWeek * 4.345, year = perWeek * 52.18;
  if (day >= 1.5) return `About ${day >= 100 ? Math.round(day / 10) * 10 : day >= 20 ? Math.round(day / 5) * 5 : Math.round(day)} a day`;
  if (perWeek >= 5.5) return "About once a day";
  if (perWeek >= 0.75) return `About ${times(Math.round(perWeek))} a week`;
  if (month >= 0.75) return `About ${times(Math.round(month))} a month`;
  return `About ${times(Math.max(1, Math.round(year)))} a year`;
}

/** How long an unread post stays under New (LIMITS.newDays), counted from when Mini first saw it. */
export const NEW_DAYS = 14;

/** Is it under New? Unread, not there already when the site was followed, and not waiting for longer than NEW_DAYS. */
export const isNew = (p: { readAt?: number; old?: true; seenAt: number }, now = Date.now()): boolean =>
  p.readAt === undefined && !p.old && now - p.seenAt <= NEW_DAYS * DAY;

/** The posts of one site that show in New before the rest is folded into one row. */
export const SHOWN_PER_SITE = 3;

export interface SiteGroup<S, P> {
  site: S;
  /** Newest first. */
  shown: P[];
  /** What "N more" opens. Never a single post: that takes the same row, so it is shown. */
  folded: P[];
}

/**
 * The posts grouped by site, the site that posts least first, each with its newest three and the rest folded. A site whose rhythm is
 * not known yet is placed by how much it has here. Posts of a site that is not in `sites` are left out.
 */
export function orderQuietFirst<S extends { id: string; title: string; perWeek?: number }, P extends { siteId: string; at: number }>(sites: readonly S[], posts: readonly P[]): SiteGroup<S, P>[] {
  const bySite = new Map<string, P[]>();
  for (const p of posts) { const list = bySite.get(p.siteId); if (list) list.push(p); else bySite.set(p.siteId, [p]); }
  const groups = sites.flatMap((site) => {
    const mine = bySite.get(site.id);
    if (!mine) return [];
    mine.sort((a, b) => b.at - a.at);
    const show = mine.length === SHOWN_PER_SITE + 1 ? mine.length : SHOWN_PER_SITE;
    return [{ site, shown: mine.slice(0, show), folded: mine.slice(show), rate: site.perWeek ?? mine.length / 2, newest: mine[0]?.at ?? 0 }];
  });
  groups.sort((a, b) => a.rate - b.rate || b.newest - a.newest || (a.site.title < b.site.title ? -1 : 1));
  return groups.map(({ site, shown, folded }) => ({ site, shown, folded }));
}

/** Characters a language without spaces needs for what is one word elsewhere. */
const DENSE = /[\u3040-\u30ff\u31f0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff66-\uff9f]/g;
/** Characters counted at once. */
const PIECE = 20_000;
const DENSE_SOUTH_EAST = /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff]/g;

/**
 * How many words a text has, for the time it takes to read. Chinese and Japanese are written without spaces: two characters count as a
 * word there, and five in Thai, Lao, Burmese and Khmer.
 */
export function countWords(text: string): number {
  let spaced = 0, dense = 0, south = 0;
  // A piece at a time: every character of a very long Chinese page in one list is more than the worker's memory holds.
  for (let at = 0; at < text.length;) {
    let end = Math.min(text.length, at + PIECE);
    // Between two words, where there is a space near.
    for (let back = 0; end < text.length && back < 200; back++) if (/\s/.test(text.charAt(end - back))) { end -= back; break; }
    const piece = text.slice(at, end), d = piece.match(DENSE)?.length ?? 0, s = piece.match(DENSE_SOUTH_EAST)?.length ?? 0;
    spaced += (d || s ? piece.replace(DENSE, " ").replace(DENSE_SOUTH_EAST, " ") : piece).match(/\S+/g)?.filter((w) => /[\p{L}\p{N}]/u.test(w)).length ?? 0;
    dense += d;
    south += s;
    at = end;
  }
  return spaced + Math.ceil(dense / 2) + Math.ceil(south / 5);
}

const WORDS_A_MINUTE = 230;

/** Whole minutes to read, at least 1. */
export const readingMinutes = (words: number): number => Math.max(1, Math.round(words / WORDS_A_MINUTE));

/** "4 min" for a post or page of this many words; "" when there is nothing to read. */
export function readingTime(words: number): string {
  if (!(words > 0)) return "";
  const m = readingMinutes(words);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), rest = Math.round((m % 60) / 5) * 5;
  return rest === 60 ? `${h + 1} h` : rest ? `${h} h ${rest} min` : `${h} h`;
}
