// What to call a card outside its page: in a change, a message, a row of Mini's launcher. Pure.
import type { Contact } from "../types";

/** One line without control characters, at most `max` long. */
export const oneLine = (s: string, max: number): string => s.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max).trim();

/** Something a person can see: a letter, a digit, a sign or an emoji. */
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;

/** The card's name, or the first other thing known about it. */
export function nameOf(p: Pick<Contact, "name"> & Partial<Contact>): string {
  for (const s of [p.name, p.nickname, p.company, p.emails?.[0]?.value, p.phones?.[0]?.value]) {
    const line = oneLine(s ?? "", 120);
    if (VISIBLE.test(line)) return line;
  }
  return "Someone without a name";
}
