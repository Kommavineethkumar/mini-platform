// Say what is wrong in this file (Labs, `labsProblems`): the rules, without a view. Only what another program is sure to
// stumble over is a problem, said in one plain sentence with the place it is at, and a repair is offered only when there is one
// thing it can be. Anything this reader is not sure of is left unsaid. Offsets are offsets into the text.

import { type Change, type Problem, PROBLEMS_MAX } from "./list";

/** What a file is read as, by its name; null for every file nothing is said about. */
export type Kind = "json" | "jsonc" | "csv" | "tsv" | "yaml" | "front";
export function kindOf(path: string): Kind | null {
  const p = path.toLowerCase(), name = p.slice(p.lastIndexOf("/") + 1);
  // Files whose own programs read comments and a comma at the end, although they are named .json.
  if (/\.(jsonc|code-workspace)$/.test(name) || /^(ts|js)config\b.*\.json$/.test(name) || /^(\.eslintrc|\.babelrc|babel\.config|\.swcrc|devcontainer|\.devcontainer|\.jshintrc|\.jscsrc|api-extractor|tslint|typedoc|deno|language-configuration|turbo|wrangler|biome|nx|project|renovate|\.oxlintrc)\b.*\.json$/.test(name) || (/(^|\/)\.(vscode|devcontainer|zed)\//.test(p) && name.endsWith(".json"))) return "jsonc";
  if (/\.(json|webmanifest|geojson)$/.test(name)) return "json";
  if (name.endsWith(".csv")) return "csv";
  if (name.endsWith(".tsv")) return "tsv";
  if (/\.ya?ml$/.test(name)) return "yaml";
  return /\.(md|markdown|mdx)$/.test(name) ? "front" : null;
}

const lineOf = (text: string, at: number): number => { let n = 1; for (let i = text.indexOf("\n"); i >= 0 && i < at; i = text.indexOf("\n", i + 1)) n++; return n; };
const lineEnd = (text: string, at: number): number => { const e = text.indexOf("\n", at); const to = e < 0 ? text.length : e; return to > at && text[to - 1] === "\r" ? to - 1 : to; };
const short = (s: string): string => (s.length > 24 ? `${s.slice(0, 23)}…` : s);

// ------------------------------------------------------------------ JSON

const SPACE = /[ \t\r\n]/, WORD = /[^\s,:[\]{}"'“”/]+/y, NAME = /^[A-Za-z_$][\w$-]*$/;
const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const AS_JSON: Record<string, string> = { True: "true", TRUE: "true", False: "false", FALSE: "false", None: "null", Null: "null", NULL: "null", nil: "null" };
type Want = "value" | "name" | "nameOrEnd" | "valueOrEnd" | "colon" | "commaOrEnd" | "end";

/**
 * JSON, read once from the start. A slip with one repair (a comma, single quotes, a bare name) is noted and read on as if it
 * were repaired; at the first one that has none the reading ends, because what follows would only be guesses.
 */
export function jsonProblems(text: string, loose = false): Problem[] {
  const out: Problem[] = [], n = text.length;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const say = (from: number, to: number, words: string, fix?: Problem["fix"]) => { out.push({ from, to: Math.max(from + 1, to), words, ...(fix ? { fix } : {}) }); };
  /** The open brackets, innermost last, each with where its line starts. */
  const open: { mark: "{" | "["; at: number; line: number }[] = [];
  let want: Want = "value", comma = -1, line = i, commented = false;
  /** The last thing read: a value or a name, or a closing bracket. */
  let last = { from: 0, to: 0, text: false };
  /** A bracket closed on a line of its own that does not line up with the line it was opened on. */
  let crooked = false;
  const indentOf = (from: number) => { let e = from; while (text[e] === " " || text[e] === "\t") e++; return text.slice(from, e); };
  const past = (at: number) => { let k = at; while (k < n && SPACE.test(text[k] ?? "")) k++; return k; };
  /** Whether what comes after a repaired value is what comes after a value. */
  const settled = (at: number, name: boolean) => { const k = past(at), c = text[k]; return name ? c === ":" : c === undefined || c === "," || c === "}" || c === "]" || text.slice(at, k).includes("\n"); };
  const stringEnd = (at: number) => { let k = at + 1; while (k < n && text[k] !== "\n") { if (text[k] === '"') return k + 1; k += text[k] === "\\" ? 2 : 1; } return -1; };

  while (out.length < PROBLEMS_MAX) {
    for (; i < n && SPACE.test(text[i] ?? ""); i++) if (text[i] === "\n") line = i + 1;
    if (i >= n) break;
    const c = text[i] ?? "";
    if (c === "/" && (text[i + 1] === "/" || text[i + 1] === "*")) {
      const block = text[i + 1] === "*", e = block ? text.indexOf("*/", i + 2) : lineEnd(text, i);
      if (e < 0) { say(i, i + 2, "This comment is never closed: a */ is missing."); return out; }
      if (!loose && !commented) { commented = true; say(i, Math.min(block ? e + 2 : e, lineEnd(text, i)), "JSON has no comments. Many programs can't read a file with one."); }
      i = block ? e + 2 : e;
      if (block) line = Math.max(line, text.lastIndexOf("\n", e) + 1);
      continue;
    }
    if (want === "end") {
      const closers = /^[\s\]}]*$/.test(text.slice(i));
      say(i, i + 1, closers ? `There is one ${c} too many here.` : c === "," ? "There is a comma after the end." : "There is more text after the end. A JSON file holds one value.", c === "," && past(i + 1) >= n ? { label: "Remove the comma", changes: [{ from: i, to: i + 1, insert: "" }] } : undefined);
      return out;
    }
    const top = open[open.length - 1];
    if (c === "}" || c === "]") {
      if (!top) { say(i, i + 1, `There is one ${c} too many here.`); return out; }
      const closer = top.mark === "{" ? "}" : "]";
      if (c !== closer) { say(i, i + 1, `This closes with ${c}, but it was opened with ${top.mark} on line ${lineOf(text, top.at)}.`); return out; }
      if (comma >= 0 && (want === "name" || want === "value")) {
        if (!loose) say(comma, comma + 1, `There is a comma too many at the end of line ${lineOf(text, comma)}.`, { label: "Remove the comma", changes: [{ from: comma, to: comma + 1, insert: "" }] });
      } else if (want === "value") { say(i, i + 1, "A value is missing before this."); return out; }
      else if (want === "colon") { say(last.from, last.to, "This name has no value."); return out; }
      const pad = indentOf(line);
      if (line + pad.length === i && pad !== indentOf(top.line)) crooked = true;
      open.pop();
      i++;
      last = { from: i - 1, to: i, text: false };
      comma = -1;
      want = open.length ? "commaOrEnd" : "end";
      continue;
    }
    if (c === ",") {
      if (want === "commaOrEnd") { comma = i; i++; want = top?.mark === "{" ? "name" : "value"; continue; }
      // In { } nothing can be missing between two commas; in [ ] it could be a value.
      if (want === "name" || want === "nameOrEnd") { say(i, i + 1, "There is a comma too many here.", { label: "Remove the comma", changes: [{ from: i, to: i + 1, insert: "" }] }); i++; continue; }
      say(i, i + 1, want === "colon" ? "This name has no value." : "A value is missing before this comma.");
      return out;
    }
    if (c === ":") {
      if (want !== "colon") { say(i, i + 1, top?.mark === "[" ? "A name with a value needs { } around it, and this is inside [ ]." : "A colon is not expected here."); return out; }
      i++;
      want = "value";
      continue;
    }
    if (want === "colon") { say(last.from, last.to, "There is a colon missing after this name."); return out; }

    const inObject = top?.mark === "{";
    if (want === "commaOrEnd") {
      // The next thing must read as one whole thing, or this could be a text that ends early.
      const gap = text.slice(last.to, i), quoted = c === '"' ? stringEnd(i) : 0;
      WORD.lastIndex = i;
      const word = quoted ? "" : WORD.exec(text)?.[0] ?? "";
      const e = quoted || i + word.length, curly = c === "{" || c === "[";
      const sure = gap !== "" && quoted >= 0 && (inObject ? (c === '"' || c === "'" || NAME.test(word)) && (c === "'" || text[past(e)] === ":") : curly || c === "'" || ((c === '"' || NUMBER.test(word) || /^(true|false|null)$/.test(word)) && settled(e, false)));
      if (!sure) {
        if (last.text) say(last.to - 1, last.to, `This " ends the text early. A " inside a text is written as \\".`);
        else say(i, i + 1, "This is not expected here. A comma may be missing before it.");
        return out;
      }
      const a = lineOf(text, last.to), b = lineOf(text, i);
      say(last.from, last.to, a === b ? `There is a comma missing after this, on line ${a}.` : b === a + 1 ? `There is a comma missing between line ${a} and line ${b}.` : `There is a comma missing at the end of line ${a}.`, { label: "Add the comma", changes: [{ from: last.to, to: last.to, insert: "," }] });
      want = inObject ? "name" : "value";
      comma = -1;
    }

    const naming = want === "name" || want === "nameOrEnd";
    const next = (to: number, isText: boolean): Want => { last = { from: i, to, text: isText }; i = to; comma = -1; return naming ? "colon" : open.length ? "commaOrEnd" : "end"; };
    if (c === "{" || c === "[") {
      if (naming) { say(i, i + 1, "A name is missing before this."); return out; }
      open.push({ mark: c, at: i, line });
      i++;
      comma = -1;
      want = c === "{" ? "nameOrEnd" : "valueOrEnd";
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      const tabs: Change[] = [];
      for (;;) {
        const d = text[j];
        if (d === undefined || d === "\n" || d === "\r") { say(i, j, `This text is never closed: a " is missing on line ${lineOf(text, i)}.`); return out; }
        if (d === '"') break;
        if (d === "\t") tabs.push({ from: j, to: j + 1, insert: "\\t" });
        else if (d < " ") say(j, j + 1, "There is a character here that can't be seen and that JSON does not allow.");
        if (d === "\\") {
          const e = text[j + 1] ?? "";
          if (e === "u" ? !/^[0-9a-fA-F]{4}$/.test(text.slice(j + 2, j + 6)) : !(e && '"\\/bfnrt'.includes(e))) {
            if (!e || e === "\n" || e === "\r") { say(i, j + 1, `This text is never closed: a " is missing on line ${lineOf(text, i)}.`); return out; }
            say(j, j + 2, "A \\ in a text is written twice, as \\\\, unless it starts a sign such as \\n.");
          }
          j += 2;
          continue;
        }
        j++;
      }
      if (tabs.length) say(tabs[0]?.from ?? i, (tabs[0]?.from ?? i) + 1, "A tab inside a text is written as \\t.", { label: "Write it as \\t", changes: tabs });
      want = next(j + 1, true);
      continue;
    }
    if (c === "'" || c === "“" || c === "”") {
      const shut = c === "'" ? "'" : "”", e = lineEnd(text, i);
      let j = i + 1;
      while (j < e && text[j] !== shut && !(c !== "'" && (text[j] === '"' || text[j] === "“"))) j += text[j] === "\\" ? 2 : 1;
      const kind = c === "'" ? "single quotes" : "curly quotes";
      if (j >= e || !settled(j + 1, naming)) { say(i, i + 1, `JSON needs straight double quotes ("), and this starts with ${kind}.`); return out; }
      const inner = text.slice(i + 1, j).replace(/\\'/g, "'").replace(/\\[\s\S]|"/g, (m) => (m === '"' ? '\\"' : m));
      say(i, j + 1, `This text is in ${kind}. JSON needs double quotes.`, { label: "Use double quotes", changes: [{ from: i, to: i + 1, insert: '"' }, ...(inner === text.slice(i + 1, j) ? [] : [{ from: i + 1, to: j, insert: inner }]), { from: j, to: j + 1, insert: '"' }] });
      want = next(j + 1, true);
      continue;
    }
    WORD.lastIndex = i;
    const word = WORD.exec(text)?.[0];
    if (!word) { say(i, i + 1, `${c} is not expected here.`); return out; }
    const e = i + word.length;
    if (naming) {
      if (!settled(e, true) || !/^[\w$-]+$/.test(word)) { say(i, e, "A name in double quotes is missing here."); return out; }
      say(i, e, `The name ${short(word)} needs double quotes.`, { label: "Add the quotes", changes: [{ from: i, to: i, insert: '"' }, { from: e, to: e, insert: '"' }] });
    } else if (word !== "true" && word !== "false" && word !== "null" && !NUMBER.test(word)) {
      const as = Object.hasOwn(AS_JSON, word) ? AS_JSON[word] : undefined;
      if (as && settled(e, false)) say(i, e, `JSON writes ${word} as ${as}.`, { label: `Use ${as}`, changes: [{ from: i, to: e, insert: as }] });
      else {
        say(i, e, /^[-+.]?\d[\d.eE+-]*$/.test(word) ? `${short(word)} is not a number JSON can read.` : `${short(word)} is not in quotes, and it is not a number, true, false or null.`);
        if (!settled(e, false)) return out;
      }
    }
    want = next(e, false);
  }
  if (out.length >= PROBLEMS_MAX || (want === "end" && !open.length)) return out;
  if (!open.length && want === "value") return out; // nothing written yet
  let end = n;
  while (end > 0 && SPACE.test(text[end - 1] ?? "")) end--;
  const top = open[open.length - 1];
  if (!top) return out;
  if (want === "value" || want === "colon" || (want === "name" && comma >= 0 && !loose)) { say(end - 1, end, want === "name" ? "The file ends after a comma, where the next name should be." : "The file ends where a value should be."); return out; }
  const closer = (o: { mark: string }) => (o.mark === "{" ? "}" : "]");
  const missing = open.length;
  // Sure of the end only when every other bracket closes on the line it lines up with: else one is missing further up.
  let insert = "";
  for (const o of [...open].reverse()) insert += text.slice(o.at, end).includes("\n") ? `\n${indentOf(o.line)}${closer(o)}` : closer(o);
  const opened = lineOf(text, top.at);
  say(end - 1, end, crooked ? `The file ends before every bracket is closed. The ${top.mark} on line ${opened} is still open.` : missing === 1 ? `The file ends too early: the ${top.mark} on line ${opened} is never closed.` : `The file ends too early: ${missing} brackets are never closed, the last one opened on line ${opened}.`,
    crooked ? undefined : { label: missing === 1 ? `Add the ${closer(top)}` : `Add the ${missing} brackets`, changes: [{ from: end, to: end, insert }] });
  return out;
}

// ------------------------------------------------------------------ tables

/** A table in text: a quote that never ends, text after a closing quote, and rows with another number of cells than the rest. */
export function tableProblems(text: string, delim: string): Problem[] {
  const out: Problem[] = [], rows: { row: number; from: number; to: number; cells: number }[] = [], n = text.length;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0, row = 0;
  while (i < n) {
    row++;
    const from = i;
    let cells = 0;
    for (;;) {
      cells++;
      if (text[i] === '"') {
        const at = i;
        for (i++; ; i += 2) {
          i = text.indexOf('"', i);
          if (i < 0) { out.push({ from: at, to: Math.max(at + 1, lineEnd(text, at)), words: `This text is never closed: a " is missing. It starts in row ${row}.` }); return out; }
          if (text[i + 1] !== '"') break;
        }
        i++;
        const c = text[i];
        if (c !== undefined && c !== delim && c !== "\n" && c !== "\r") { out.push({ from: i - 1, to: i, words: `This " ends the cell early, in row ${row}. A " inside a cell in quotes is written twice.` }); return out; }
      } else while (i < n && text[i] !== delim && text[i] !== "\n") i++;
      if (text[i] !== delim) break;
      i++;
    }
    while (i < n && text[i] !== "\n") i++;
    const to = i > from && text[i - 1] === "\r" ? i - 1 : i;
    if (to > from) rows.push({ row, from, to, cells }); // an empty line is no row
    i++;
  }
  const count = new Map<number, number>();
  for (const r of rows) count.set(r.cells, (count.get(r.cells) ?? 0) + 1);
  const [cells, same] = [...count].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
  const odd = rows.filter((r) => r.cells !== cells);
  // A table only when nearly every row agrees: three at least, and no more than one in ten (or the only one) that does not.
  if (cells < 2 || same < 3 || (odd.length > 1 && odd.length * 10 > rows.length)) return out;
  const others = odd.length > 1 ? "most have" : "the others have";
  for (const r of odd.slice(0, PROBLEMS_MAX)) out.push({ from: r.from, to: r.to, words: `Row ${r.row} has ${r.cells} ${r.cells === 1 ? "cell" : "cells"}, ${others} ${cells}.` });
  return out;
}

// ------------------------------------------------------------------ YAML, and the details at the top of a Markdown file

const KEY = /^(?:"[^"]*"|'[^']*'|[A-Za-z_][\w .()/-]*?):(?=\s|$)\s*(.*)$/;
/** `- ` at the start, once or more: a list inside a list. */
const DASHES = /^(?:-\s+)+/;

/** Indentation only, and only in plain lines. The first thing beyond them (text over several lines, { } or [ ] left open, a template) ends the reading. */
export function yamlProblems(text: string, from = 0, to = text.length): Problem[] {
  const out: Problem[] = [];
  let levels: number[] = [], block = -1, plain: { indent: number } | null = null;
  const tabbed: { from: number; to: number }[] = [];
  let spaces = false;
  for (let at = from; at < to; ) {
    const end = Math.min(to, lineEnd(text, at)), line = text.slice(at, end), start = at;
    const nl = text.indexOf("\n", at);
    at = nl < 0 ? to : nl + 1;
    const lead = /^[ \t]*/.exec(line)?.[0] ?? "", rest = line.slice(lead.length).trimEnd();
    if (!rest) continue;
    if (block >= 0) { if (lead.includes("\t") || lead.length > block) continue; block = -1; }
    if (rest.startsWith("#")) continue;
    if (!lead && /^(---|\.\.\.)(\s|$)/.test(rest)) { levels = []; plain = null; if (rest.length > 3) break; continue; }
    const dashes = DASHES.exec(rest)?.[0] ?? (rest === "-" ? "-" : ""), body = rest.slice(dashes.length), key = KEY.exec(body);
    if (lead.includes("\t")) {
      if (!key && !dashes) break;
      tabbed.push({ from: start, to: start + lead.length });
      continue;
    }
    if (tabbed.length) { if (lead) spaces = true; continue; } // how the lines stand to each other is not known anymore
    if (!key && !dashes) break;
    if (lead) spaces = true;
    const indent = lead.length;
    if (plain && indent > plain.indent && key) { out.push({ from: start + indent, to: end, words: "This line is set further in than the one above it, which already has a value." }); return out; }
    let back = false;
    while (levels.length && (levels[levels.length - 1] ?? 0) > indent) { levels.pop(); back = true; }
    const under = levels[levels.length - 1];
    if (back && (under ?? -1) < indent) { out.push({ from: start + indent, to: end, words: "This line does not line up with any line above it." }); return out; }
    if (under === undefined || under < indent) levels.push(indent);
    const inner = indent + dashes.length;
    // Every dash of `- - name:` starts a level of its own, and so does the name after them.
    for (let k = 1; k < dashes.length; k++) if (dashes[k] === "-") levels.push(indent + k);
    if (dashes && key) levels.push(inner);
    const value = (key ? key[1] ?? "" : body).replace(/(^|\s+)#.*$/, "");
    if (/^[|>][+-]?\d*[+-]?$/.test(value)) { block = key && dashes ? inner : indent; plain = null; continue; }
    if (/^[[{&*!?%@`]/.test(value) || /\{\{|\{%/.test(value) || (/^["']/.test(value) && !/^("([^"\\]|\\.)*"|'([^']|'')*')$/.test(value))) {
      if (/^\[[^[\]{}"']*\]$/.test(value) || /^\{\}$/.test(value)) { plain = key ? { indent: dashes ? inner : indent } : null; continue; }
      break;
    }
    plain = key && value ? { indent: dashes ? inner : indent } : null;
  }
  const first = tabbed[0];
  if (first && !out.length) {
    const fix = spaces || tabbed.some((t) => /[^\t]/.test(text.slice(t.from, t.to))) ? undefined : { label: "Use spaces", changes: tabbed.map((t) => ({ ...t, insert: "  ".repeat(t.to - t.from) })) };
    out.push({ from: first.from, to: first.to, words: `${tabbed.length === 1 ? "This line is" : `${tabbed.length} lines are`} set in with a tab. YAML needs spaces.`, ...(fix ? { fix } : {}) });
  }
  return out;
}

/** The details between two --- lines at the top. */
export function frontProblems(text: string): Problem[] {
  const m = /^\uFEFF?---[ \t]*\r?\n/.exec(text);
  if (!m) return [];
  const close = /^(---|\.\.\.)[ \t]*\r?$/m, from = m[0].length, end = close.exec(text.slice(from));
  if (!end) {
    // A line of dashes at the top can also be a rule. With a detail right under it, it is not.
    const first = text.slice(from, lineEnd(text, from));
    return /^[A-Za-z_][\w-]*:(\s|$)/.test(first) ? [{ from: 0, to: 3, words: "The details at the top are never closed: a line with --- is missing after them." }] : [];
  }
  return yamlProblems(text, from, from + end.index);
}

/** What is wrong in the file, in the order of the text. `delim`: how a .csv separates its cells. */
export function problemsIn(kind: Kind, text: string, delim: (text: string) => string): Problem[] {
  const list = kind === "json" ? jsonProblems(text) : kind === "jsonc" ? jsonProblems(text, true) : kind === "tsv" ? tableProblems(text, "\t") : kind === "csv" ? tableProblems(text, delim(text)) : kind === "yaml" ? yamlProblems(text) : frontProblems(text);
  return list.sort((a, b) => a.from - b.from);
}
