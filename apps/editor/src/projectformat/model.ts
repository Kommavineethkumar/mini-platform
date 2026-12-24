// Tidy a file the way your project does (Labs, `labsFormat`): what comes back from a formatter, turned into the smallest change
// to the text; what it says when it can't read the file; and what the person decided, per project. Text in, text out: no view,
// no SDK, no clock.
import { changesBetween } from "../changes/model";
import { CHECK_NAME, type CheckId } from "../checks/tools";
import { TOOL_NAME, type ToolId } from "./tools";

/** How long a Save waits for the formatter before the file is saved as it was written, and how long a press of the key waits. */
export const SAVE_WAIT_MS = 4_000, ASKED_WAIT_MS = 30_000;
/** The host hands back at most 1 MB of a program's output (`docs/CONTRACT.md`, `host.process`), so a longer file is not sent at all. */
export const MOST_CHARS = 900_000;

// ------------------------------------------------------------------ the change

/** Lines `from`..`to` (from 1; `to` one less for none) of the text as it is become `lines`. */
export interface Part { from: number; to: number; lines: string[] }

/**
 * What a formatter leaves alone: everything but the space, the quotes, commas, semicolons and brackets it may add, take away
 * or swap. Two stretches with the same ink say the same thing, so one can stand for the other whatever is around them.
 */
const ink = (text: string): string => text.replace(/[\s'"`,;()\\]+/g, "").toLowerCase();

/** Kinds of file where space at the start of a line means something, so a block is laid out whole or not at all. */
export const BY_INDENT: ReadonlySet<string> = new Set(["py", "pyi", "yml", "yaml", "md", "markdown", "mdx", "pug", "sass"]);

/** Everything that differs. */
export const allParts = (now: readonly string[], next: readonly string[]): Part[] => changesBetween(now, next).map((c) => ({ from: c.was, to: c.wasTo, lines: next.slice(c.now - 1, c.nowTo) }));

/**
 * What differs, in parts that are each complete in itself: taking any of them and leaving the others gives text that still says
 * the same. Two differences that only balance together (a line that moved, a closing bracket paired with another one) are one
 * part; one that never balances goes on to the end, which is as the formatter has it.
 */
export function partsOf(now: readonly string[], next: readonly string[], byIndent = false): Part[] {
  const raw = changesBetween(now, next), out: Part[] = [];
  for (let i = 0; i < raw.length; i++) {
    const first = raw[i];
    if (!first) break;
    let last = first, was = ink(now.slice(first.was - 1, first.wasTo).join("\n")), will = ink(next.slice(first.now - 1, first.nowTo).join("\n"));
    // Between this one and the next stand lines both have: a line at the very left ends a block, an empty one does not.
    const apart = (nextAt: number) => !byIndent || now.slice(last.wasTo, nextAt - 1).some((l) => /^[^\s)\]}]/.test(l));
    for (let n = raw[i + 1]; n && !(was === will && apart(n.was)); n = raw[i + 1]) {
      was += ink(now.slice(last.wasTo, n.wasTo).join("\n")); will += ink(next.slice(last.nowTo, n.nowTo).join("\n"));
      last = n; i++;
    }
    const part = { from: first.was, to: last.wasTo, lines: next.slice(first.now - 1, last.nowTo) };
    if (byIndent || was !== will) out.push(part); else out.push(...pieces(part, now));
  }
  return out;
}

/** A line of nothing but marks that open something: it belongs to what comes after it. */
const OPENS_ONLY = /^\s*;?[(`'"]+\s*$/;

/** A run of changed lines, cut wherever both sides have said the same so far: often line by line. */
function pieces(part: Part, now: readonly string[]): Part[] {
  const out: Part[] = [], old = now.slice(part.from - 1, part.to), lines = part.lines;
  let a = 0, b = 0, was = "", will = "", fromA = 0, fromB = 0;
  const silent = (line: string | undefined) => line !== undefined && !ink(line);
  while (a < old.length || b < lines.length) {
    const even = was === will && was !== "";
    // Once both have said the same, closing brackets and empty lines still go with it; before that, the side that has said less goes on.
    if (even && silent(old[a])) a++;
    else if (even && silent(lines[b])) b++;
    else if (a < old.length && (was.length <= will.length || b >= lines.length)) was += ink(old[a++] ?? "");
    else will += ink(lines[b++] ?? "");
    const more = a < old.length || b < lines.length;
    if (more && (was !== will || !was || silent(old[a]) || silent(lines[b]) || OPENS_ONLY.test(old[a - 1] ?? "") || OPENS_ONLY.test(lines[b - 1] ?? ""))) continue;
    out.push({ from: part.from + fromA, to: part.from + a - 1, lines: lines.slice(fromB, b) });
    fromA = a; fromB = b; was = ""; will = "";
  }
  return out;
}

/** Of `parts`, the ones that touch a line that is not as it was in `before`. */
export function onlyMine(parts: readonly Part[], before: readonly string[], now: readonly string[]): Part[] {
  const mine = changesBetween(before, now);
  // Lines taken away leave no line of their own; the ones on both sides of the gap are where the change was.
  return parts.filter((p) => mine.some((c) => { const [a, b] = c.nowTo < c.now ? [c.now - 1, c.now] : [c.now, c.nowTo]; return p.to < p.from ? p.from >= a && p.from <= b + 1 : p.from <= b && p.to >= a; }));
}

/** A change in places of the text, as the editor takes it. */
export interface Edit { from: number; to: number; insert: string }

/** The parts as edits of `text` (lines ended by "\n"), each cut down to what differs in it. */
export function editsFor(text: string, parts: readonly Part[]): Edit[] {
  const starts = [0];
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) starts.push(at + 1);
  const count = starts.length, out: Edit[] = [];
  for (const p of parts) {
    // Whole lines with their breaks; at the end of a text whose last line has none, the break before it instead.
    let from = starts[p.from - 1] ?? text.length + 1, to = p.to >= count ? text.length : (starts[p.to] ?? text.length);
    let insert = p.lines.map((l) => `${l}\n`).join("");
    if (p.to >= count) {
      insert = insert.slice(0, -1);
      if (from > text.length) { from = text.length; insert = p.lines.length ? `\n${insert}` : ""; }
      else if (!p.lines.length && from > 0) from--;
    }
    const old = text.slice(from, to), max = Math.min(old.length, insert.length);
    let head = 0, tail = 0;
    while (head < max && old[head] === insert[head]) head++;
    while (tail < max - head && old[old.length - 1 - tail] === insert[insert.length - 1 - tail]) tail++;
    from += head; to -= tail; insert = insert.slice(head, insert.length - tail);
    if (from < to || insert) out.push({ from, to, insert });
  }
  return out;
}

export const applied = (text: string, edits: readonly Edit[]): string => {
  let out = "", at = 0;
  for (const e of edits) { out += text.slice(at, e.from) + e.insert; at = e.to; }
  return out + text.slice(at);
};

/**
 * Where a caret at `at` belongs after `edits`: outside of them it moves along with its text; inside one it stays behind the same
 * letter, or before the same word when there was space in front of it.
 */
export function keepCaret(text: string, edits: readonly Edit[], at: number): number {
  let shift = 0;
  for (const e of edits) {
    if (at < e.from) break;
    if (at >= e.to && !(at === e.from && e.from === e.to)) { shift += e.insert.length - (e.to - e.from); continue; }
    const before = text.slice(e.from, at), left = ink(before).length, gap = /\s*$/.exec(before)?.[0] ?? "";
    let i = 0;
    for (let seen = 0; i < e.insert.length && seen < left; i++) seen += ink(e.insert[i] ?? "").length;
    if (gap) while (i < e.insert.length && (e.insert[i] === " " || e.insert[i] === "\t" || (gap.includes("\n") && e.insert[i] === "\n"))) i++;
    return e.from + shift + i;
  }
  return at + shift;
}

// ------------------------------------------------------------------ what the program answered

export interface Ran { code: number | null; stdout: string; stderr: string; timedOut: boolean; truncated?: { stdout?: boolean } }
export type Answer = { ok: true; text: string } | { ok: false; why: Trouble };
/** `mistake`: the file has one, so nothing can lay it out; the rest is about the program. */
export type Trouble = { kind: "mistake"; line: number; said: string } | { kind: "slow" } | { kind: "large" } | { kind: "empty" } | { kind: "stopped"; said: string };

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, "g");
const SAID_MAX = 160;
const sentence = (s: string): string => { const t = s.replace(/\s+/g, " ").trim().replace(/[.:]+$/, ""), cut = t.length > SAID_MAX ? `${t.slice(0, SAID_MAX).trimEnd()}…` : t; return cut; };
/** Where each program puts the line of a mistake, and its words for it. */
const MISTAKES: Partial<Record<ToolId, readonly RegExp[]>> = {
  prettier: [/^\[error\] [^\n]*?: (?:SyntaxError|\w*Error): (?<said>[^\n]*?) \((?<line>\d+):\d+\)/m],
  biome: [/:(?<line>\d+):\d+ parse[^\n]*\n\s*\n?\s*[×✖x] (?<said>[^\n]+)/, /:(?<line>\d+):\d+ parse/],
  dprint: [/Line (?<line>\d+), column \d+: (?<said>[^\n]+)/i, /(?<said>[^\n]*?) at [^\n]*:(?<line>\d+):\d+/],
  deno: [/error[^\n]*?: (?:SyntaxError: )?(?<said>[^\n]+)[\s\S]*?_?stdin[^\n]*?:(?<line>\d+):\d+/i],
  rustfmt: [/^error(?:\[\w+\])?: (?<said>[^\n]+)\n\s*--> <stdin>:(?<line>\d+):\d+/m],
  ruff: [/Failed to parse [^\n]*?:(?<line>\d+):\d+: (?<said>[^\n]+)/],
  black: [/Cannot parse[^\n]*?: (?<line>\d+):\d+/],
  stylua: [/- (?<said>[^\n]+?) \((?<line>\d+):\d+ to [^\n]*/, /(?<said>unexpected[^\n]*?)\(?starting from line (?<line>\d+)/],
  terraform: [/Error: (?<said>[^\n]+)[\s\S]*?on <stdin> line (?<line>\d+)/],
};
const PLACED = /^(?:<standard input>|<stdin>|[^\n:]+):(?<line>\d+):\d+: (?<said>[^\n]+)/m;

/** What to make of a run: the text laid out, or why there is none. An answer that would empty the file is never taken. */
export function read(tool: ToolId, sent: string, ran: Ran): Answer {
  if (ran.timedOut) return { ok: false, why: { kind: "slow" } };
  if (ran.truncated?.stdout) return { ok: false, why: { kind: "large" } };
  if (ran.code === 0) {
    const text = ran.stdout.replace(/\r\n?/g, "\n");
    return !text.trim() && sent.trim() ? { ok: false, why: { kind: "empty" } } : { ok: true, text };
  }
  const err = ran.stderr.replace(ANSI, "");
  for (const re of [...(MISTAKES[tool === "tofu" ? "terraform" : tool] ?? []), ...(tool === "gofmt" || tool === "goimports" || tool === "shfmt" ? [PLACED] : [])]) {
    const g = re.exec(err)?.groups, line = Number(g?.line);
    if (g && line > 0) return { ok: false, why: { kind: "mistake", line, said: sentence(g.said ?? "") } };
  }
  const first = err.split("\n").map((l) => l.replace(/^\s*(?:\[?(?:error|fatal|warn(?:ing)?)\]?:?\s*)+/i, "").replace(/^\S+: \w*Error: /, "").trim()).find((l) => /[a-z]{2}/i.test(l));
  return { ok: false, why: { kind: "stopped", said: sentence(first ?? "") } };
}

/** Why the text is as it was, in words for the bar and the notice. */
export function troubleWords(tool: ToolId, name: string, why: Trouble): string {
  const t = TOOL_NAME[tool];
  switch (why.kind) {
    case "mistake": return `${t} can't read ${name}: line ${why.line}${why.said ? `, ${why.said.replace(/^[A-Z](?=[a-z ])/, (c) => c.toLowerCase())}` : ""}.`;
    case "slow": return `${t} took too long.`;
    case "large": return `${name} is too large for Mini to pass through ${t}.`;
    case "empty": return `${t} gave back an empty file.`;
    case "stopped": return why.said ? `${t} stopped: ${why.said}.` : `${t} stopped without saying why.`;
  }
}

// ------------------------------------------------------------------ what the person decided

/**
 * For one program of a project in one folder on this computer: its formatter, or one of its checkers (../checks), which one
 * question covers. Being in the list is the yes to run `program` there. `check`: whether it checks as the person writes; not
 * there, they were not asked about that.
 */
export interface Allowed { /** The folder on this computer and the formatter. */ folder: string; tool: ToolId | CheckId; whose: "project" | "computer"; program: string; at: number; onSave?: boolean; mine?: boolean; check?: boolean }
export const MOST_KEPT = 120;

export function readAllowed(raw: unknown): Allowed[] {
  if (!Array.isArray(raw)) return [];
  const text = (v: unknown): v is string => typeof v === "string" && v !== "" && v.length <= 4_000;
  return raw.filter((r): r is Allowed => {
    const o = r as Allowed | null;
    return !!o && typeof o === "object" && text(o.folder) && text(o.program) && (Object.hasOwn(TOOL_NAME, o.tool) || Object.hasOwn(CHECK_NAME, o.tool)) && (o.whose === "project" || o.whose === "computer") && typeof o.at === "number";
  }).slice(0, MOST_KEPT).map(({ folder, tool, whose, program, at, onSave, mine, check }) => ({ folder, tool, whose, program, at, ...(onSave === true ? { onSave } : {}), ...(mine === true ? { mine } : {}), ...(typeof check === "boolean" ? { check } : {}) }));
}
/** The yes for this very program, in this very folder. Another copy of it is another program and is asked about again. */
export const allowedFor = (list: readonly Allowed[], a: Pick<Allowed, "folder" | "tool" | "whose" | "program">): Allowed | undefined => list.find((x) => x.folder === a.folder && x.tool === a.tool && x.whose === a.whose && x.program === a.program);
export const withAllowed = (list: readonly Allowed[], a: Allowed): Allowed[] => [a, ...list.filter((x) => x.folder !== a.folder || x.tool !== a.tool)].slice(0, MOST_KEPT);
export const withoutAllowed = (list: readonly Allowed[], a: Pick<Allowed, "folder" | "tool">): Allowed[] => list.filter((x) => x.folder !== a.folder || x.tool !== a.tool);
