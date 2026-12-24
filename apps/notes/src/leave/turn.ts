// A note as finished writing: its sources as numbered notes, or named in the text with a reference list, for when it leaves
// Notes on paper, as a file or on the clipboard. The note itself never changes, and what comes out is neutral: Markdown with a
// place kept for each mark, the numbered notes and the list. How each way out writes them is render.ts and word.ts.
//
// Inside Notes a source is a line ("> — Source: …", sources/parse.ts). Here each of those lines goes, and what stands in its
// place is made of the same parts as the note's References (sources/references.ts): one entry for a work, however many quotes
// are from it, as the citation style writes it. A folder or a file's place on this computer is never written, whichever way.
// Pure: no view, no app calls.
import { formatCitation, formatInText, detailsFromSource, type CiteDetails, type CiteStyle } from "@mini/sdk/cite";
import { sourceKey, sourceUrl } from "@mini/sdk/source";
import { scanLines } from "../core";
import { pictureRow } from "../pictures/model";
import { REFERENCES, listSources, pagesWords, sectionOf, written, type Section } from "../sources/list";
import { MARK, citesOf, type Cite, type Quote, type Unread } from "../sources/parse";
import { inNote, names, order, ours, workOf, worksByKey } from "../sources/references";

export const SOURCES_AS = ["footnotes", "inText", "asIs"] as const;
export type SourcesAs = (typeof SOURCES_AS)[number];
export const isSourcesAs = (v: unknown): v is SourcesAs => SOURCES_AS.includes(v as SourcesAs);

/** What stands at one place in the text: the numbers of its notes, or words ("(Lee, 2020, p. 3)"). `first`: the numbers met here for the first time. */
export type Mark = { notes: number[]; first: number[] } | { said: string };

export interface Turned {
  as: SourcesAs;
  /** The note as Markdown. Where a mark goes stands `place(i)`, for `marks[i]`. */
  body: string;
  marks: Mark[];
  /** The numbered notes, each one line of Markdown: the first is number 1. */
  notes: string[];
  /** The reference list, one line of Markdown each, in order. */
  references: string[];
  /** What else the person wrote under their own "References" heading, when the list took its place. */
  beside: string;
}

export interface TurnHow {
  as: SourcesAs;
  style: CiteStyle;
  /** What the Reader knows of the note's PDFs, by path. */
  known?: ReadonlyMap<string, CiteDetails>;
  /** Whether Notes wrote this line of a reference list (useReferences.ts). */
  wrote?: (line: string) => boolean;
}

// Two code points that are never a character, so no note can hold a mark of its own. U+FEFF before them counts as a space where
// Markdown is read, so an address at the end of a quote does not take the mark for a part of itself.
const OPEN = "\uFEFF\uFDD0", CLOSE = "\uFDD1";
export const place = (i: number): string => `${OPEN}${i}${CLOSE}`;
/** (A line's own trimming may have taken the U+FEFF.) */
export const PLACES = /\uFEFF?\uFDD0(\d+)\uFDD1/g;

const QUOTED = /^(\s{0,3}>\s?)(.*)$/;
const FENCED = /^\s*(?:`{3,}|~{3,})/;
const LEADS = /^\s{0,3}(?:[-*+]|\d{1,9}[.)])\s+/;
const NOTE_REF = /(`+)[\s\S]*?\1|\[\^([^\]\s]{1,60})\]/g;
const NOTE_DEF = /^\s{0,3}\[\^([^\]\s]{1,60})\]:\s*(.*)$/;
const inner = (l: string): string => QUOTED.exec(l)?.[2] ?? l;
const blank = (l: string | undefined): boolean => !inner(l ?? "").trim();

/** A PDF or file named with its folders, as its own name alone. */
const fileOnly = (part: string): string => {
  const m = /^(.*[\\/])([^\\/]+\.[a-z0-9]{1,8})(, pages? [\d, ]+(?: and \d+)?)?$/i.exec(part.trim());
  return m && !/^\[|https?:\/\//i.test(part) ? `${m[2]}${m[3] ?? ""}` : part;
};

/** A source line names something: more than the app it came from ("Source: Voice"), which says nothing to a reader. */
const says = (u: Unread): boolean => /\s/.test(u.what) && !/^via /.test(u.what);

/** Whether the note has sources to turn into anything. */
export function hasSources(text: string): boolean {
  let other = false;
  return citesOf(text, (u) => { other ||= says(u); }).length > 0 || other;
}

/** The note as it is, but for where its PDFs are on this computer: a source line keeps the title, the page and the address. */
export function withoutPaths(text: string): string {
  const unread: Unread[] = [], cites = citesOf(text, (u) => unread.push(u)), lines = text.split("\n");
  const say = (n: number, words: (parts: string[]) => string[]) => {
    lines[n] = (lines[n] ?? "").replace(/(Source:\s*)(\S.*?)(\s*)$/, (_, head: string, what: string, tail: string) => `${head}${words(what.split(" · ")).join(" · ")}${tail}`);
  };
  for (const c of cites) {
    if (c.form !== "source" || !("path" in c.place)) continue;
    const { path, title } = c.place, page = "page" in c.place ? c.place.page : undefined;
    say(c.line, (parts) => {
      const via = /^via /.test(parts[parts.length - 1] ?? "") ? parts.pop() : undefined;
      // The file is the last part. With a title before it, the page is all it adds.
      parts.pop();
      return [...parts.map(fileOnly), ...(title ? (page ? [`page ${page}`] : []) : [`${path.split(/[\\/]/).pop()}${page ? `, page ${page}` : ""}`]), ...(via ? [via] : [])];
    });
  }
  for (const u of unread) say(u.line, (parts) => parts.map(fileOnly));
  return lines.join("\n");
}

/** What a hand-written source line says, without the app it came through. */
const plainWords = (u: Unread): string => u.what.split(" · ").filter((p, i, all) => !(i && i === all.length - 1 && /^via /.test(p))).map(fileOnly).join(" · ");

/** Pages in an entry: one page or an unbroken run where the style puts it, any others in words after it. */
function entry(d: CiteDetails, pages: readonly number[], style: CiteStyle): string {
  const first = pages[0], last = pages[pages.length - 1];
  const run = first !== undefined && last !== undefined && last - first === pages.length - 1;
  const text = formatCitation({ ...d, page: run ? first : undefined, pageTo: run && last !== first ? last : undefined }, style, { as: "markdown" });
  return run || first === undefined ? text : withPages(text, pages);
}
const withPages = (text: string, pages: readonly number[]): string => (pages.length ? `${text}${/[.?!…]$/.test(text) ? "" : "."} ${pagesWords(pages).replace(/^p/, "P")}.` : text);

/** The lines a section takes, from its heading on. */
function linesOf(text: string, s: Section): { head: number; to: number } {
  const count = (end: number) => (text.slice(0, end).match(/\n/g) ?? []).length;
  return { head: count(s.at), to: s.to >= text.length ? count(text.length) + 1 : count(s.to) };
}

interface Cited { key: string; page?: number }

export function turnSources(text: string, { as, style: asked, known = new Map(), wrote = () => false }: TurnHow): Turned {
  // biome-ignore lint/suspicious/noMisleadingCharacterClass: the two are looked for one by one
  const said = text.replace(/[\uFDD0\uFDD1]/g, "");
  const out: Turned = { as, body: said, marks: [], notes: [], references: [], beside: "" };
  if (as === "asIs") { out.body = withoutPaths(said); return out; }
  const style = inNote(asked) ? asked : "apa";
  const lines = said.split("\n").map((l) => l.replace(/\r$/, "")), code = scanLines(said).map((l) => l.code);
  const unread: Unread[] = [], cites = citesOf(said, (u) => { if (says(u)) unread.push(u); });

  // ---- the works, one for each source
  const listed = listSources(cites), facts = new Map(known);
  for (const c of cites) {
    // A PDF from the web has its address on its line, before the file.
    const url = c.place.kind === "document" ? sourceUrl(/(?:^|\s)(https?:\/\/\S+)/i.exec(lines[c.line] ?? "")?.[1]) : undefined;
    if (url && c.place.kind === "document") {
      const { title: _, publisher: _site, ...web } = detailsFromSource({ kind: "page", url });
      facts.set(c.place.path, { ...web, ...known.get(c.place.path) });
    }
  }
  for (const [path, d] of facts) if (/[\\/]\S*\.pdf$/i.test(d.title ?? "")) facts.set(path, { ...d, title: fileOnly(d.title ?? "") });
  const works = worksByKey(listed, facts), keyOf = new Map(listed.map((s) => [s.key, workOf(s, facts).key]));
  const pages = new Map<string, number[]>();
  for (const s of listed) {
    const key = keyOf.get(s.key) ?? s.key;
    pages.set(key, [...new Set([...(pages.get(key) ?? []), ...s.pages])].sort((a, b) => a - b));
  }
  /** What the person wrote for a work, in place of what a style would write: a hand-written source line, a corrected reference. */
  const own = new Map<string, string>();
  const handKey = (u: Unread): string => { const key = `said:${plainWords(u).toLowerCase()}`; own.set(key, plainWords(u)); return key; };

  // ---- the lists the note has already
  const gone = new Set<number>();
  const take = (n: number) => { gone.add(n); };
  /** A heading with nothing left under it goes too. */
  const close = ({ head, to }: { head: number; to: number }) => { for (let n = head; n < to; n++) if (n > head && !gone.has(n) && !blank(lines[n])) return; for (let n = head; n < to; n++) take(n); };
  const list = sectionOf(said);
  if (list) {
    const at = linesOf(said, list);
    for (let n = at.head + 1; n < at.to; n++) if (written(lines[n] ?? "")) take(n);
    close(at);
  }
  const refs = sectionOf(said, REFERENCES, true), theirs: string[] = [];
  if (refs) {
    const at = linesOf(said, refs), now = ours([...works.values()], wrote), before = ours([...worksByKey(listed).values()], wrote), rest: string[] = [];
    // Also one written while the Reader could not be asked.
    const mine = (l: string) => now(l) || before(l);
    for (let n = at.head + 1; n < at.to; n++) {
      const l = lines[n] ?? "";
      if (blank(l) || QUOTED.test(l)) { rest.push(l); continue; }
      const of = mine(l) ? null : [...works].find(([key, d]) => !own.has(key) && names(l, d));
      // A line the person corrected stands for its source.
      if (of) own.set(of[0], l.replace(LEADS, "").trim());
      if (of || mine(l)) take(n);
      else if (as === "inText" && LEADS.test(l)) { theirs.push(l.replace(LEADS, "").trim()); take(n); }
      else rest.push(l);
    }
    if (as === "inText" && !rest.some((l) => QUOTED.test(l))) {
      out.beside = rest.join("\n").trim();
      for (let n = at.head; n < at.to; n++) take(n);
    } else close(at);
  }

  // ---- each source line goes, and its mark stands where the words it is about end
  const marks = new Map<number, Cited[]>(), ended = new Map<number, string>();
  /** What a cite is of: a work, or a file of the workspace (a letter, a table), which is no work and is named by its title. */
  const citedOf = ({ place: p }: Cite): Cited => {
    if (p.kind === "file") { const key = `file:${p.path}`; own.set(key, fileOnly(p.title || (p.path.split(/[\\/]/).pop() ?? ""))); return { key }; }
    return { key: keyOf.get(sourceKey(p)) ?? "", ...(p.kind === "document" && p.page ? { page: p.page } : {}) };
  };
  const all: { line: number; form: Cite["form"]; quotes: readonly Quote[]; cited: Cited }[] = [
    ...cites.map((c) => ({ line: c.line, form: c.form, quotes: c.quotes, cited: citedOf(c) })),
    ...unread.map((u) => ({ line: u.line, form: "source" as const, quotes: u.quotes, cited: { key: handKey(u) } })),
  ].sort((a, b) => a.line - b.line);
  for (const c of all) {
    const quoted = c.form !== "page";
    take(c.line);
    // What only set the line apart goes with it.
    let up = c.line - 1;
    const block = (n: number) => QUOTED.test(lines[n] ?? "");
    while (quoted && up >= 0 && block(up) && blank(lines[up])) take(up--);
    if (quoted && block(c.line + 1)) {
      // More quoted words follow in the same block: they stay a paragraph of their own.
      if (block(up) && !gone.has(up)) { gone.delete(c.line); lines[c.line] = ">"; }
    } else if (!quoted || !block(up)) while (up >= 0 && !(lines[up] ?? "").trim() && blank(lines[c.line + 1])) take(up--);
    const ends = c.quotes.map((q) => { let n = q.to; while (n > q.from && blank(lines[n])) n--; return n; });
    if (!ends.length) {
      // No quote: the words it was kept with, right above it. With none, the source is named where its line was.
      let n = c.line - 1;
      while (n >= 0 && (gone.has(n) || blank(lines[n]))) n--;
      if (n < 0) { n = c.line; gone.delete(n); lines[n] = own.get(c.cited.key) ?? works.get(c.cited.key)?.title ?? ""; }
      ends.push(n);
    }
    for (const n of ends) marks.set(n, [...(marks.get(n) ?? []), c.cited]);
    // The colour a highlight has in the Browser means nothing on paper.
    for (const q of c.quotes) {
      const m = QUOTED.exec(lines[q.from] ?? "");
      if (m) lines[q.from] = `${m[1]}${(m[2] ?? "").replace(MARK, "")}`;
    }
  }
  // A mark after a table, a picture or the end of a piece of code stands on a line of its own.
  for (const n of marks.keys()) {
    const l = inner(lines[n] ?? "");
    if (!(code[n] || FENCED.test(l) || /^\s*\|.*\|\s*$/.test(l) || /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(l) || pictureRow(l))) continue;
    ended.set(n, QUOTED.test(lines[n] ?? "") ? "\n>\n> " : "\n\n");
  }

  // ---- the note's own [^1] notes, where they are both pointed at and written
  const defs = new Map<string, { at: number[]; text: string }>();
  for (let n = 0; n < lines.length; n++) {
    const m = code[n] || gone.has(n) ? null : NOTE_DEF.exec(lines[n] ?? "");
    if (!m || defs.has(m[1] ?? "")) continue;
    const at = [n], words = [m[2] ?? ""];
    for (let k = n + 1; k < lines.length; k++) {
      if (/^(?: {2,}|\t)\S/.test(lines[k] ?? "")) { at.push(k); words.push((lines[k] ?? "").trim()); }
      else if (!(lines[k] ?? "").trim() && /^(?: {4}|\t)\S/.test(lines[k + 1] ?? "")) at.push(k);
      else break;
    }
    defs.set(m[1] ?? "", { at, text: words.join(" ").trim() });
  }
  const inDef = new Set([...defs.values()].flatMap((d) => d.at)), pointed = new Set<string>();
  if (defs.size) lines.forEach((l, n) => { if (!code[n] && !inDef.has(n) && !gone.has(n)) for (const m of l.matchAll(NOTE_REF)) if (m[2] && defs.has(m[2])) pointed.add(m[2]); });
  for (const id of pointed) for (const n of defs.get(id)?.at ?? []) take(n);

  // ---- numbers, in the order they are met
  const numbers = new Map<string, number>();
  const numberOf = (key: string, write: () => string): { n: number; first: boolean } => {
    const had = numbers.get(key);
    if (had) return { n: had, first: false };
    out.notes.push(write());
    numbers.set(key, out.notes.length);
    return { n: out.notes.length, first: true };
  };
  const put = (m: Mark): string => place(out.marks.push(m) - 1);
  const noted = (met: { n: number; first: boolean }[]): string => put({ notes: [...new Set(met.map((m) => m.n))], first: met.filter((m) => m.first).map((m) => m.n) });
  const label = (key: string, page: number | undefined, title: boolean): string => own.has(key) && !works.has(key) ? own.get(key) ?? "" : formatInText({ ...works.get(key), page, pageTo: undefined }, style, { title });
  const labels = new Map<string, number>();
  for (const key of works.keys()) { const l = label(key, undefined, false); labels.set(l, (labels.get(l) ?? 0) + 1); }
  const markOf = (cited: readonly Cited[]): string => {
    if (as === "footnotes") return noted(cited.map(({ key }) => numberOf(key, () => { const mine = own.get(key), d = works.get(key); return mine === undefined ? entry(d ?? {}, pages.get(key) ?? [], style) : d ? withPages(mine, pages.get(key) ?? []) : mine; })));
    return put({ said: `(${[...new Set(cited.map(({ key, page }) => label(key, page, (labels.get(label(key, undefined, false)) ?? 0) > 1)))].join("; ")})` });
  };
  const body: string[] = [];
  lines.forEach((l, n) => {
    if (gone.has(n)) return;
    let line = l;
    if (pointed.size && !code[n]) line = line.replace(NOTE_REF, (raw, _tick, id?: string) => (id && pointed.has(id) ? noted([numberOf(`own:${id}`, () => defs.get(id)?.text ?? "")]) : raw));
    const cited = marks.get(n), apart = ended.get(n);
    if (cited) line = apart === undefined ? `${line.trimEnd()}${markOf(cited)}` : `${line}${apart}${markOf(cited)}`;
    body.push(line);
  });
  out.body = body.join("\n").trimEnd();

  if (as === "inText") {
    const entries = [...new Set([...all.map((c) => c.cited.key)])].map((key) => own.get(key) ?? formatCitation(works.get(key) ?? {}, style, { as: "markdown" }));
    out.references = [...new Set([...entries, ...theirs])].map((l) => ({ l, by: order(l) })).sort((a, b) => a.by.localeCompare(b.by, "en", { sensitivity: "base" })).map((x) => x.l);
  }
  return out;
}
