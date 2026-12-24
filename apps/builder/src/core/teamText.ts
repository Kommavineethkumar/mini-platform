// What is read from a team's room was written by someone else: their words, cleaned for a screen, and whose entry it says it is.

export const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
/** At most `most` characters, never half of one. */
const cut = (text: string, most: number): string => (text.length <= most ? text : text.slice(0, /[\uD800-\uDBFF]/.test(text.charAt(most - 1)) ? most - 1 : most).trimEnd());
/** Someone's words on one line, with nothing in them that a screen cannot show. */
export const line = (v: unknown, most: number): string => (typeof v === "string" ? cut(v.replace(/[\p{Cc}\u2028\u2029\s]+/gu, " ").trim(), most) : "");
/** Someone's words, with their own line breaks. */
export const words = (v: unknown, most: number): string =>
  typeof v === "string" ? cut(v.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n]+/gu, " ").replace(/\n{3,}/g, "\n\n").trim(), most) : "";

/** Whose entry an id says it is: every id ends with the account that wrote it. */
export const ownerOf = (id: string): string => id.slice(id.lastIndexOf("~") + 1);
/** A new id's own part. */
export const newId = (): string => [...globalThis.crypto.getRandomValues(new Uint8Array(9))].map((b) => b.toString(36).padStart(2, "0")).join("");
