// What a PDF says about itself that a reference needs: its metadata (the info dictionary and the XMP many journals write), and the
// DOI, arXiv stamp and year printed on its first pages. Nothing is looked up. What it does not say stays unknown: an author is
// taken from the metadata alone, never from the file's name or from a line that looks like names, and the day the file was
// made is a year of publication only when that year is printed on the paper too. Pure; every value is untrusted text.
import { arxivOf, arxivYear, doiOf, idsOfUrl, parseCiteDetails, type CiteDetails } from "@mini/sdk/cite";

export interface PdfFacts {
  /** What the Reader calls the document: its own title, else its first heading, else its file name. */
  title: string;
  /** The info dictionary, and one XMP value by name ("prism:doi"). */
  info: Record<string, unknown>;
  xmp?: (name: string) => unknown;
  /** The text of the first pages as it is drawn, line by line. */
  pages: readonly string[];
  /** The web page the PDF came from. */
  web?: string;
  /** This year, so that a later one is not believed. */
  now: number;
}
/** `madeIn`: the year the file was made, which may not be the year of the work; for the person to judge. */
export interface Found { details: CiteDetails; madeIn?: string }

/** Pages a DOI or a year is looked for on: the first with real text, after at most two covers. */
export const FRONT_PAGES = 3;
const COVER = 400;

const text = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const NOBODY = /^(?:administrator|admin|user|owner|unknown|anonymous|authors?|root|guest|default|none|n\/?a|microsoft.*|office.*|adobe.*|acrobat.*|latex.*|scanner.*|canon.*|hp|dell|lenovo|windows.*|preview|canva|wps.*)(?: user)?$/i;

/** The names in a metadata author field, or none when it only says which computer wrote the file. */
export function splitAuthors(raw: unknown): string[] {
  const parts = (Array.isArray(raw) ? raw : [raw]).map(text).filter(Boolean);
  const names = parts.flatMap((p) => {
    const s = p.replace(/\S+@\S+/g, " ").replace(/,?\s+et al\.?$/i, "").trim();
    if (s.includes(";")) return s.split(";");
    const anded = s.split(/\s+(?:and|&)\s+|,\s*(?:and|&)\s+/i), commas = (anded[0] ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    // "Ann Lee, Bob Ray and Cy Dow" is three people. "Lee, Ann" is one, and "Department of Energy and Climate" is one body.
    if (anded.length > 1 && !anded.every((x) => /\S\s+\S|,/.test(x))) return [s];
    if (commas.length > 1 && commas.every((x) => /\S\s+\S/.test(x))) return [...commas, ...anded.slice(1).flatMap((x) => (x.split(",").every((y) => /\S\s+\S/.test(y.trim())) ? x.split(",") : [x]))];
    return anded;
  });
  return names.map((n) => n.trim().replace(/^[,;]+|[,;]+$/g, "").trim()).filter((n) => /\p{L}{2}|\p{Script=Han}/u.test(n) && !NOBODY.test(n) && !/[\\/]|\.(?:docx?|pdf|tex)$/i.test(n));
}

/** The one DOI a page is about: the only one on it, or the one it repeats. With several, none is guessed. */
function doiOn(page: string): string | null {
  const seen = new Map<string, number>();
  for (const [raw] of page.matchAll(/\b10\.\d{4,9}\/[^\s"<>{}|\\^`]+/g)) {
    const doi = doiOf(raw);
    if (doi) seen.set(doi.toLowerCase(), (seen.get(doi.toLowerCase()) ?? 0) + 1);
  }
  const ranked = [...seen].sort((a, b) => b[1] - a[1]), [first, second] = ranked;
  if (!first || (second && second[1] === first[1])) return null;
  return doiOf(new RegExp(first[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").exec(page)?.[0]);
}

/** The stamp arXiv prints down the first page, "arXiv:1706.03762v5 [cs.CL] 6 Dec 2017", or an id that is no preprint it cites. */
function arxivOn(page: string): string | null {
  const id = "((?:\\d{4}\\.\\d{4,5}|[a-z-]+(?:\\.[A-Z]{2})?/\\d{7}))(?:v\\d+)?";
  const stamp = new RegExp(`arXiv:\\s*${id}\\s*\\[[a-zA-Z.-]+\\]`).exec(page);
  if (stamp) return arxivOf(stamp[1]);
  const all = new Set([...page.matchAll(new RegExp(`(preprint\\s*,?\\s*)?arXiv:\\s*${id}`, "gi"))].flatMap((m) => (m[1] ? [] : [m[2] ?? ""])));
  return all.size === 1 ? arxivOf([...all][0]) : null;
}

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const Y = "((?:19|20)\\d{2})";

/** The year the page prints for itself: with ©, with "published", as a date on a line of its own, or the year the file was made when the page has it too. */
function yearOn(page: string, made: string | undefined, now: number): string | undefined {
  const good = (y: string | undefined) => (y && Number(y) <= now + 1 ? y : undefined);
  const owned = new RegExp(`(?:©|\\(c\\)|copyright)[^\\n]{0,60}?\\b(?:(?:19|20)\\d{2}\\s*[-–]\\s*)?${Y}\\b`, "i").exec(page)?.[1];
  const published = new RegExp(`\\b(?:published|publication date|date of issue)\\b[^\\n]{0,40}?\\b${Y}\\b`, "i").exec(page)?.[1];
  const alone = new Set(page.split("\n").flatMap((l) => new RegExp(`^(?:\\d{1,2}(?:st|nd|rd|th)?\\s+)?${MONTH}\\s+(?:\\d{1,2}(?:st|nd|rd|th)?,?\\s+)?${Y}$`, "i").exec(l.trim())?.[1] ?? []));
  return good(published) ?? good(owned) ?? (alone.size === 1 ? good([...alone][0]) : undefined) ?? (made && new RegExp(`\\b${made}\\b`).test(page) ? made : undefined);
}

const yearIn = (v: unknown): string | undefined => new RegExp(`^(?:D:)?${Y}`).exec(text(v))?.[1];

/** Everything the PDF says of itself for a reference. */
export function findDetails(f: PdfFacts): Found {
  const xmp = (name: string): unknown => { try { return f.xmp?.(name); } catch { return undefined; } };
  const front = f.pages.slice(0, FRONT_PAGES), at = Math.max(0, front.findIndex((p) => p.trim().length >= COVER));
  // A cover holds little, so what is on it and on the first page of the text both count.
  const pages = front.slice(0, at + 1);
  const subject = text(f.info.Subject), custom = f.info.Custom && typeof f.info.Custom === "object" ? (f.info.Custom as Record<string, unknown>) : {};
  const web = f.web ? idsOfUrl(f.web) : {};
  const arxiv = web.arxiv ?? (pages.map(arxivOn).find(Boolean) || undefined);
  const doi = [xmp("prism:doi"), xmp("pdfx:doi"), xmp("crossmark:doi"), custom.doi, custom.DOI, custom["WPS-ARTICLEDOI"], xmp("dc:identifier"), /\bdoi\b/i.test(subject) ? /10\.\d{4,9}\/\S+/.exec(subject)?.[0] : undefined]
    .map(doiOf).find(Boolean) ?? web.doi ?? (pages.map(doiOn).find(Boolean) || undefined);
  const listed = splitAuthors(xmp("dc:creator")), named = splitAuthors(f.info.Author);
  const made = yearIn(f.info.CreationDate) ?? yearIn(xmp("xmp:createdate"));
  const dated = yearIn(xmp("prism:coverdate")) ?? yearIn(xmp("prism:publicationdate"));
  const year = dated ?? (arxiv && !doi ? arxivYear(arxiv) : undefined) ?? pages.map((p) => yearOn(p, made, f.now)).find(Boolean) ?? (arxiv ? arxivYear(arxiv) : undefined);
  const publisher = text(xmp("prism:publicationname")) || text(xmp("dc:publisher"));
  const details = parseCiteDetails({
    title: f.title, authors: listed.length > named.length ? listed : named, year, publisher, doi, arxiv, url: f.web,
  });
  return { details, ...(made && made !== details.year ? { madeIn: made } : {}) };
}
