// Is this what the person remembers, and how well? A title counts more than a text, words close together more than words apart, a whole
// word more than its start, and a newer article a little more than an older one. Pure.
import { bestPassage, fold, foldWithPlaces, lineAround, NEAR, placesOf, type Asked, type Place } from "./match";

export interface Doc { title: string; /** Its site and its author: they help to find it, and are no part of the text. */ site: string; author?: string | undefined; text: string; at: number }
export interface Verdict { score: number; line?: string; /** A word is only in its author's name. */ byAuthor?: true }

const HALF_LIFE = 90 * 86_400_000;
const fresh = (at: number, now: number): number => 10 * 2 ** (-Math.max(0, now - at) / HALF_LIFE);
/** Places of one word looked at in one text: enough to find where all of them meet. */
const MOST = 3000;

/** How good a title is, 0 to 70. `in` it: how many of the things asked for. */
function titleScore(title: string, asked: Asked): number {
  const all = asked.all.map((w, i) => placesOf(title, w, i, 50)), n = asked.all.length;
  const there = all.filter((p) => p.length).length, whole = all.filter((p) => p.some((x) => x.whole)).length;
  if (!there) return 0;
  const near = there === n && n > 1 ? Math.max(0, 1 - ((bestPassage(all.flat())?.to ?? 0) - (bestPassage(all.flat())?.from ?? 0)) / NEAR) : there === n ? 1 : 0;
  return (50 * there + 10 * whole) / n + 10 * near;
}

/** What can be said before its text is read: enough to read the best ones first. `whole`: how many of the words are there as they were written. */
export const guess = (title: string, at: number, whole: number, asked: Asked, now: number): number => titleScore(fold(title), asked) + (6 * whole) / asked.all.length + fresh(at, now);

/** Null when something that was asked for is not there. */
export function judge(doc: Doc, asked: Asked, now: number): Verdict | null {
  // Many sites say the title again at the start of the text.
  const full = doc.text.toLowerCase().startsWith(doc.title.toLowerCase()) ? doc.text.slice(doc.title.length).trimStart() : doc.text;
  const title = fold(doc.title), site = fold(doc.site), author = fold(doc.author ?? ""), text = fold(full), n = asked.all.length;
  const places: Place[] = [];
  let inText = 0, whole = 0, byAuthor = false;
  for (let i = 0; i < n; i++) {
    const want = asked.all[i];
    if (!want) continue;
    const here = placesOf(text, want, i, MOST);
    if (here.length) { inText++; if (here.some((p) => p.whole)) whole++; for (const p of here) places.push(p); }
    else if (!placesOf(title, want, i, 1).length && !placesOf(site, want, i, 1).length) {
      if (!placesOf(author, want, i, 1).length) return null;
      byAuthor = true;
    }
  }
  let score = titleScore(title, asked) + (6 * whole) / n + fresh(doc.at, now);
  const best = bestPassage(places);
  if (!best) return { score, ...(byAuthor ? { byAuthor } : {}) };
  score += (20 * best.has) / n + Math.min(8, 2 * Math.log2(places.length / inText)) + (n > 1 && best.has > 1 ? 12 * (best.has / n) * Math.max(0, 1 - (best.to - best.from) / NEAR) : 0);
  const f = foldWithPlaces(full, best.to);
  return { score, line: lineAround(full, f.start(best.from), f.end(best.to)), ...(byAuthor ? { byAuthor } : {}) };
}
