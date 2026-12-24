// Labs: A helper's work, told in order (`labsHelperStory`). Where each figure in a helper's answer was read.
//
// A helper reads things (files, pages, a command's output) and then writes an answer with figures in it. This finds each
// figure of the answer in what the helper really read, so a person can press "$48,200" and see the line it came from. It
// is plain matching on what the run already stored: no model is asked, nothing is read again and nothing is sent. So it
// says only what it knows: "read here" for a match, "not in what it read" when every read is held whole and none has it,
// and nothing at all when a read is held only in part. A match says the figure stands in that line, not that the answer
// used it well: the line is shown, and the person judges. Pure.

export type FigureKind = "number" | "percent" | "time" | "date" | "name";

/** Something the helper read: its task, or the result of one step. */
export interface Read {
  /** The step it is from; absent for the task itself. */
  stepId?: string;
  name: string;
  lines: readonly string[];
  /** The whole result is held here. */
  whole: boolean;
  /** Not read but written by the helper itself: what it typed into a command or asked for. */
  own?: boolean;
}

export interface Hit {
  read: Read;
  /** The line it stands in, cut to a readable length around it. */
  before: string;
  match: string;
  after: string;
}

export interface Figure {
  /** The words as the answer has them. */
  text: string;
  kind: FigureKind;
  hits: readonly Hit[];
  /**
   * `read`: found in something it read. `own`: only in what it wrote itself (a time it typed into a command). `absent`: every
   * read is held whole and none has it. `unsure`: nothing found, but something is not held whole.
   */
  verdict: "read" | "own" | "absent" | "unsure";
}

interface Token { kind: FigureKind; key: string; value: number; unit: number; at: number; end: number; text: string }

const NOT_AFTER = "(?<![\\w.,/#]|\\w-|\\d:)";
const NOT_BEFORE = "(?!\\w|[.,:]\\d)";
const TOKEN = new RegExp(
  `${NOT_AFTER}(?:(\\d{4}-\\d{2}-\\d{2})|(\\d{1,2}:\\d{2}(?::\\d{2})?)|([$€£₹¥]\\s?)?(\\d{1,3}(?:,\\d{2,3})+|\\d+)(\\.\\d+)?(?:(?:\\s?(k|thousand|million|bn|billion)|(m|b))(?!\\w))?(\\s?%|\\spercent(?!\\w))?)${NOT_BEFORE}`,
  "gi",
);
const TIMES: Readonly<Record<string, number>> = { k: 1e3, thousand: 1e3, million: 1e6, m: 1e6, bn: 1e9, billion: 1e9, b: 1e9 };

/** Every number, share, time and date in a text. `m` and `b` are millions and billions only after a currency ("3m" is three minutes). */
export function tokensIn(text: string): Token[] {
  const out: Token[] = [];
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(text); m; m = TOKEN.exec(text)) {
    let raw = m[0];
    const [, date, time, money, whole = "", part = "", word, letter, percent] = m;
    const base = { at: m.index, value: 0, unit: 0 };
    if (date) { out.push({ ...base, kind: "date", key: date, end: m.index + raw.length, text: raw }); continue; }
    if (time) { out.push({ ...base, kind: "time", key: time.padStart(time.length + (time.indexOf(":") === 1 ? 1 : 0), "0"), end: m.index + raw.length, text: raw }); continue; }
    const scale = word ?? (money ? letter : undefined);
    // "3m" with no currency: the letter is not part of the figure.
    if (letter && !money) raw = raw.slice(0, raw.toLowerCase().lastIndexOf(letter.toLowerCase())).trimEnd();
    const times = scale ? TIMES[scale.toLowerCase()] ?? 1 : 1;
    const value = Number(whole.replace(/,/g, "") + part) * times;
    if (!Number.isFinite(value)) continue;
    const unit = times / 10 ** Math.max(0, part.length - 1);
    out.push({ at: m.index, end: m.index + raw.length, text: raw, value, unit, key: String(value), kind: percent ? "percent" : "number" });
  }
  return out;
}

/** A figure worth checking: a bare 0 to 9 stands in almost anything, and a bare year is a date rather than a finding. */
function worth(t: Token): boolean {
  if (t.kind !== "number") return true;
  const bare = /^\d+$/.test(t.text);
  return !(bare && (t.value < 10 || (t.text.length === 4 && t.value >= 1900 && t.value < 2100)));
}

/** The same figure: the same words for a time or date, else the same value to the places the answer gives ("48.2k" is 48,213). */
function same(a: Token, s: Token): boolean {
  if (a.kind !== s.kind) return false;
  if (a.kind === "time") return a.key === s.key || s.key.startsWith(`${a.key}:`);
  if (a.kind === "date") return a.key === s.key;
  if (a.key === s.key) return true;
  return a.unit < Math.abs(a.value) * 0.06 && Math.abs(Math.round(s.value / a.unit) * a.unit - a.value) < a.unit / 1e6;
}

const MAX_LINES = 6000;
const MAX_LINE = 2000;
const rec = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const scalar = (v: unknown): boolean => typeof v === "string" || typeof v === "number" || typeof v === "boolean";

/** The cells of a line of comma or tab separated values, or undefined when it reads as prose. */
function cellsOf(line: string): string[] | undefined {
  const by = line.includes("\t") ? "\t" : /,(?! )/.test(line) && !/, /.test(line.replace(/"[^"]*"/g, "")) ? "," : "";
  if (!by) return undefined;
  const cells: string[] = [];
  let cur = "", quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (ch === by && !quoted) { cells.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  return [...cells, cur.trim()];
}

/** Rows of a table written as text, each with its columns' names, so "report-builder,22,61300" says what 61300 is. Other lines as they are. */
function tableRows(lines: string[]): string[] {
  let head: string[] | undefined;
  return lines.map((line) => {
    const cells = cellsOf(line);
    if (!cells) { if (line.trim()) head = undefined; return line; }
    if (head?.length === cells.length) { const h = head; return cells.map((x, i) => `${h[i]}: ${x}`).join(" · "); }
    if (cells.every((x) => x && !/^[\d.,%$€£₹¥-]+$/.test(x))) { head = cells; return cells.join(" · "); }
    return line;
  });
}

/**
 * A result as lines a person can read: text by its own lines, a record as "name: value" pairs on one line, so a row of a
 * table stays one row. A result the store cut (`_truncated`) is read as far as it goes.
 */
export function linesOf(output: unknown): string[] {
  const out: string[] = [];
  const add = (s: string) => {
    for (const line of tableRows(s.split(/\r?\n/))) if (line.trim() && out.length < MAX_LINES) out.push(line.trim().slice(0, MAX_LINE));
  };
  const walk = (v: unknown, name: string, depth: number) => {
    if (out.length >= MAX_LINES || v === null || v === undefined) return;
    if (scalar(v)) { add(name && !String(v).includes("\n") ? `${name}: ${String(v)}` : String(v)); return; }
    if (depth > 6) return;
    if (Array.isArray(v)) {
      if (v.length && v.every(scalar)) add(name ? `${name}: ${v.map(String).join(", ")}` : v.map(String).join(", "));
      else for (const x of v) walk(x, "", depth + 1);
      return;
    }
    const o = v as Record<string, unknown>;
    if (o._truncated === true && typeof o.preview === "string") {
      add(o.preview.replace(/\\n/g, "\n").replace(/\},\s*\{/g, "}\n{").replace(/","/g, '"\n"').replace(/[{}[\]"]/g, " ").replace(/ +/g, " "));
      return;
    }
    const flat = Object.entries(o).filter(([, x]) => scalar(x) && !String(x).includes("\n") && String(x).length <= 200);
    if (flat.length) add(flat.map(([k, x]) => `${k}: ${String(x)}`).join(" · "));
    for (const [k, x] of Object.entries(o)) if (!flat.some(([f]) => f === k)) walk(x, k, depth + 1);
  };
  walk(output, "", 0);
  return out;
}

/** Lines of a result kept as text: a record written out as JSON reads as its record, not as one long line. */
export function linesOfText(text: string): string[] {
  if (/^\s*[[{]/.test(text)) {
    try { return linesOf(JSON.parse(text)); } catch { return linesOf({ _truncated: true, preview: text }); }
  }
  return linesOf(text);
}

/** Whether a stored result is all of it. */
export const isWhole = (output: unknown): boolean => rec(output)?._truncated !== true;

const QUOTE_BEFORE = 60;
const QUOTE_AFTER = 80;

function quote(read: Read, line: string, at: number, end: number): Hit {
  let from = Math.max(0, at - QUOTE_BEFORE);
  let to = Math.min(line.length, end + QUOTE_AFTER);
  if (from > 0) { const sp = line.indexOf(" ", from); if (sp > 0 && sp < at) from = sp + 1; }
  if (to < line.length) { const sp = line.lastIndexOf(" ", to); if (sp > end) to = sp; }
  return { read, before: (from > 0 ? "…" : "") + line.slice(from, at), match: line.slice(at, end), after: line.slice(end, to) + (to < line.length ? "…" : "") };
}

const words = (s: string): Set<string> => new Set((s.toLowerCase().match(/[a-z][a-z-]{2,}/g) ?? []).filter((w) => !STOP.has(w)));
const STOP = new Set(["the", "and", "for", "that", "this", "with", "from", "are", "was", "were", "has", "have", "had", "not", "but", "its", "about", "into", "than", "then", "each", "all", "any", "per"]);

/** The most lines shown for one figure. */
export const MAX_HITS = 3;
const NAME_MIN = 4;

/** The names an answer sets in code marks (`config/app.toml`): checked word for word, and only ever said to be found. */
const NAMES = /`([^`\n]{4,120})`/g;

/** The answer as sentences, so the line most like what the figure is said about comes first. */
const sentences = (text: string): string[] => text.split(/(?<=[.!?])\s+|\n+/).filter(Boolean);

/**
 * Every figure of an answer, by its words, with where it was read. A read whose words are closest to the sentence the
 * figure stands in comes first; one read gives one line.
 */
export function traceAnswer(answer: string, reads: readonly Read[]): Map<string, Figure> {
  const out = new Map<string, Figure>();
  const plain = answer.replace(/```[\s\S]*?(?:```|$)/g, "\n").replace(/\]\([^)\s]*\)/g, "]").replace(/https?:\/\/\S+/g, " ");
  const wanted = new Map<string, { token: Token; said: Set<string> }>();
  const names = new Map<string, Set<string>>();
  for (const raw of sentences(plain)) {
    for (const m of raw.matchAll(NAMES)) { const n = (m[1] ?? "").trim(); if (n.length >= NAME_MIN) names.set(n, new Set([...(names.get(n) ?? []), ...words(raw)])); }
    // A list's own number is not a figure.
    const s = raw.replace(/`[^`\n]*`/g, " ").replace(/^\s*(?:[-*•+]|\d+[.)])\s+/, "").replace(/[*_~]/g, "");
    for (const t of tokensIn(s)) if (worth(t)) {
      const have = wanted.get(t.text);
      if (have) for (const w of words(s)) have.said.add(w); else wanted.set(t.text, { token: t, said: words(s) });
    }
  }
  if (!wanted.size && !names.size) return out;
  const lines = reads.flatMap((read) => read.lines.map((line) => ({ read, line, tokens: tokensIn(line) })));
  const whole = reads.some((r) => !r.own) && reads.every((r) => r.whole);
  const best = (found: { hit: Hit; line: string }[], said: Set<string>): Hit[] => {
    const scored = found.map((f, i) => ({ ...f, i, n: [...words(`${f.line} ${f.hit.read.name}`)].filter((w) => said.has(w)).length })).sort((a, b) => b.n - a.n || a.i - b.i);
    const taken = new Set<Read>();
    // What it wrote itself counts only when nothing it read has the figure.
    const from = scored.some((f) => !f.hit.read.own) ? scored.filter((f) => !f.hit.read.own) : scored;
    return from.filter((f) => !taken.has(f.hit.read) && taken.add(f.hit.read)).slice(0, MAX_HITS).map((f) => f.hit);
  };
  for (const [text, { token, said }] of wanted) {
    const found = lines.flatMap(({ read, line, tokens }) => {
      const t = tokens.find((x) => same(token, x));
      return t ? [{ line, hit: quote(read, line, t.at, t.end) }] : [];
    });
    const hits = best(found, said);
    out.set(text, { text, kind: token.kind, hits, verdict: hits[0] ? (hits[0].read.own ? "own" : "read") : whole ? "absent" : "unsure" });
  }
  for (const [name, said] of names) {
    const found = lines.flatMap(({ read, line }) => { const at = line.indexOf(name); return at < 0 ? [] : [{ line, hit: quote(read, line, at, at + name.length) }]; });
    const hits = best(found, said);
    if (hits[0] && !hits[0].read.own) out.set(name, { text: name, kind: "name", hits, verdict: "read" });
  }
  return out;
}

export interface TraceCount { figures: number; read: number; absent: number }

/** How many figures of the answer were read and how many were not. Names in code marks, and figures it set itself, are not counted. */
export function traceCount(trace: ReadonlyMap<string, Figure>): TraceCount {
  const figures = [...trace.values()].filter((f) => f.kind !== "name" && (f.verdict === "read" || f.verdict === "absent"));
  const absent = figures.filter((f) => f.verdict === "absent").length;
  return { figures: figures.length, read: figures.length - absent, absent };
}

/** The line under an answer. Empty when there is nothing to say: no figures, or none that could be checked. */
export function traceLine(c: TraceCount): string {
  if (!c.figures) return "";
  if (c.figures === 2 && c.read !== 1) return c.read ? "Both figures are in what it read" : "Neither figure is in what it read";
  if (!c.absent) return c.figures === 1 ? "The figure is in what it read" : `All ${c.figures} figures are in what it read`;
  if (!c.read) return c.figures === 1 ? "The figure is not in what it read" : `None of the ${c.figures} figures are in what it read`;
  return `${c.read} of ${c.figures} figures are in what it read`;
}

/** A piece of an answer's text cut at its traced figures, for drawing: a string as it is, or the figure to mark. */
export function cutAtFigures(text: string, trace: ReadonlyMap<string, Figure>): (string | Figure)[] {
  const out: (string | Figure)[] = [];
  let last = 0;
  for (const t of tokensIn(text)) {
    const f = trace.get(t.text);
    if (!f || f.verdict === "unsure") continue;
    if (t.at > last) out.push(text.slice(last, t.at));
    out.push(f);
    last = t.end;
  }
  if (!out.length) return [text];
  if (last < text.length) out.push(text.slice(last));
  return out;
}
