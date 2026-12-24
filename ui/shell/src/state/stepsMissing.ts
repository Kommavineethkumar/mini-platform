// What somebody new could not find in a team's first steps (docs/design/project-starters.md, "First steps"): what they may say, and
// what still waits for whoever wrote the list. Pure. What is read and written is stepsMissingStore.ts.
//
// One line is an entry of its own in the place's core room `starters`, `missing-<word>`, by whoever is new: the Portal says who wrote
// it. That it was added to the list, or put away, is one entry for all of them, `missing-seen`, which anybody who may change the
// place can write. Any teammate's Mini can write the room, so each part is checked, cut, and drawn as text.
import type { CoreEntry } from "@mini/types/coreRoom";
import { DONE_KEPT_MS, STEP_MAX } from "./firstSteps";

const MISSING = "missing-";
export const SEEN_ID = `${MISSING}seen`;
/** More than this many at once is not read any more: the first ones are looked at first. */
export const WAITING_MAX = 20;
/** One person asks for this many at most until somebody has looked. */
export const EACH_MAX = 5;

export interface Missing { id: string; who: { id: string; name: string }; text: string; at: number }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const line = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, max).join("").trim() : "");

export const missingId = (word: string): string => `${MISSING}${word}`;
export const cleanMissing = (v: string): string => line(v, STEP_MAX);
export const missingValue = (text: string, name: string): Record<string, unknown> => ({ v: 1, text: cleanMissing(text), name });
function parseMissing(e: CoreEntry): Missing | null {
  if (!e.by || !e.id.startsWith(MISSING) || e.id === SEEN_ID || !isObj(e.value) || e.value.v !== 1) return null;
  const text = line(e.value.text, STEP_MAX);
  return text ? { id: e.id, who: { id: e.by, name: line(e.value.name, 60) || "A teammate" }, text, at: e.at } : null;
}
/** The ones somebody has looked at, and what the entry that says so stands at. */
export function seenIn(entries: readonly CoreEntry[]): { ids: string[]; seq: number } {
  const e = entries.find((x) => x.id === SEEN_ID), ids = isObj(e?.value) && Array.isArray(e.value.ids) ? e.value.ids : [];
  return { ids: ids.filter((x): x is string => typeof x === "string" && x.startsWith(MISSING)), seq: e?.seq ?? 0 };
}
/** What waits, oldest first. */
export function waitingIn(entries: readonly CoreEntry[]): Missing[] {
  const seen = new Set(seenIn(entries).ids);
  return entries.flatMap((e) => parseMissing(e) ?? []).filter((m) => !seen.has(m.id)).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)).slice(0, WAITING_MAX);
}
/** `ids` looked at, or not any more. Only what is still in the room is remembered, so it does not grow. */
export function seenValue(entries: readonly CoreEntry[], ids: readonly string[], on: boolean): Record<string, unknown> {
  const rest = seenIn(entries).ids.filter((id) => !ids.includes(id) && entries.some((e) => e.id === id));
  return { v: 1, ids: on ? [...rest, ...ids] : rest };
}
/** Looked at long ago, or asked for long ago: taken out by whoever changes the room next. */
export const oldMissing = (entries: readonly CoreEntry[], now: number): CoreEntry[] => entries.filter((e) => e.id.startsWith(MISSING) && e.id !== SEEN_ID && now - e.at > DONE_KEPT_MS).slice(0, 20);
/** What Home says to whoever wrote the list. */
export const missedTitle = (all: readonly Missing[]): string => {
  const names = [...new Set(all.map((m) => m.who.name))];
  return all.length === 1 ? `${names[0]} missed something in your first steps` : names.length === 1 ? `${names[0]} missed ${all.length} things in your first steps` : `${names.length} new teammates missed something in your first steps`;
};
