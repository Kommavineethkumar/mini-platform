// What a person can do next with an entry of a reference list, and only what applies to it: open the paper when it is among their
// PDFs already, get its PDF where the web gives it to everyone (arXiv), open its page, or else search the web for it. Working
// this out asks nothing of the web; each step is taken on a press. Also the list they save to Notes. Pure but for the storage
// passed in.
import { formatCitation, formatReferences, idsOfUrl, type CiteDetails, type CiteStyle } from "@mini/sdk/cite";
import { CITE_PREFIX, citedAs, readCite } from "../cite/kept";
import { loadHeads, type WordsKv } from "../findall/saved";
import { homeOf, loadHome } from "../home/home";
import { NOTES_APP } from "../notesHandoff";
import type { PlacesKv } from "../place";
import { basename, isPdfPath } from "../policy";
import type { Ref } from "./read";

/** A PDF of the workspace, by what is known of its work. */
export interface OwnPdf { path: string; title: string; doi?: string; arxiv?: string }

/** A title as it is compared: letters and figures alone. */
export const plainTitle = (s: string): string => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Whether a title says enough to know a work by: not "Introduction" or "Report". */
export const telling = (plain: string): boolean => plain.replace(/ /g, "").length >= 12 && (plain.includes(" ") || /\p{Script=Han}/u.test(plain));

const MOST = 2000;
/** The PDFs whose details the Reader has kept: from opening them (cite/), from searching in them (findall/) and from where on the web they came. */
export async function loadOwn(kv: PlacesKv & WordsKv, workspace: string): Promise<OwnPdf[]> {
  const prefix = `${CITE_PREFIX}${encodeURIComponent(workspace)}:`;
  const [rows, heads, home] = await Promise.all([
    kv.getPrefix ? kv.getPrefix<unknown>(prefix, MOST, workspace).catch(() => []) : [],
    loadHeads(kv, workspace).catch(() => new Map<string, { title: string }>()),
    loadHome(kv, workspace).catch(() => null),
  ]);
  const own = new Map<string, OwnPdf>(), gone = new Set((home?.moved ?? []).map((m) => m.from));
  const add = (path: string, d: CiteDetails) => {
    if (!isPdfPath(path) || gone.has(path)) return;
    const web = home ? homeOf(home, path)?.web : undefined, ids = web ? idsOfUrl(web.url) : {}, was = own.get(path), doi = was?.doi ?? d.doi ?? ids.doi, arxiv = was?.arxiv ?? d.arxiv ?? ids.arxiv;
    own.set(path, { path, title: was?.title || d.title || "", ...(doi ? { doi } : {}), ...(arxiv ? { arxiv } : {}) });
  };
  for (const { key, value } of rows) {
    const k = readCite(value), d = citedAs(k);
    try { if (d && key.startsWith(prefix)) add(decodeURIComponent(key.slice(prefix.length)), d); } catch { /* not a path of ours */ }
  }
  for (const [path, h] of heads) add(path, { title: h.title });
  for (const p of home?.pdfs ?? []) add(p.path, {});
  return [...own.values()].map((p) => (p.title ? p : { ...p, title: basename(p.path).replace(/\.pdf$/i, "") }));
}

export interface OwnMatch { path: string; by: "id" | "title"; /** What that PDF is called. */ title: string }
/** The person's own copy of the work, by its DOI or arXiv id, or else by its whole title. `here`: the open PDF, which is not looked for. */
export function ownCopy(ref: Pick<Ref, "text" | "parts">, own: readonly OwnPdf[], here: string): OwnMatch | null {
  const { doi, arxiv, title } = ref.parts, rest = own.filter((p) => p.path !== here);
  const same = (a: string | undefined, b: string | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
  const byId = rest.find((p) => same(p.doi, doi) || same(p.arxiv, arxiv));
  if (byId) return { path: byId.path, by: "id", title: byId.title };
  // Where the entry's title could not be told apart, a PDF's whole title standing in it between two stops says as much.
  const want = title ? plainTitle(title) : "", text = title ? "" : ref.text;
  const byTitle = rest.find((p) => {
    const t = plainTitle(p.title);
    if (!telling(t) || (doi && p.doi && !same(doi, p.doi)) || (arxiv && p.arxiv && !same(arxiv, p.arxiv))) return false;
    return want ? t === want : text.split(/[.,;:?!“”"]\s+|[“”"]/).some((s) => plainTitle(s) === t);
  });
  return byTitle ? { path: byTitle.path, by: "title", title: byTitle.title } : null;
}

export type Step = { kind: "open"; path: string } | { kind: "get" | "page" | "search"; url: string };
/** The words the web is searched for: the title and who wrote it, or the entry as it is. */
export const searchWords = (ref: Pick<Ref, "text" | "parts">): string => {
  const { title, authors } = ref.parts, first = authors?.[0]?.split(",")[0] ?? "";
  return (title ? `${title} ${first}` : ref.text.replace(/https?:\/\/\S+/g, " ")).replace(/\s+/g, " ").trim().slice(0, 240).trim();
};
/** Where Mini's own "Search the web" goes (ui/shell/src/frame/palette/barRows.ts `webSearchUrl`). */
const SEARCH = "https://duckduckgo.com/?q=";
export const doiAddress = (doi: string): string => `https://doi.org/${doi.replace(/[%#?]/g, encodeURIComponent)}`;

/** What applies to the entry, the most useful first. */
export function stepsFor(ref: Pick<Ref, "text" | "parts">, copy: OwnMatch | null): Step[] {
  const { doi, arxiv, url } = ref.parts, out: Step[] = [];
  if (copy) out.push({ kind: "open", path: copy.path }); else if (arxiv) out.push({ kind: "get", url: `https://arxiv.org/pdf/${arxiv}` });
  if (doi) out.push({ kind: "page", url: doiAddress(doi) }); else if (url) out.push({ kind: "page", url });
  const words = searchWords(ref);
  if (!out.length && words) out.push({ kind: "search", url: `${SEARCH}${encodeURIComponent(words)}` });
  return out;
}

/** The entries that say `typed`, in their order: every word of it, wherever it stands. */
export function searchRefs(refs: readonly Ref[], typed: string): Ref[] {
  const words = plainTitle(typed).split(" ").filter(Boolean), number = /^\[?(\d{1,4})\]?$/.exec(typed.trim())?.[1];
  if (!words.length) return [...refs];
  const all = refs.filter((r) => { const t = plainTitle(`${r.label ?? ""} ${r.text}`); return words.every((w) => t.includes(w)); });
  // "12" is the entry of that number before it is a page or a volume.
  return number ? [...all.filter((r) => r.label === number), ...all.filter((r) => r.label !== number)] : all;
}

// ---------------------------------------------------------------- a reading list in Notes

/** Notes keeps a text this long; a little is left for its own source line. */
const NOTE_MAX = 95_000;
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
/** An entry as Markdown may hold it: a bracket would make a link or a box of it, a star would lean the rest over. */
const asPrinted = (s: string) => oneLine(s).replace(/\[/g, "(").replace(/\]/g, ")").replace(/([*_`])/g, "\\$1");

/** An entry to list. `sure`: its parts come from a file that names each, so a title with no author is a title. */
export type Listed = Pick<Ref, "text" | "parts"> & { sure?: true };

/** One entry in `style`: rewritten when who and what are both known, else as the PDF prints it, with its link. */
function written(ref: Listed, style: Exclude<CiteStyle, "bibtex">): string {
  const p = ref.parts, link = p.doi ? doiAddress(p.doi) : p.arxiv ? `https://arxiv.org/abs/${p.arxiv}` : p.url ?? "";
  if (p.title && (p.authors?.length || ref.sure)) return oneLine(formatCitation(p, style, { as: "markdown" }));
  // The address goes last and whole, whatever a line's end did to the one that was printed.
  const text = asPrinted(link ? ref.text.replace(/\b(?:doi:?\s*)?(?:https?:\/\/\S+|10\.\d{4,9}\/\S+)/gi, "") : ref.text).replace(/[\s,;:]+$/, "");
  return link ? `${/[.?!)]$/.test(text) ? text : `${text}.`} ${link}` : text;
}

export interface ListTarget { app: string; view: "capture"; slot: "pane"; params: { capture: Record<string, unknown> } }
/**
 * "Save to Notes": Notes' own sheet with a to-do box for each entry, where the person presses Save. BibTeX is no line to tick, so
 * there the boxes hold the entries as APA writes them and the BibTeX follows in one block. `left`: how many did not fit.
 */
export function readingList(refs: readonly Listed[], style: CiteStyle, from: { title: string; path: string; page: number; web?: string }): { target: ListTarget; left: number } | null {
  if (!refs.length) return null;
  const lines: string[] = [], kept: Listed[] = [];
  let size = 0;
  for (const r of refs) {
    const line = `- [ ] ${written(r, style === "bibtex" ? "apa" : style)}`;
    size += line.length + 1 + (style === "bibtex" ? r.text.length + 200 : 0);
    if (size > NOTE_MAX) break;
    lines.push(line); kept.push(r);
  }
  const works = style === "bibtex" ? kept.filter((r) => r.parts.title && (r.parts.authors?.length || r.sure)).map((r) => r.parts) : [];
  const text = [lines.join("\n"), works.length ? `\`\`\`bibtex\n${formatReferences(works, "bibtex").join("\n\n")}\n\`\`\`` : ""].filter(Boolean).join("\n\n");
  const title = `Reading list from ${oneLine(from.title) || "a PDF"}`.slice(0, 300);
  return {
    left: refs.length - kept.length,
    target: { app: NOTES_APP, view: "capture", slot: "pane", params: { capture: { title, text, prefer: "page", app: "Reader", ...(from.path ? { path: from.path, page: from.page, ...(from.web ? { web: from.web } : {}) } : {}) } } },
  };
}
