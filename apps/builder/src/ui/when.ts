import { ago } from "@mini/kit";

/** The kit's `ago` in the middle of a sentence: "just now", "5 min ago", "yesterday"; a date keeps its capital ("Dec 3"). */
export function agoInside(at: number, now = Date.now()): string {
  return ago(at, now).replace(/^(Just|Yesterday)/, (w) => w.toLowerCase());
}
