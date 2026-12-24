// What this team buys again and again: the things people wrote on the shared shopping list themselves, kept when what is ticked is
// cleared, so that they can go back on it with a tick instead of being typed again. What a dish asked for is not kept: planning the
// dish asks for it. Pure; it lives in the shopping room (shared.ts) as b:<thing>, one for each thing.
import { type GroupId, foodKey, isGroup } from "./food";
import { between, isDay } from "./days";
import { capital, isLeft, type Line, lineAmount, linesOf, type Need, type Shopping, THING_MAX } from "./shopping";
import { readAmount } from "./ingredient";
import { counted } from "./sentences";

/** `day`: when it was last cleared from the list as bought. `times`: on how many days. */
export interface BoughtValue { name: string; group: GroupId; day: string; times: number; amount?: string }
export interface Bought extends BoughtValue { id: string }

/** How many things are kept. The one bought longest ago makes room. */
export const BOUGHT_MAX = 150;
export const AMOUNT_MAX = 60;
const TIMES_MAX = 9999;

/** The same thing has the same id on everyone's device, so two people who clear the list keep it once. */
export function boughtKey(name: string): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (const ch of foodKey(name)) { const c = ch.codePointAt(0) ?? 0; a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b + c, 0x85ebca6b) ^ (b >>> 13); }
  return `b:${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}
export const isBoughtKey = (id: string): boolean => /^b:[a-z0-9]{1,20}$/.test(id);

export function isBought(v: unknown): v is BoughtValue {
  const b = v as BoughtValue | null;
  return typeof b === "object" && b !== null && typeof b.name === "string" && !!b.name.trim() && b.name.length <= THING_MAX && isGroup(b.group) && isDay(b.day)
    && Number.isInteger(b.times) && b.times > 0 && b.times <= TIMES_MAX && (b.amount === undefined || (typeof b.amount === "string" && !!b.amount && b.amount.length <= AMOUNT_MAX));
}

/** What to keep of the lines that leave the list: only what was bought, and only what people wrote there themselves. */
export function keepOf(gone: readonly Line[], kept: readonly Bought[], today: string): { set: Bought[]; drop: string[] } {
  const set = new Map<string, Bought>(), had = new Map(kept.map((b) => [b.id, b]));
  for (const l of gone) {
    const own = l.parts.filter((p) => !p.dish && !p.src);
    if (isLeft(l) || !own.length || !l.name.trim()) continue;
    const id = boughtKey(l.name), amount = lineAmount({ parts: own }), was = set.get(id) ?? had.get(id);
    set.set(id, { id, name: l.name.slice(0, THING_MAX), group: l.group, day: today, times: Math.min(TIMES_MAX, (was?.times ?? 0) + (was?.day === today ? 0 : 1)), ...(amount && amount.length <= AMOUNT_MAX ? { amount } : {}) });
  }
  const stay = kept.filter((b) => !set.has(b.id)).sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : b.times - a.times));
  return { set: [...set.values()], drop: stay.slice(Math.max(0, BOUGHT_MAX - set.size)).map((b) => b.id) };
}

/** What can go back on the list: what is bought most often first, without what is still to buy. */
export function toOffer(kept: readonly Bought[], s: Shopping): Bought[] {
  const there = new Set(linesOf(s).filter(isLeft).map((l) => foodKey(l.name)));
  return kept.filter((b) => !there.has(foodKey(b.name))).sort((a, b) => b.times - a.times || (a.day < b.day ? 1 : a.day > b.day ? -1 : a.name.localeCompare(b.name)));
}

export function needAgain({ name, group, amount }: Bought): Need {
  const read = amount ? readAmount(amount) : null;
  return { name: capital(name), key: foodKey(name), group, text: [amount, name.toLowerCase()].filter(Boolean).join(" "), ...(read ?? (amount ? { free: amount } : {})) };
}

/** "2 l, last bought 3 days ago" */
export function boughtText({ amount, day }: Bought, today: string): string {
  const ago = between(day, today), when = ago <= 0 ? "last bought today" : ago === 1 ? "last bought yesterday" : ago < 14 ? `last bought ${ago} days ago` : `last bought ${counted(Math.floor(ago / 7), "week")} ago`;
  return amount ? `${amount}, ${when}` : capital(when);
}
