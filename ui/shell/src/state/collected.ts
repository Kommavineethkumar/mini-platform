// Adding a passage to the note the person collects in (apps/notes/src/capture/collect.ts, CONTRACT § 3.8 `collect.text`): the words for
// the row that does it and for the notice after it. Pure.
export const COLLECT = "collect.text";

const TITLE_MAX = 60;
const oneLine = (v: unknown): string => {
  const t = typeof v === "string" ? v.replace(/[\s\p{Cc}]+/gu, " ").trim() : "", chars = [...t];
  return chars.length > TITLE_MAX ? `${chars.slice(0, TITLE_MAX - 1).join("").trimEnd()}…` : t;
};

/** The row's name: which note it goes to. */
export const collectLabel = (title: string): string => `Add to “${oneLine(title) || "Untitled"}”`;

/** The notice, from what Notes answered: which note, and whether it held the passage already. Null when it did not say. */
export function collectedWords(output: unknown): string | null {
  const o = output as { title?: unknown; added?: unknown } | null | undefined;
  if (typeof o !== "object" || !o || typeof o.added !== "boolean") return null;
  const title = oneLine(o.title) || "Untitled";
  return o.added ? `Added to “${title}”.` : `Already in “${title}”.`;
}
