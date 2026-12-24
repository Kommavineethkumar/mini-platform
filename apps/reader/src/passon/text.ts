// Words of a PDF, or of another app's answer, as one line of plain text (Labs: `labsPassOn`): data, never markup.

/** Control characters, and the ones that turn or hide what follows them. */
const HIDDEN = /[\p{Cc}\u2028\u2029]+/gu, UNSEEN = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
export const tidy = (s: string): string => s.replace(UNSEEN, "").replace(HIDDEN, " ").replace(/\s+/g, " ").trim();
export const oneClean = (v: unknown): string => (typeof v === "string" ? tidy(v) : "");

/** No longer than `max`, cut between two words, with an ellipsis where something was left out. */
export function clipWords(s: string, max: number): string {
  if (s.length <= max) return s;
  const room = s.slice(0, max - 1), at = room.lastIndexOf(" ");
  return `${(at > max * 0.6 ? room.slice(0, at) : room).replace(/[\ud800-\udbff]$/, "").replace(/[\s,;:.]+$/, "")}…`;
}
