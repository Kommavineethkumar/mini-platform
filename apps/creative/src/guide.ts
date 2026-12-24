// Session templates (Labs, templates.ts): the steps a session from a template came with, kept in its room under one id, so
// everyone in the session sees the same step at the same time.
//
// A guide holds the steps and which one is on: -1 before the first, the length of the list once they are all done. Whoever
// runs the session starts it and moves it on; nobody is held to it, and anyone with the lab off simply does not see it.
//
// This file imports only types from the model, so the model can read guides without a loop.
import type { Card, Entry, Item, Person } from "./model";

/** How big a template and its guide may be. */
export const LIMITS_TPL = { name: 40, line: 120, say: 160, step: 40, steps: 12, cards: 24, minutes: 8 * 60 } as const;
/** The longest a card's words may be (the model's own limit). */
const CARD_TEXT_MAX = 500;

/** One step of how a session goes: what it is called, how long it takes, the lane it works in (if any) and what to do. */
export interface Step {
  name: string;
  minutes: number;
  lane?: string;
  /** One sentence on what everyone does in this step. */
  say?: string;
  /** The warm-up: a short opener before the work. */
  warm?: true;
}

/** A card a session starts with, and the lane it goes into. */
export interface PlantCard { lane: string; text: string }

/** The one place in a session that holds its guide. */
export const GUIDE_ID = "guide";

export interface Guide {
  t: "guide";
  /** The template's name, as the line says it: "Retro". */
  name: string;
  steps: Step[];
  /** The step on now: -1 before the first, `steps.length` when all are done. */
  now: number;
  /** When the step on now began (or the guide was written, before the first). */
  since: number;
  by: Person;
  at: number;
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isText = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && x.length <= max;
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const STEP_KEYS = new Set(["name", "minutes", "lane", "say", "warm"]);
const GUIDE_KEYS = new Set(["t", "name", "steps", "now", "since", "by", "at"]);

/** A step read strictly: its own keys only, a name, whole minutes between 1 and a working day, an optional lane and line. */
export function isStep(x: unknown): x is Step {
  if (!isRecord(x) || Object.keys(x).some((k) => !STEP_KEYS.has(k))) return false;
  if (!isText(x.name, LIMITS_TPL.step)) return false;
  if (typeof x.minutes !== "number" || !Number.isSafeInteger(x.minutes) || x.minutes < 1 || x.minutes > LIMITS_TPL.minutes) return false;
  if (x.lane !== undefined && !isText(x.lane, 64)) return false;
  if (x.say !== undefined && !isText(x.say, LIMITS_TPL.say)) return false;
  return x.warm === undefined || x.warm === true;
}

/** Why a value cannot be stored as a guide; null when it can. Only its own keys: nothing else rides along. */
export function guideProblem(x: Record<string, unknown>): string | null {
  if (Object.keys(x).some((k) => !GUIDE_KEYS.has(k))) return "The session's steps cannot be read.";
  if (!isText(x.name, LIMITS_TPL.name)) return "The session's steps need a name.";
  if (!Array.isArray(x.steps) || x.steps.length === 0 || x.steps.length > LIMITS_TPL.steps || !x.steps.every(isStep)) return "The session's steps cannot be read.";
  if (typeof x.now !== "number" || !Number.isSafeInteger(x.now) || x.now < -1 || x.now > x.steps.length) return "Which step is on cannot be read.";
  if (!isTime(x.since)) return "When the step began cannot be read.";
  return null;
}

/** The session's guide, read from its room: null when there is none. */
export function guideOf(entries: Iterable<Entry<Item>>): Guide | null {
  for (const e of entries) if (e.id === GUIDE_ID && e.value.t === "guide") return e.value;
  return null;
}

/** A new guide, not started yet. */
export const newGuide = (name: string, steps: readonly Step[], by: Person, now: number): Guide =>
  ({ t: "guide", name: name.slice(0, LIMITS_TPL.name), steps: steps.slice(0, LIMITS_TPL.steps).map((s) => ({ ...s })), now: -1, since: now, by, at: now });

/** The same guide moved to step `to` now (clamped to before the first and after the last). */
export const moveTo = (g: Guide, to: number, by: Person, now: number): Guide =>
  ({ ...g, now: Math.max(-1, Math.min(g.steps.length, to)), since: now, by, at: now });

/** Where the guide stands at `now`. */
export interface GuideState {
  /** "ready" before the first step, "on" during one, "done" after the last. */
  phase: "ready" | "on" | "done";
  step: Step | null;
  index: number;
  /** Milliseconds left in the step on now; negative once it runs over. 0 when no step is on. */
  left: number;
  /** How much of the step on now has gone, from 0 to 1. */
  share: number;
}

export function guideState(g: Guide, now: number): GuideState {
  if (g.now < 0) return { phase: "ready", step: null, index: -1, left: 0, share: 0 };
  if (g.now >= g.steps.length) return { phase: "done", step: null, index: g.steps.length, left: 0, share: 1 };
  const step = g.steps[g.now] as Step;
  const length = step.minutes * 60_000, gone = Math.max(0, now - g.since);
  return { phase: "on", step, index: g.now, left: length - gone, share: Math.min(1, gone / length) };
}

/** The time on a step in words: "4 min left", "Under a minute left", "2 min over". */
export function stepTimeText(left: number): string {
  if (left >= 60_000) return `${Math.ceil(left / 60_000)} min left`;
  if (left > 0) return "Under a minute left";
  const over = Math.floor(-left / 60_000);
  return over < 1 ? "Time is up" : `${over} min over`;
}

/** What the screen reader hears when a step begins: "Step 2 of 5: What went well, 6 minutes. Everyone writes…". */
export function stepSaid(g: Guide): string {
  const s = guideState(g, g.since);
  if (s.phase === "ready") return "";
  if (s.phase === "done") return `${g.name}: all steps done.`;
  const step = s.step as Step;
  return `Step ${s.index + 1} of ${g.steps.length}: ${step.name}, ${step.minutes === 1 ? "1 minute" : `${step.minutes} minutes`}.${step.say ? ` ${step.say}` : ""}`;
}

/** The room's entries a session from a template starts with: its cards in their lanes, then its guide. */
export function plantOps(cards: readonly PlantCard[], guide: Guide, by: Person, now: number, newId: () => string): { id: string; value: Item }[] {
  const out: { id: string; value: Item }[] = [];
  cards.forEach((c, i) => {
    const text = c.text.trim().slice(0, CARD_TEXT_MAX);
    if (text === "") return;
    const value: Card = { t: "card", text, lane: c.lane, by, at: now + i };
    out.push({ id: newId(), value });
  });
  out.push({ id: GUIDE_ID, value: guide });
  return out;
}
