// The work of one chat: what the person filled in, their time, targets and readings, what the Agent chose, took as true and saw,
// and what came out. Its own record beside the chat, changed only by compare-and-swap, so the person can fill something in while
// the Agent works and neither loses what the other wrote. Pure, but for `openWork` and `changeWork`.
import { K, updateKv } from "../store";
import type { KvStore } from "../types";
import { readTargets } from "./numbers";
import { readIndicator } from "./spec";
import type { Feedback, Indicator, NoteKind, Outcome, Reading, Sign, Target, WorkNote, WorkSpec, WorkState } from "./types";

export const WORK_LIMITS = { fill: 4000, notes: 60, readings: 40, values: 30, added: 4, line: 300, time: 24 * 60 } as const;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
export const line = (x: unknown, max: number = WORK_LIMITS.line): string => (typeof x === "string" ? x.replace(/\s+/g, " ").trim().slice(0, max).trim() : "");

export const newWork = (setup: string, now: number, picked?: string): WorkState => ({ v: 1, setup, at: now, fill: {}, spentMs: 0, asked: 0, held: 0, targets: [], notes: [], signs: {}, added: [], ...(picked ? { picked } : {}) });

const KINDS: readonly NoteKind[] = ["choice", "guess", "saw", "varies", "answer"];
/** A stored record, read without trusting its shape. The parts Mini writes itself are checked for their kind, not word by word. */
export function readWork(x: unknown): WorkState | undefined {
  if (!isRecord(x) || x.v !== 1 || typeof x.setup !== "string") return undefined;
  const arr = <T>(v: unknown, ok: (y: Record<string, unknown>) => boolean): T[] => (Array.isArray(v) ? (v.filter((y) => isRecord(y) && ok(y)) as T[]) : []);
  const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
  const strings = (v: unknown): Record<string, string> => (isRecord(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string")) : {});
  return {
    v: 1, setup: x.setup, at: num(x.at), fill: strings(x.fill), spentMs: num(x.spentMs), asked: num(x.asked), held: num(x.held),
    ...(isRecord(x.by) ? { by: strings(x.by) } : {}),
    ...(x.minutes === null || (typeof x.minutes === "number" && x.minutes >= 0) ? { minutes: x.minutes as number | null } : {}),
    ...(Array.isArray(x.moreAsked) ? { moreAsked: x.moreAsked.filter((y) => typeof y === "string") } : {}),
    targets: arr<Target>(x.targets, (t) => typeof t.id === "string" && typeof t.label === "string" && Array.isArray(t.readings)),
    notes: arr<WorkNote>(x.notes, (n) => typeof n.id === "string" && typeof n.text === "string" && KINDS.includes(n.kind as NoteKind)),
    signs: isRecord(x.signs) ? (Object.fromEntries(Object.entries(x.signs).filter(([, s]) => isRecord(s) && typeof s.value === "string")) as Record<string, Sign>) : {},
    added: arr<Indicator>(x.added, (i) => typeof i.id === "string" && Array.isArray(i.values)),
    ...(isRecord(x.outcome) && typeof x.outcome.text === "string" && Array.isArray(x.outcome.met) && Array.isArray(x.outcome.left) ? { outcome: x.outcome as unknown as Outcome } : {}),
    ...(isRecord(x.feedback) && typeof x.feedback.value === "string" ? { feedback: x.feedback as unknown as Feedback } : {}),
    ...(typeof x.picked === "string" ? { picked: x.picked } : {}),
    ...(x.closed === true ? { closed: true as const } : {}),
  };
}

/** Keeps the newest notes, and of those the ones nobody can do without: an answer that a kept choice rests on. */
function trimNotes(notes: WorkNote[]): WorkNote[] {
  if (notes.length <= WORK_LIMITS.notes) return notes;
  const kept = notes.slice(-WORK_LIMITS.notes), needed = new Set(kept.flatMap((n) => n.because ?? []));
  return [...notes.slice(0, -WORK_LIMITS.notes).filter((n) => needed.has(n.id)), ...kept];
}
export const addNote = (w: WorkState, n: WorkNote): WorkState => ({ ...w, notes: trimNotes([...w.notes, n]) });

/** Fills in a part. A target's lines are read again, and each target keeps the readings it had. */
export function fillIn(w: WorkState, spec: Pick<WorkSpec, "fill">, id: string, text: string, by?: string): WorkState {
  const part = spec.fill.find((f) => f.id === id);
  if (!part) return w;
  const t = text.replace(/\r\n?/g, "\n").slice(0, WORK_LIMITS.fill), fill = { ...w.fill };
  if (t.trim()) fill[id] = t; else delete fill[id];
  const { [id]: _was, ...others } = w.by ?? {}, marks = by && t.trim() ? { ...others, [id]: by } : others;
  const { by: _by, ...rest } = w;
  const next: WorkState = { ...rest, fill, ...(Object.keys(marks).length ? { by: marks } : {}) };
  if (part.role !== "target") return next;
  return { ...next, targets: readTargets(spec.fill.filter((f) => f.role === "target").map((f) => fill[f.id] ?? "").join("\n"), w.targets) };
}

export function setMinutes(w: WorkState, minutes: number | null | undefined): WorkState {
  const { minutes: _was, ...rest } = w;
  if (minutes === undefined) return rest;
  return { ...rest, minutes: minutes === null ? null : Math.min(WORK_LIMITS.time, Math.max(0, Math.round(minutes))) };
}

/** A reading joins the target it names, by its id or label. One that no target has makes a target without a goal. */
export function addReading(w: WorkState, name: string, r: Reading & { unit?: string }): { work: WorkState; target: Target } | undefined {
  const n = line(name, 120).toLowerCase();
  if (!n) return undefined;
  const { unit, ...reading } = r;
  const found = w.targets.find((t) => t.id === name || t.label.toLowerCase() === n) ?? w.targets.find((t) => t.label.toLowerCase().includes(n) || n.includes(t.label.toLowerCase()));
  const target: Target = found ?? { id: `m_${n.replace(/[^\p{L}\p{N}]+/gu, "_").slice(0, 40)}`, text: line(name, 120), label: line(name, 120), ...(unit ? { unit } : {}), readings: [] };
  const next: Target = { ...target, ...(target.unit || !unit ? {} : { unit }), readings: [...target.readings, reading].slice(-WORK_LIMITS.readings) };
  return { target: next, work: { ...w, targets: found ? w.targets.map((t) => (t === found ? next : t)) : [...w.targets, next].slice(-12) } };
}

/** An indicator the person or the Agent adds in this chat. */
export function addIndicator(w: WorkState, spec: Pick<WorkSpec, "indicators">, x: { label: string; values: string[]; how?: string }): { work: WorkState; id: string } | undefined {
  const used = new Set([...spec.indicators, ...w.added].map((i) => i.id)), made = readIndicator(x, used);
  return made && w.added.length < WORK_LIMITS.added ? { id: made.id, work: { ...w, added: [...w.added, made] } } : undefined;
}

/** The person picks another option of a choice, or says that a guess is wrong. The Agent is told once, at its next step. */
export const changeNote = (w: WorkState, id: string, to: string, now: number, by?: string): WorkState => ({ ...w, notes: w.notes.map((n) => (n.id === id && line(to) ? { ...n, changed: { to: line(to), at: now, ...(by ? { by } : {}) } } : n)) });
export const toldChanges = (w: WorkState): WorkState => (w.notes.some((n) => n.changed && !n.changed.told) ? { ...w, notes: w.notes.map((n) => (n.changed && !n.changed.told ? { ...n, changed: { ...n.changed, told: true as const } } : n)) } : w);

/** What the person's answers did: each answer that a choice names, with the choice. This is the thanks they get, so it is only what is so. */
export function whatTimeDid(w: Pick<WorkState, "notes">): { answer: WorkNote; settled: WorkNote[] }[] {
  return w.notes.filter((n) => n.kind === "answer").map((answer) => ({ answer, settled: w.notes.filter((n) => n.kind === "choice" && n.because?.includes(answer.id)) })).filter((x) => x.settled.length);
}

export const openWork = async (kv: Pick<KvStore, "get">, chat: string): Promise<WorkState | undefined> => readWork(await kv.get<unknown>(K.harness(chat)));
/** One change, made on what is stored now. A record of another setup, or none, starts anew. */
export async function changeWork(kv: KvStore, chat: string, setup: string, now: number, change: (w: WorkState) => WorkState): Promise<WorkState> {
  let out: WorkState | undefined;
  await updateKv<unknown>(kv, K.harness(chat), (cur) => {
    const stored = readWork(cur), was = stored?.setup === setup ? stored : newWork(setup, now);
    out = change(was);
    return out === was ? undefined : out;
  });
  return out!;
}
