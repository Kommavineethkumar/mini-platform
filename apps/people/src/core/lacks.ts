// What a card can be without, for a person who wants to go through their cards. Only what is missing is said, never what it
// could be. Pure.
import type { Contact } from "../types";
import { phoneCountry, phoneKey } from "./keys";
import { companyKey, nameParts } from "./order";

export type Lack = "reach" | "birthday" | "last" | "code";
export const LACKS: Lack[] = ["reach", "birthday", "last", "code"];

/** What the list is narrowed to, beside a tag and a search: cards without something, or everyone from one company. */
export type Only = { kind: "lacks"; what: Lack } | { kind: "company"; key: string };

/** Scripts that write a whole name without a space, so one word says nothing about a last name. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}]/u;

/** One word is there and no more. Not for an address used as a name, nor for a card that is a business. */
function firstOnly(c: Contact): boolean {
  if (nameParts(c.name).length !== 1 || UNSPACED.test(c.name) || /[@,]|\p{L}\.\p{L}/u.test(c.name)) return false;
  return !c.company || companyKey(c.company) !== companyKey(c.name);
}

/** The phone numbers that do not say their country. A short one (112, a desk) and one spelled in letters never have to. */
export const codeless = (c: Contact): number => c.phones.filter((d) => {
  const number = phoneKey(d.value).replace(/x\d+$/, "");
  return !phoneCountry(d.value) && /^\d{7,}$/.test(number);
}).length;

export function lacks(c: Contact, what: Lack): boolean {
  if (what === "reach") return !c.phones.some((d) => d.value.trim()) && !c.emails.some((d) => d.value.trim());
  if (what === "birthday") return !c.birthday;
  return what === "last" ? firstOnly(c) : codeless(c) > 0;
}

export const fits = (c: Contact, only: Only): boolean => (only.kind === "lacks" ? lacks(c, only.what) : companyKey(c.company) === only.key);

/** What is missing, and how often: cards, and for "code" the numbers themselves. Only what is missing somewhere. */
export function lacksOf(people: readonly Contact[]): { what: Lack; count: number }[] {
  return LACKS.map((what) => ({ what, count: people.reduce((n, c) => n + (what === "code" ? codeless(c) : Number(lacks(c, what))), 0) })).filter((l) => l.count > 0);
}
