// What a link says of the title it goes to: many sites write it in the address. Nothing is looked up, so a link that holds only a
// number says nothing. Pure.
import type { Kind } from "./title";

export interface Linked { name: string; kind?: Kind; year?: number }

const SLUG = "([^/?#]+)";
/** The sites that write the title in the address, by host and path. The last group is the title. */
const SITES: readonly [host: RegExp, path: RegExp, kind?: Kind | ((part: string) => Kind)][] = [
  // Also what one person wrote about it, which is what is passed on most.
  [/^letterboxd\.com$/, new RegExp(`^/(?:[^/]+/)?film/${SLUG}`), "film"],
  [/^goodreads\.com$/, /\/book\/show\/\d+[-.]([^/?#]+)/, "book"],
  [/^openlibrary\.org$/, new RegExp(`^/(?:works|books)/OL\\w+/${SLUG}`), "book"],
  [/^rottentomatoes\.com$/, new RegExp(`^/(m|tv)/(?:\\d{6,}[-_])?${SLUG}`), (p) => (p === "m" ? "film" : "series")],
  [/^trakt\.tv$/, new RegExp(`^/(movies|shows)/${SLUG}`), (p) => (p === "movies" ? "film" : "series")],
  [/^themoviedb\.org$/, /^\/(movie|tv)\/\d+-([^/?#]+)/, (p) => (p === "movie" ? "film" : "series")],
  [/^justwatch\.com$/, new RegExp(`^/[a-z]{2}/(movie|tv-show)/${SLUG}`), (p) => (p === "movie" ? "film" : "series")],
  [/^store\.steampowered\.com$/, new RegExp(`^/app/\\d+/${SLUG}`), "game"],
  [/^[a-z-]+(?:\.m)?\.wikipedia\.org$/, /^\/wiki\/([^?#]+)/],
];
/** Small inside a title, as in "Lord of the Rings". */
const SMALL = /^(?:a|an|and|at|by|for|from|in|of|on|or|the|to|with)$/;
/** Years that are part of the title. */
const OWN_YEAR = /^(?:wonder woman 1984|death race 2000|class of 1984)$/;

const plain = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };
const titled = (s: string): string => (s !== s.toLowerCase() ? s : s.split(" ").map((w, i) => (i && SMALL.test(w) ? w : `${w.charAt(0).toUpperCase()}${w.slice(1)}`)).join(" "));

/** `thisYear`: a later number at the end is part of the title, as in Blade Runner 2049. */
export function titleInLink(link: string, thisYear: number): Linked | null {
  let url: URL;
  try { url = new URL(link); } catch { return null; }
  const host = url.hostname.toLowerCase().replace(/^(?:www|m)\./, "");
  for (const [site, path, of] of SITES) {
    const m = site.test(host) ? path.exec(url.pathname) : null, last = m?.[m.length - 1];
    if (!m || !last) continue;
    const kind = typeof of === "function" ? of(m[1] ?? "") : of;
    // Wikipedia writes the title itself, and what it is behind it: "Dune_(novel)", "Dune_(2021_film)".
    const name = plain(last).replace(kind ? /[-_+]+/g : /_+/g, " ").replace(/\((\d{4}) ([^()]+)\)$/, "($2, $1)").trim();
    if (!/\p{L}|\d/u.test(name) || name.length > 200 || (!kind && /^[^ ]+:/.test(name))) return null;
    const end = kind && !OWN_YEAR.test(name.toLowerCase()) ? /^(.+) ((?:1[89]|20)\d\d)$/.exec(name) : null, year = Number(end?.[2]);
    return { name: titled(end?.[1] && year <= thisYear + 5 ? end[1] : name), ...(kind ? { kind } : {}), ...(end && year <= thisYear + 5 ? { year } : {}) };
  }
  return null;
}
