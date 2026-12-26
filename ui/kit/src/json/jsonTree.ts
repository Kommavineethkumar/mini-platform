// JSON read into a compact tree (no imports, no view): one pass over the text into typed arrays, so a 10 MB answer costs a
// few flat arrays instead of a million objects, and every node keeps where it stands in the source. Nothing is converted on
// the way: a number is the text it was written as, and a value is only parsed when somebody asks for that one.
//
// Nodes are in the order they are written (a container before what it holds). Node 0 is a list that holds every top-level
// value. An ordinary text has one, node 1, and node 0 stays out of sight; JSON Lines has many, and node 0 is their list.

export type JsonKind = "object" | "array" | "string" | "number" | "boolean" | "null";
export type JsonPathPart = string | number;

const OBJECT = 1, ARRAY = 2, STRING = 3, NUMBER = 4, TRUE = 5, FALSE = 6, NULL = 7;
const KIND_BITS = 15, VALUE_ESCAPED = 16, KEY_ESCAPED = 32;
const KINDS: Record<number, JsonKind> = { [OBJECT]: "object", [ARRAY]: "array", [STRING]: "string", [NUMBER]: "number", [TRUE]: "boolean", [FALSE]: "boolean", [NULL]: "null" };

export interface JsonTree {
  readonly text: string;
  /** One JSON value on each line, shown as one list. */
  readonly lines: boolean;
  /** The node everything hangs from: 1, or 0 for JSON Lines. */
  readonly root: number;
  /** How many nodes there are, node 0 included. */
  readonly size: number;
  readonly bits: Uint8Array;
  /** Where the value is written: `text.slice(start, end)`. */
  readonly start: Int32Array;
  readonly end: Int32Array;
  /** Where the name before the value starts (its opening quote), or -1 for an item of a list. */
  readonly keyAt: Int32Array;
  readonly parent: Int32Array;
  /** The first node after this one and all it holds. */
  readonly after: Int32Array;
  readonly count: Int32Array;
  /** Its place among its parent's children, from 0. */
  readonly order: Int32Array;
}

export interface JsonProblem {
  /** One plain sentence. */
  message: string;
  offset: number;
  /** From 1. */
  line: number;
  column: number;
  /** The line it is on, cut around the place when it is long. */
  lineText: string;
  /** Where in `lineText` the place is. */
  lineMark: number;
}

export type JsonRead = { ok: true; tree: JsonTree } | { ok: false; empty: true } | { ok: false; empty: false; problem: JsonProblem };

export interface JsonReadOptions {
  /** true: each line is one value (.jsonl). false: the text is one value. Left out: one value, or lines when a second one follows on its own line. */
  lines?: boolean;
}

const isDigit = (c: number): boolean => c >= 48 && c <= 57;
const NAME_CHAR = /[\p{L}\p{N}_$.+-]/u;

const LINE_SHOWN = 160;

/** The line and column of an offset, with the line's own words. */
export function jsonPlace(text: string, offset: number): { line: number; column: number; lineText: string; lineMark: number } {
  const at = Math.max(0, Math.min(offset, text.length));
  let line = 1, from = 0;
  for (let i = text.indexOf("\n"); i >= 0 && i < at; i = text.indexOf("\n", i + 1)) { line++; from = i + 1; }
  if (from === 0 && text.charCodeAt(0) === 0xfeff) from = 1;
  let to = text.indexOf("\n", from);
  if (to < 0) to = text.length;
  if (to > from && text[to - 1] === "\r") to--;
  const column = Math.max(1, at - from + 1);
  if (to - from <= LINE_SHOWN) return { line, column, lineText: text.slice(from, to), lineMark: Math.max(0, Math.min(at, to) - from) };
  const a = Math.max(from, Math.min(at, to) - 60), b = Math.min(to, a + LINE_SHOWN);
  const head = a > from ? "…" : "";
  return { line, column, lineText: `${head}${text.slice(a, b)}${b < to ? "…" : ""}`, lineMark: Math.min(at, to) - a + head.length };
}

type Want = 0 | 1 | 2 | 3 | 4;
const VALUE: Want = 0, VALUE_OR_END: Want = 1, NAME: Want = 2, NAME_OR_END: Want = 3, AFTER: Want = 4;

/** Reads in steps, so a large text never holds up a keystroke: call `run` until it answers. */
export class JsonScan {
  private bits = new Uint8Array(1024);
  private start = new Int32Array(1024);
  private end = new Int32Array(1024);
  private keyAt = new Int32Array(1024);
  private parent = new Int32Array(1024);
  private after = new Int32Array(1024);
  private count = new Int32Array(1024);
  private order = new Int32Array(1024);
  private n = 1;
  private i: number;
  private want: Want = VALUE;
  private cur = 0;
  private key = -1;
  private keyBits = 0;
  private comma = -1;
  private lines: boolean;
  private answer: JsonRead | null = null;

  constructor(private readonly text: string, private readonly opts: JsonReadOptions = {}) {
    this.lines = opts.lines === true;
    this.i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
    this.bits[0] = ARRAY; this.parent[0] = -1; this.keyAt[0] = -1;
  }

  /** Reads for about `ms`, then answers the result, or null when there is more to read. */
  run(ms = Number.POSITIVE_INFINITY): JsonRead | null {
    if (this.answer) return this.answer;
    const until = ms === Number.POSITIVE_INFINITY ? ms : performance.now() + ms;
    while (!this.answer) {
      for (let k = 0; k < 4096 && !this.answer; k++) this.token();
      if (until !== Number.POSITIVE_INFINITY && performance.now() >= until) break;
    }
    return this.answer;
  }

  private fail(offset: number, message: string): void {
    this.answer = { ok: false, empty: false, problem: { message, offset, ...jsonPlace(this.text, offset) } };
  }

  private grow(): void {
    const size = this.n * 2;
    const more = (a: Int32Array) => { const b = new Int32Array(size); b.set(a); return b; };
    const bits = new Uint8Array(size); bits.set(this.bits); this.bits = bits;
    this.start = more(this.start); this.end = more(this.end); this.keyAt = more(this.keyAt); this.parent = more(this.parent);
    this.after = more(this.after); this.count = more(this.count); this.order = more(this.order);
  }

  private add(bits: number, from: number, to: number): number {
    if (this.n === this.bits.length) this.grow();
    const at = this.n++, cur = this.cur;
    this.bits[at] = bits | this.keyBits;
    this.start[at] = from; this.end[at] = to; this.keyAt[at] = this.key; this.parent[at] = cur; this.after[at] = at + 1; this.count[at] = 0;
    this.order[at] = this.count[cur]++;
    this.key = -1; this.keyBits = 0;
    return at;
  }

  private token(): void {
    const text = this.text, n = text.length;
    let i = this.i, c = text.charCodeAt(i);
    const from = i;
    let broke = false;
    while (c === 32 || c === 10 || c === 13 || c === 9) { if (c === 10) broke = true; c = text.charCodeAt(++i); }
    this.i = i;
    if (broke && this.opts.lines && this.cur !== 0) { this.fail(text.indexOf("\n", from), "This line ends before its value is finished. Each line holds one whole value."); return; }
    if (i >= n) { this.finish(); return; }

    if (this.want === AFTER) {
      if (this.cur === 0) { this.next(c, broke); return; }
      const object = (this.bits[this.cur] & KIND_BITS) === OBJECT;
      if (c === 44) { this.comma = i; this.i = i + 1; this.want = object ? NAME : VALUE; return; }
      if (c === 125 || c === 93) { this.close(c, object); return; }
      this.unexpectedAfter(i, c, object);
      return;
    }
    if (c === 125 || c === 93) {
      const object = (this.bits[this.cur] & KIND_BITS) === OBJECT;
      if (this.cur !== 0 && this.comma >= 0) { this.fail(this.comma, "There is a comma here with nothing after it."); return; }
      if (this.want === VALUE && this.cur !== 0) { this.fail(i, "A value is missing here."); return; }
      this.close(c, object);
      return;
    }
    if (this.want === NAME || this.want === NAME_OR_END) { this.name(i, c); return; }
    this.value(i, c);
  }

  private finish(): void {
    const n = this.text.length;
    if (this.cur !== 0) {
      const what = (this.bits[this.cur] & KIND_BITS) === OBJECT ? "object" : "list";
      this.fail(n, `The text ends before this ${what} is closed. It was opened on line ${jsonPlace(this.text, this.start[this.cur]).line}.`);
      return;
    }
    if (this.n === 1) { this.answer = { ok: false, empty: true }; return; }
    this.end[0] = n; this.after[0] = this.n;
    const cut = (a: Int32Array) => a.subarray(0, this.n);
    this.answer = { ok: true, tree: { text: this.text, lines: this.lines, root: this.lines ? 0 : 1, size: this.n, bits: this.bits.subarray(0, this.n), start: cut(this.start), end: cut(this.end), keyAt: cut(this.keyAt), parent: cut(this.parent), after: cut(this.after), count: cut(this.count), order: cut(this.order) } };
  }

  /** Something after a whole top-level value: the next line of JSON Lines, or a slip. */
  private next(c: number, broke: boolean): void {
    if (c === 125 || c === 93) { this.fail(this.i, `There is one ${String.fromCharCode(c)} too many here.`); return; }
    const first = this.bits[1] & KIND_BITS;
    if (!this.lines && this.opts.lines !== false && broke && (c === 123 || c === 91) && (first === OBJECT || first === ARRAY)) this.lines = true;
    if (!this.lines) { this.fail(this.i, c === 44 ? "There is a comma after the end." : "There is more text after the end. A JSON file holds one value."); return; }
    if (!broke) { this.fail(this.i, "There is more on this line after its value. Each line holds one value."); return; }
    this.want = VALUE;
  }

  private close(c: number, object: boolean): void {
    if (this.cur === 0) { this.fail(this.i, `There is one ${String.fromCharCode(c)} too many here.`); return; }
    if ((c === 125) !== object) { this.fail(this.i, `This closes with ${String.fromCharCode(c)}, but it was opened with ${object ? "{" : "["} on line ${jsonPlace(this.text, this.start[this.cur]).line}.`); return; }
    this.end[this.cur] = ++this.i;
    this.after[this.cur] = this.n;
    this.cur = this.parent[this.cur];
    this.want = AFTER;
  }

  private unexpectedAfter(i: number, c: number, object: boolean): void {
    if (c === 47) { this.fail(i, "JSON has no comments."); return; }
    if (c === 58) { this.fail(i, object ? "There is a second colon here." : "A name with a value needs { } around it, and this is inside [ ]."); return; }
    const last = this.n - 1, before = this.text[i - 1];
    if (before === '"' && this.end[last] === i) { this.fail(i - 1, `This " ends the text early. A " inside a text is written as \\".`); return; }
    this.fail(i, "A comma is missing before this.");
  }

  private name(i: number, c: number): void {
    if (c !== 34) {
      if (c === 39 || c === 0x201c || c === 0x201d) this.fail(i, "Names need straight double quotes.");
      else if (c === 44) this.fail(i, "There is a comma too many here.");
      else if (c === 47) this.fail(i, "JSON has no comments.");
      else { const word = this.word(i); this.fail(i, word ? `The name ${word} needs double quotes around it.` : "A name in double quotes is missing here."); }
      return;
    }
    const to = this.string(i);
    if (to < 0) return;
    this.key = i; this.keyBits = this.escaped ? KEY_ESCAPED : 0;
    let j = to, d = this.text.charCodeAt(j);
    while (d === 32 || d === 10 || d === 13 || d === 9) d = this.text.charCodeAt(++j);
    if (d !== 58) { this.fail(j, j >= this.text.length ? "The text ends after a name, before its value." : "A colon is missing after the name before this."); return; }
    this.i = j + 1; this.comma = -1; this.want = VALUE;
  }

  private value(i: number, c: number): void {
    this.comma = -1;
    if (c === 34) {
      const to = this.string(i);
      if (to < 0) return;
      this.add(STRING | (this.escaped ? VALUE_ESCAPED : 0), i, to);
      this.i = to; this.want = AFTER;
      return;
    }
    if (c === 123 || c === 91) {
      this.cur = this.add(c === 123 ? OBJECT : ARRAY, i, i);
      this.i = i + 1; this.want = c === 123 ? NAME_OR_END : VALUE_OR_END;
      return;
    }
    if (c === 45 || isDigit(c)) { this.number(i, c); return; }
    const text = this.text;
    for (const [word, bits] of WORDS) {
      if (text.startsWith(word, i) && !NAME_CHAR.test(text[i + word.length] ?? " ")) { this.add(bits, i, i + word.length); this.i = i + word.length; this.want = AFTER; return; }
    }
    if (c === 39) this.fail(i, "JSON needs double quotes, and this starts with a single one.");
    else if (c === 0x201c || c === 0x201d) this.fail(i, `JSON needs straight double quotes ("), and this starts with a curly one.`);
    else if (c === 44) this.fail(i, "A value is missing before this comma.");
    else if (c === 58) this.fail(i, "A colon is not expected here.");
    else if (c === 47) this.fail(i, "JSON has no comments.");
    else {
      const word = this.word(i), low = word.toLowerCase();
      if (/^[+.]/.test(word)) this.fail(i, `A number can't start with ${word[0]} in JSON.`);
      else if (low === "true" || low === "false" || low === "null") this.fail(i, `${word} is written in small letters in JSON: ${low}.`);
      else if (word) this.fail(i, `${word} is not a JSON value. Text needs double quotes around it.`);
      else this.fail(i, `${String.fromCodePoint(text.codePointAt(i) ?? 32)} is not expected here.`);
    }
  }

  private word(i: number): string {
    let j = i;
    while (j < this.text.length && j - i < 25 && NAME_CHAR.test(this.text[j])) j++;
    return j - i > 24 ? `${this.text.slice(i, i + 23)}…` : this.text.slice(i, j);
  }

  private number(i: number, c: number): void {
    const text = this.text;
    let j = i, d = c;
    if (d === 45) d = text.charCodeAt(++j);
    if (!isDigit(d)) { this.fail(i, "A number is missing after this minus sign."); return; }
    if (d === 48) { d = text.charCodeAt(++j); if (isDigit(d)) { this.fail(i, "A number can't start with 0 in JSON. Put double quotes around it to keep the 0."); return; } }
    else while (isDigit(d)) d = text.charCodeAt(++j);
    if (d === 46) { d = text.charCodeAt(++j); if (!isDigit(d)) { this.fail(i, "This number ends with a point. Digits are missing after it."); return; } while (isDigit(d)) d = text.charCodeAt(++j); }
    if (d === 101 || d === 69) {
      d = text.charCodeAt(++j);
      if (d === 43 || d === 45) d = text.charCodeAt(++j);
      if (!isDigit(d)) { this.fail(i, "This number is not finished."); return; }
      while (isDigit(d)) d = text.charCodeAt(++j);
    }
    if (j < text.length && NAME_CHAR.test(text[j])) { this.fail(i, `${this.word(i)} is not a number JSON can hold. Text needs double quotes around it.`); return; }
    this.add(NUMBER, i, j);
    this.i = j; this.want = AFTER;
  }

  /** Whether the string `string()` just read has a \ in it. */
  private escaped = false;
  /** The offset after the closing quote, or -1 once it has failed. */
  private string(i: number): number {
    const text = this.text, n = text.length;
    this.escaped = false;
    for (let j = i + 1; j < n; j++) {
      const c = text.charCodeAt(j);
      if (c === 34) return j + 1;
      if (c === 92) {
        this.escaped = true;
        const e = text.charCodeAt(++j);
        if (e === 117) { if (!/^[0-9a-fA-F]{4}$/.test(text.slice(j + 1, j + 5))) { this.fail(j - 1, "A \\u in a text needs four digits or letters from a to f after it."); return -1; } j += 4; }
        else if (!(e === 34 || e === 92 || e === 47 || e === 98 || e === 102 || e === 110 || e === 114 || e === 116)) { this.fail(j - 1, "A \\ in a text is written twice, as \\\\, unless it starts a sign such as \\n."); return -1; }
      } else if (c < 32) {
        this.fail(c === 10 || c === 13 ? i : j, c === 10 || c === 13 ? "This text is not closed before its line ends." : c === 9 ? "A tab inside a text is written as \\t." : "There is a character here that can't be seen and that JSON does not allow.");
        return -1;
      }
    }
    this.fail(i, "This text is never closed.");
    return -1;
  }
}
const WORDS: readonly (readonly [string, number])[] = [["true", TRUE], ["false", FALSE], ["null", NULL]];

/** The whole text at once. For a text that may be large and is on its way to a screen, use `JsonScan` in steps. */
export const readJson = (text: string, opts?: JsonReadOptions): JsonRead => new JsonScan(text, opts).run() as JsonRead;

// ------------------------------------------------------------------ one node

export const jsonKind = (t: JsonTree, node: number): JsonKind => KINDS[t.bits[node] & KIND_BITS];
export const holds = (t: JsonTree, node: number): boolean => (t.bits[node] & KIND_BITS) <= ARRAY;
const isObject = (t: JsonTree, node: number): boolean => (t.bits[node] & KIND_BITS) === OBJECT;
export const rawOf = (t: JsonTree, node: number): string => t.text.slice(t.start[node], t.end[node]);

/** The offset of the quote that closes the text opened at `at`. */
function closing(text: string, at: number): number {
  let j = at + 1;
  for (;;) {
    const c = text.charCodeAt(j);
    if (c === 34 || Number.isNaN(c)) return j;
    j += c === 92 ? 2 : 1;
  }
}

/** The name before the value as a program reads it, or null for an item of a list and for the top. */
export function keyOf(t: JsonTree, node: number): string | null {
  const at = t.keyAt[node];
  if (at < 0) return null;
  const to = closing(t.text, at);
  return t.bits[node] & KEY_ESCAPED ? (JSON.parse(t.text.slice(at, to + 1)) as string) : t.text.slice(at + 1, to);
}

/** A text value as a program reads it. With `most`, only about its first `most` characters. */
export function textOf(t: JsonTree, node: number, most = Number.POSITIVE_INFINITY): string {
  const from = t.start[node] + 1, to = t.end[node] - 1;
  if (!(t.bits[node] & VALUE_ESCAPED)) return t.text.slice(from, Math.min(to, from + most));
  if (to - from <= most) return JSON.parse(t.text.slice(from - 1, to + 1)) as string;
  // A cut must not fall inside an escape: step from sign to sign.
  let j = from;
  while (j - from < most) j += t.text.charCodeAt(j) !== 92 ? 1 : t.text.charCodeAt(j + 1) === 117 ? 6 : 2;
  return JSON.parse(`"${t.text.slice(from, Math.min(j, to))}"`) as string;
}

/** The value as a program reads it. A number that JavaScript can't hold exactly loses digits here; `rawOf` never does. */
export function valueAt(t: JsonTree, node: number): unknown {
  if (node !== 0) return JSON.parse(rawOf(t, node));
  return childrenOf(t, 0).reduce<unknown[]>((all, c) => { all.push(JSON.parse(rawOf(t, c))); return all; }, []);
}

export function depthOf(t: JsonTree, node: number): number { let d = 0; for (let p = node; p !== t.root; p = t.parent[p]) d++; return d; }

interface Asked { children: Map<number, Int32Array>; names: Map<number, Map<string, number>>; twice: Map<number, ReadonlySet<number> | null> }
const asked = new WeakMap<JsonTree, Asked>();
const askedOf = (t: JsonTree): Asked => { let a = asked.get(t); if (!a) { a = { children: new Map(), names: new Map(), twice: new Map() }; asked.set(t, a); } return a; };

export function childrenOf(t: JsonTree, node: number): Int32Array {
  const kept = askedOf(t).children, had = kept.get(node);
  if (had) return had;
  const out = new Int32Array(t.count[node]);
  for (let c = node + 1, i = 0; i < out.length; c = t.after[c]) out[i++] = c;
  if (out.length > 32) kept.set(node, out);
  return out;
}

/** The names of an object with the value each one ends up with: the last, when a name is written twice, as programs read it. */
function namesOf(t: JsonTree, node: number): Map<string, number> {
  const kept = askedOf(t).names, had = kept.get(node);
  if (had) return had;
  const out = new Map<string, number>();
  for (const c of childrenOf(t, node)) out.set(keyOf(t, c) ?? "", c);
  if (kept.size > 2000) kept.clear();
  kept.set(node, out);
  return out;
}

/** Whether this value's name is written more than once in its object. */
export function isTwice(t: JsonTree, node: number): boolean {
  const up = t.parent[node];
  if (up < 0 || t.keyAt[node] < 0) return false;
  const kept = askedOf(t).twice;
  let twice = kept.get(up);
  if (twice === undefined) {
    const names = namesOf(t, up);
    twice = null;
    if (names.size < t.count[up]) {
      const again = new Set<string>(), seen = new Set<string>(), nodes = new Set<number>();
      for (const c of childrenOf(t, up)) { const k = keyOf(t, c) ?? ""; if (seen.has(k)) again.add(k); seen.add(k); }
      for (const c of childrenOf(t, up)) if (again.has(keyOf(t, c) ?? "")) nodes.add(c);
      twice = nodes;
    }
    kept.set(up, twice);
  }
  return twice?.has(node) ?? false;
}

// ------------------------------------------------------------------ paths

export function partsOf(t: JsonTree, node: number): JsonPathPart[] {
  const out: JsonPathPart[] = [];
  for (let p = node; p !== t.root; p = t.parent[p]) out.push(keyOf(t, p) ?? t.order[p]);
  return out.reverse();
}

const DOT_NAME = /^[\p{L}_$][\p{L}\p{N}_$]*$/u, PLAIN_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** One step of a path as a developer writes it: `[0]`, `.user`, `["first name"]`. */
export const pathStep = (part: JsonPathPart, first: boolean): string => (typeof part === "number" ? `[${part}]` : DOT_NAME.test(part) && !(first && part === "$") ? `${first ? "" : "."}${part}` : `[${JSON.stringify(part)}]`);
/** `items[0].user["first name"]`; the top itself is an empty string. */
export const formatPath = (parts: readonly JsonPathPart[]): string => parts.map((p, i) => pathStep(p, i === 0)).join("");
/** `$.items[0].user["first name"]` */
export const formatJsonPath = (parts: readonly JsonPathPart[]): string => `$${parts.map((p) => (typeof p === "number" ? `[${p}]` : PLAIN_NAME.test(p) ? `.${p}` : `[${JSON.stringify(p)}]`)).join("")}`;

/** Reads both forms back, `$…` or not, with either kind of quotes. Null when it is not a path to one place. */
export function parsePath(path: string): JsonPathPart[] | null {
  const s = path.trim(), out: JsonPathPart[] = [];
  let i = s[0] === "$" && (s.length === 1 || s[1] === "." || s[1] === "[") ? 1 : 0;
  while (i < s.length) {
    if (s[i] === "[") {
      const number = /^\[\s*(\d+)\s*\]/.exec(s.slice(i, i + 24));
      if (number) { out.push(Number(number[1])); i += number[0].length; continue; }
      const q = s[i + 1];
      if (q !== '"' && q !== "'") return null;
      let j = i + 2;
      while (j < s.length && s[j] !== q) j += s[j] === "\\" ? 2 : 1;
      if (s[j + 1] !== "]") return null;
      const inner = s.slice(i + 2, j);
      try { out.push(JSON.parse(`"${q === "'" ? inner.replace(/\\'/g, "'").replace(/(^|[^\\])"/g, '$1\\"') : inner}"`) as string); } catch { return null; }
      i = j + 2;
      continue;
    }
    if (s[i] === ".") i++; else if (i > 0) return null;
    const word = /^[^.[\]\s"'*?@()]+/.exec(s.slice(i))?.[0];
    if (!word) return null;
    out.push(word); i += word.length;
  }
  return out;
}

/** The node a path leads to, or -1. */
export function findPath(t: JsonTree, path: string | readonly JsonPathPart[]): number {
  const parts = typeof path === "string" ? parsePath(path) : path;
  if (!parts) return -1;
  let at = t.root;
  for (const part of parts) {
    if (!holds(t, at)) return -1;
    if (isObject(t, at)) { const c = namesOf(t, at).get(String(part)); if (c === undefined) return -1; at = c; }
    else {
      const i = typeof part === "number" ? part : /^\d+$/.test(part) ? Number(part) : -1;
      if (i < 0 || i >= t.count[at]) return -1;
      at = childrenOf(t, at)[i];
    }
  }
  return at;
}

/** The innermost value written around `offset`, its name included; the top when the offset is in none. */
export function nodeAt(t: JsonTree, offset: number): number {
  const from = (n: number) => (t.keyAt[n] >= 0 ? t.keyAt[n] : t.start[n]);
  let a = 1, b = t.size - 1;
  while (a < b) { const m = (a + b + 1) >> 1; if (from(m) <= offset) a = m; else b = m - 1; }
  while (a > t.root && t.end[a] < offset) a = t.parent[a];
  return Math.max(a, t.root);
}

// ------------------------------------------------------------------ what a folded row says

/** Names that tell one thing from another, best first. Compared without capitals, _ and -. */
const TELLING = ["name", "title", "label", "fullname", "displayname", "username", "login", "id", "key", "code", "slug", "sku", "status", "state", "type", "kind", "method", "url", "path", "email", "message", "text", "value", "date"];
const SHORT = 48;

/** The two or three simple values that say most about what a folded row holds. */
export function tellingOf(t: JsonTree, node: number, most = 3): number[] {
  if (!isObject(t, node)) {
    // A short list of simple values says itself; a longer or a deeper one is its count.
    const all = t.count[node] <= 6 ? [...childrenOf(t, node)] : [];
    return all.length && all.every((c) => !holds(t, c) && t.end[c] - t.start[c] <= 24) ? all : [];
  }
  const found: { node: number; rank: number }[] = [];
  let c = node + 1;
  for (let i = 0; i < Math.min(t.count[node], 60); i++, c = t.after[c]) {
    const size = t.end[c] - t.start[c];
    if (holds(t, c) || (t.bits[c] & KIND_BITS) === NULL || size <= 2 && (t.bits[c] & KIND_BITS) === STRING || size > 400) continue;
    const rank = TELLING.indexOf((keyOf(t, c) ?? "").toLowerCase().replace(/[_-]/g, ""));
    found.push({ node: c, rank: rank < 0 ? (size > SHORT ? 2000 : 1000) + i : rank });
  }
  found.sort((a, b) => a.rank - b.rank);
  // Two good names are enough: a third row only joins when it is one of them too.
  const good = found.filter((f) => f.rank < 1000);
  return (good.length >= 2 ? good : found).slice(0, good.length >= 2 ? most : 2).map((f) => f.node);
}

export const countWords = (t: JsonTree, node: number): string => {
  const n = t.count[node], one = isObject(t, node) ? "field" : node === 0 ? "line" : "item";
  return n === 0 ? (isObject(t, node) ? "No fields" : "No items") : `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;
};

// ------------------------------------------------------------------ what is open

/** More rows than this are not opened by one press of "open all" or "open a level". */
export const ROWS_MAX = 400_000;

/** The nodes on show, in order, for what is open. */
export function rowsOf(t: JsonTree, open: Uint8Array): Int32Array {
  let out = new Int32Array(256), n = 0;
  for (let i = t.root; i < t.size;) {
    if (n === out.length) { const more = new Int32Array(n * 2); more.set(out); out = more; }
    out[n++] = i;
    i = open[i] ? i + 1 : t.after[i];
  }
  return out.subarray(0, n);
}

/** The place of `node` in `rows`, or -1 when something around it is folded. */
export function rowOf(rows: Int32Array, node: number): number {
  let a = 0, b = rows.length - 1;
  while (a <= b) { const m = (a + b) >> 1; if (rows[m] === node) return m; if (rows[m] < node) a = m + 1; else b = m - 1; }
  return -1;
}

/** Opens one more level under `node`: every folded row in sight there. False, with nothing changed, when that would be too many rows. */
export function openLevel(t: JsonTree, open: Uint8Array, node = t.root): boolean {
  const add: number[] = [];
  let more = 0;
  for (let i = node, to = t.after[node]; i < to;) {
    if (holds(t, i) && t.count[i] && !open[i]) { add.push(i); more += t.count[i]; i = t.after[i]; } else i++;
  }
  if (rowsOf(t, open).length + more > ROWS_MAX) return false;
  for (const i of add) open[i] = 1;
  return true;
}

/** Everything under `node`, or as many levels of it as ROWS_MAX allows. Answers whether it was everything. */
export function openAll(t: JsonTree, open: Uint8Array, node = t.root): boolean {
  if (rowsOf(t, open).length + t.after[node] - node <= ROWS_MAX) { for (let i = node; i < t.after[node]; i++) if (holds(t, i) && t.count[i]) open[i] = 1; return true; }
  for (;;) { const was = rowsOf(t, open).length; if (!openLevel(t, open, node)) return false; if (rowsOf(t, open).length === was) return true; }
}

/** What is open at first: `levels` of them, everything, or (left out) as much as fits on one screen. */
export function firstOpen(t: JsonTree, levels?: number | "all"): Uint8Array {
  const open = new Uint8Array(t.size);
  if (levels === "all") { openAll(t, open); return open; }
  if (levels !== undefined) { for (let i = 0; i < levels; i++) if (!openLevel(t, open)) break; return open; }
  if (holds(t, t.root)) open[t.root] = 1;
  for (let i = 0; i < 6; i++) {
    const next = open.slice();
    if (!openLevel(t, next) || rowsOf(t, next).length > 36) break;
    open.set(next);
  }
  return open;
}

/** The node of `to` at the same path as each asked node of `from`, for a text that changed a little. -1 where it is gone. */
export function samePlace(from: JsonTree, to: JsonTree, node: number): number { return node < 0 ? -1 : findPath(to, partsOf(from, node)); }

/** What was open stays open in the new tree. Costs what was open, not what the file holds. */
export function carryOpen(from: JsonTree, open: Uint8Array, to: JsonTree): Uint8Array {
  const out = new Uint8Array(to.size), pairs: [number, number][] = [[from.root, to.root]];
  for (let pair = pairs.pop(); pair; pair = pairs.pop()) {
    const [a, b] = pair;
    if (!open[a] || !holds(to, b)) continue;
    out[b] = 1;
    const object = isObject(from, a);
    if (object !== isObject(to, b)) continue;
    const other = childrenOf(to, b);
    for (const c of childrenOf(from, a)) {
      if (!open[c]) continue;
      const d = object ? namesOf(to, b).get(keyOf(from, c) ?? "") : other[from.order[c]];
      if (d !== undefined) pairs.push([c, d]);
    }
  }
  return out;
}

// ------------------------------------------------------------------ search

export const plainWords = (words: string): RegExp => new RegExp(words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");

/** Every node whose name or simple value holds `words` (capitals do not matter), in order; also the node a typed path leads to. */
export function searchTree(t: JsonTree, words: string): Int32Array {
  if (!words) return new Int32Array(0);
  const hits: number[] = [], re = plainWords(words), text = t.text, len = words.length;
  const from = (p: number) => (t.keyAt[p] >= 0 ? t.keyAt[p] : t.start[p]);
  let p = 1, escapes = false;
  for (let i = 1; i < t.size && !escapes; i++) if (t.bits[i] & (VALUE_ESCAPED | KEY_ESCAPED)) escapes = true;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const at = m.index, to = at + len;
    while (p + 1 < t.size && from(p + 1) <= at) p++;
    const kind = t.bits[p] & KIND_BITS, key = t.keyAt[p];
    const inValue = kind > ARRAY && (kind === STRING ? at > t.start[p] && to < t.end[p] : at >= t.start[p] && to <= t.end[p]) && !(t.bits[p] & VALUE_ESCAPED);
    const inKey = key >= 0 && at > key && at < t.start[p] && to <= closing(text, key) && !(t.bits[p] & KEY_ESCAPED);
    if (inValue || inKey) { hits.push(p); re.lastIndex = Math.max(to, kind > ARRAY ? t.end[p] : t.start[p]); } else re.lastIndex = at + 1;
  }
  const extra: number[] = [];
  if (escapes) {
    // Where the source has a \ the words are looked for in what it says, not in how it is written.
    const low = words.toLowerCase();
    for (let i = 1; i < t.size; i++) {
      const b = t.bits[i];
      if ((b & VALUE_ESCAPED && textOf(t, i).toLowerCase().includes(low)) || (b & KEY_ESCAPED && (keyOf(t, i) ?? "").toLowerCase().includes(low))) extra.push(i);
    }
  }
  if (/[.[$]/.test(words)) { const at = findPath(t, words); if (at > 0) extra.push(at); }
  if (!extra.length) return Int32Array.from(hits);
  return Int32Array.from(new Set([...hits, ...extra])).sort();
}
