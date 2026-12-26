// What one entry of a reference list says: its authors, title, year and links. Reference lists follow many styles and many
// slips, so each part is taken only where the entry marks it off for sure (a title in quotes, or after the year in brackets, or
// after a run of names that reads as nothing but names). What cannot be told apart is left out and the entry is shown as it is
// printed: a wrong title is worse than none. Pure; every value is untrusted text.
import { arxivOf, doiOf, idsOfUrl, parseCiteDetails, type CiteDetails } from "@mini/sdk/cite";
import { sourceUrl } from "@mini/sdk";

export interface RefParts extends CiteDetails {
  /** The names as printed, when they stand apart but do not read as people ("World Health Organization"). */
  by?: string;
}

const NAME = "\\p{Lu}[\\p{L}'’‐-]*\\p{L}", PART = "(?:van|von|der|den|de|del|della|di|da|dos|du|la|le|ter|ten|bin|ibn|al|el|af|zu)";
const FAMILY = new RegExp(`^(?:${PART}\\s+)*${NAME}(?:\\s+(?:${PART}\\s+)*${NAME}){0,2}$`, "iu");
const INITIALS = /^(?:\p{Lu}\p{Ll}?\.?[-‐\s]?){1,4}$/u;
const GIVEN = new RegExp(`^${NAME}(?:\\s+(?:\\p{Lu}\\.?|${NAME})){0,2}\\.?$`, "u");
/** "J. L. Ba", "Noam Shazeer", "Aidan N. Gomez", "Łukasz Kaiser". */
const FULL = new RegExp(`^(?:(?:\\p{Lu}\\p{Ll}?\\.[-‐\\s]?)+|(?:${NAME}|\\p{Lu}\\.?)\\s+(?:(?:\\p{Lu}\\.?|${NAME})\\s+){0,2})\\s*(?:${PART}\\s+)*${NAME}(?:\\s+(?:Jr|Sr|II|III|IV)\\.?)?$`, "u");
/** "Ba JL": a family name, then capitals. */
const CAPPED = new RegExp(`^(?:${PART}\\s+)*${NAME}(?:\\s+${NAME})?\\s+\\p{Lu}{1,3}$`, "iu");
/** A body and not a person, whose name is not turned round. */
const BODY = /\b(?:universit\w*|institut\w*|organi[sz]ation|ministry|department|office|bureau|board|committee|commission|council|association|agency|foundation|society|corporation|company|inc|ltd|group|team|cent(?:er|re)|laborator(?:y|ies)|consortium|project|government|authority|bank|union|press|museum|service|collaboration)\b/i;
const SUFFIX = /^(?:Jr|Sr|II|III|IV)\.?$/;
const ALL_CAPS_LAST = /\s\p{Lu}{1,3}$/u;

/** The people named by `raw`, each as "Family, Given" or as written, or null when anything in it does not read as a name. */
export function namesIn(raw: string): string[] | null {
  let s = raw.replace(/\s+/g, " ").trim().replace(/\s*\((?:eds?|editors?|hrsg)\.?\)/gi, "").replace(/,?\s*\b(?:eds?|editors?)\.?$/i, "");
  const more = /(?:,|;|\s)\s*(?:et\s+al\b\.?|and\s+others|…|\.\s?\.\s?\.)\s*$/i;
  s = s.replace(more, "").replace(/[,;:]+$/, "").trim();
  if (!s || s.length > 3000 || BODY.test(s)) return null;
  // Only the last two are joined by a word, so a name after that is no name.
  const ands = [...s.matchAll(/\s*(?:[,;]\s*)?(?:\s(?:and|und|et|y|e)\s|&)\s*/g)], tail = ands.length === 1 ? s.slice(ands[0].index + ands[0][0].length) : "";
  if (ands.length > 1 || (tail && tail.split(",").length > 2)) return null;
  const flat = ands.length ? `${s.slice(0, ands[0].index)}${s.includes(";") ? ";" : ","} ${tail}` : s;
  const out: string[] = [];
  const pair = (family: string, given: string) => { out.push(`${family}, ${given.replace(/\s+/g, " ").trim()}`); };
  if (flat.includes(";")) {
    for (const one of flat.split(";").map((x) => x.trim()).filter(Boolean)) {
      const [family = "", given = "", extra] = one.split(",").map((x) => x.trim());
      if (extra !== undefined && !SUFFIX.test(extra)) return null;
      if (given && FAMILY.test(family) && (INITIALS.test(given) || GIVEN.test(given))) pair(family, given);
      else if (!given && CAPPED.test(family)) out.push(capped(family));
      else if (!given && FULL.test(family)) out.push(family); else return null;
    }
    return out.length ? out : null;
  }
  const parts = flat.split(",").map((x) => x.trim()).filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i], next = parts[i + 1];
    if (out.length && SUFFIX.test(p)) continue;
    if (next !== undefined && FAMILY.test(p) && !(ALL_CAPS_LAST.test(p) && CAPPED.test(p)) && INITIALS.test(next)) { pair(p, next); i++; continue; }
    if (CAPPED.test(p) && ALL_CAPS_LAST.test(p)) { out.push(capped(p)); continue; }
    // "Vaswani, Ashish, Noam Shazeer, and Niki Parmar": the first alone is turned round.
    if (!out.length && next !== undefined && FAMILY.test(p) && !p.includes(" ") && GIVEN.test(next) && (parts.length === 2 || (parts[i + 2] !== undefined && FULL.test(parts[i + 2])))) { pair(p, next); i++; continue; }
    if (FULL.test(p)) { out.push(p); continue; }
    return null;
  }
  return out.length ? out : null;
}
const capped = (p: string): string => p.replace(/\s+(\p{Lu}{1,3})$/u, (_, c: string) => `, ${[...c].map((x) => `${x}.`).join(" ")}`);

/** The family name of one author, for "Vaswani et al.". */
export const familyOf = (author: string): string => (author.includes(",") ? author.slice(0, author.indexOf(",")) : author.replace(/\s+(?:Jr|Sr|II|III|IV)\.?$/, "").replace(new RegExp(`^.*?((?:\\s${PART})*\\s\\S+)$`, "u"), "$1")).trim();

const ABBREV = /(?:^|[\s(])(?:\p{Lu}|vs|St|Dr|Mr|Mrs|no|vol|pp?|eds?|al|cf|e\.g|i\.e|U\.S|U\.K|ca|approx)$/u;
/** Where the sentence that opens `s` ends, and where the next begins. */
function sentence(s: string): { text: string; rest: string } {
  for (const m of s.matchAll(/([.?!][”"’']?)(?=\s+["“‘([]*[\p{Lu}\d]|\s+(?:arXiv|bioRxiv|doi|in:|https?:)|\s*$)/gu)) {
    const head = s.slice(0, m.index);
    if (m[1].startsWith(".") && ABBREV.test(head)) continue;
    return { text: head + (/^[?!]/.test(m[1]) ? m[1] : ""), rest: s.slice(m.index + m[1].length).trim() };
  }
  return { text: s, rest: "" };
}

/** A run of words that can be a title: not a journal cut short, not one with its volume and pages still on it. */
function titleOf(raw: string): string | undefined {
  const t = raw.replace(/\s+/g, " ").trim().replace(/^[“"‘]+|[”"’,;:.]+$/g, "").replace(/\s*\[(?:online|internet|ebook|computer software|preprint)\]$/i, "").trim();
  const letters = t.replace(/[^\p{L}]/gu, "").length;
  if (letters < 6 || t.length > 300 || !/^[\p{L}\d“‘"'(]/u.test(t) || (!/\s/.test(t) && letters < 8 && !/\p{Script=Han}/u.test(t))) return undefined;
  if (/https?:|\bdoi\b|\b10\.\d{4}\/|\b(?:vol|no|pp?|pages)\.?\s*\d|,\s*\d{1,4}\s*(?:\(\d|:|,\s*\d)|,\s+(?:in|In:?)\s+(?:Proc|Adv|\p{Lu}\w+ (?:of|on)\b)/u.test(t)) return undefined;
  // "Smith, J. (2017) Title, Journal of Things": where the title ends cannot be told.
  if (/,\s+(?:Journal|Proceedings|Annals|Transactions|International Journal|Nature|Science|Cell|IEEE|ACM|\p{Lu}\p{L}*\.\s\p{Lu})/u.test(t)) return undefined;
  return t;
}

/** The journal or the book, only where a volume or "In" gives it away. */
function venueOf(rest: string): string | undefined {
  const s = rest.replace(/^[,.\s]+/, "");
  const m = /^In:?\s+(?!press\b)([^.,\d]{6,140}?)(?=[,.]|\s\(|$)/.exec(s) ?? /^(\p{Lu}[^\d(,.:;]{3,90}?),?\s+(?:vol(?:ume|\.)?\s*)?\d{1,4}\s*(?:[(:,;]|$)/u.exec(s);
  return m && !/arxiv|https?:|edition|chapter/i.test(m[1]) ? m[1].trim() : undefined;
}

const PLAUSIBLE = "(?:1[6-9]|20)\\d{2}[a-z]?";
/** The one year an entry gives, or none: page ranges, addresses and numbers of other things are not years. */
function yearOf(text: string, now: number): string | undefined {
  const s = text.replace(/https?:\/\/\S+|\b10\.\d{4,9}\/\S+|arXiv:\S+|abs\/\S+/gi, " ").replace(/\b(?:accessed|retrieved|visited)\b[^.;]*/gi, " ");
  const good = (y: string | undefined): y is string => !!y && Number(y.slice(0, 4)) <= now + 1;
  const round = [...s.matchAll(new RegExp(`\\((?:[^()]{0,24}\\s)?(${PLAUSIBLE})(?:,[^()]{0,24})?\\)`, "g"))].map((m) => m[1]).filter(good);
  if (new Set(round).size === 1) return round[0];
  const all = [...s.matchAll(new RegExp(`(?<![\\d–—:/.(-]|\\d\\s)(${PLAUSIBLE})(?![\\d–—:/-]|\\s?[–—-]\\s?\\d)`, "g"))].map((m) => m[1]).filter(good);
  if (new Set(all).size === 1) return all[0];
  // "…, 30, 2017." at the very end is the year, whatever stands before it.
  const end = new RegExp(`[,\\s(](${PLAUSIBLE})\\)?[.\\s]*$`).exec(s)?.[1];
  return good(end) ? end : undefined;
}

/** Its DOI, arXiv id and address: what it prints, or, before that, what the PDF's own links on it say (`links`), which no line break can cut. */
function linksOf(text: string, links: readonly string[]): Pick<CiteDetails, "doi" | "arxiv" | "url"> {
  const out: Pick<CiteDetails, "doi" | "arxiv" | "url"> = {};
  for (const l of links) { const ids = idsOfUrl(l); out.doi ??= ids.doi; out.arxiv ??= ids.arxiv; }
  const dois = [...new Set([...text.matchAll(/\b10\.\d{4,9}\/[^\s"<>{}|\\^`]+/g)].flatMap((m) => doiOf(m[0]) ?? []))];
  if (dois.length === 1) out.doi ??= dois[0];
  const ids = [...new Set([...text.matchAll(/(?:arXiv(?:\.org\/(?:abs|pdf)\/|\s*preprint\s*(?:arXiv)?)?\s*[:.]?\s*|\babs\/)(\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})/gi)].flatMap((m) => arxivOf(m[1]) ?? []))];
  if (ids.length === 1) out.arxiv ??= ids[0];
  const mine = /^10\.48550\/arxiv\.(.+)$/i.exec(out.doi ?? "")?.[1];
  if (mine) { out.arxiv ??= arxivOf(mine) ?? undefined; delete out.doi; }
  const printed = [...text.matchAll(/\bhttps?:\/\/[^\s<>"“”]+/g)].map((m) => trimmed(m[0]));
  for (const u of [...links, ...printed]) {
    const url = sourceUrl(u), host = /^https?:\/\/([^/?#]+)/.exec(url ?? "")?.[1] ?? "";
    if (!url || !/\.[a-z]{2,}/i.test(host) || /(?:^|\.)doi\.org$/.test(host) || idsOfUrl(url).arxiv) continue;
    out.url = url;
    break;
  }
  return out;
}
function trimmed(u: string): string {
  let s = u.replace(/[.,;:'"”’]+$/, "");
  while (/[)\]]$/.test(s) && !s.includes(s.endsWith(")") ? "(" : "[")) s = s.slice(0, -1).replace(/[.,;:]+$/, "");
  return s;
}

/** What `text` says. `links`: the web addresses the PDF itself put on the entry. `now`: this year. */
export function parseEntry(text: string, links: readonly string[] = [], now = new Date().getFullYear()): RefParts {
  const told = linksOf(text, links), year = yearOf(text, now);
  const done = (who: string, title: string | undefined, rest: string, y = year): RefParts => {
    const authors = namesIn(who.replace(/[\s.,:;(]+$/, (m) => (/\./.test(m) && /\b\p{Lu}$/u.test(who.slice(0, who.length - m.length)) ? "." : "")));
    const by = authors ? "" : who.replace(/[\s,.:;(]+$/, "").trim();
    return { ...parseCiteDetails({ ...told, title, year: y, authors: authors ?? [], ...(title ? { publisher: venueOf(rest) } : {}) }), ...(by && by.length <= 120 && !/\d/.test(by) ? { by } : {}) };
  };
  // A title in quotes says where it starts and ends.
  const q = /[“"]([^“”"]{6,300})[”"]/.exec(text) ?? /(?<=^|[\s,.(])[‘']([^‘]{14,300}?)[’'](?=[\s,.]|$)/.exec(text);
  if (q && titleOf(q[1])) {
    const before = text.slice(0, q.index).replace(new RegExp(`[\\s,.]*\\(?${PLAUSIBLE}\\)?[\\s,.:]*$`), "");
    return done(before, titleOf(q[1]), text.slice(q.index + q[0].length));
  }
  // The year between the authors and the title: "(2017).", "(2017, March 3).", ". 2017.", ", 2017."
  const y = new RegExp(`^(.{2,1200}?)[\\s,.]*(?:\\((${PLAUSIBLE}|n\\.\\s?d\\.|in press|forthcoming)(?:,\\s*[^()]{2,24})?\\)[.,:]?|(?<=[.,]\\s?)(${PLAUSIBLE})[.:])\\s+(?=\\S)`, "iu").exec(text);
  if (y) {
    const s = sentence(text.slice(y[0].length)), who = y[1].trim(), title = titleOf(s.text), y0 = (y[2] ?? y[3]).toLowerCase();
    // A year in brackets after a title and its journal is another style's.
    if (namesIn(who + (/\b\p{Lu}$/u.test(who) ? "." : "")) || (who.length <= 90 && !/[.:?!]\s|["“]/.test(who))) return done(who, title, s.rest, /^\d/.test(y0) ? y0 : year);
  }
  // Names, then a full stop or a colon, then the title.
  for (const m of text.matchAll(/([.:])\s+(?=["“‘(]?[\p{L}\d])/gu)) {
    if (m.index > 1500) break;
    const after = text.slice(m.index + m[0].length), head = text.slice(0, m.index + (m[1] === "." ? 1 : 0));
    if (/^\p{Lu}\.|^\p{Lu}[,;]|^(?:and|&|et al)\b/u.test(after)) continue;
    const bare = head.replace(/\.$/, ""), names = namesIn(/(?:^|[\s.-])\p{Lu}$/u.test(bare) ? `${bare}.` : bare);
    if (!names) continue;
    const s = sentence(after), title = titleOf(s.text);
    // One word before a full stop may be a name or a title by itself.
    if (!title || (!/\s/.test(title) && names.length < 2) || namesIn(title)) break;
    return done(head, title, s.rest);
  }
  return { ...parseCiteDetails({ ...told, year }) };
}

/** "Vaswani et al.", "Lee and Ray", "Lee", or the names as printed. "" when it is not known who. */
export function whoOf(p: Pick<RefParts, "authors" | "by">): string {
  const f = (p.authors ?? []).map(familyOf);
  return f.length > 2 ? `${f[0]} et al.` : f.length ? f.join(" and ") : p.by ?? "";
}
