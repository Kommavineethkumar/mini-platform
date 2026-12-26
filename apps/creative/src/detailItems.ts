// A card's details (cardDetails.ts): what they are in a session's room, and how they are read. Kept apart from cardDetails.ts so the
// model can check these items without importing the rest, as answerItems.ts is.
//
// None of it is on the card itself. The notes, the cover and each step of the checklist are entries of their own, so a person writing
// notes, one ticking a step and one moving the card never write over each other, and a Creative from before details skips the entries
// and reads the board as it always did.
import type { Person } from "./model";

export const COVERS = ["orange", "blue", "green", "pink", "amber", "teal", "violet", "red"] as const;
export type Cover = (typeof COVERS)[number];
export const isCover = (x: unknown): x is Cover => (COVERS as readonly unknown[]).includes(x);

/** `by`: who wrote it last, or ticked it. Null, or left out, on a card without a name and while names are off (namesOff.ts). */
interface Detail { t: "detail"; card: string; by?: Person | null; at: number }
export interface CardNotes extends Detail { part: "notes"; text: string }
/** `cover` null: taken off. */
export interface CardCover extends Detail { part: "cover"; cover: Cover | null }
/** One step of the checklist. `pos`: where it stands among the others, any number, so a step moved between two writes itself alone. */
export interface CardStep extends Detail { part: "step"; text: string; done: boolean; pos: number }
export type DetailItem = CardNotes | CardCover | CardStep;

export const DETAIL_PREFIX = "cd:";
export const notesId = (card: string): string => `${DETAIL_PREFIX}n:${card}`;
export const coverId = (card: string): string => `${DETAIL_PREFIX}c:${card}`;
export const stepId = (card: string, key: string): string => `${DETAIL_PREFIX}s:${key}:${card}`;
const STEP_ID = /^cd:s:([a-z0-9]{6,16}):/;
/** A key for a new step, short so a card's whole checklist still fits on the shelf of removed cards (history.ts). */
export const stepKey = (random: () => number = Math.random): string => Array.from({ length: 10 }, () => Math.floor(random() * 36).toString(36)).join("");

/** What a person can write; two people writing at once may together hold more, up to the second number, so neither loses words. */
export const DETAIL_LIMITS = { notes: 4000, notesHeld: 8000, step: 160, stepHeld: 400, steps: 40 } as const;

const KEYS: Record<DetailItem["part"], ReadonlySet<string>> = {
  notes: new Set(["t", "part", "card", "text", "by", "at"]),
  cover: new Set(["t", "part", "card", "cover", "by", "at"]),
  step: new Set(["t", "part", "card", "text", "done", "pos", "by", "at"]),
};
const BAD = "The card's details cannot be read.";
const isPerson = (x: unknown): boolean => {
  if (typeof x !== "object" || x === null) return false;
  const { id, name } = x as Partial<Person>;
  return typeof id === "string" && id.trim() !== "" && id.length <= 256 && typeof name === "string" && name.trim() !== "" && name.length <= 120;
};

/** Why a value cannot be stored as part of a card's details; null when it can. Strict: nothing else rides along. */
export function detailProblem(x: Record<string, unknown>): string | null {
  const keys = typeof x.part === "string" && Object.hasOwn(KEYS, x.part) ? KEYS[x.part as DetailItem["part"]] : null;
  if (!keys || Object.keys(x).some((k) => !keys.has(k))) return BAD;
  if (typeof x.card !== "string" || x.card.trim() === "" || x.card.length > 256) return "The details do not say which card they are for.";
  if (typeof x.at !== "number" || !Number.isSafeInteger(x.at) || x.at < 0) return BAD;
  if (x.by !== undefined && x.by !== null && !isPerson(x.by)) return BAD;
  if (x.part === "cover") return x.cover === null || isCover(x.cover) ? null : "Choose one of the cover colours.";
  if (typeof x.text !== "string") return BAD;
  if (x.part === "notes") return x.text.length <= DETAIL_LIMITS.notesHeld ? null : `Keep notes under ${DETAIL_LIMITS.notes} characters.`;
  if (x.text.trim() === "") return "Write something in the step.";
  if (x.text.length > DETAIL_LIMITS.stepHeld) return `Keep a step under ${DETAIL_LIMITS.step} characters.`;
  return typeof x.done === "boolean" && typeof x.pos === "number" && Number.isFinite(x.pos) ? null : BAD;
}

/** Whether an entry stands where its part belongs. Those places hold nothing else. */
export function detailPlaceProblem(id: string, x: { t?: unknown }): string | null {
  if ((x.t === "detail") !== id.startsWith(DETAIL_PREFIX)) return x.t === "detail" ? "A card's details have their own place in a session." : "This place holds a card's details.";
  if (x.t !== "detail") return null;
  const d = x as DetailItem;
  const at = d.part === "notes" ? notesId(d.card) : d.part === "cover" ? coverId(d.card) : stepId(d.card, STEP_ID.exec(id)?.[1] ?? "");
  return id === at ? null : "A card's details have their own place in a session.";
}
