// What another app hands over with "Add to Watch and read": a page about a film or a book, or words somebody marked. It becomes the line
// in the form, read as if it was typed. It is a stranger's text: cut to size, and nothing is added until the person presses Add. Pure.
import { titleInLink } from "./link";
import type { Kind } from "./title";

const LINE_MAX = 200, LINES_MAX = 100, TEXT_MAX = 8000;
const one = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max * 4).replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max).trim() : "");

/** What a page's title says after the title itself: the site, or that one can watch it there. */
const SITE = /^(?:imdb|goodreads|letterboxd|the storygraph|storygraph|rotten tomatoes|metacritic|justwatch|wikipedia|netflix|prime video|disney\+|apple tv\+?|hbo max|max|hulu|mubi|the criterion channel|youtube|steam|on steam|gog(?:\.com)?|audible(?:\.[a-z.]+)?|amazon(?:\.[a-z.]+)?(?:: .*)?|google books|google play|open library|apple podcasts|podcast on spotify|spotify|the movie database.*|tmdb.*|trakt(?:\.tv)?|bookshop\.org|barnes & noble.*|penguin random house.*|watch (?:online|on) .*|official (?:site|trailer).*|reviews?|movie reviews?.*|tv series.*)$/i;
const KIND_IN: readonly [RegExp, Kind][] = [[/\btv (?:mini[- ])?series\b|\btv show\b/i, "series"], [/\bpodcast\b/i, "podcast"], [/\bvideo game\b|\bon steam\b/i, "game"], [/\bnovel\b|\bhardcover\b|\bpaperback\b|\baudiobook\b/i, "book"], [/\bfilm\b|\bmovie\b/i, "film"]];
const KIND_AT: readonly [RegExp, Kind][] = [[/(?:^|\.)(?:goodreads|thestorygraph|openlibrary|audible|bookshop)\./, "book"], [/(?:^|\.)(?:letterboxd|mubi)\./, "film"], [/(?:^|\.)(?:steampowered|gog)\./, "game"], [/^podcasts\.apple\.com$/, "podcast"]];

/** The title out of the words of a page: "Dune: Part Two (2024) - IMDb" is “Dune: Part Two”, from 2024. */
export function titleOfPage(page: string, host: string): { name: string; kind?: Kind; year?: number; by?: string } {
  const kind = KIND_AT.find(([at]) => at.test(host))?.[1] ?? KIND_IN.find(([words]) => words.test(page))?.[1];
  let s = page.replace(/^\(\d+\) /, "").replace(/^[^\p{L}\p{N}]*(?=\p{L}|\p{N})/u, "");
  // From the end, for the name of the site stands last.
  for (let m = /^(.+?)\s*(?:[|·•]|\s[–—-]\s)\s*([^|·•]+)$/.exec(s); m?.[1] && m[2]; m = /^(.+?)\s*(?:[|·•]|\s[–—-]\s)\s*([^|·•]+)$/.exec(s)) {
    const last = /^(.*)(?:[|·•]|\s[–—-]\s)\s*([^|·•]+?)$/.exec(s), tail = last?.[2]?.trim() ?? "";
    if (!last?.[1] || !SITE.test(tail)) break;
    s = last[1].replace(/[\s|·•–—-]+$/u, "").trim();
  }
  s = s.replace(/^watch (?=\p{Lu})/iu, "").replace(/\s+(?:on Steam|streaming(?: online)?|online)$/i, "");
  const years = /\s*\((?:[^()]*?\b)?((?:1[89]|20)\d\d)[^()]*\)\s*$/.exec(s), year = years ? Number(years[1]) : undefined;
  if (years) s = s.slice(0, years.index);
  s = s.replace(/\s*\((?:tv (?:mini[- ])?series|tv show|film|movie|novel|video game|podcast)[^()]*\)\s*$/i, "").trim();
  const by = kind === "book" || !kind ? /^(.+?) by (\p{Lu}[^\s,|]*(?: \p{Lu}[^\s,|]*){1,3})$/u.exec(s) : null;
  return { name: (by?.[1] ?? s).trim(), ...(kind ?? (by ? "book" : undefined) ? { kind: kind ?? "book" } : {}), ...(year ? { year } : {}), ...(by?.[2] ? { by: by[2] } : {}) };
}

/** The text for the form, or null when this is no hand-off. */
export function sentText(params: unknown, thisYear: number): string | null {
  const { intent, data } = (params ?? {}) as { intent?: unknown; data?: { url?: unknown; text?: unknown; title?: unknown } | null };
  if (intent === "share.url" && typeof data?.url === "string") {
    let url: URL;
    try { url = new URL(data.url.slice(0, 2000)); } catch { return null; }
    if (!/^https?:$/.test(url.protocol)) return null;
    // Many sites have the title in their address, and that is surer than the words on top of a page.
    const said = titleInLink(url.href, thisYear), page = one(data.title, LINE_MAX);
    if (said?.kind || !page) return url.href;
    const t = titleOfPage(page, url.hostname.toLowerCase());
    // In quotes, so that nothing of a title is taken for the kind or the place.
    return t.name ? `“${t.name.replace(/[“”"]/g, "")}”${t.by ? `, by ${t.by}` : ""}${t.kind ? `, ${t.kind}` : ""}${t.year && t.year <= thisYear + 5 ? `, ${t.year}` : ""} ${url.href}` : url.href;
  }
  if (intent !== "share.text" || typeof data?.text !== "string") return null;
  const lines = data.text.slice(0, TEXT_MAX).split(/\r\n?|\n/).map((l) => one(l, LINE_MAX)).filter(Boolean).slice(0, LINES_MAX);
  return lines.length ? lines.join("\n") : null;
}
