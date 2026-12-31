// The list as a file, to keep, to carry to another computer or to write in a spreadsheet: a CSV of `kind,say,write`. Reading takes that
// back, and also a plain list somebody pasted: a name on each line, or "what is heard -> what to write". Pure.
import { phraseKey, type Snippet } from "@mini/sdk/dictation";
import { FIXES_MAX, readFixes, withFix, type WordFix, wordKey } from "../core/wordFixes";
import { cleanTerm, snippetProblem, SNIPPETS_MAX, TERMS_MAX, withSnippet, withTerm, type Taught } from "./lexicon";

export interface AllWords { fixes: readonly WordFix[]; terms: readonly string[]; snippets: readonly Snippet[] }

/** A cell a spreadsheet would run as a formula is kept as text (the quote is taken off again on the way in). */
const cell = (s: string): string => { const v = /^[=+\-@\t]/.test(s) ? `'${s}` : s; return /[",\n\r]|^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
export const toCsv = (w: AllWords): string => `${[
  ["kind", "say", "write"], ...w.fixes.map((f) => ["word", f.from, f.to]), ...w.terms.map((t) => ["word", "", t]), ...w.snippets.map((s) => ["text", s.say, s.text]),
].map((r) => r.map((c) => cell(c ?? "")).join(",")).join("\r\n")}\r\n`;
/** The same as it is saved: the mark in front tells a spreadsheet that the text is UTF-8, or "José" opens there as "JosÃ©". */
export const fileOf = (w: AllWords): string => `\ufeff${toCsv(w)}`;

/** Why the text of a file cannot be used, or "". A spreadsheet may save in another alphabet, and its letters would be taught wrong. */
export const fileProblem = (text: string): string => (text.includes("\u0000") ? "That is not a text or CSV file." : text.includes("\ufffd") ? "Some letters in that file cannot be read. Save it again as “CSV UTF-8” in your spreadsheet, then choose it here." : "");

/** The rows of a CSV, with quoted cells that may hold commas, quotes and lines. `by`: what is between two cells. */
export function rowsOf(csv: string, by = ","): string[][] {
  const out: string[][] = [];
  let row: string[] = [], c = "", quoted = false, any = false;
  const end = () => { row.push(c.replace(/^'(?=[=+\-@\t])/, "")); c = ""; any = false; };
  for (let i = 0; i < csv.length; i++) {
    const ch = csv.charAt(i);
    if (quoted) { if (ch !== '"') c += ch; else if (csv.charAt(i + 1) === '"') { c += '"'; i++; } else quoted = false; continue; }
    if (ch === '"' && !any) { quoted = true; any = true; }
    else if (ch === by) end();
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && csv.charAt(i + 1) === "\n") i++; end(); out.push(row); row = []; }
    else { c += ch; any = true; }
  }
  if (c || row.length) { end(); out.push(row); }
  return out.filter((r) => r.some((x) => x.trim()));
}

/** What a file or a pasted list says, one thing a row; `odd` rows say nothing that can be used. */
export function readList(raw: string): AllWords & { odd: number } {
  const text = raw.replace(/^\ufeff/, "");
  const head = text.split(/\r?\n/, 1)[0] ?? "", by = [",", ";", "\t"].find((d) => head.toLowerCase().replace(/"/g, "").split(d).map((x) => x.trim()).join("|") === "kind|say|write");
  const fixes: WordFix[] = [], terms: string[] = [], snippets: Snippet[] = [];
  let odd = 0;
  const word = (from: string, to: string) => {
    const f = readFixes([{ from, to }])[0];
    if (from.trim() && f) fixes.push(f); else if (cleanTerm(to) && (!from.trim() || cleanTerm(from) === cleanTerm(to))) terms.push(cleanTerm(to)); else odd++;
  };
  if (by) for (const [kind = "", say = "", write = ""] of rowsOf(text, by).slice(1)) {
    if (/^text$/i.test(kind.trim())) { if (say.trim() && write.trim()) snippets.push({ say, text: write }); else odd++; } else word(say, write);
  }
  else for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const at = /\s*(?:->|→|=>|=|\t|;|,)\s*/.exec(line);
    if (at) word(line.slice(0, at.index), line.slice(at.index + at[0].length)); else if (line.trim().length <= 60) word("", line); else odd++;
  }
  return { fixes, terms, snippets, odd };
}

export interface Merge { fixes: WordFix[]; terms: string[]; snippets: Snippet[]; /** What is new, what gets another spelling or text, what is there already, and what could not be taken. */ added: number; changed: number; same: number; left: number }
/** What the list becomes with those rows in it. Nothing that is there goes; the file wins where both have the same word. */
export function merged(now: Pick<Taught, "terms" | "snippets"> & { fixes: readonly WordFix[] }, file: AllWords & { odd: number }): Merge {
  let fixes = [...now.fixes], terms = [...now.terms], snippets = [...now.snippets], added = 0, changed = 0, same = 0, left = file.odd;
  // Backwards, so the first row of the file is the first in the list.
  for (const f of [...file.fixes].reverse()) {
    const was = fixes.find((x) => wordKey(x.from) === wordKey(f.from));
    if (was?.to === f.to) { same++; continue; }
    const next = fixes.length < FIXES_MAX || was ? withFix(fixes, f) : null;
    if (!next) left++; else { fixes = next; if (was) changed++; else added++; }
  }
  for (const t of [...file.terms].reverse()) {
    if (terms.includes(t)) { same++; continue; }
    const was = terms.some((x) => wordKey(x) === wordKey(t)), next = terms.length < TERMS_MAX || was ? withTerm(terms, t) : null;
    if (!next) left++; else { terms = next; if (was) changed++; else added++; }
  }
  for (const s of [...file.snippets].reverse()) {
    const was = snippets.find((x) => phraseKey(x.say) === phraseKey(s.say));
    if (was && snippetProblem([], s) === "" && was.text === s.text.replace(/\r\n?/g, "\n").trim()) { same++; continue; }
    const next = snippets.length < SNIPPETS_MAX || was ? withSnippet(snippets, s, was?.say) : null;
    if (!next) left++; else { snippets = next; if (was) changed++; else added++; }
  }
  return { fixes, terms, snippets, added, changed, same, left };
}
