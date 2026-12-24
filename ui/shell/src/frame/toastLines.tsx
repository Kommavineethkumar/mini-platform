// A notice of several lines (the daily summary of routines): the first line is what it says, the rest are listed under it, whole,
// instead of running on in one sentence that is cut after two lines. A notice of one line is drawn as it always was.
import type { ComponentChildren } from "preact";

/** More lines than this are a page, not a notice. */
const LINES_MAX = 10;

export function toastLines(text: string): { text: string; detail?: ComponentChildren } {
  const [first = "", ...rest] = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (!rest.length) return { text };
  return { text: first, detail: rest.slice(0, LINES_MAX).map((l, i) => <div key={i}>{l}</div>) };
}
