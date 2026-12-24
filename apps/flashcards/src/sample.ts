import type { Pair } from "./decks";

/** It says what it is wherever a deck is named: the list, a widget, an export. */
export const SAMPLE_NAME = "Countries and capitals (example)";
/** The small deck a person can try, and delete. */
export const SAMPLE: readonly Pair[] = [
  ["Portugal", "Lisbon"], ["Kenya", "Nairobi"], ["Japan", "Tokyo"], ["Canada", "Ottawa"], ["Peru", "Lima"],
  ["Egypt", "Cairo"], ["Norway", "Oslo"], ["Vietnam", "Hanoi"], ["Australia", "Canberra"], ["Türkiye", "Ankara"],
].map(([front = "", back = ""]) => ({ front, back }));
/** The one the first screen shows. */
export const TRY: Pair = SAMPLE.find((p) => p.front === "Japan") ?? { front: "", back: "" };
