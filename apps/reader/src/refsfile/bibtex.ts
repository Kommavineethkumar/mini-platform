// BibTeX and BibLaTeX as Zotero, Mendeley, JabRef and Google Scholar write it, read into the details a citation is made of. Values
// in braces or quotes, joined with `#`, abbreviations (`@string`), nested braces. An entry that never closes ends where the next one
// begins, is named by its line, and the rest still comes. Pure; every value is untrusted and goes through `parseCiteDetails`.
import { arxivOf, idsOfUrl, parseCiteDetails, type CiteDetails } from "@mini/sdk/cite";
import { plainLatex } from "./latex";

export interface FileRef {
  /** The line its entry starts on. */
  line: number;
  details: CiteDetails;
  /** The names of the PDF files it had beside it in that program. */
  files: string[];
}
export interface LeftRef { line: number; text: string; reason: "broken" | "untitled" }
export interface RefsRead { refs: FileRef[]; left: LeftRef[] }

/** Round brackets are allowed too, and words like "@home (…" are not an entry, so there the kind has to be a usual one. */
const NEXT = /^[ \t]*@[ \t]*([a-z]+(?=[ \t]*\{)|(?:article|book|inbook|incollection|inproceedings|conference|manual|mastersthesis|phdthesis|misc|proceedings|techreport|unpublished|online|string|comment|preamble)(?=[ \t]*\())[ \t]*[{(]/gim;
const NOT_WORKS = new Set(["comment", "preamble", "string"]);
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

export function readBibtex(raw: string): RefsRead {
  const text = raw.replace(/^\ufeff/, ""), out: RefsRead = { refs: [], left: [] }, words = new Map<string, string>(MONTHS.map((m) => [m, m]));
  const starts = [...text.matchAll(NEXT)];
  let line = 1, counted = 0;
  const lineAt = (at: number): number => { for (; counted < at; counted++) if (text.charCodeAt(counted) === 10) line++; return line; };
  // An entry holds no line that starts another one, so each is read by itself and a broken one takes nothing with it.
  for (const [n, m] of starts.entries()) {
    const at = m.index + (m[0].length - m[0].trimStart().length), kind = (m[1] ?? "").toLowerCase(), end = starts[n + 1]?.index ?? text.length;
    if (kind === "comment" || kind === "preamble") continue;
    const from = lineAt(at), entry = entryIn(text.slice(m.index + m[0].length, end), m[0].endsWith("(") ? ")" : "}", kind === "string", words);
    if (!entry) { out.left.push({ line: from, text: text.slice(at, Math.min(end, at + 90)).trim().split("\n").slice(0, 2).join(" "), reason: "broken" }); continue; }
    if (kind === "string") { for (const [k, v] of entry.fields) words.set(k, v); continue; }
    if (NOT_WORKS.has(kind)) continue;
    const details = detailsOf(entry.fields);
    if (!details.title && !details.doi && !details.arxiv) { out.left.push({ line: from, text: entry.key || kind, reason: "untitled" }); continue; }
    out.refs.push({ line: from, details, files: filesOf(entry.fields.get("file") ?? "") });
  }
  return out;
}

interface Entry { key: string; fields: Map<string, string> }
/** `key, name = value, …` up to the brace that closes the entry, or null when it does not read. */
function entryIn(s: string, close: string, bare: boolean, words: ReadonlyMap<string, string>): Entry | null {
  let i = 0, key = "";
  const fields = new Map<string, string>(), gap = (): void => { while (i < s.length && /[\s,]/.test(s[i] ?? "")) i++; };
  if (!bare) { const m = /^\s*([^,\s=]*)\s*(?=[,})])/.exec(s); if (!m) return null; key = m[1] ?? ""; i = m[0].length; }
  for (;;) {
    gap();
    if (i >= s.length) return null;
    if (s[i] === close) return { key, fields };
    const name = /^([^\s=,{}()"#%']+)\s*=\s*/.exec(s.slice(i, i + 200));
    if (!name) return null;
    i += name[0].length;
    let value = "";
    for (;;) {
      const part = valueAt(s, i, words);
      if (!part) return null;
      value += part.value;
      i = part.end;
      const more = /^\s*#\s*/.exec(s.slice(i, i + 40));
      if (!more) break;
      i += more[0].length;
    }
    const after = /^\s*/.exec(s.slice(i, i + 200))?.[0].length ?? 0;
    if (s[i + after] !== "," && s[i + after] !== close) return null;
    // The first of two fields of one name is the one BibTeX uses.
    const field = (name[1] ?? "").toLowerCase();
    if (!fields.has(field)) fields.set(field, value);
  }
}

function valueAt(s: string, at: number, words: ReadonlyMap<string, string>): { value: string; end: number } | null {
  const open = s[at];
  if (open !== "{" && open !== '"') {
    const word = /^[^\s,{}()"#=]+/.exec(s.slice(at, at + 200))?.[0];
    return word ? { value: words.get(word.toLowerCase()) ?? word, end: at + word.length } : null;
  }
  let deep = 0;
  for (let i = at + 1; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") { i++; continue; }
    if (c === "{") deep++;
    else if (c === "}") { if (!deep && open === "{") return { value: s.slice(at + 1, i), end: i + 1 }; if (!deep) return null; deep--; }
    else if (c === '"' && open === '"' && !deep) return { value: s.slice(at + 1, i), end: i + 1 };
  }
  return null;
}

/** Names joined by "and", but not the "and" inside braces: "{Barnes and Noble}" is one. */
export function namesOf(raw: string): string[] {
  const out: string[] = [];
  let deep = 0, from = 0;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === "\\") { i++; continue; }
    if (raw[i] === "{") deep++; else if (raw[i] === "}") deep--;
    else if (!deep && /\s/.test(raw[i] ?? "") && /^\s+and\s/i.test(raw.slice(i, i + 40))) { out.push(raw.slice(from, i)); i += (/^\s+and/i.exec(raw.slice(i, i + 40))?.[0].length ?? 1) - 1; from = i + 1; }
  }
  out.push(raw.slice(from));
  return out.map(plainLatex).filter((n) => n && !/^others$/i.test(n));
}

function detailsOf(f: ReadonlyMap<string, string>): CiteDetails {
  const get = (...names: string[]): string => { for (const n of names) { const v = plainLatex(f.get(n) ?? ""); if (v) return v; } return ""; };
  const title = get("title"), sub = get("subtitle"), how = get("howpublished"), link = /https?:\/\/\S+/.exec(how)?.[0];
  const url = (f.get("url") ?? "").replace(/^\\url\{(.*)\}$/, "$1").replace(/\\([_%&#~])/g, "$1").trim() || link || "", ids = url ? idsOfUrl(url) : {};
  const people = [f.get("author"), f.get("editor")].map((v) => namesOf(v ?? "")).find((v) => v.length) ?? [], body = get("organization", "institution", "collaboration");
  const journal = get("journal", "journaltitle", "booktitle"), eprint = get("eprint", "arxivid"), archive = get("archiveprefix", "eprinttype");
  const arxiv = (!archive || /arxiv/i.test(archive) ? arxivOf(eprint) : null) ?? arxivOf(/arxiv:\s*(\S+)/i.exec(journal)?.[1]) ?? ids.arxiv;
  return parseCiteDetails({
    title: sub ? `${title}${/[?!:]$/.test(title) ? "" : ":"} ${sub}` : title, authors: people.length ? people : body ? [body] : [],
    year: /\d{4}[a-z]?/.exec(get("year"))?.[0] ?? /\d{4}/.exec(get("date"))?.[0], publisher: (/^arxiv\b/i.test(journal) ? "" : journal) || get("publisher", "school", "institution", "organization") || (link ? "" : how),
    doi: get("doi") || ids.doi, arxiv, url,
  });
}

/** Zotero writes "Full Text:files/12/Lee 2020.pdf:application/pdf;…", Mendeley ":C$\backslash$:/papers/Lee.pdf:pdf": only the names are used. */
export const filesOf = (raw: string): string[] =>
  [...new Set((raw.replace(/\\([:;_&%{}])/g, "$1").match(/[^:;/\\]+?\.pdf(?=$|[:;])/gi) ?? []).map((n) => plainLatex(n).trim()).filter(Boolean))].slice(0, 10);
