// "Make a copy…" of a routine: what the sheet for the new one begins as. Nothing is kept until it is saved, under an id of its own.
import type { RoutineRow } from "./api";

const copyName = (label: string): string => `${label.slice(0, 73).trimEnd()} (copy)`;

/** The same choices under another name. A copy has none of the other one's runs, pauses or skipped days. */
export const copyOf = (like: RoutineRow): RoutineRow => ({
  ...like, label: copyName(like.label), enabled: true, history: [],
  host: undefined, nextSlot: undefined, skipUntil: undefined, failures: undefined, pausedReason: undefined, cover: undefined, held: undefined,
});
