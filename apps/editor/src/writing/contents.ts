// A table of contents in the text: a list of links to the headings, between two notes that no page shows, so it can be built
// again in place. The names in the links are the ones the preview goes by (previewLinks.ts), which are GitHub's.
import type { Text } from "@codemirror/state";
import { parseInline, wordsOf } from "../markdown";
import { slugOf } from "../previewLinks";
import { codeLines } from "./codeLines";

export interface Head { level: number; words: string; slug: string; line: number }

const START = /^\s*<!--\s*toc\s*-->\s*$/i, END = /^\s*<!--\s*(?:\/toc|tocstop|toc\s*stop|end\s*toc)\s*-->\s*$/i;
const FIRST = "<!-- toc -->", LAST = "<!-- tocstop -->";
/** Levels in the list, counted from its first. */
const DEEP = 3;

export function headings(doc: Text): Head[] {
  const code = codeLines(doc), out: Head[] = [], seen = new Map<string, number>();
  const add = (level: number, src: string, line: number) => {
    const words = wordsOf(parseInline(src.trim())).trim(), name = slugOf(words), n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    if (words) out.push({ level, words, slug: n ? `${name}-${n}` : name, line });
  };
  let n = 0, before = "";
  for (const text of doc.iterLines()) {
    n++;
    if (code[n]) { before = ""; continue; }
    const m = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(text);
    if (m) add(m[1]?.length ?? 1, m[2] ?? "", n);
    else if (/^ {0,3}(?:=+|-{2,})\s*$/.test(text) && before.trim() && !/^\s*(?:[-+*>|]|\d+[.)]\s|<!--)|\|/.test(before)) add(text.trim().startsWith("=") ? 1 : 2, before, n - 1);
    before = m ? "" : text;
  }
  return out;
}

/** Where the list stands: the lines of its two notes. */
export function contentsAt(doc: Text): { from: number; to: number } | null {
  const code = codeLines(doc);
  let n = 0, from = 0;
  for (const text of doc.iterLines()) {
    n++;
    if (code[n] || !text.includes("<!--")) continue;
    if (!from && START.test(text)) from = n;
    else if (from && END.test(text)) return { from, to: n };
  }
  return null;
}

/** The list as it should be now, notes included, or null when there is nothing to list. A page's single title is left out. */
export function contentsNow(doc: Text): string[] | null {
  const all = headings(doc), tops = all.filter((h) => h.level === 1), rest = tops.length === 1 && all[0]?.level === 1 ? all.slice(1) : all;
  if (!rest.length) return null;
  const base = Math.min(...rest.map((h) => h.level)), out: string[] = [];
  let was = 0;
  for (const h of rest) {
    if (h.level - base >= DEEP) continue;
    // A level that was skipped would make the list start inside nothing.
    const deep = Math.min(h.level - base, out.length ? was + 1 : 0);
    was = deep;
    out.push(`${"  ".repeat(deep)}- [${h.words.replace(/([\\[\]])/g, "\\$1")}](#${h.slug})`);
  }
  return [FIRST, "", ...out, "", LAST];
}

/** Whether there is a list, and whether it still says what the headings do. */
export function contentsState(doc: Text): "none" | "right" | "old" {
  const at = contentsAt(doc);
  if (!at) return "none";
  const now = contentsNow(doc);
  if (!now) return "right";
  const have = doc.sliceString(doc.line(at.from).to, doc.line(at.to).from).trim();
  return have.replace(/\s*\n\s*\n/g, "\n") === now.slice(1, -1).join("\n").trim() ? "right" : "old";
}
