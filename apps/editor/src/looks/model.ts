// Ask teammates to look at a change (Labs, `labsComments`; docs/design/editor-line-comments.md): what is shared, what a value from a
// teammate must look like to be read, and what the panel makes of it. Pure: no view and no SDK here.
//
//   c.<id>            a change: which file, which lines before and after, who is asked, which version
//   a.<id>.<person>   what one person said about it, and about which version
//   m.<id>.<one>      one comment on a line of it
//
// As in the comments, an entry counts only when its last writer (stamped by the portal) is the person it names.
import { type Author, drawn, type Entry, nameOf } from "../comments/model";
import type { Named } from "../comments/mentions";
import { mayHaveComments, mayHoldSecret } from "../comments/policy";
import type { DiffRow, LineRow } from "../diff";
import { basename } from "../paths";
import { textHash } from "../undo";

export const ROOM = "change-looks";
export const LIMITS = { /** One change, a little under what an entry may hold. */ entry: 60 * 1024, maxEntry: 64 * 1024, entries: 1_800, bytes: 3_400_000, words: 1_000, line: 280, comment: 2_000, quote: 200, people: 20, parts: 400, lines: 8_000 } as const;
/** What was closed this long ago is taken out. */
export const OLD_MS = 30 * 86_400_000;

/** What the lines were compared with. */
export type Base = "saved" | "checkpoint" | "commit";
/** A time in the middle of a line: "Just now" and "Yesterday" begin small there, a month does not. */
export const mid = (when: string): string => when.replace(/^(Just now|Yesterday)$/, (w) => w.toLowerCase());
export const BASE_WORDS: Record<Base, string> = { saved: "the saved file", checkpoint: "the last checkpoint", commit: "the last commit" };
export type Says = "good" | "changes";
export const SAYS: Record<Says, string> = { good: "Looks good", changes: "Needs changes" };

/** Lines that stand together: where they begin on the old side and on the new one, and each with its sign, as in a patch. */
export interface Part { a: number; b: number; text: string }
export interface ChangeValue { t: "change"; v: 1; path: string; n: number; words: string; to: Named[]; parts: Part[]; /** Changed parts that were not shared. */ left?: number; from?: Base; by: Author; at: number; /** When this version was shared. */ shared: number; closed?: number }
export interface AnswerValue { t: "answer"; v: 1; n: number; /** Which lines (`hashOf`). */ of: string; says: Says; line: string; by: Author; at: number }
export type Side = "a" | "b";
export interface NoteValue { t: "note"; v: 1; n: number; of: string; side: Side; line: number; quote: string; text: string; by: Author; at: number }
export type Value = ChangeValue | AnswerValue | NoteValue;

const ID = /^[a-z0-9]{8,24}$/, HASH = /^h[0-9a-f]{16}$/;
export const changeKey = (id: string): string => `c.${id}`;
export const answerKey = (id: string, person: string): string => `a.${id}.${person}`;
export const noteKey = (id: string, one: string): string => `m.${id}.${one}`;
/** A change as a shared item: what a link to it carries. Never its file or its lines. */
export const linkKey = (id: string): string => `change:${id}`;
export const linkedChange = (key: string): string | null => { const id = key.startsWith("change:") ? key.slice(7) : ""; return ID.test(id) ? id : null; };

const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "")}…` : s);
export const oneLine = (s: string): string => drawn(s).replace(/\s+/g, " ").trim();
export const bytesOf = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;
/** Which lines were looked at. */
export const hashOf = (parts: readonly Part[]): string => textHash(JSON.stringify(parts.map((p) => [p.a, p.b, p.text])));

// ---------------------------------------------------------------- from the Diff view to what is shared

/** The changed parts of what Diff shows: each a run of lines without a gap, three unchanged ones around each change. */
export function partsOf(rows: readonly DiffRow[]): Part[] {
  const out: Part[] = [];
  let run: LineRow[] = [], a = 1, b = 1, nextA = 1, nextB = 1;
  const flush = () => { if (run.some((r) => r.kind !== "ctx")) out.push({ a, b, text: run.map((r) => (r.kind === "add" ? "+" : r.kind === "del" ? "-" : " ") + r.text).join("\n") }); run = []; };
  for (const r of rows) {
    if (r.kind === "gap") { flush(); nextA += r.count; nextB += r.count; continue; }
    if ((r.a !== undefined && r.a !== nextA) || (r.b !== undefined && r.b !== nextB)) { flush(); nextA = r.a ?? nextA; nextB = r.b ?? nextB; }
    if (!run.length) { a = nextA; b = nextB; }
    run.push(r);
    if (r.kind !== "add") nextA++;
    if (r.kind !== "del") nextB++;
  }
  flush();
  return out;
}

const signs = { "+": "add", "-": "del", " ": "ctx" } as const;
/** The lines of one part, with their numbers. */
export function linesOf(p: Part): LineRow[] {
  let a = p.a, b = p.b;
  return p.text.split("\n").map((l): LineRow => {
    const kind = signs[l[0] as keyof typeof signs] ?? "ctx", text = l.slice(1);
    return kind === "add" ? { kind, b: b++, text } : kind === "del" ? { kind, a: a++, text } : { kind, a: a++, b: b++, text };
  });
}
/** All of them as Diff draws them, with what lies between folded. */
export function rowsOf(parts: readonly Part[]): DiffRow[] {
  const out: DiffRow[] = [];
  let next = 1;
  for (const p of parts) {
    if (p.a > next) out.push({ kind: "gap", count: p.a - next });
    for (const r of linesOf(p)) { out.push(r); if (r.a !== undefined) next = r.a + 1; }
    next = Math.max(next, p.a);
  }
  return out;
}

export interface PartInfo { /** "Lines 4–9", as in the file now; as it was where all of it went. */ where: string; first: string; added: number; removed: number; secret: boolean }
/** What the dialog says of a part. */
export function aboutPart(p: Part): PartInfo {
  const rows = linesOf(p), changed = rows.filter((r) => r.kind !== "ctx"), now = changed.flatMap((r) => r.b ?? []), was = changed.flatMap((r) => r.a ?? []), at = now.length ? now : was;
  const from = at[0] ?? p.b, to = at.at(-1) ?? from;
  return { where: to > from ? `Lines ${from}–${to}` : `Line ${from}`, first: cut(oneLine(changed.find((r) => r.text.trim())?.text ?? ""), 80), added: now.length, removed: was.length, secret: rows.some((r) => mayHoldSecret(r.text)) };
}

/** Which of the changed parts are left out. */
export interface Choice { parts: readonly Part[]; out: ReadonlySet<number>; /** Parts came that nobody had chosen from. */ other: boolean }
/**
 * The choice for the lines as they are now, from the one made before the file was read again. A part is known by its text: one left
 * out stays out, and one that was not there before starts out. Of parts that read the same it is their order that tells them apart,
 * so once there is another number of them, one left out could be any of them: all are out.
 */
export function choiceFor(parts: readonly Part[], had: Choice | null): Choice {
  if (!had) return { parts, out: new Set(), other: false };
  const was = new Map<string, boolean[]>(), now = new Map<string, number[]>(), out = new Set<number>();
  had.parts.forEach((p, i) => { was.set(p.text, [...(was.get(p.text) ?? []), !had.out.has(i)]); });
  parts.forEach((p, i) => { now.set(p.text, [...(now.get(p.text) ?? []), i]); });
  let other = had.other;
  for (const [text, list] of now) {
    const on = was.get(text) ?? [], known = on.length === list.length || (on.length > list.length && on.every(Boolean));
    if (!known) other = true;
    list.forEach((i, k) => { if (!known || !on[k]) out.add(i); });
  }
  return { parts, out, other };
}
/**
 * Where the choice for a next version starts. What was left out of the last one is not ticked again by itself: it stays out while its
 * text (`left`) is still among the parts, once for each. Where that is not known, or it reads differently now, only what was in the
 * last version is chosen. A version that left nothing out has nothing to go by, and all of it is chosen.
 */
export function nextChoice(parts: readonly Part[], was: Pick<Change, "parts" | "left"> | null, left: readonly string[] | null): Choice | null {
  if (!was?.left) return null;
  const n = (of: readonly string[], text: string) => of.filter((x) => x === text).length, now = parts.map((p) => p.text);
  if (left?.length && left.every((t) => n(now, t) === n(left, t))) return { parts, out: new Set(now.flatMap((t, i) => (left.includes(t) ? [i] : []))), other: false };
  return choiceFor(parts, { parts: was.parts, out: new Set(), other: false });
}
/** `text` still reads as the old side of these parts: what they changed was not saved to it since. A part that ends without three unchanged lines ended with the file. */
export function standsOn(parts: readonly Part[], text: string): boolean {
  const lines = text.split("\n");
  return parts.every((p) => {
    const rows = linesOf(p), old = rows.filter((r) => r.kind !== "add");
    return old.every((r) => lines[(r.a ?? 0) - 1] === r.text) && (rows.slice(-3).every((r) => r.kind === "ctx") || lines.length === p.a + old.length - 1);
  });
}

/** "14 changed lines and up to 3 around each". */
export function sharedWords(parts: readonly Part[]): string {
  const n = parts.flatMap(linesOf).filter((r) => r.kind !== "ctx").length;
  return `${n.toLocaleString("en-US")} changed ${n === 1 ? "line" : "lines"}, with up to three lines around ${n === 1 ? "it" : "each"}`;
}
/** Why this cannot be shared, in words that say what to do, or null. Measured before anything is sent. */
export function tooMuch(value: ChangeValue, choice: boolean): string | null {
  const size = bytesOf(value), lines = value.parts.reduce((n, p) => n + p.text.split("\n").length, 0);
  if (size <= LIMITS.entry && lines <= LIMITS.lines && value.parts.length <= LIMITS.parts) return null;
  const todo = choice ? "Choose fewer changed parts." : "Share a smaller change.";
  return size > LIMITS.entry ? `This is ${Math.ceil(size / 1024).toLocaleString("en-US")} KB, and ${LIMITS.entry / 1024} KB can be shared at once. ${todo}` : `These are too many lines to share at once. ${todo}`;
}

// ---------------------------------------------------------------- reading what somebody else may have written

const isRec = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0 && x < 8.64e15;
const isCount = (x: unknown, from = 1): x is number => typeof x === "number" && Number.isInteger(x) && x >= from && x < 1e8;
const isAuthor = (x: unknown): x is Author => isRec(x) && typeof x.id === "string" && x.id.length > 0 && x.id.length <= 200 && typeof x.name === "string" && x.name.length <= 400;
const isWords = (x: unknown, max: number): x is string => typeof x === "string" && x.length <= max;
/** Parts in the order of the file that do not run into each other, each line with its sign. */
function areParts(x: unknown): x is Part[] {
  if (!Array.isArray(x) || x.length > LIMITS.parts) return false;
  let a = 1, b = 1, lines = 0;
  for (const p of x) {
    if (!isRec(p) || !isCount(p.a) || !isCount(p.b) || p.a < a || p.b < b || typeof p.text !== "string" || !/^[-+ ]/.test(p.text) || /\r|\n(?![-+ ])/.test(p.text)) return false;
    a = p.a; b = p.b;
    for (const l of p.text.split("\n")) { lines++; if (l[0] !== "+") a++; if (l[0] !== "-") b++; }
    if (lines > LIMITS.lines) return false;
  }
  return true;
}

/** Why this value cannot be read as the entry `id`, or null. Also the room's own check, for what goes out as for what comes in. */
export function problemWith(id: string, value: unknown): string | null {
  const [, kind, on, rest] = /^([cam])\.([a-z0-9]{8,24})(?:\.(.{1,200}))?$/s.exec(id) ?? [];
  if (!kind || !on || (kind === "c") !== (rest === undefined)) return "not a change's name";
  if (!isRec(value) || value.v !== 1 || !isAuthor(value.by) || !isTime(value.at) || !isCount(value.n)) return "not a change";
  if (kind === "a") return value.t === "answer" && rest === value.by.id && typeof value.of === "string" && HASH.test(value.of) && (value.says === "good" || value.says === "changes") && isWords(value.line, LIMITS.line) ? null : "not an answer";
  if (kind === "m") return value.t === "note" && ID.test(rest ?? "") && typeof value.of === "string" && HASH.test(value.of) && (value.side === "a" || value.side === "b") && isCount(value.line) && isWords(value.quote, LIMITS.quote) && isWords(value.text, LIMITS.comment) && value.text.trim() !== "" ? null : "not a comment";
  if (value.t !== "change" || !mayHaveComments(value.path) || !isTime(value.shared) || !isWords(value.words, LIMITS.words)) return "not a change";
  if (!Array.isArray(value.to) || value.to.length > LIMITS.people || !value.to.every(isAuthor)) return "not people";
  if (value.closed !== undefined && !isTime(value.closed)) return "not closed";
  if (value.left !== undefined && !isCount(value.left, 0)) return "not a count";
  return areParts(value.parts) && (value.closed !== undefined || value.parts.length > 0) ? null : "not lines";
}

export interface Answer { key: string; by: Author; mine: boolean; says: Says; line: string; n: number; at: number; pending: boolean; /** It is about the lines as they are now. */ now: boolean }
export interface LineNote { key: string; by: Author; mine: boolean; text: string; n: number; side: Side; line: number; quote: string; at: number; pending: boolean; now: boolean }
export interface Change {
  id: string; path: string; name: string; n: number; words: string; to: Named[]; parts: Part[]; of: string; left: number; from: Base | null;
  by: Author; mine: boolean; shared: number; closed: number | null; pending: boolean; seq: number;
  answers: Answer[]; notes: LineNote[];
}

const own = (e: Entry, v: Value): boolean => e.by === v.by.id || (!e.by && !!e.pending);
const timeOf = (v: { at: number }, e: Entry): number => (e.pending || !isTime(e.at) ? v.at : e.at);

/** The changes in `entries`, for the person `me`: what waits for them first, then what is open, the newest first, and the closed ones last. */
export function changesOf(entries: readonly (Entry & { seq?: number })[], me: string): Change[] {
  const all = new Map<string, Change>(), rest: [string, Entry, AnswerValue | NoteValue][] = [];
  for (const e of entries) {
    if (problemWith(e.id, e.value) !== null) continue;
    const v = e.value as Value;
    if (!own(e, v)) continue;
    const id = e.id.split(".")[1] ?? "";
    if (v.t !== "change") { rest.push([id, e, v]); continue; }
    all.set(id, {
      id, path: v.path, name: drawn(basename(v.path)), n: v.n, words: drawn(v.words).trim(), to: v.to.filter((p) => p.id !== v.by.id), parts: v.closed ? [] : v.parts, of: v.closed ? "" : hashOf(v.parts), left: v.left ?? 0, from: v.from && v.from in BASE_WORDS ? v.from : null,
      by: v.by, mine: v.by.id === me, shared: v.closed ? v.shared : timeOf({ at: v.shared }, e), closed: v.closed ?? null, pending: !!e.pending, seq: e.seq ?? 0, answers: [], notes: [],
    });
  }
  for (const [id, e, v] of rest) {
    const c = all.get(id);
    if (!c) continue;
    const base = { key: e.id, by: v.by, mine: v.by.id === me, n: Math.min(v.n, c.n), at: timeOf(v, e), pending: !!e.pending, now: v.n === c.n && (c.closed !== null || v.of === c.of) };
    // Nobody answers their own question.
    if (v.t === "answer") { if (v.by.id !== c.by.id) c.answers.push({ ...base, says: v.says, line: v.says === "changes" ? cut(oneLine(v.line), LIMITS.line) : "" }); }
    else c.notes.push({ ...base, text: drawn(v.text), side: v.side, line: v.line, quote: v.quote });
  }
  for (const c of all.values()) { c.answers.sort((x, y) => x.at - y.at || (x.key < y.key ? -1 : 1)); c.notes.sort((x, y) => x.at - y.at || (x.key < y.key ? -1 : 1)); }
  const rank = (c: Change) => (c.closed ? 3 : waits(c, me) ? (names(c, me) ? 0 : 1) : 2);
  return [...all.values()].sort((x, y) => rank(x) - rank(y) || y.shared - x.shared || (x.id < y.id ? -1 : 1));
}

/** The change names this person among those who should look. */
export const names = (c: Change, me: string): boolean => c.to.some((p) => p.id === me);
/** It waits for this person: they are asked, by name or with everyone, and have not said how these lines look. */
export const waits = (c: Change, me: string): boolean => !c.closed && c.by.id !== me && (!c.to.length || names(c, me)) && !c.answers.some((x) => x.by.id === me && x.now);
/** A comment's line is among those on show. */
export const placed = (note: LineNote, rows: readonly DiffRow[]): boolean => note.now && rows.some((r) => r.kind !== "gap" && (note.side === "a" ? r.kind === "del" && r.a === note.line : r.kind !== "del" && r.b === note.line));

/** Entries that nobody needs any more: what was closed over a month ago, and what is left of changes that are gone. */
export function outdated(entries: readonly Entry[], now: number): string[] {
  const old = new Set<string>(), known = new Set<string>();
  for (const e of entries) if (e.id.startsWith("c.")) { const id = e.id.slice(2), v = e.value; known.add(id); if (isRec(v) && isTime(v.closed) && !e.pending && e.at < now - OLD_MS && v.closed < now - OLD_MS) old.add(id); }
  return entries.filter((e) => { const on = e.id.split(".")[1] ?? ""; return old.has(on) || (!known.has(on) && isTime(e.at) && e.at < now - OLD_MS); }).map((e) => e.id);
}
/** Whether there is room for one more change of `size`. */
export const roomFor = (entries: readonly Entry[], size: number): boolean => entries.length < LIMITS.entries && entries.reduce((n, e) => n + bytesOf(e.value) + e.id.length, size) < LIMITS.bytes;

// ---------------------------------------------------------------- words

const list = (n: readonly string[]): string => (n.length > 3 ? `${n.slice(0, 2).join(", ")} and ${n.length - 2} others` : n.length > 1 ? `${n.slice(0, -1).join(", ")} and ${n.at(-1)}` : n[0] ?? "");
const who = (x: { by: Author; mine: boolean }): string => (x.mine ? "you" : nameOf(x.by));
/** "Needs changes: Ben. Looks good: Ana and you." */
export function answerWords(c: Change): string {
  const of = (s: Says) => list(c.answers.filter((x) => x.now && x.says === s).map(who));
  const bad = of("changes"), good = of("good");
  if (!bad && !good) return c.answers.length ? `Nobody has looked at version ${c.n} yet` : "Nobody has looked yet";
  return [bad && `${SAYS.changes}: ${bad}`, good && `${SAYS.good}: ${good}`].filter(Boolean).join(". ");
}
/** Letters that show nothing or turn the text around, by their number: in code that is looked at, they matter. */
export const visible = (s: string): string => s.replace(/(?!\t)[\p{Cc}\p{Zl}\p{Zp}\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu, (c) => `⟨U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}⟩`);

/** What came from teammates between two readings, as one sentence for a screen reader; empty for nothing that concerns this person. */
export function newsOf(before: readonly Change[], after: readonly Change[], me: string): string {
  const had = new Map(before.map((c) => [c.id, c])), out: string[] = [];
  for (const c of after) {
    const was = had.get(c.id);
    if (!c.mine && !c.closed && waits(c, me) && (!was || c.n > was.n)) out.push(was ? `${nameOf(c.by)} shared version ${c.n} of ${c.name}` : `${nameOf(c.by)} asks you to look at a change to ${c.name}`);
    if (was && !c.mine && c.closed && !was.closed) out.push(`${nameOf(c.by)} closed the change to ${c.name}`);
    if (!was) continue;
    if (c.mine) for (const x of c.answers) if (x.now && !was.answers.some((y) => y.key === x.key && y.now && y.says === x.says && y.line === x.line)) out.push(x.says === "good" ? `${nameOf(x.by)} says ${c.name} looks good` : `${nameOf(x.by)} says ${c.name} needs changes`);
    if (c.mine || c.notes.some((x) => x.mine)) for (const x of c.notes) if (!x.mine && !was.notes.some((y) => y.key === x.key)) out.push(`New comment from ${nameOf(x.by)} on the change to ${c.name}`);
  }
  return out.length > 3 ? `${out.slice(0, 2).join(". ")}, and ${out.length - 2} more` : out.join(". ");
}
