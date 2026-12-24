import type { Pair } from "./decks";

export const SAMPLE_NAME = "Countries and capitals";
/** The small deck a person can try, and delete. */
export const SAMPLE: readonly Pair[] = [
  ["Portugal", "Lisbon"], ["Kenya", "Nairobi"], ["Japan", "Tokyo"], ["Canada", "Ottawa"], ["Peru", "Lima"],
  ["Egypt", "Cairo"], ["Norway", "Oslo"], ["Vietnam", "Hanoi"], ["Australia", "Canberra"], ["Türkiye", "Ankara"],
].map(([front = "", back = ""]) => ({ front, back }));
