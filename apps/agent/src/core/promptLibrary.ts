// The prompt library: saved prompts with a name, a folder and blanks to fill in. It builds on the prompts a person keeps from
// their messages (core/templates.ts `savedPrompt`): the same list, the same "/". A blank is `{{its name}}` in the words, as in a
// skill. Pure, no I/O. docs/design/agent-prompts.md
import { PROMPT_STARTERS } from "./promptStarters";
import { savedWords } from "./templates";
import type { PromptBlank, PromptBlankKind, PromptTemplate } from "./types";

export const PROMPT_LIMITS = { title: 60, folder: 30, words: 8000, blanks: 20, blankName: 40, options: 20, option: 80, start: 2000, count: 300, bytes: 900_000 } as const;
export const APP_BLANKS: readonly PromptBlankKind[] = ["note", "task", "event", "app"];
const KINDS: readonly PromptBlankKind[] = ["text", "long", "choice", "date", ...APP_BLANKS];
const SHORT_NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/;

/** What the person did with a prompt, kept beside the list so that using one never rewrites it. */
export interface PromptMark { fav?: true; /** Last used. */ at?: number; /** Times used. */ n?: number }
export type PromptMarks = Record<string, PromptMark>;

const line = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim().slice(0, max).trim() : "");
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is taken out
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "").slice(0, max).trim() : "");
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// ---------------------------------------------------------------- blanks in the words

const BLANK = /\{\{[ \t]*([^{}\n]{1,300}?)[ \t]*\}\}/g;

/** `tone: friendly, formal` is a choice, written where it stands; anything else is a name. */
function readBlank(inside: string): { name: string; options?: string[] } {
  const m = /^([^:|]{1,60}):(.*)$/.exec(inside);
  const options = m?.[2] ? readOptions(m[2]) : [];
  return options.length > 1 && m?.[1] ? { name: line(m[1], PROMPT_LIMITS.blankName), options } : { name: line(inside, PROMPT_LIMITS.blankName) };
}

/** "Friendly, formal" as a list: commas or lines, each choice once. */
export function readOptions(typed: string): string[] {
  const out: string[] = [];
  for (const part of typed.split(/[,\n]/)) {
    const o = line(part, PROMPT_LIMITS.option);
    if (o && !out.some((x) => same(x, o)) && out.length < PROMPT_LIMITS.options) out.push(o);
  }
  return out;
}

/** What a new blank most likely takes, from its name. The person can change it. */
export function guessKind(name: string): PromptBlankKind {
  const n = name.toLowerCase();
  if (/\b(date|day|deadline|due|when|birthday|ending|starting)\b/.test(n)) return "date";
  if (/\b(text|notes|draft|details|message|email|letter|transcript|paste|description|background|points|list)\b/.test(n)) return "long";
  return "text";
}

/** The blanks the words ask for, in their order, each once. One in `kept` stays as it was set up. */
export function blanksIn(words: string, kept: readonly PromptBlank[] = []): PromptBlank[] {
  const out: PromptBlank[] = [];
  for (const m of words.matchAll(BLANK)) {
    const { name, options } = readBlank(m[1] ?? "");
    if (!name || out.length >= PROMPT_LIMITS.blanks || out.some((b) => same(b.name, name))) continue;
    const was = kept.find((b) => same(b.name, name));
    out.push(options ? { ...(was ?? {}), name, kind: "choice", options } : was ? { ...was, name } : { name, kind: guessKind(name) });
  }
  return out;
}

/** The words with each blank by its name alone, as they are stored: choices written in place move to the blank itself. */
export const plainBlanks = (words: string): string => words.replace(BLANK, (_all, inside: string) => `{{${readBlank(inside).name}}}`);

/** The words with one blank under another name. */
export function renameBlank(words: string, from: string, to: string): string {
  const name = line(to, PROMPT_LIMITS.blankName).replace(/[{}:|]/g, "");
  return name ? words.replace(BLANK, (all, inside: string) => (same(readBlank(inside).name, from) ? `{{${name}}}` : all)) : words;
}

/** One stretch of the words: plain, or a blank with what fills it. */
export interface PromptPiece { text: string; blank?: string; filled?: boolean }

/** The words cut at their blanks, for showing them. `values` by blank name in small letters. */
export function piecesOf(words: string, blanks: readonly PromptBlank[], values: Readonly<Record<string, string>> = {}): PromptPiece[] {
  const out: PromptPiece[] = [];
  let at = 0;
  for (const m of words.matchAll(BLANK)) {
    const blank = blanks.find((b) => same(b.name, readBlank(m[1] ?? "").name));
    if (!blank) continue;
    if (m.index > at) out.push({ text: words.slice(at, m.index) });
    const value = values[blank.name.toLowerCase()] ?? "";
    out.push({ text: value || blank.name, blank: blank.name, filled: value !== "" });
    at = m.index + m[0].length;
  }
  if (at < words.length) out.push({ text: words.slice(at) });
  return out;
}

/**
 * The message a prompt becomes. A line that was only there for blanks left empty ("Tone: {{tone}}") goes, and so do the spaces one
 * leaves in a sentence.
 */
export function fillPrompt(words: string, blanks: readonly PromptBlank[], values: Readonly<Record<string, string>>): string {
  const lines: string[] = [];
  for (const row of words.split("\n")) {
    const pieces = piecesOf(row, blanks, values), asked = pieces.filter((p) => p.blank);
    const empty = asked.filter((p) => !p.filled);
    if (!empty.length) { lines.push(pieces.map((p) => p.text).join("")); continue; }
    const rest = pieces.filter((p) => !p.blank).map((p) => p.text).join("");
    if (empty.length === asked.length && /^[\s\-*•\d.)]*([^.!?]{0,60}:)?\s*$/.test(rest)) continue;
    lines.push(pieces.map((p) => (p.blank && !p.filled ? "" : p.text)).join("").replace(/(\S)[ \t]{2,}/g, "$1 ").replace(/[ \t]+([.,;:!?])/g, "$1").trimEnd());
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** The blanks that still need an answer. */
export const missingBlanks = (blanks: readonly PromptBlank[], values: Readonly<Record<string, string>>): PromptBlank[] =>
  blanks.filter((b) => !b.optional && !(values[b.name.toLowerCase()] ?? "").trim());

// ---------------------------------------------------------------- what the library shows

/** A prompt as the library, "/" and the form show it, whether the person's own or one that comes with Mini. */
export interface LibraryPrompt {
  id: string;
  /** What is typed after "/". */
  name: string;
  title: string;
  words: string;
  folder: string;
  blanks: PromptBlank[];
  /** Comes with Mini: it can be used and copied, not changed. */
  ready?: true;
  fav: boolean;
  usedAt: number;
  uses: number;
}

/** A name for words that were kept without one: their first few. */
export function titleFrom(words: string): string {
  const first = line(words.split("\n").find((l) => l.trim()) ?? "", 400).replace(/^#+\s*/, "").replace(BLANK, "$1");
  const cut = first.split(" ").slice(0, 7).join(" ");
  const short = cut.length > PROMPT_LIMITS.title ? cut.slice(0, PROMPT_LIMITS.title - 1).trimEnd() : cut;
  return `${short.replace(/[\s.,;:!?]+$/, "")}${short.length < first.replace(/[\s.,;:!?]+$/, "").length ? "…" : ""}` || "Prompt";
}

const marked = (id: string, marks: PromptMarks) => ({ fav: !!marks[id]?.fav, usedAt: marks[id]?.at ?? 0, uses: marks[id]?.n ?? 0 });

/** The person's own prompts, in the order they were kept (the newest first). */
export function ownPrompts(templates: readonly PromptTemplate[], marks: PromptMarks = {}): LibraryPrompt[] {
  return templates.filter((t) => t.saved).map((t) => {
    const words = savedWords(t);
    return { id: t.id, name: t.name, title: t.title || titleFrom(words), words, folder: t.folder ?? "", blanks: t.blanks ? blanksIn(words, t.blanks) : [], ...marked(t.id, marks) };
  });
}

/** The ones that come with Mini. */
export const readyPrompts = (marks: PromptMarks = {}): LibraryPrompt[] =>
  PROMPT_STARTERS.map((p) => ({ ...p, blanks: blanksIn(p.words, p.blanks), ready: true as const, ...marked(p.id, marks) }));

/** Favourites first, then the ones used last, then the rest as they were. */
export const byUse = (list: readonly LibraryPrompt[]): LibraryPrompt[] =>
  list.map((p, i) => ({ p, i })).sort((a, b) => Number(b.p.fav) - Number(a.p.fav) || b.p.usedAt - a.p.usedAt || a.i - b.i).map((x) => x.p);

/** The ones that hold every word looked for: by name first, then by folder, then by what they say. */
export function findPrompts(list: readonly LibraryPrompt[], query: string): LibraryPrompt[] {
  const q = query.trim().toLowerCase().replace(/^\//, ""), all = q.split(/\s+/).filter(Boolean);
  if (!all.length) return [...list];
  const rank = (p: LibraryPrompt): number => {
    const title = p.title.toLowerCase(), named = `${title} ${p.name}`, whole = `${named} ${p.folder.toLowerCase()}`;
    if (title.startsWith(q) || p.name.startsWith(q)) return 0;
    if (all.every((w) => named.includes(w))) return 1;
    if (all.every((w) => whole.includes(w))) return 2;
    const said = `${whole} ${p.words.toLowerCase()}`;
    return all.every((w) => said.includes(w)) ? 3 : -1;
  };
  return list.map((p, i) => ({ p, i, r: rank(p) })).filter((x) => x.r >= 0).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.p);
}

/** The folders in use, by name, each with how many prompts it holds. */
export function foldersOf(list: readonly LibraryPrompt[]): { name: string; count: number }[] {
  const out = new Map<string, { name: string; count: number }>();
  for (const { folder } of list) {
    if (!folder) continue;
    const at = out.get(folder.toLowerCase());
    if (at) at.count++; else out.set(folder.toLowerCase(), { name: folder, count: 1 });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
}

/** How many saved prompts "/" alone lists: the rest are a word, or the library, away. */
export const SLASH_FIRST = 6;

/** The first words of a prompt on one line, a blank as its name in brackets. */
export function snippet(p: { words: string; blanks: readonly PromptBlank[] }, max = 84): string {
  const flat = (p.blanks.length ? p.words.replace(BLANK, (_all, inside: string) => `[${readBlank(inside).name}]`) : p.words).replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max).replace(/\s+\S*$/, "")}…`;
}

/** What "/" lists of the library for the letters typed after it. The ones that come with Mini wait for a word. */
export function slashLibrary(own: readonly LibraryPrompt[], ready: readonly LibraryPrompt[], typed: string): LibraryPrompt[] {
  const q = typed.toLowerCase(), list = byUse(own);
  if (!q) return list.slice(0, SLASH_FIRST);
  const starts = (p: LibraryPrompt) => p.name.startsWith(q) || p.name.includes(`-${q}`) || p.title.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q));
  const mine = list.filter(starts);
  return [...mine, ...byUse(ready).filter((p) => starts(p) && !mine.some((m) => m.name === p.name)).slice(0, 4)];
}

// ---------------------------------------------------------------- keeping one

export interface PromptDraft { id?: string; title: string; words: string; folder: string; name?: string; blanks: PromptBlank[]; fav?: boolean }

/** A name for "/" from a title, clear of the names that are taken. */
export function slashName(title: string, taken: readonly string[]): string {
  const slug = title.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().match(/[a-z0-9]+/g)?.join("-").slice(0, 34).replace(/-+$/, "") || "prompt";
  const used = new Set(taken.map((n) => n.toLowerCase()));
  let name = slug;
  for (let n = 2; used.has(name); n++) name = `${slug}-${n}`;
  return name;
}

/** Only what a blank of its kind has. */
export function cleanBlank(b: PromptBlank): PromptBlank {
  const kind = KINDS.includes(b.kind) ? b.kind : "text", options = kind === "choice" ? readOptions((Array.isArray(b.options) ? b.options : []).map((o) => String(o).replace(/[,\n]/g, " ")).join(",")) : [];
  const start = APP_BLANKS.includes(kind) ? "" : kind === "long" ? text(b.start, PROMPT_LIMITS.start) : line(b.start, PROMPT_LIMITS.option);
  return {
    name: line(b.name, PROMPT_LIMITS.blankName), kind, ...(options.length ? { options } : {}),
    ...(start && (kind !== "choice" || options.includes(start)) ? { start } : {}), ...(b.optional ? { optional: true } : {}),
  };
}

/** What is wrong with a draft, and where. Undefined when it can be kept. */
export function draftProblem(d: PromptDraft, taken: readonly string[]): { at: "title" | "words" | "name" | "blank"; text: string; blank?: string } | undefined {
  if (!line(d.title, PROMPT_LIMITS.title)) return { at: "title", text: "Give the prompt a name." };
  if (!text(d.words, PROMPT_LIMITS.words)) return { at: "words", text: "Write what the Agent should do." };
  const bare = blanksIn(d.words, d.blanks).map(cleanBlank).find((b) => b.kind === "choice" && (b.options?.length ?? 0) < 2);
  if (bare) return { at: "blank", blank: bare.name, text: `Give “${bare.name}” at least two choices, with a comma between them.` };
  const name = d.name?.trim().replace(/^\//, "").toLowerCase();
  if (name && !SHORT_NAME.test(name)) return { at: "name", text: "Use letters, digits and - for what you type after /." };
  if (name && taken.some((t) => same(t, name))) return { at: "name", text: `/${name} is taken. Choose another.` };
  return undefined;
}

/** A draft as it is stored. `taken` holds the names of everything else "/" lists. */
export function draftTemplate(d: PromptDraft, taken: readonly string[], now: number): Omit<PromptTemplate, "id" | "createdAt"> {
  const words = plainBlanks(text(d.words, PROMPT_LIMITS.words)), title = line(d.title, PROMPT_LIMITS.title), folder = line(d.folder, PROMPT_LIMITS.folder);
  const blanks = blanksIn(d.words, d.blanks).map(cleanBlank);
  const about = line(words.replace(BLANK, "$1"), 400);
  const name = d.name?.trim().replace(/^\//, "").toLowerCase();
  return {
    name: name && !taken.some((t) => same(t, name)) ? name : slashName(title, taken), title, description: about.length > 100 ? `${about.slice(0, 99).trimEnd()}…` : about,
    body: words.replace(/\$/g, "$$$$"), saved: true, blanks, ...(folder ? { folder } : {}), updatedAt: now,
  };
}

/** The marks as stored, only what can be read. */
export function readMarks(v: unknown): PromptMarks {
  const out: PromptMarks = {};
  if (typeof v !== "object" || v === null || Array.isArray(v)) return out;
  for (const [id, m] of Object.entries(v as Record<string, unknown>)) {
    if (typeof m !== "object" || m === null) continue;
    const { fav, at, n } = m as Record<string, unknown>;
    out[id] = { ...(fav === true ? { fav: true as const } : {}), ...(typeof at === "number" && at > 0 ? { at } : {}), ...(typeof n === "number" && n > 0 ? { n: Math.floor(n) } : {}) };
  }
  return out;
}

const MARKS_MAX = 600;
/** One mark changed. When there are very many, the ones unused for longest go; a favourite stays. */
export function withMark(marks: PromptMarks, id: string, change: (m: PromptMark) => PromptMark): PromptMarks {
  const next = { ...marks, [id]: change(marks[id] ?? {}) }, ids = Object.keys(next);
  if (ids.length > MARKS_MAX) for (const old of ids.filter((x) => x !== id && !next[x]?.fav).sort((a, b) => (next[a]?.at ?? 0) - (next[b]?.at ?? 0)).slice(0, ids.length - MARKS_MAX)) delete next[old];
  return next;
}

// ---------------------------------------------------------------- a file of prompts

export const PROMPTS_FILE = "mini.prompts/v1";
export interface FilePrompt { title: string; words: string; folder: string; blanks: PromptBlank[]; name?: string; fav?: boolean }

export const promptsFile = (list: readonly LibraryPrompt[]): string =>
  `${JSON.stringify({ kind: PROMPTS_FILE, prompts: list.map((p) => ({ title: p.title, name: p.name, ...(p.folder ? { folder: p.folder } : {}), ...(p.fav ? { favourite: true } : {}), words: p.words, ...(p.blanks.length ? { blanks: p.blanks } : {}) })) }, null, 2)}\n`;

const TYPED: Record<string, PromptBlankKind> = { textarea: "long", select: "choice", date: "date", "datetime-local": "date" };
/** `{{tone | select:options=["a","b"]}}` as other apps write a blank, in our own way. */
function otherBlanks(words: string): { words: string; blanks: PromptBlank[] } {
  const blanks: PromptBlank[] = [];
  const out = words.replace(/\{\{\s*([^{}|\n]{1,60}?)\s*\|\s*([^{}\n]{0,400}?)\s*\}\}/g, (_all, raw: string, how: string) => {
    const name = line(raw.replace(/_/g, " ").replace(/:/g, " "), PROMPT_LIMITS.blankName), options = [...(/options=\[([^\]]*)\]/.exec(how)?.[1] ?? "").matchAll(/"([^"]*)"/g)].map((m) => m[1] ?? "");
    const kind = TYPED[how.split(":")[0]?.trim() ?? ""] ?? "text", start = /default="([^"]*)"/.exec(how)?.[1];
    if (name && !blanks.some((b) => same(b.name, name))) blanks.push(cleanBlank({ name, kind: kind === "choice" && options.length < 2 ? "text" : kind, options, ...(start ? { start } : {}), ...(/:required\b/.test(how) ? {} : { optional: true }) }));
    return `{{${name}}}`;
  });
  return { words: out, blanks };
}

function fileRow(v: unknown): FilePrompt | undefined {
  if (typeof v === "string") v = { words: v };
  if (typeof v !== "object" || v === null) return undefined;
  const r = v as Record<string, unknown>, said = [r.words, r.content, r.prompt, r.text, r.body].find((x) => typeof x === "string" && x.trim());
  const from = otherBlanks(text(said, PROMPT_LIMITS.words));
  if (!from.words) return undefined;
  const tags = Array.isArray(r.tags) ? r.tags[0] : undefined, tag = typeof tag0(tags) === "string" ? tag0(tags) : "";
  const own = (Array.isArray(r.blanks) ? r.blanks : []).filter((b): b is PromptBlank => !!b && typeof (b as PromptBlank).name === "string").map(cleanBlank);
  const name = line(r.name, 40).replace(/^\//, "").toLowerCase(), command = line(r.command, 40).replace(/^\//, "").toLowerCase();
  const short = command || name;
  return {
    title: line(r.title, PROMPT_LIMITS.title) || line(r.act, PROMPT_LIMITS.title) || (command || !SHORT_NAME.test(name) ? line(r.name, PROMPT_LIMITS.title) : "") || titleFrom(from.words),
    words: from.words, folder: line(r.folder ?? tag, PROMPT_LIMITS.folder), blanks: blanksIn(from.words, own.length ? own : from.blanks),
    ...(SHORT_NAME.test(short) ? { name: short } : {}), ...(r.favourite === true ? { fav: true } : {}),
  };
}
const tag0 = (t: unknown): unknown => (typeof t === "object" && t !== null ? (t as { name?: unknown }).name : t);

/** The prompts in a file: one of ours, a list another app saved as JSON, or a text file that is one prompt. Throws a sentence for the person. */
export function readPromptsFile(name: string, body: string): FilePrompt[] {
  const plain = body.replace(/^\uFEFF/, "").trim();
  if (!plain) throw new Error(`${name} is empty.`);
  if (/\.(md|markdown|txt)$/i.test(name) && !/^[[{]/.test(plain)) {
    const head = /^#\s+(.+)\n+([\s\S]+)$/.exec(plain), one = fileRow({ title: head?.[1] ?? name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " "), words: head?.[2] ?? plain });
    return one ? [one] : [];
  }
  let raw: unknown;
  try { raw = JSON.parse(plain); } catch { throw new Error(`${name} is not a file of prompts. Choose a JSON file, or a text file with one prompt.`); }
  const inside = (raw as { prompts?: unknown } | null)?.prompts, rows = Array.isArray(raw) ? raw : Array.isArray(inside) ? inside : [raw];
  const found = rows.slice(0, 1000).map(fileRow).filter((p): p is FilePrompt => !!p);
  if (!found.length) throw new Error(`There are no prompts in ${name}.`);
  return found;
}

/** Which of them are new here: the same words are the same prompt, whatever its name. */
export function newPrompts(found: readonly FilePrompt[], own: readonly LibraryPrompt[]): { fresh: FilePrompt[]; known: number } {
  const have = new Set(own.map((p) => p.words)), fresh: FilePrompt[] = [];
  for (const p of found) { if (!have.has(p.words)) { have.add(p.words); fresh.push(p); } }
  return { fresh, known: found.length - fresh.length };
}

// ---------------------------------------------------------------- days

const pad = (n: number) => String(n).padStart(2, "0");
export const dayStamp = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** What a day's box starts with. */
export function startDay(start: string | undefined, now: Date): string {
  if (start === "today") return dayStamp(now);
  if (start === "tomorrow") return dayStamp(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  return start && /^\d{4}-\d\d-\d\d$/.test(start) ? start : "";
}
/** A day as a person says it: "Friday, 2 January 2027". */
export function sayDay(day: string, locale?: string): string {
  const [y, m, d] = day.split("-").map(Number);
  if (!y || !m || !d) return "";
  return new Date(y, m - 1, d).toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}
