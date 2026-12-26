// A dashboard for each part of the day (Labs, `labsDayparts`). Pure: the parts by the local clock, what is stored, which tiles
// wait for another part, and the words. dayPartsState.ts keeps the record; ui/DayPartsLine.tsx draws the line and the choice.
import type { Instance, WidgetRef } from "./types";

export const PARTS_KEY = "dayparts.v1";
export const PARTS = ["morning", "day", "evening"] as const;
export type Part = (typeof PARTS)[number];
/** By instance id. A tile with no entry shows all day. */
export type PartRecord = Readonly<Record<string, Part>>;

export const PART_WORD: Record<Part, string> = { morning: "Morning", day: "Daytime", evening: "Evening" };
/** Inside a sentence: "2 more for the evening". */
export const PART_IN: Record<Part, string> = { morning: "the morning", day: "the middle of the day", evening: "the evening" };
export const PART_HOURS = "Morning is before 12, daytime is 12 to 5 PM, evening is after 5 PM until midnight, by this computer's clock.";

export const isPart = (v: unknown): v is Part => PARTS.includes(v as Part);

/** The part of day at `now`, by the local clock's hour (so a day with a clock change has the same parts as any other). */
export function partAt(now: number): Part {
  const h = new Date(now).getHours();
  return h < 12 ? "morning" : h < 17 ? "day" : "evening";
}

/** An id a tile can have. */
export const TILE_ID = /^[\w-]{1,100}$/;
/** What is read back: only known parts under ids a tile can have. */
export function parseParts(v: unknown): PartRecord {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v).filter((e): e is [string, Part] => TILE_ID.test(e[0]) && isPart(e[1])).slice(0, 200));
}

export function withPart<V = Part>(r: Readonly<Record<string, V>>, id: string, part: V | null): Readonly<Record<string, V>> {
  const rest = Object.fromEntries(Object.entries(r).filter(([k]) => k !== id));
  return part ? { ...rest, [id]: part } : rest;
}

/** Only the tiles still on the dashboard, or on another one (`others`): a removed one is forgotten. */
export function partsOf<V>(r: Readonly<Record<string, V>>, items: readonly Instance[], others?: ReadonlySet<string>): Readonly<Record<string, V>> {
  const ids = new Set(items.map((i) => i.id));
  return Object.fromEntries(Object.entries(r).filter(([id]) => ids.has(id) || others?.has(id)));
}

/** Needs you is where people are waited for, so it never waits itself. */
export const alwaysShown = (ref: WidgetRef): boolean => ref.t === "builtin" && ref.id === "needs-you";

/** The part a tile is kept for, or null when it shows all day. */
export const partOf = (r: PartRecord, i: Pick<Instance, "id" | "ref">): Part | null => (!alwaysShown(i.ref) && Object.hasOwn(r, i.id) ? r[i.id] : null);

/** The tiles kept for a part other than `now`, with their part. */
export function waitingAt(r: PartRecord, items: readonly Instance[], now: Part): Map<string, Part> {
  const out = new Map<string, Part>();
  for (const i of items) { const p = partOf(r, i); if (p && p !== now) out.set(i.id, p); }
  return out;
}

/** "2 more for the evening", or "2 more for the evening and 1 for the morning": the part that comes next goes first. */
export function waitingLine(waiting: ReadonlyMap<string, Part>, now: Part): string {
  const from = PARTS.indexOf(now);
  const said = [1, 2].flatMap((step) => {
    const p = PARTS[(from + step) % PARTS.length];
    const n = [...waiting.values()].filter((x) => x === p).length;
    return n ? [`${n} for ${PART_IN[p]}`] : [];
  });
  return said.join(" and ").replace(/^(\d+)/, "$1 more");
}
