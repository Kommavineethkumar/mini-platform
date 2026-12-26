// Size the work: a session agrees how big its cards are. Whoever runs it picks the cards; for each one everybody chooses a size on
// their own, sees who has chosen but not what, and all the choices turn over at once. When they differ, the smallest and the largest
// are named, because those two know something the others do not; the group can choose again; and the size that is kept stays on the card.
//
// Planning poker is the old name of this. Creative says "size" and "choose". Everything here is pure; useSizes.tsx writes it and
// SizeStage.tsx draws it.
import type { Entry, Item, Person } from "./model";
import { isSize, SCALES, sizeId, SIZES, SIZING_ID, UNSURE, type CardSize, type Scale, type SizeItem, type SizePick, type Sizing } from "./sizeItems";

export * from "./sizeItems";

export const SCALE_NAME: Record<Scale, string> = { points: "Points", shirts: "Shirt sizes", days: "Days" };
export const SCALE_HINT: Record<Scale, string> = { points: "How big it feels beside the others", shirts: "Quick and rough", days: "Working days for one person" };

/** A size as its card says it: "½", "13", "XL". */
export const sizeShort = (size: string): string => (size === "0.5" ? "½" : size);
const one = (size: string): boolean => size === "1" || size === "0.5";
/** A size in words: "5 points", "½ day", "Size M". */
export const sizeText = (scale: Scale, size: string): string =>
  scale === "shirts" ? `Size ${size}` : `${sizeShort(size)} ${scale === "points" ? (size === "1" ? "point" : "points") : one(size) ? "day" : "days"}`;
/** The same inside a sentence: "5 points", "size M". */
export const sizeSaid = (scale: Scale, size: string): string => (scale === "shirts" ? `size ${size}` : sizeText(scale, size));
export const pickText = (scale: Scale, pick: string): string => (pick === UNSURE ? "Not sure" : sizeText(scale, pick));

// ------------------------------------------------------------------ the sizes cards have

export type Sizes = ReadonlyMap<string, CardSize>;
export const NO_SIZES: Sizes = new Map();
const same = (a: CardSize | undefined, b: CardSize): boolean => a?.size === b.size && a.scale === b.scale && a.people === b.people && a.at === b.at;

/** Each card's size. The same map as `last` while nothing in it changed, so a vote or a new card redraws no size. */
export function sizesOf(entries: Iterable<Entry<Item>>, last: Sizes = NO_SIZES): Sizes {
  const out = new Map<string, CardSize>(), cards = new Set<string>();
  for (const e of entries) {
    if (e.value.t === "card") cards.add(e.id);
    else if (e.value.t === "size" && e.id === sizeId(e.value.card)) out.set(e.value.card, e.value);
  }
  for (const id of [...out.keys()]) if (!cards.has(id)) out.delete(id);
  return out.size === last.size && [...out].every(([id, s]) => same(last.get(id), s)) ? last : out;
}

const round = (n: number): string => (n % 1 === 0 ? String(n) : `${n >= 1 ? Math.floor(n) : ""}½`);
/** Several sizes added up: "21 points", "4½ days", "2 S, 1 L". Sizes of more than one kind each have their own sum. */
export function totalText(sizes: readonly Pick<CardSize, "scale" | "size">[]): string {
  return SCALES.flatMap((scale) => {
    const of = sizes.filter((s) => s.scale === scale);
    if (of.length === 0) return [];
    if (scale === "shirts") return [SIZES.shirts.flatMap((size) => { const n = of.filter((s) => s.size === size).length; return n ? [`${n} ${size}`] : []; }).join(", ")];
    const sum = of.reduce((n, s) => n + Number(s.size), 0);
    return [`${round(sum)} ${scale === "points" ? (sum === 1 ? "point" : "points") : sum > 0 && sum <= 1 ? "day" : "days"}`];
  }).join(" · ");
}
export interface Total { text: string; /** Cards without a size. */ without: number }
/** What some cards come to together; null when none of them has a size. */
export function totalOf(cards: readonly { id: string }[], sizes: Sizes): Total | null {
  const have = cards.flatMap((c) => sizes.get(c.id) ?? []);
  return have.length === 0 ? null : { text: totalText(have), without: cards.length - have.length };
}
export const withoutText = (n: number): string => (n === 1 ? "1 card has no size yet" : `${n} cards have no size yet`);

/** A card's size as a line under it in the recap, the summary and what is copied. */
const LINE = "Size: ";
export const sizeLine = (s: CardSize | undefined): string => (s ? `${LINE}${s.scale === "shirts" ? s.size : sizeText(s.scale, s.size)}` : "");
/** Takes the size out of a card's lines again, for a screen that shows it apart. */
export function splitSize(lines: readonly string[]): { size: string | null; rest: readonly string[] } {
  const first = lines[0] ?? "", said = first.startsWith(LINE) ? first.slice(LINE.length) : "";
  const is = SCALES.some((scale) => SIZES[scale].some((s) => said === (scale === "shirts" ? s : sizeText(scale, s))));
  return is ? { size: said, rest: lines.slice(1) } : { size: null, rest: lines };
}
/** The scale the sizes here were last chosen in. */
export function usualScale(sizes: Sizes): Scale {
  let last: CardSize | null = null;
  for (const s of sizes.values()) if (!last || s.at > last.at) last = s;
  return last?.scale ?? "points";
}

// ------------------------------------------------------------------ the round

export const sizingOf = (entries: Iterable<Entry<Item>>): Sizing | null => {
  for (const e of entries) if (e.id === SIZING_ID && e.value.t === "sizing") return e.value;
  return null;
};
export interface Choice { by: Person; pick: string }
/** What people chose for the card that is on now, in the order they chose. */
export function choicesOf(entries: Iterable<Entry<Item>>, s: Sizing): Choice[] {
  const out: SizePick[] = [];
  for (const e of entries) if (e.value.t === "sizepick" && e.value.turn === s.turn && (e.value.pick === UNSURE || isSize(s.scale, e.value.pick))) out.push(e.value);
  return out.sort((a, b) => a.at - b.at || (a.by.id < b.by.id ? -1 : 1)).map((p) => ({ by: p.by, pick: p.pick }));
}

/** The people at the table: everybody here, and whoever chose and has left since. `pick`: what they chose, once it may be read. */
export interface Seat { person: Person; chose: boolean; pick: string | null; me: boolean }
export interface Table {
  s: Sizing;
  seats: Seat[];
  mine: string | null;
  chosen: number; waiting: number;
  /** Whether the choices are open: shown to everyone, or this person is alone with their own. */
  open: boolean; alone: boolean;
  spread: Spread | null;
}
export function tableOf(entries: Iterable<Entry<Item>>, s: Sizing, here: readonly Person[], me: string): Table {
  const choices = choicesOf(entries, s), by = new Map(choices.map((c) => [c.by.id, c])), mine = by.get(me)?.pick ?? null;
  const people = [...here, ...choices.filter((c) => !here.some((p) => p.id === c.by.id)).map((c) => c.by)];
  const alone = people.length === 0 || (people.length === 1 && people[0]?.id === me), open = s.shown || (alone && mine !== null);
  const seats = people.map((person): Seat => { const c = by.get(person.id); return { person, chose: !!c, pick: c && (open || person.id === me) ? c.pick : null, me: person.id === me }; });
  if (open) seats.sort((a, b) => rank(s.scale, a.pick) - rank(s.scale, b.pick));
  return { s, seats, mine, chosen: choices.length, waiting: people.length - choices.length, open, alone, spread: open ? spreadOf(s.scale, choices) : null };
}
/** Smallest first; not sure after the sizes, and nothing chosen last. */
const rank = (scale: Scale, pick: string | null): number => (pick === null ? 99 : pick === UNSURE ? 98 : SIZES[scale].indexOf(pick));

export interface Spread {
  /** How many chose each size. */
  counts: ReadonlyMap<string, number>;
  low: { size: string; who: Person[] } | null; high: { size: string; who: Person[] } | null;
  unsure: Person[];
  /** agree: all the same. near: next to each other. far: worth talking about. none: nobody chose a size. */
  how: "agree" | "near" | "far" | "none";
  /** The size to offer first: what most chose, the larger of two that are level. */
  likely: string | null;
}
export function spreadOf(scale: Scale, choices: readonly Choice[]): Spread {
  const sized = choices.filter((c) => c.pick !== UNSURE), counts = new Map<string, number>();
  for (const c of choices) counts.set(c.pick, (counts.get(c.pick) ?? 0) + 1);
  const at = sized.map((c) => SIZES[scale].indexOf(c.pick)), lo = Math.min(...at), hi = Math.max(...at);
  const end = (i: number) => { const size = SIZES[scale][i]; return size === undefined ? null : { size, who: sized.filter((c) => c.pick === size).map((c) => c.by) }; };
  let likely: string | null = null, most = 0;
  for (const size of SIZES[scale]) { const n = counts.get(size) ?? 0; if (n > 0 && n >= most) { likely = size; most = n; } }
  return {
    counts, low: sized.length ? end(lo) : null, high: sized.length ? end(hi) : null, unsure: choices.filter((c) => c.pick === UNSURE).map((c) => c.by),
    how: sized.length === 0 ? "none" : lo === hi ? "agree" : hi - lo === 1 ? "near" : "far", likely,
  };
}

const named = (who: readonly Person[], me: string): string => {
  const names = who.map((p) => (p.id === me ? "You" : p.name)).sort((a, b) => Number(b === "You") - Number(a === "You"));
  return names.length <= 2 ? names.join(" and ") : `${names[0]} and ${names.length - 1} others`;
};
/** What the choices say, in a line for the group: who might explain, or that everyone agrees. `names`: whether people may be named. */
export function spreadText(scale: Scale, x: Spread, me: string, names: boolean): string {
  const total = [...x.counts.values()].reduce((a, b) => a + b, 0);
  const unsure = x.unsure.length === 0 ? "" : names ? ` ${named(x.unsure, me)} ${x.unsure.length > 1 || x.unsure[0]?.id === me ? "are" : "is"} not sure.` : ` ${x.unsure.length} not sure.`;
  if (x.how === "none" || !x.low || !x.high) return x.unsure.length > 0 ? "Nobody is sure about this one. Talk about what is missing, or skip it." : "Nobody chose a size.";
  if (x.how === "agree") return total === 1 ? "" : `${x.unsure.length > 0 ? "The others agree" : total === 2 ? "Both agree" : `All ${total} agree`}: ${sizeSaid(scale, x.low.size)}.${unsure}`;
  const low = sizeShort(x.low.size), high = sizeShort(x.high.size);
  if (!names) return `${x.how === "near" ? "Close" : "Far apart"}: from ${low} to ${high}.${x.how === "far" ? " Ask what makes it small, and what makes it large." : ""}${unsure}`;
  const said = `${named(x.low.who, me)} chose ${low}, ${named(x.high.who, me)} chose ${high}.`;
  return `${said}${x.how === "near" ? " That is close." : " Hear from both before you agree."}${unsure}`;
}

/** The card after (or before) the one that is on, among the ones still on the board; "" when there is none. */
export function stepFrom(s: Pick<Sizing, "cards" | "on">, by: 1 | -1, there: (card: string) => boolean): string {
  for (let i = s.cards.indexOf(s.on) + by; i >= 0 && i < s.cards.length; i += by) { const id = s.cards[i]; if (id !== undefined && there(id)) return id; }
  return "";
}
export const newSizing = (scale: Scale, cards: readonly string[], by: Person, at: number): Sizing => ({ t: "sizing", scale, cards: [...cards], on: cards[0] ?? "", turn: at, shown: false, by, at });
/** Choosing starts, for `on`: a later turn than the one before it even when two are started in the same moment. */
export const turned = (s: Sizing, on: string, at: number): Sizing => ({ ...s, on, turn: Math.max(at, s.turn + 1), shown: false });

type Set = { op: "set"; id: string; value: SizeItem };
/** The size of a card that is copied to another session. */
export const copiedSize = (s: CardSize | undefined, card: string, at: number): Set[] => (s ? [{ op: "set", id: sizeId(card), value: { ...s, card, at } }] : []);
