// A source written the way a paper names it (docs/design/sources.md, "Citations"): APA (7), MLA (9), Chicago (author and date)
// or BibTeX, from a place (`SourceRef`) and whatever is known of the work. The Reader finds the details in a PDF and the person
// corrects them; Notes writes the reference list of a note.
//
//   formatCitation({ title: "Attention is all you need", authors: ["Vaswani, Ashish"], year: "2017" }, "apa");
//
// What is not known is never made up: with no author the title comes first, with no year APA and Chicago say "n.d." and MLA
// leaves it out as it asks for, and a name that may be an organisation's is not cut into a family name and initials. Titles are kept
// as they were written: which words of one are names, and so keep their capital, cannot be told from here.
// Pure, so a worker, a view and the tests share one copy; `parseCiteDetails` is the boundary.
import { sourceUrl, type SourceRef } from "./source";

export const CITE_STYLES = ["apa", "mla", "chicago", "bibtex"] as const;
export type CiteStyle = (typeof CITE_STYLES)[number];
/** The styles as people know them. */
export const CITE_STYLE_NAMES: Record<CiteStyle, string> = { apa: "APA", mla: "MLA", chicago: "Chicago", bibtex: "BibTeX" };
export const isCiteStyle = (v: unknown): v is CiteStyle => CITE_STYLES.includes(v as CiteStyle);

export const CITE_LIMITS = { title: 300, authors: 100, author: 120, publisher: 200, doi: 200, page: 100_000 } as const;

/** What is known of a work. Every part may be missing. */
export interface CiteDetails {
  title?: string;
  /** One name each, "Vaswani, Ashish" or "Ashish Vaswani", or an organisation. */
  authors?: string[];
  /** "2017", or "2017a" where the person tells two apart. */
  year?: string;
  /** The journal, the publisher or the site. */
  publisher?: string;
  /** "10.1000/182", without an address before it. */
  doi?: string;
  /** "1706.03762" or "hep-th/9901001", without a version. */
  arxiv?: string;
  url?: string;
  /** The page the words are on, for one passage. A reference to the whole work leaves it out. */
  page?: number;
  /** The last page, for words that run over more than one. */
  pageTo?: number;
  /** When a web page was looked at (ms). */
  seen?: number;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is being looked for
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;
const clean = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max * 8).replace(HIDDEN, " ").replace(/\s+/g, " ").trim().slice(0, max).trim() : "");

const DOI = /^10\.\d{4,9}\/[^\s"<>{}|\\^`]+$/;
const ARXIV = /^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})$/;
const YEAR = /^\d{3,4}[a-z]?$/;

const pageOf = (v: unknown): number | undefined => (Number.isSafeInteger(v) && (v as number) >= 1 && (v as number) <= CITE_LIMITS.page ? (v as number) : undefined);
const pagesOf = (d: CiteDetails): string => (!d.page ? "" : d.pageTo ? `pp. ${d.page}–${d.pageTo}` : `p. ${d.page}`);

/** A DOI from what a person types or a PDF holds ("doi:10.1000/182", "https://doi.org/10.1000/182"), or null. */
export function doiOf(raw: unknown): string | null {
  let s = clean(raw, CITE_LIMITS.doi).replace(/^https?:\/\/(?:dx\.|www\.)?doi\.org\//i, "").replace(/^doi:?\s*/i, "");
  if (/%[0-9a-f]{2}/i.test(s)) try { s = decodeURIComponent(s); } catch { /* it is read as it stands */ }
  s = s.replace(/[.,;:'"”’]+$/, "");
  // A bracket it never opened belongs to the sentence around it.
  while (/[)\]]$/.test(s) && s.split(s.endsWith(")") ? "(" : "[").length < s.split(s.slice(-1)).length) s = s.slice(0, -1).replace(/[.,;:]+$/, "");
  return DOI.test(s) ? s : null;
}
/** An arXiv id ("arXiv:1706.03762v5", "https://arxiv.org/abs/1706.03762"), without its version, or null. */
export function arxivOf(raw: unknown): string | null {
  const s = clean(raw, 200).replace(/^https?:\/\/(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf|html)\//i, "").replace(/^arxiv:\s*/i, "").replace(/\.pdf$/i, "").replace(/v\d+$/, "");
  return ARXIV.test(s) ? s : null;
}
/** The year in an arXiv id: when it was first put there. */
export function arxivYear(id: string): string {
  const yy = Number((id.includes("/") ? id.slice(id.indexOf("/") + 1) : id).slice(0, 2));
  return String(yy >= 91 ? 1900 + yy : 2000 + yy);
}

/** Details as they were stored, typed or sent, each part checked on its own: what does not read is left out. */
export function parseCiteDetails(raw: unknown): CiteDetails {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>, out: CiteDetails = {};
  const title = clean(r.title, CITE_LIMITS.title), publisher = clean(r.publisher, CITE_LIMITS.publisher), year = clean(typeof r.year === "number" ? String(r.year) : r.year, 5);
  const authors = (Array.isArray(r.authors) ? r.authors.slice(0, CITE_LIMITS.authors) : []).map((a) => clean(a, CITE_LIMITS.author)).filter((a) => /[\p{L}\p{N}]/u.test(a));
  const doi = doiOf(r.doi), arxiv = arxivOf(r.arxiv), url = sourceUrl(r.url);
  if (title) out.title = title;
  if (authors.length) out.authors = [...new Set(authors)];
  if (YEAR.test(year)) out.year = year;
  if (publisher) out.publisher = publisher;
  if (doi) out.doi = doi;
  if (arxiv) out.arxiv = arxiv;
  if (url) out.url = url;
  const page = pageOf(r.page), last = pageOf(r.pageTo);
  if (page) out.page = page;
  if (page && last && last > page) out.pageTo = last;
  if (typeof r.seen === "number" && Number.isFinite(r.seen) && r.seen > 0 && r.seen < 8.64e15) out.seen = r.seen;
  return out;
}

const siteOf = (url: string): string => url.replace(/^https?:\/\/(www\.)?/i, "").split(/[/?#]/)[0] ?? "";

/** The DOI or arXiv id an address names, for the addresses that hold one by rule. */
export function idsOfUrl(url: string): Pick<CiteDetails, "doi" | "arxiv"> {
  const site = siteOf(url), arxiv = /(?:^|\.)arxiv\.org$/.test(site) ? arxivOf(url.replace(/[?#].*$/, "")) : null;
  if (arxiv) return { arxiv };
  const path = url.replace(/^https?:\/\/[^/]+/i, "").replace(/[?#].*$/, "");
  const doi = /^(?:dx\.)?doi\.org$/.test(site) ? doiOf(path.slice(1)) : doiOf(/\/doi\/(?:(?:abs|full|pdf|epdf|pdfdirect|book)\/)?(10\..+)$/i.exec(path)?.[1] ?? "");
  return doi ? { doi } : {};
}

/** What a source says of its own work: a page's title, site and address, or a PDF's title. Never its place on this computer, never an author. */
export function detailsFromSource(s: SourceRef): CiteDetails {
  if (s.kind === "page") {
    const site = siteOf(s.url), ids = idsOfUrl(s.url);
    const title = (s.title ?? "").replace(/^\[[\w./-]+\]\s+/, ids.arxiv ? "" : "$&");
    return parseCiteDetails({ title: title || site, ...(ids.arxiv || !title ? {} : { publisher: site }), url: s.url, ...ids });
  }
  if (s.kind === "document") return parseCiteDetails({ title: s.title || (s.path.split(/[\\/]/).pop() ?? "").replace(/\.pdf$/i, "") });
  return parseCiteDetails({ title: s.title });
}

/** What a citation of this work has to go without. */
export function missingDetails(d: CiteDetails): ("author" | "year")[] {
  return [...(d.authors?.length ? [] : ["author" as const]), ...(yearOf(d) ? [] : ["year" as const])];
}

const yearOf = (d: CiteDetails): string => d.year ?? (d.arxiv ? arxivYear(d.arxiv) : "");
const publisherOf = (d: CiteDetails): string => {
  const p = d.publisher ?? (d.arxiv ? "arXiv" : "");
  // An organisation that publishes its own work is named once.
  return d.authors?.length === 1 && d.authors[0]?.toLowerCase() === p.toLowerCase() ? "" : p;
};
const linkOf = (d: CiteDetails): string => (d.doi ? `https://doi.org/${d.doi}` : d.arxiv ? `https://arxiv.org/abs/${d.arxiv}` : d.url ?? "");

/** The same work, whichever way it was reached (its DOI, its arXiv id, its address), or "" when only a title is known. */
export function citeKey(d: CiteDetails): string {
  const arxiv = d.arxiv ?? /^10\.48550\/arxiv\.(.+)$/i.exec(d.doi ?? "")?.[1];
  return arxiv ? `arxiv:${arxiv.toLowerCase()}` : d.doi ? `doi:${d.doi.toLowerCase()}` : d.url ? `url:${d.url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "")}` : "";
}

// ---------------------------------------------------------------- names

interface Name { family: string; given: string; suffix: string }
const ORG = /\b(?:universit\w*|institut\w*|organi[sz]ations?|ministry|department|committee|commission|council|association|agency|foundation|society|corporation|corp|company|inc|ltd|llc|gmbh|group|team|cent(?:er|re)|laborator(?:y|ies)|consortium|project|government|international|federal|college|hospital|museum|network|collaboration|administration|authority|editors|contributors|world|nations|of|for|and)\b|[&\d]|^the\s/i;
const TITLES = /,?\s+(?:ph\.?\s?d|m\.?d|m\.?sc|b\.?sc|m\.?a)\.?$/i;
const SUFFIX = /^(?:jr|sr|ii|iii|iv)\.?$/i;
const PARTICLE = /^(?:van|von|der|den|de|del|della|di|da|dos|du|la|le|ter|ten|bin|ibn|al|el)$/;

/** A person's name in its parts, or null for a name that is to be written as it stands: an organisation's, one word, or a script that puts no space in a name. */
function nameParts(raw: string): Name | null {
  const n = raw.replace(TITLES, "").trim(), comma = n.indexOf(",");
  if (comma > 0) {
    const [family = "", given = "", suffix = ""] = n.split(",").map((s) => s.trim());
    if (!given || /^(?:inc|ltd|llc|gmbh|corp)\b/i.test(given) || /[&\d]/.test(n)) return null;
    return SUFFIX.test(given) ? { family, given: suffix, suffix: given } : { family, given, suffix };
  }
  const words = n.split(/\s+/);
  if (words.length < 2 || words.length > 6 || ORG.test(n)) return null;
  const suffix = words.length > 2 && SUFFIX.test(words[words.length - 1] ?? "") ? (words.pop() ?? "") : "";
  let at = words.length - 1;
  while (at > 1 && PARTICLE.test(words[at - 1] ?? "")) at--;
  return { family: words.slice(at).join(" "), given: words.slice(0, at).join(" "), suffix };
}

/** "Jean-Luc A." becomes "J.-L. A.". */
const initials = (given: string): string => given.replace(/\.(?=\p{L})/gu, ". ").split(/\s+/).filter(Boolean)
  .map((w) => w.split("-").map((p) => [...p].find((c) => /\p{L}/u.test(c)) ?? "").filter(Boolean).map((c) => `${c.toUpperCase()}.`).join("-")).filter(Boolean).join(" ");

/** "Lee, A." (APA), "Lee, Ann" (first) or "Ann Lee" (the others, in MLA and Chicago). */
function written(raw: string, how: "initials" | "last-first" | "first-last"): string {
  const n = nameParts(raw);
  if (!n) return raw;
  const tail = n.suffix ? (how === "first-last" ? ` ${n.suffix}` : `, ${n.suffix}`) : "";
  return how === "first-last" ? `${n.given} ${n.family}${tail}` : `${n.family}, ${how === "initials" ? initials(n.given) || n.given : n.given}${tail}`;
}

const andList = (names: string[], and: string): string =>
  names.length < 2 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")}, ${and} ${names[names.length - 1]}`;

function authorsOf(d: CiteDetails, style: Exclude<CiteStyle, "bibtex">): string {
  const all = d.authors ?? [];
  if (style === "apa") {
    const names = all.map((a) => written(a, "initials"));
    return names.length > 20 ? `${names.slice(0, 19).join(", ")}, . . . ${names[names.length - 1]}` : andList(names, "&");
  }
  const names = all.map((a, i) => written(a, i ? "first-last" : "last-first"));
  if (style === "mla") return names.length > 2 ? `${names[0]}, et al.` : andList(names, "and");
  return names.length > 10 ? `${names.slice(0, 7).join(", ")}, et al.` : andList(names, "and");
}

// ---------------------------------------------------------------- the styles

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MLA_MONTHS = ["Jan.", "Feb.", "Mar.", "Apr.", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec."];

/** Words, and words in italics. */
type Run = string | { i: string };
const stop = (s: string): string => (/[.?!…][”"')]*$/.test(s) ? s : `${s}.`);
const UNTITLED = "[Untitled]";

function runs(d: CiteDetails, style: Exclude<CiteStyle, "bibtex">): Run[] {
  const who = authorsOf(d, style), year = yearOf(d), pub = publisherOf(d), link = linkOf(d), page = pagesOf(d);
  const seen = d.seen === undefined || d.doi || d.arxiv || !link ? null : new Date(d.seen), day = seen?.getDate(), y = seen?.getFullYear();
  const title = d.title ?? "", out: Run[] = [];
  const say = (...r: Run[]) => { if (out.length) out.push(" "); out.push(...r); };
  /** A title in italics with its full stop, which one that ends in "?" does without. */
  const italic = (after = ""): Run[] => (title ? [{ i: title }, after || (stop(title) === title ? "" : ".")] : [`${UNTITLED}${after || "."}`]);
  const quoted = title ? `“${stop(title.replace(/[“”]/g, "'"))}”` : `${UNTITLED}.`;
  if (style === "apa") {
    const name = italic(page ? ` (${page}).` : ""), when = `(${year || "n.d."}).`;
    if (who) { say(stop(who), " ", when); say(...name); } else { say(...name); say(when); }
    if (pub) say(stop(pub));
    if (link) say(seen ? `Retrieved ${MONTHS[seen.getMonth()]} ${day}, ${y}, from ${link}` : link);
    return out;
  }
  if (style === "mla") {
    if (who) say(stop(who));
    if (pub) say(quoted); else say(...italic());
    const rest: Run[] = [];
    for (const part of [pub && { i: pub }, year, page, link] as (Run | "")[]) if (part) rest.push(...(rest.length ? [", "] : []), part);
    if (rest.length) say(...rest, ".");
    if (seen) say(`Accessed ${day} ${MLA_MONTHS[seen.getMonth()]} ${y}.`);
    return out;
  }
  const when = stop(year || "n.d.");
  if (who) { say(stop(who)); say(when); say(quoted); } else { say(quoted); say(when); }
  if (pub || page) say(stop([pub, page].filter(Boolean).join(", ")));
  if (seen) say(`Accessed ${MONTHS[seen.getMonth()]} ${day}, ${y}.`);
  if (link) say(`${link}.`);
  return out;
}

const TEX: Record<string, string> = { "\\": "\\textbackslash{}", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}" };
const tex = (s: string): string => s.replace(/[\\~^]|[&%$#_{}]/g, (c) => TEX[c] ?? `\\${c}`);
const ascii = (s: string): string => s.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");
const SMALL = /^(?:a|an|the|on|of|in|to|and|for|with|from|is|are|how|what|why)$/i;

/** "vaswani2017attention": what the entry is called in a paper. */
function bibKey(d: CiteDetails): string {
  const first = d.authors?.[0], who = first ? ascii(nameParts(first)?.family ?? first).slice(0, 24) : "";
  const word = (d.title ?? "").split(/\s+/).filter((w) => !SMALL.test(w)).map(ascii).find(Boolean)?.slice(0, 24) ?? "";
  const key = `${who}${yearOf(d)}${word}`;
  return /^[a-z]/.test(key) ? key : `source${key}`;
}

function bibtex(d: CiteDetails, key: string): string {
  const pub = publisherOf(d), seen = d.seen === undefined || d.doi || d.arxiv || !d.url ? null : new Date(d.seen);
  const names = (d.authors ?? []).map((a) => { const n = nameParts(a); return n ? tex([n.family, n.suffix, n.given].filter(Boolean).join(", ")) : `{${tex(a)}}`; });
  const fields: [string, string][] = [
    ["title", d.title ? `{${tex(d.title)}}` : ""], ["author", names.join(" and ")], ["year", yearOf(d)],
    ["howpublished", tex(pub)], ["doi", d.doi ?? ""], ["eprint", d.arxiv ?? ""], ["archiveprefix", d.arxiv ? "arXiv" : ""],
    ["url", linkOf(d).replace(/[{}]/g, encodeURIComponent)], ["note", pagesOf(d).replace("–", "--")], ["urldate", seen ? seen.toISOString().slice(0, 10) : ""],
  ];
  // The kind of work is not known, and "misc" says so.
  return `@misc{${key},\n${fields.filter(([, v]) => v).map(([k, v]) => `  ${k} = {${v}}`).join(",\n")}\n}`;
}

/** Who and when, as a text names a work in passing: "Vaswani et al., 2017", "Ng and Lee", "2017", or "" when neither is known. */
export function authorsAndYear(d: CiteDetails): string {
  const names = (d.authors ?? []).map((a) => nameParts(a)?.family ?? a), [first = "", second = ""] = names;
  return [names.length > 2 ? `${first} et al.` : second ? `${first} and ${second}` : first, yearOf(d)].filter(Boolean).join(", ");
}

export interface CiteOptions {
  /** "markdown" sets titles in italics; "text", the default, is for pasting anywhere. BibTeX is the same in both. */
  as?: "text" | "markdown";
}

function draw(list: readonly Run[], as: "text" | "markdown"): string {
  // A star inside a title would end its italics, and brackets would make a link of it.
  const plain = (s: string) => (as === "markdown" ? s.replace(/\[/g, "(").replace(/\]/g, ")") : s);
  return list.map((r) => (typeof r === "string" ? plain(r) : as === "markdown" && !/[*_]/.test(r.i) ? `*${plain(r.i)}*` : plain(r.i))).join("");
}

/** One work in one style. */
export function formatCitation(d: CiteDetails, style: CiteStyle, { as = "text" }: CiteOptions = {}): string {
  return style === "bibtex" ? bibtex(d, bibKey(d)) : draw(runs(d, style), as);
}

const sortText = (d: CiteDetails): string => `${(d.authors ?? []).map((a) => written(a, "last-first")).join(" ") || (d.title ?? "").replace(/^(?:the|an?)\s+/i, "")}\n${yearOf(d)}\n${d.title ?? ""}`;

/** A reference list: one entry for each work, by author and then year, a work with no author by its title. */
export function formatReferences(list: readonly CiteDetails[], style: CiteStyle, opts: CiteOptions = {}): string[] {
  const sorted = list.map((d) => ({ d, by: sortText(d) })).sort((a, b) => a.by.localeCompare(b.by, "en", { sensitivity: "base" })).map((x) => x.d);
  if (style !== "bibtex") return sorted.map((d) => formatCitation(d, style, opts));
  const used = new Set<string>();
  return sorted.map((d) => {
    const base = bibKey(d);
    let key = base;
    for (let n = 2; used.has(key); n++) key = `${base}${n}`;
    used.add(key);
    return bibtex(d, key);
  });
}

const TITLE_WORDS = 6;
/** The first words of a title, enough to find it in a list. */
const shortTitle = (title: string): string => { const w = title.split(/\s+/).filter(Boolean); return w.length > TITLE_WORDS ? `${w.slice(0, TITLE_WORDS).join(" ").replace(/[,;:.]+$/, "")}…` : w.join(" "); };

/**
 * What stands in brackets after a quote, without the brackets: "Lee & Kim, 2020, p. 3". It leads to the entry `formatReferences`
 * writes, so a work with no author is named by its title. `title`: name it too, for two works that would read the same.
 * BibTeX has no such form; it reads as APA here.
 */
export function formatInText(d: CiteDetails, style: CiteStyle, { title = false }: { title?: boolean } = {}): string {
  const names = (d.authors ?? []).map((a) => nameParts(a)?.family ?? a), named = `“${shortTitle(d.title ?? UNTITLED)}”`, year = yearOf(d), many = style === "chicago" ? 3 : 2;
  const who = !names.length ? named : names.length > many ? `${names[0]} et al.` : names.length === 2 ? `${names[0]} ${style === "mla" || style === "chicago" ? "and" : "&"} ${names[1]}` : andList(names, "and");
  const more = title && names.length ? named : "", page = d.page ? `${d.page}${d.pageTo ? `–${d.pageTo}` : ""}` : "";
  if (style === "mla") return [[who, more].filter(Boolean).join(", "), page].filter(Boolean).join(" ");
  const when = year || (names.length ? "n.d." : "");
  if (style === "chicago") return [[who, when].filter(Boolean).join(" "), more, page].filter(Boolean).join(", ");
  return [who, when, more, pagesOf(d)].filter(Boolean).join(", ");
}
