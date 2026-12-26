// Sizing the work (sizes.ts): what a round of sizing, a person's choice and a card's agreed size are in a session's room. Kept apart
// from sizes.ts so the model can check these items without importing the rest, as detailItems.ts is.
//
// Each lives under an id of its own: the round at one fixed place, one choice for each person, one size for each card. A Creative from
// before sizing skips them all and reads the board as it always did.
//
// A choice is in the room as soon as it is made, like a hidden vote or a face-down card, and no screen shows it until the sizes are
// shown: that is a courtesy between people who work together, not a lock.
import type { Person } from "./model";

export const SCALES = ["points", "shirts", "days"] as const;
export type Scale = (typeof SCALES)[number];
/** What can be chosen, smallest first. A size is kept as these words, so a session reads the same whatever is added later. */
export const SIZES: Record<Scale, readonly string[]> = {
  points: ["0", "1", "2", "3", "5", "8", "13", "21"],
  shirts: ["XS", "S", "M", "L", "XL"],
  days: ["0.5", "1", "2", "3", "5", "10"],
};
/** A choice that is not a size: "I'm not sure". */
export const UNSURE = "?";
export const isScale = (x: unknown): x is Scale => (SCALES as readonly unknown[]).includes(x);
export const isSize = (scale: Scale, x: unknown): x is string => typeof x === "string" && SIZES[scale].includes(x);

/** The round of sizing. `on`: the card everyone is sizing now, "" once all are done. `turn` changes each time choosing starts, so a choice from before no longer counts. */
export interface Sizing { t: "sizing"; scale: Scale; cards: string[]; on: string; turn: number; shown: boolean; by: Person; at: number }
/** One person's choice for `turn`. */
export interface SizePick { t: "sizepick"; turn: number; pick: string; by: Person; at: number }
/** The size a card has. `people`: how many chose before it was agreed. */
export interface CardSize { t: "size"; card: string; scale: Scale; size: string; people: number; by: Person; at: number }
export type SizeItem = Sizing | SizePick | CardSize;

export const SIZING_ID = "sizing";
export const PICK_PREFIX = "sp:";
export const SIZE_PREFIX = "size:";
export const pickId = (person: string): string => PICK_PREFIX + person;
export const sizeId = (card: string): string => SIZE_PREFIX + card;
/** The most cards one round takes. */
export const SIZING_MAX = 100;

const KEYS: Record<SizeItem["t"], ReadonlySet<string>> = {
  sizing: new Set(["t", "scale", "cards", "on", "turn", "shown", "by", "at"]),
  sizepick: new Set(["t", "turn", "pick", "by", "at"]),
  size: new Set(["t", "card", "scale", "size", "people", "by", "at"]),
};
export const isSizeKind = (t: unknown): t is SizeItem["t"] => t === "sizing" || t === "sizepick" || t === "size";
const isId = (x: unknown): x is string => typeof x === "string" && x.trim() !== "" && x.length <= 256;
const whole = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;

/** Why a value cannot be stored as part of sizing; null when it can. Who and when are checked with every other item. */
export function sizeProblem(x: Record<string, unknown>): string | null {
  if (!isSizeKind(x.t) || Object.keys(x).some((k) => !KEYS[x.t as SizeItem["t"]].has(k))) return "The size cannot be read.";
  if (x.t === "sizepick") return whole(x.turn) && (x.pick === UNSURE || SCALES.some((s) => isSize(s, x.pick))) ? null : "Choose one of the sizes.";
  if (!isScale(x.scale)) return "The size does not say what it is measured in.";
  if (x.t === "size") {
    if (!isId(x.card)) return "The size does not say which card it is for.";
    return isSize(x.scale, x.size) && whole(x.people) ? null : "Choose one of the sizes.";
  }
  if (!Array.isArray(x.cards) || x.cards.length === 0 || x.cards.length > SIZING_MAX || !x.cards.every(isId) || new Set(x.cards as string[]).size !== x.cards.length) return `Choose between 1 and ${SIZING_MAX} cards to size.`;
  return (x.on === "" || (x.cards as unknown[]).includes(x.on)) && whole(x.turn) && typeof x.shown === "boolean" ? null : "The round of sizing cannot be read.";
}

/** Whether an entry stands where it belongs. Those places hold nothing else. */
export function sizePlaceProblem(id: string, v: { t?: unknown; card?: unknown; by?: unknown }): string | null {
  const want = id === SIZING_ID ? "sizing" : id.startsWith(PICK_PREFIX) ? "sizepick" : id.startsWith(SIZE_PREFIX) ? "size" : null;
  if (!isSizeKind(v.t)) return want ? "This place holds a size." : null;
  const at = v.t === "sizing" ? SIZING_ID : v.t === "size" ? sizeId(String(v.card)) : pickId(String((v.by as Person | undefined)?.id));
  return want === v.t && id === at ? null : "A size has its own place in a session.";
}
