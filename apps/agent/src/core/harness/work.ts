// The work of one chat: what the person filled in, their time, targets and readings, what the Agent chose, took as true and saw,
// and what came out. Its own record beside the chat, changed only by compare-and-swap, so the person can fill something in while
// the Agent works and neither loses what the other wrote. Pure, but for `openWork` and `changeWork`.
import { K, updateKv } from "../store";
import type { KvStore } from "../types";
import { readTargets } from "./numbers";
import { readArt, readKit, readPicture, readShows } from "./picture";
import { readIndicator } from "./spec";
import type { Stage } from "@mini/types/agentSetup";
import { controlValue, readControl, readPanel, type Control, type ControlValue, type Panel } from "@mini/types/agentSetup";
import type { Feedback, Indicator, NoteKind, Outcome, Reading, Sign, Target, WorkNote, WorkSpec, WorkState } from "./types";

export const WORK_LIMITS = { fill: 4000, notes: 60, readings: 40, values: 30, added: 4, line: 300, time: 24 * 60, went: 60, controls: 6, panels: 8, } as const;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
export const line = (x: unknown, max: number = WORK_LIMITS.line): string => (typeof x === "string" ? x.replace(/\s+/g, " ").trim().slice(0, max).trim() : "");

export const newWork = (setup: string, now: number, picked?: string): WorkState => ({ v: 1, setup, at: now, fill: {}, spentMs: 0, asked: 0, held: 0, targets: [], notes: [], signs: {}, added: [], ...(picked ? { picked } : {}) });

const KINDS: readonly NoteKind[] = ["choice", "guess", "saw", "varies", "answer"];
const readControls = (x: unknown[]): Control[] => { const used = new Set<string>(); return x.slice(0, WORK_LIMITS.controls).flatMap((c) => readControl(c, used) ?? []); };
const KIT_FROM = ["task", "setup", "you", "mini"] as const;
function picturePart(x: Record<string, unknown>): Partial<WorkState> {
  const kit = readKit(x.kit), taskKit = readKit(x.taskKit), from = KIT_FROM.find((f) => f === x.kitFrom), picture = readPicture(x.picture);
  return { ...(kit ? { kit } : {}), ...(from && (kit || from === "mini") ? { kitFrom: from } : {}), ...(taskKit ? { taskKit } : {}), ...(isRecord(x.art) ? { art: readArt(x.art) } : {}), ...(picture ? { picture, shows: readShows(x.shows) } : {}) };
}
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
    ...(Array.isArray(x.went) ? { went: arr<NonNullable<WorkState["went"]>[number]>(x.went, (y) => typeof y.stage === "string" && typeof y.at === "number") } : {}),
    ...(Array.isArray(x.stops) ? { stops: x.stops.filter((y): y is string => typeof y === "string") } : {}),
    ...(Array.isArray(x.talk) ? { talk: arr<NonNullable<WorkState["talk"]>[number]>(x.talk, (y) => typeof y.id === "string" && typeof y.on === "string" && typeof y.text === "string") } : {}),
    ...(typeof x.heldAt === "string" ? { heldAt: x.heldAt } : {}),
    ...(isRecord(x.turned) ? { turned: Object.fromEntries(Object.entries(x.turned).filter(([, y]) => isRecord(y) && ["string", "number", "boolean"].includes(typeof y.value))) as NonNullable<WorkState["turned"]> } : {}),
    ...(Array.isArray(x.controls) ? { controls: readControls(x.controls) } : {}),
    ...(Array.isArray(x.panels) ? { panels: x.panels.flatMap((y) => { const p = isRecord(y) && typeof y.id === "string" ? readPanel(y, y.id) : ""; return typeof p === "string" ? [] : [{ ...p, at: num((y as Record<string, unknown>).at), ...(typeof (y as Record<string, unknown>).stage === "string" ? { stage: (y as { stage: string }).stage } : {}) }]; }) } : {}),
    ...picturePart(x),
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
export const toldChanges = (w: WorkState): WorkState => {
  const notes = w.notes.some((n) => n.changed && !n.changed.told) ? w.notes.map((n) => (n.changed && !n.changed.told ? { ...n, changed: { ...n.changed, told: true as const } } : n)) : w.notes;
  const turned = Object.values(w.turned ?? {}).some((t) => !t.told) ? Object.fromEntries(Object.entries(w.turned!).map(([k, t]) => [k, { ...t, told: true as const }])) : w.turned;
  return notes === w.notes && turned === w.turned ? w : { ...w, notes, ...(turned ? { turned } : {}) };
};

// ---------------------------------------------------------------- the canvas (ui/work/deck/)

/** Mini's plain stations, for a setup that names none. */
export const PLAIN_STAGES: readonly Stage[] = [{ id: "look", label: "Look around", art: "globe" }, { id: "work", label: "Do the work", art: "wrench" }, { id: "check", label: "Check it", art: "checklist" }];
export const stagesOf = (spec: Pick<WorkSpec, "stages">): readonly Stage[] => (spec.stages?.length ? spec.stages : PLAIN_STAGES);
export const controlsOf = (spec: Pick<WorkSpec, "controls">, w: Pick<WorkState, "controls">): Control[] => [...(spec.controls ?? []), ...(w.controls ?? [])];
export const valueOf = (c: Control, w: Pick<WorkState, "turned">): ControlValue => { const v = w.turned?.[c.id]; return (v && controlValue(c, v.value)) ?? c.start; };
/** The person (or an app screen) turns a control. The Agent hears of it at its next step. */
export function turn(w: WorkState, spec: Pick<WorkSpec, "controls">, id: string, value: unknown, now: number, by?: string): WorkState {
  const c = controlsOf(spec, w).find((x) => x.id === id), v = c && controlValue(c, value);
  return v === undefined || v === valueOf(c!, w) ? w : { ...w, turned: { ...w.turned, [id]: { value: v, at: now, ...(by ? { by } : {}) } } };
}
export function addControl(w: WorkState, spec: Pick<WorkSpec, "controls">, x: unknown): { work: WorkState; id: string } | undefined {
  const made = readControl(x, new Set(controlsOf(spec, w).map((c) => c.id))), own = w.controls ?? [];
  return made && own.length < WORK_LIMITS.controls ? { id: made.id, work: { ...w, controls: [...own, made] } } : undefined;
}
export const dropControl = (w: WorkState, id: string): WorkState => { const { [id]: _v, ...turned } = w.turned ?? {}; return { ...w, controls: (w.controls ?? []).filter((c) => c.id !== id), turned }; };
export const setStop = (w: WorkState, stage: string, on: boolean): WorkState => { const others = (w.stops ?? []).filter((s) => s !== stage); return { ...w, stops: on ? [...others, stage] : others }; };
export const stageNow = (w: Pick<WorkState, "went">): string | undefined => w.went?.at(-1)?.stage;
/** A panel takes the place of the one with its title, so a figure is brought up to date and not repeated. */
export function putPanel(w: WorkState, p: Panel, now: number): WorkState {
  const own = w.panels ?? [], was = own.findIndex((x) => x.title.toLowerCase() === p.title.toLowerCase()), stage = stageNow(w), next = { ...p, ...(was >= 0 ? { id: own[was]!.id } : {}), at: now, ...(stage ? { stage } : {}) };
  return { ...w, panels: was >= 0 ? own.map((x, i) => (i === was ? { ...next, ...(x.stage ? { stage: x.stage } : {}) } : x)) : [...own, next].slice(-WORK_LIMITS.panels) };
}
/** A line at a card. An answer names the line it answers and stands at the same card. */
export function sayAt(w: WorkState, x: { id: string; on?: string; text: string; to?: string }, now: number): WorkState {
  const to = x.to ? w.talk?.find((t) => t.id === x.to) : undefined, on = to?.on ?? x.on, text = line(x.text, 600);
  return !on || !text || (x.to && !to) ? w : { ...w, talk: [...(w.talk ?? []), { id: x.id, on, text, at: now, ...(to ? { to: to.id } : {}) }].slice(-40) };
}
export const dropPanel = (w: WorkState, id: string): WorkState => ({ ...w, panels: (w.panels ?? []).filter((p) => p.id !== id) });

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
