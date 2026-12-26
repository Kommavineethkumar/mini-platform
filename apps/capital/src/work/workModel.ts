// Working an hour: the steps and notes kept on it, the timer that Focus runs for it, and how long it can go on before something
// else begins. Focus has the only clock (one block at a time, over a restart, with its own word at the end). Capital reads it. Pure.
import type { Row } from "../core";
import type { DayEvent } from "../day/read";
import { hourStart } from "../todayGlanceModel";

export interface Step { id: string; text: string; done: boolean }
export const STEPS_MAX = 30, STEP_CHARS = 200, NOTES_MAX = 4000;
/** An hour is this long unless something begins sooner; Focus starts no block shorter than `LEAST`, and keeps none longer than `MOST`. */
export const FULL = 60, LEAST = 10, MOST = 180, MORE = 5;
const MINUTE = 60_000, DAY_MIN = 24 * 60;

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const bad = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });
/** One line of plain words. */
export const oneLine = (v: unknown): string => str(v).replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, STEP_CHARS);

/** The steps of an hour as they can be drawn: what cannot be read is left out, and no two have one id. */
export function readSteps(v: unknown): Step[] {
  const seen = new Set<string>();
  return (Array.isArray(v) ? v : []).flatMap((s, i) => {
    const r = obj(s), text = oneLine(r?.text);
    if (!text) return [];
    let id = str(r?.id).slice(0, 40) || `s${i + 1}`;
    for (let n = 1; seen.has(id); n++) id = `s${i + 1}-${n}`;
    seen.add(id);
    return [{ id, text, done: r?.done === true }];
  }).slice(0, STEPS_MAX);
}

/** The part of `hour.update` that is about working on it. */
export function workPatch(i: Record<string, unknown>): { notes?: string; steps?: Step[] } {
  const out: { notes?: string; steps?: Step[] } = {};
  if (i.notes !== undefined) { if (typeof i.notes !== "string") throw bad("notes must be words."); if (i.notes.length > NOTES_MAX) throw bad(`Notes can have up to ${NOTES_MAX} characters.`); out.notes = i.notes; }
  if (i.steps !== undefined) {
    if (!Array.isArray(i.steps)) throw bad("steps must be a list, each with text and done.");
    if (i.steps.length > STEPS_MAX) throw bad(`An hour has room for ${STEPS_MAX} steps.`);
    out.steps = readSteps(i.steps);
    if (out.steps.length !== i.steps.length) throw bad("Each step needs a text.");
  }
  return out;
}
/** The minutes really spent, for a close-out; nothing when they were not given. */
export function spentPatch(v: unknown): { spentMinutes?: number } {
  if (v === undefined || v === null) return {};
  if (!Number.isInteger(v) || Number(v) < 0 || Number(v) > DAY_MIN) throw bad(`spentMinutes must be a whole number from 0 to ${DAY_MIN}.`);
  return { spentMinutes: Number(v) };
}

// ------------------------------------------------------------------ the timer

export type TimerState = "running" | "paused" | "over" | "finished" | "stopped";
export interface Timer {
  /** The hour it is for; empty for one that was not started from Capital. */ hourId: string;
  title: string; state: TimerState; /** When it ends, or ended, in ms. */ endsAt: number; /** What a pause left. */ leftMs: number; minutes: number;
  /** The block as it was read, for a change that is refused when it is not so any more. */ as: { startedAt: string; endsAt: string; status: string; remainingMs?: number };
}
/** Focus's answer about its block; null when there is none, or it cannot be read. */
export function readTimer(answer: unknown): Timer | null {
  const s = obj(obj(answer)?.session), endsAt = Date.parse(str(s?.endsAt)), minutes = Number(s?.durationMin), status = str(s?.status);
  if (!s || !Number.isFinite(endsAt) || !(minutes > 0) || !str(s.startedAt)) return null;
  const doneAt = Date.parse(str(s.completedAt)), left = typeof s.remainingMs === "number" ? s.remainingMs : undefined;
  const state: TimerState = status === "active" ? "running" : status === "paused" ? "paused" : status === "completed" ? (doneAt < endsAt - 1000 || left !== undefined ? "finished" : "over") : "stopped";
  return { hourId: str(s.linkedHourId), title: str(s.title), state, endsAt, leftMs: left ?? 0, minutes, as: { startedAt: str(s.startedAt), endsAt: str(s.endsAt), status, ...(left === undefined ? {} : { remainingMs: left }) } };
}
export const isOn = (t: Timer | null): t is Timer => t?.state === "running" || t?.state === "paused";
export const sameTimer = (a: Timer | null, b: Timer | null): boolean => JSON.stringify(a) === JSON.stringify(b);
/** What is left, in ms. Never more than the whole block: a clock that was set back does not add time. */
export const leftOf = (t: Timer, now: number): number => (t.state === "paused" ? t.leftMs : t.state === "running" ? Math.min(t.minutes * MINUTE, Math.max(0, t.endsAt - now)) : 0);
/** "24:10", "1:04:10". */
export function clockLeft(ms: number): string {
  const s = Math.ceil(ms / 1000), pad = (n: number) => String(n).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
}
export const minutesWord = (n: number): string => `${n} ${n === 1 ? "minute" : "minutes"}`;
/** "45 min", "1 h 10 min". */
export const shortTime = (min: number): string => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}`);

/** The minutes of finished blocks that were for this hour, and how many there were; null when there are none. */
export function spentOn(answer: unknown, hourId: string): { minutes: number; times: number } | null {
  const list = obj(answer)?.digests, mine = (Array.isArray(list) ? list : []).map(obj).filter(d => d?.linkedHourId === hourId && typeof d.focusedMin === "number" && Number.isFinite(d.focusedMin));
  return mine.length ? { minutes: Math.min(DAY_MIN, mine.reduce((n, d) => n + Math.max(0, Math.round(Number(d?.focusedMin))), 0)), times: mine.length } : null;
}

// ------------------------------------------------------------------ what comes after it

export interface Next { name: string; at: number }
/** What begins next after `now`: another planned hour, or an event of the day. */
export function nextAfter(hourId: string, hours: readonly Row[], events: readonly DayEvent[], now: number): Next | null {
  const list: Next[] = [
    ...hours.flatMap(h => { const at = h.id !== hourId && h.status === "planned" ? hourStart(h) : null; return at !== null && at > now ? [{ name: str(h.intention).trim() || "Another hour", at }] : []; }),
    ...events.filter(e => e.start > now).map(e => ({ name: e.title || "Something on your schedule", at: e.start })),
  ];
  return list.sort((a, b) => a.at - b.at)[0] ?? null;
}
/** How long to work from `now`: a full hour, or up to what begins sooner when that leaves enough to start on. */
export function lengthNow(next: Next | null, now: number): number {
  const gap = next ? Math.ceil((next.at - now) / MINUTE) : FULL;
  return gap >= FULL || gap < LEAST ? FULL : gap;
}
/** What the block runs into, when it ends more than a minute after that begins. */
export const runsInto = (next: Next | null, endsAt: number): Next | null => (next && endsAt - next.at > MINUTE ? next : null);

// ------------------------------------------------------------------ the close-out it leads to

/** What the steps say for a close-out: what was made, when no output was planned, and what is left for later. */
export function fromSteps(hour: Row): { output: string; followUp: string } {
  const steps = readSteps(hour.steps), join = (done: boolean) => steps.filter(s => s.done === done).map(s => s.text).join(", ");
  return { output: str(hour.expectedOutput) || join(true), followUp: join(false) };
}
/** "Done: outline, first draft. Not done: pictures." */
export function stepsWords(v: unknown, /** Only what is done: a form has what is left in a field of its own. */ ticked = false): string {
  const steps = readSteps(v), join = (done: boolean) => steps.filter(s => s.done === done).map(s => s.text).join(", "), done = join(true), left = join(false);
  return [done && `Done: ${done}`, !ticked && left && `Not done: ${left}`].filter(Boolean).join(". ");
}
/** `{ workHourId }`, or `{ work: true }` for the hour being worked on. */
export function workFromParams(params: unknown): { id: string | null } | null {
  const p = obj(params);
  return typeof p?.workHourId === "string" && p.workHourId ? { id: p.workHourId } : p?.work === true ? { id: null } : null;
}
