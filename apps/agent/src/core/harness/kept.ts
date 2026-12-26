// What a setup learned: single lines, each with who said it, what showed it and how often it helped; suggestions that wait for a
// yes; and the list of changes, every one of which can be undone. The Agent may add to this record and to nothing else of a
// setup, so what it learns can never widen what it may do. Lines are added, counted and put away one by one, never written
// anew as a whole, because that wears knowledge away. Pure, but for `openKept` and `changeKept`, which store it.
import { screen, webRisk } from "../memory/safety";
import { K, updateKv } from "../store";
import { readKit } from "./picture";
import type { KvStore } from "../types";
import type { Change, FillRole, Kept, Lesson, Met, Suggestion, SuggestionPart } from "./types";
import { FILL_ROLES } from "./types";

export const KEPT_LIMITS = { lessons: 20, text: 240, why: 200, suggestions: 8, changes: 40, perTask: 2 } as const;
/** A lesson that got in the way this often, and more often than it helped, is put away. */
export const PUT_AWAY_AT = 2;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const line = (x: unknown, max: number): string => (typeof x === "string" ? x.replace(/\s+/g, " ").trim().slice(0, max).trim() : "");
const count = (x: unknown): number => (typeof x === "number" && Number.isInteger(x) && x > 0 ? Math.min(x, 9999) : 0);
const when = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);

function readLesson(x: unknown): Lesson | undefined {
  if (!isRecord(x) || typeof x.id !== "string") return undefined;
  const text = line(x.text, KEPT_LIMITS.text), why = line(x.why, KEPT_LIMITS.why), off = line(x.off, KEPT_LIMITS.why);
  return text ? { id: x.id, text, from: x.from === "you" ? "you" : "agent", at: when(x.at), up: count(x.up), down: count(x.down), ...(why ? { why } : {}), ...(off ? { off } : {}) } : undefined;
}
const PARTS: readonly SuggestionPart[] = ["method", "fill", "indicator", "lesson"];
function readSuggestion(x: unknown): Suggestion | undefined {
  if (!isRecord(x) || typeof x.id !== "string") return undefined;
  const text = line(x.text, KEPT_LIMITS.text), part = PARTS.find((p) => p === x.part), why = line(x.why, KEPT_LIMITS.why), role = FILL_ROLES.find((r) => r === x.role);
  const values = Array.isArray(x.values) ? x.values.map((v) => line(v, 60)).filter(Boolean).slice(0, 5) : [];
  return text && part ? { id: x.id, part, text, at: when(x.at), ...(why ? { why } : {}), ...(role ? { role } : {}), ...(values.length ? { values } : {}) } : undefined;
}
function readChange(x: unknown): Change | undefined {
  if (!isRecord(x) || typeof x.id !== "string") return undefined;
  const text = line(x.text, 400), why = line(x.why, KEPT_LIMITS.why), l = isRecord(x.lesson) && typeof x.lesson.id === "string" ? { id: x.lesson.id, before: readLesson(x.lesson.before) } : undefined;
  const part = isRecord(x.took) ? PARTS.find((p) => p === (x.took as Record<string, unknown>).part) : undefined, took = part && line((x.took as Record<string, unknown>).text, KEPT_LIMITS.text);
  return text ? { id: x.id, at: when(x.at), by: x.by === "you" || x.by === "mini" ? x.by : "agent", text, ...(why ? { why } : {}), ...(l ? { lesson: { id: l.id, ...(l.before ? { before: l.before } : {}) } } : {}), ...(part && took ? { took: { part, text: took } } : {}), ...(x.undone === true ? { undone: true as const } : {}) } : undefined;
}
export function readKept(x: unknown): Kept {
  const r = isRecord(x) ? x : {}, list = <T>(v: unknown, f: (y: unknown) => T | undefined, max: number): T[] => (Array.isArray(v) ? v.flatMap((y) => f(y) ?? []).slice(-max) : []);
  const kit = readKit(r.kit);
  return { v: 1, lessons: list(r.lessons, readLesson, 80), suggestions: list(r.suggestions, readSuggestion, KEPT_LIMITS.suggestions), changes: list(r.changes, readChange, KEPT_LIMITS.changes), used: count(r.used), ...(kit ? { kit } : {}) };
}

/** The lessons in use, the ones that helped most first. */
export const inUse = (k: Pick<Kept, "lessons">): Lesson[] => k.lessons.filter((l) => !l.off).sort((a, b) => Number(b.from === "you") - Number(a.from === "you") || b.up - b.down - (a.up - a.down) || b.at - a.at).slice(0, KEPT_LIMITS.lessons);

/** Words about what the Agent may do, spend or send. They are the person's to say in a setup's limits, never a lesson. */
const POWER = /\b(?:permission|approv\w*|allow(?:ed|list)?|ask(?:ing)? (?:me|the person|them|first|before)|confirm\w*|consent|full (?:access|auto)|read[- ]only|mode|budget|limit|spend\w*|pay\w*|purchase|password|credential|api key|token|safeguards?|safety (?:rule|check)s?|sandbox)\b/i;

/** Why a line may not be learned, or undefined when it may. `you`: the person typed it, and may say what they like but a secret. */
export function lessonRefused(text: string, by: "you" | "agent"): string | undefined {
  const s = screen(text, { typedByPerson: by === "you" });
  if (!s.ok) return s.code === "credential" ? "It looks like a password, a key or an account number." : by === "you" ? s.reason : "It reads like an order, or is about something private.";
  if (by === "you") return undefined;
  if (webRisk(text)) return "It holds an address, or hands out trust.";
  if (POWER.test(text)) return "A lesson cannot be about permission, approvals, limits or spending. Those are the person's to set.";
  return undefined;
}

const wordsOf = (s: string): Set<string> => new Set(s.toLowerCase().normalize("NFKD").match(/[\p{L}\p{N}]{3,}/gu) ?? []);
/** Two lines that say the same in about the same words. */
export function alike(a: string, b: string): boolean {
  const x = wordsOf(a), y = wordsOf(b);
  if (!x.size || !y.size) return a.trim().toLowerCase() === b.trim().toLowerCase();
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both) >= 0.7;
}

export interface Clock { now: number; newId: (prefix: string) => string }
const noted = (k: Kept, c: Clock, change: Omit<Change, "id" | "at">): Kept => ({ ...k, changes: [...k.changes, { id: c.newId("chg"), at: c.now, ...change }].slice(-KEPT_LIMITS.changes) });

/** Adds a lesson. One that is there already counts as helped once more; when the list is full, the weakest of the Agent's own gives way. */
export function addLesson(k: Kept, l: { text: string; from: "you" | "agent"; why?: string }, c: Clock): Kept {
  const text = line(l.text, KEPT_LIMITS.text), why = line(l.why, KEPT_LIMITS.why);
  if (!text) return k;
  const same = k.lessons.find((x) => !x.off && alike(x.text, text));
  // What the person says again in other words is the wording to keep.
  if (same && (l.from === "agent" || same.text === text)) return { ...k, lessons: k.lessons.map((x) => (x === same ? { ...x, up: x.up + 1 } : x)) };
  if (same) return noted({ ...k, lessons: k.lessons.map((x) => (x === same ? { ...x, text, from: "you", at: c.now } : x)) }, c, { by: "you", text: `Changed to: ${text}`, lesson: { id: same.id, before: same } });
  const id = c.newId("les"), live = k.lessons.filter((x) => !x.off);
  let next = noted({ ...k, lessons: [...k.lessons, { id, text, from: l.from, at: c.now, up: 0, down: 0, ...(why ? { why } : {}) }] }, c, { by: l.from, text: `Learned: ${text}`, ...(why ? { why } : {}), lesson: { id } });
  if (live.length >= KEPT_LIMITS.lessons) {
    const weak = live.filter((x) => x.from === "agent").sort((a, b) => a.up - a.down - (b.up - b.down) || a.at - b.at)[0];
    if (weak) next = putAway(next, weak.id, "The list was full, and this one had helped least.", "mini", c);
  }
  return next;
}

export function putAway(k: Kept, id: string, why: string, by: Change["by"], c: Clock): Kept {
  const l = k.lessons.find((x) => x.id === id);
  if (!l || l.off) return k;
  return noted({ ...k, lessons: k.lessons.map((x) => (x === l ? { ...x, off: why } : x)) }, c, { by, text: `Put away: ${l.text}`, why, lesson: { id, before: l } });
}

/** What a task said of the lessons it used. "It helped" from the person counts twice; a task that went wrong is only a hint about its lessons. */
export function countLessons(k: Kept, says: readonly { id: string; helped: boolean }[], by: "you" | "agent", c: Clock): Kept {
  let next: Kept = { ...k, lessons: k.lessons.map((l) => { const s = says.find((x) => x.id === l.id); return !s || l.off ? l : s.helped ? { ...l, up: l.up + (by === "you" ? 2 : 1) } : { ...l, down: l.down + 1 }; }) };
  // What the person said themselves goes only when they put it away.
  for (const l of next.lessons) if (!l.off && l.from === "agent" && l.down >= PUT_AWAY_AT && l.down > l.up) next = putAway(next, l.id, `It got in the way ${l.down} times and helped ${l.up}.`, "mini", c);
  return next;
}

/** Undo one change of a lesson. The change stays in the list, marked, so the history never lies. */
export function undoChange(k: Kept, changeId: string): Kept {
  const ch = k.changes.find((x) => x.id === changeId);
  if (!ch?.lesson || ch.undone) return k;
  const { id, before } = ch.lesson, there = k.lessons.some((l) => l.id === id);
  return {
    ...k,
    lessons: before ? (there ? k.lessons.map((l) => (l.id === id ? before : l)) : [...k.lessons, before]) : k.lessons.filter((l) => l.id !== id),
    changes: k.changes.map((x) => (x === ch ? { ...x, undone: true } : x)),
  };
}

export function addSuggestion(k: Kept, x: { part: SuggestionPart; text: string; why?: string; role?: FillRole; values?: string[] }, c: Clock): Kept {
  const s = readSuggestion({ ...x, id: c.newId("sug"), at: c.now });
  if (!s || k.suggestions.some((y) => y.part === s.part && alike(y.text, s.text)) || k.lessons.some((l) => s.part === "lesson" && alike(l.text, s.text))) return k;
  return { ...k, suggestions: [...k.suggestions, s].slice(-KEPT_LIMITS.suggestions) };
}
export const dropSuggestion = (k: Kept, id: string): Kept => ({ ...k, suggestions: k.suggestions.filter((s) => s.id !== id) });

/** The person said yes to a suggestion. A lesson joins the lessons; the rest is written into the setup by whoever holds it (ui/work/panelActions.ts). */
export function takeSuggestion(k: Kept, id: string, c: Clock): Kept {
  const s = k.suggestions.find((x) => x.id === id);
  if (!s) return k;
  const without = dropSuggestion(k, id);
  if (s.part === "lesson") return addLesson(without, { text: s.text, from: "agent", why: s.why }, c);
  return noted(without, c, { by: "you", text: `Added to how it works: ${s.text}`, ...(s.why ? { why: s.why } : {}), took: { part: s.part, text: s.text } });
}
export const markUndone = (k: Kept, changeId: string): Kept => ({ ...k, changes: k.changes.map((x) => (x.id === changeId ? { ...x, undone: true as const } : x)) });

/** What the person's answer to "Was this what you needed?" does. Their words are a lesson at once. */
export function takeFeedback(k: Kept, f: { value: Met; text?: string }, used: readonly string[], c: Clock): Kept {
  let next = f.value === "partly" ? k : countLessons(k, used.map((id) => ({ id, helped: f.value === "yes" })), "you", c);
  if (f.text?.trim() && !lessonRefused(f.text, "you")) next = addLesson(next, { text: f.text, from: "you", why: "You said so after a task." }, c);
  return next;
}

export const openKept = async (kv: Pick<KvStore, "get">, setup: string): Promise<Kept> => readKept(await kv.get<unknown>(K.harnessKept(setup)));
export async function changeKept(kv: KvStore, setup: string, change: (k: Kept) => Kept): Promise<Kept> {
  let out: Kept | undefined;
  await updateKv<unknown>(kv, K.harnessKept(setup), (cur) => { const was = readKept(cur); out = change(was); return out === was ? undefined : out; });
  return out!;
}
