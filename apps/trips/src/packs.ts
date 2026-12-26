// The packing lists that come with Trips, made from the answers to a few questions, and how a list is put on a trip. Pure.
import type { PackItem } from "./core";

export const GROUPS = ["Clothes", "Bathroom", "Papers and money", "Electronics", "Medicines", "Other"] as const;
export const NIGHTS_MAX = 365;
export type Weather = "warm" | "mixed" | "cold";
export const EXTRAS = [{ id: "beach", title: "Beach" }, { id: "hiking", title: "Hiking" }, { id: "work", title: "Work" }, { id: "baby", title: "With a baby" }] as const;
export type Extra = (typeof EXTRAS)[number]["id"];
export interface Answers { nights: number; weather: Weather; plane: boolean; extras: readonly Extra[] }
export interface Packable { name: string; group: string; amount: number }

/** When an item belongs on the list. Left out: always. */
interface When { weather?: readonly Weather[]; plane?: boolean; extra?: Extra; /** Not on a day out. */ overnight?: true }
/** One for every `per` nights and `plus` more, but never over `cap`: on a longer trip people wash. */
interface Many { per: number; plus: number; cap: number }
type Idea = readonly [group: string, name: string, when?: When, many?: Many | number];

const NOT_WARM = ["mixed", "cold"] as const, NOT_COLD = ["warm", "mixed"] as const;
const IDEAS: readonly Idea[] = [
  ["Clothes", "Underwear", { overnight: true }, { per: 1, plus: 1, cap: 8 }],
  ["Clothes", "Socks", { overnight: true }, { per: 1, plus: 1, cap: 8 }],
  ["Clothes", "T-shirts", { weather: ["warm"], overnight: true }, { per: 1, plus: 1, cap: 7 }],
  ["Clothes", "T-shirts", { weather: ["mixed"], overnight: true }, { per: 2, plus: 1, cap: 5 }],
  ["Clothes", "Warm tops", { weather: ["cold"], overnight: true }, { per: 2, plus: 1, cap: 5 }],
  ["Clothes", "Trousers", { weather: ["warm"], overnight: true }, { per: 7, plus: 0, cap: 2 }],
  ["Clothes", "Trousers", { weather: NOT_WARM, overnight: true }, { per: 3, plus: 0, cap: 3 }],
  ["Clothes", "Shorts or skirts", { weather: NOT_COLD, overnight: true }, { per: 4, plus: 0, cap: 3 }],
  ["Clothes", "Sweater", { weather: NOT_COLD }],
  ["Clothes", "Sweaters", { weather: ["cold"] }, { per: 4, plus: 0, cap: 2 }],
  ["Clothes", "Thermal underwear", { weather: ["cold"], overnight: true }],
  ["Clothes", "Pyjamas", { overnight: true }],
  ["Clothes", "Warm coat", { weather: ["cold"] }],
  ["Clothes", "Hat, gloves and scarf", { weather: ["cold"] }],
  ["Clothes", "Rain jacket", { weather: NOT_COLD }],
  ["Clothes", "Sun hat", { weather: ["warm"] }],
  ["Clothes", "Comfortable shoes"],
  ["Clothes", "Swimwear", { extra: "beach" }],
  ["Clothes", "Sandals", { extra: "beach" }],
  ["Clothes", "Hiking boots", { extra: "hiking" }],
  ["Clothes", "Hiking socks", { extra: "hiking" }, 2],
  ["Clothes", "Work clothes", { extra: "work" }, { per: 1, plus: 0, cap: 5 }],
  ["Bathroom", "Toothbrush and toothpaste", { overnight: true }],
  ["Bathroom", "Deodorant", { overnight: true }],
  ["Bathroom", "Soap and shampoo", { overnight: true }],
  ["Bathroom", "Hairbrush", { overnight: true }],
  ["Bathroom", "Razor", { overnight: true }],
  ["Bathroom", "Sun cream", { weather: NOT_COLD }],
  ["Bathroom", "Lip balm", { weather: ["cold"] }],
  ["Bathroom", "Clear bag for liquids", { plane: true }],
  ["Papers and money", "Passport or ID card"],
  ["Papers and money", "Tickets and bookings"],
  ["Papers and money", "Bank card and some cash"],
  ["Papers and money", "Health insurance card"],
  ["Papers and money", "House keys"],
  ["Papers and money", "Boarding pass", { plane: true }],
  ["Electronics", "Phone and charger"],
  ["Electronics", "Earphones"],
  ["Electronics", "Power bank"],
  ["Electronics", "Plug adapter", { plane: true }],
  ["Electronics", "Laptop and charger", { extra: "work" }],
  ["Medicines", "Own medicines"],
  ["Medicines", "Painkillers"],
  ["Medicines", "Plasters"],
  ["Medicines", "Blister plasters", { extra: "hiking" }],
  ["Medicines", "Insect repellent", { weather: ["warm"] }],
  ["Other", "Water bottle"],
  ["Other", "Snacks for the way"],
  ["Other", "Something to read"],
  ["Other", "Sunglasses", { weather: NOT_COLD }],
  ["Other", "Bag for dirty clothes", { overnight: true }],
  ["Other", "Earplugs and eye mask", { plane: true }],
  ["Other", "Beach towel", { extra: "beach" }],
  ["Other", "Daypack", { extra: "hiking" }],
  ["Other", "Map of the paths", { extra: "hiking" }],
  ["Other", "Notebook and pen", { extra: "work" }],
  ["Baby", "Nappies", { extra: "baby" }, { per: 1 / 6, plus: 6, cap: 48 }],
  ["Baby", "Wipes", { extra: "baby" }],
  ["Baby", "Baby clothes", { extra: "baby" }, { per: 1 / 2, plus: 2, cap: 14 }],
  ["Baby", "Bottles and food", { extra: "baby" }],
  ["Baby", "Bibs", { extra: "baby" }, 3],
  ["Baby", "Changing mat", { extra: "baby" }],
  ["Baby", "Favourite toy", { extra: "baby" }],
  ["Baby", "Sling or pushchair", { extra: "baby" }],
];

const amountFor = (many: Many | number | undefined, nights: number): number =>
  (many === undefined ? 1 : typeof many === "number" ? many : Math.max(1, Math.min(many.cap, Math.ceil(nights / many.per - 1e-9) + many.plus)));

export function suggest(a: Answers): Packable[] {
  const fits = (w: When = {}): boolean => (!w.weather || w.weather.includes(a.weather)) && (!w.plane || a.plane) && (!w.extra || a.extras.includes(w.extra)) && (!w.overnight || a.nights > 0);
  return IDEAS.filter(([, , when]) => fits(when)).map(([group, name, , many]) => ({ group, name, amount: amountFor(many, a.nights) }));
}

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
/** The group an item is usually in: where the lists above have it, else "Other". */
export const usualGroup = (name: string): string => IDEAS.find(([, n]) => same(n, name) || n.toLowerCase().split(/ and | or /).some((w) => same(w, name)))?.[0] ?? "Other";

/** What of `wanted` is not on the list yet. */
export function missing(have: readonly { name: string }[], wanted: readonly Packable[]): { add: Packable[]; there: string[] } {
  const add: Packable[] = [], there: string[] = [];
  for (const w of wanted) if ([...have, ...add].some((h) => same(h.name, w.name))) there.push(w.name); else add.push(w);
  return { add, there };
}

export interface PackGroup { name: string; items: PackItem[] }
/** The list in its groups: Mini's own groups in their order, then the person's in the order they came. */
/** One typed line that names several things: "socks, sun hat, 2 shirts". A number with a comma in it stays whole. */
export function thingsIn(typed: string): string[] { return typed.split(/[,;](?!\d)/).map((t) => t.trim()).filter(Boolean); }
/** The packing list as plain text, to send to someone: what is packed already has a tick. */
export const packText = (groups: readonly PackGroup[]): string =>
  groups.map((g) => [g.name, ...g.items.map((i) => `${i.packed ? "[x]" : "[ ]"} ${i.name}${i.amount > 1 ? ` × ${i.amount}` : ""}`)].join("\n")).join("\n\n");

export function groupsOf(items: readonly PackItem[]): PackGroup[] {
  const by = new Map<string, PackGroup>();
  for (const i of items) {
    const key = i.group.toLowerCase(), g = by.get(key);
    if (g) g.items.push(i); else by.set(key, { name: i.group, items: [i] });
  }
  const rank = (g: PackGroup) => { const at = GROUPS.findIndex((x) => same(x, g.name)); return at < 0 ? GROUPS.length : same(g.name, "Other") ? GROUPS.length + 1 : at; };
  return [...by.values()].sort((a, b) => rank(a) - rank(b));
}
export interface Progress { packed: number; total: number }
export const progressOf = (items: readonly PackItem[]): Progress => ({ packed: items.filter((i) => i.packed).length, total: items.length });
/** "12 of 30 packed" */
export const progressText = ({ packed, total }: Progress): string => (total && packed === total ? `All ${total} packed` : `${packed} of ${total} packed`);
