// Lines you can work with (Labs, `labsLines`), the pure half: what each command does to a run of lines, and the words that
// say what it did. No imports.

export type LineJob = "sort" | "number-sort" | "unique" | "no-empty" | "trim" | "join" | "number" | "upper" | "lower" | "sentence";
export const LINE_JOBS: readonly { id: LineJob; label: string; group: "Order" | "Tidy" | "Letters" }[] = [
  { id: "sort", label: "Sort A to Z", group: "Order" },
  { id: "number-sort", label: "Sort by number", group: "Order" },
  { id: "number", label: "Number the lines", group: "Order" },
  { id: "unique", label: "Remove repeated lines", group: "Tidy" },
  { id: "no-empty", label: "Remove empty lines", group: "Tidy" },
  { id: "trim", label: "Trim spaces at line ends", group: "Tidy" },
  { id: "join", label: "Join into one line", group: "Tidy" },
  { id: "upper", label: "UPPER CASE", group: "Letters" },
  { id: "lower", label: "lower case", group: "Letters" },
  { id: "sentence", label: "Sentence case", group: "Letters" },
];

export interface LineResult { lines: string[]; /** What it did, for the status line. */ done: string; /** Nothing would change: why. */ same?: string }

const count = (n: number, one: string, many: string): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const lineWord = (n: number): string => count(n, "line", "lines");
const blank = (line: string): boolean => line.trim() === "";

/** The first number in a line, as it is written there ("Table 12", "-3.5", "1,200"); null when it holds none. */
export function numberIn(line: string): number | null {
  const m = /[-−]?\d[\d,]*(?:\.\d+)?|[-−]?\.\d+/.exec(line);
  if (!m) return null;
  const at = m.index, before = at > 0 ? line.charAt(at - 1) : "";
  // A dash that joins words ("week-2", "2026-12") is not a minus.
  const joined = /[\p{L}\p{N}]/u.test(before), raw = m[0].replace("−", "-").replace(/,(?=\d{3}(?!\d))/g, "").replace(",", ".").replace(/,.*$/, ""); // "1,200" is a thousand, "1,5" one and a half
  const n = Number(joined ? raw.replace(/^-/, "") : raw);
  return Number.isFinite(n) ? n : null;
}

/** Sentences start with a capital, everything else is lower case. "I" on its own stays a capital, and so does a line's first letter. */
export function sentenceCase(line: string): string {
  const low = line.toLowerCase();
  let start = true, ended = false, out = "";
  for (const char of low) {
    // A full stop ends a sentence only before a space, so "site.html" and "9.30" stay as they are.
    if (ended && /\s/.test(char)) { start = true; ended = false; }
    if (/[.!?…]/.test(char)) { ended = true; start = false; }
    else if (!/["'”’)\]]/.test(char)) ended = false;
    if (start && /[\p{L}\p{N}]/u.test(char)) { out += char.toUpperCase(); start = false; } else out += char;
  }
  return out.replace(/(^|[^\p{L}\p{N}'’])i(?=$|[^\p{L}\p{N}])/gu, "$1I");
}

const sameAs = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** `job` done to `lines` (at least one). A sort puts empty lines last, so they never end up on top and a file keeps its last line break.
 *  `whole`: these are all the lines of a file, whose last, empty one is only its last line break. */
export function doLines(job: LineJob, lines: readonly string[], whole = false): LineResult {
  const result = (next: string[], done: string, same: string): LineResult => ({ lines: next, done, ...(sameAs(next, lines) ? { same } : {}) });
  const sorted = (compare: (a: string, b: string) => number): string[] => [...lines.filter((l) => !blank(l)).sort(compare), ...lines.filter(blank)];
  const changed = (next: readonly string[]): number => next.reduce((n, line, i) => n + (line === lines[i] ? 0 : 1), 0);
  switch (job) {
    case "sort": {
      const order = new Intl.Collator(undefined, { sensitivity: "base", numeric: true }), exact = new Intl.Collator(undefined, { numeric: true });
      const next = sorted((a, b) => order.compare(a.trim(), b.trim()) || exact.compare(a, b));
      return result(next, `Sorted ${lineWord(lines.length)}`, "Already in order");
    }
    case "number-sort": {
      const none = lines.filter((l) => !blank(l) && numberIn(l) === null).length;
      if (lines.every((l) => numberIn(l) === null)) return { lines: [...lines], done: "", same: "No line here has a number" };
      // By value, not by text; the lines with no number go after the others, in the order they were.
      const next = sorted((a, b) => { const x = numberIn(a), y = numberIn(b); return x === null ? (y === null ? 0 : 1) : y === null ? -1 : x - y; });
      return result(next, `Sorted ${lineWord(lines.length)} by number${none ? `; ${none.toLocaleString("en-US")} without one went last` : ""}`, "Already in order");
    }
    case "unique": {
      const seen = new Set<string>();
      const next = lines.filter((l) => { if (blank(l)) return true; const key = l.trimEnd(); if (seen.has(key)) return false; seen.add(key); return true; });
      return result(next, `Removed ${count(lines.length - next.length, "repeated line", "repeated lines")}`, "No line is repeated");
    }
    case "no-empty": {
      const last = lines.length - 1;
      const next = lines.filter((l, i) => !blank(l) || (whole && i === last && l === "" && last > 0));
      return result(next.length ? next : [""], `Removed ${count(lines.length - next.length, "empty line", "empty lines")}`, "No line is empty");
    }
    case "trim": { const next = lines.map((l) => l.trimEnd()); return result(next, `Trimmed ${lineWord(changed(next))}`, "No spaces at line ends"); }
    case "join": {
      const last = whole && lines.length > 1 && lines[lines.length - 1] === "", parts = lines.map((l, i) => (i ? l.trim() : l.trimEnd())).filter(Boolean);
      const next = parts.join(" ");
      return result(last ? [next, ""] : [next], `Joined ${lineWord(parts.length)} into one`, "Only one line here");
    }
    case "number": {
      const n = lines.filter((l) => !blank(l)).length, wide = String(n).length;
      let i = 0;
      const next = lines.map((l) => (blank(l) ? l : `${`${++i}.`.padEnd(wide + 1)} ${l}`));
      return result(next, `Numbered ${lineWord(n)}`, "No line has text to number");
    }
    case "upper": { const next = lines.map((l) => l.toUpperCase()); return result(next, `Changed ${lineWord(changed(next))} to upper case`, "Already upper case"); }
    case "lower": { const next = lines.map((l) => l.toLowerCase()); return result(next, `Changed ${lineWord(changed(next))} to lower case`, "Already lower case"); }
    case "sentence": { const next = lines.map(sentenceCase); return result(next, `Changed ${lineWord(changed(next))} to sentence case`, "Already in sentence case"); }
  }
}
