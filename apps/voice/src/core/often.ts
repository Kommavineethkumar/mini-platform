// "Ask often": requests the person keeps so that one press asks them again, without saying them. Only what they choose to keep, one
// `storage.kv` key, `voice.often`, sealed at rest, until they take it out. It is read by Voice alone and goes nowhere by itself. Pure,
// apart from `changeOften`, which takes the store it writes to.
import { oddRows } from "./unread";
import type { FixStore } from "./wordFixes";

export const OFTEN_KEY = "voice.often";
/** A row or two of buttons: more than this would be a list to search in. */
export const OFTEN_MAX = 6;
/** The longest request that is kept, in characters. Longer than this it is a text of its own, for Notes. */
export const OFTEN_TEXT_MAX = 300;

const tidy = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
/** The same request, however it was capitalised or ended. */
const key = (s: string): string => tidy(s).toLowerCase().replace(/[.?!…]+$/, "");

/** What is kept, checked: in the order it was kept, each request once. */
export function readOften(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    const text = tidy(v);
    if (text && text.length <= OFTEN_TEXT_MAX && !hasOften(out, text)) out.push(text);
    if (out.length === OFTEN_MAX) break;
  }
  return out;
}

export const hasOften = (list: readonly string[], text: string): boolean => list.some((x) => key(x) === key(text));

/** Why a request cannot be kept, in words, or "" when it can. */
export function oftenProblem(list: readonly string[], text: string): string {
  const t = tidy(text);
  if (!t) return "There is nothing to keep.";
  if (t.length > OFTEN_TEXT_MAX) return "That is too long to keep here. Keep it in Notes instead.";
  if (hasOften(list, t)) return "That is already under Ask often.";
  return list.length >= OFTEN_MAX ? `Ask often holds ${OFTEN_MAX} requests. Remove one first.` : "";
}

/** The list with `text` at its end, or back at `at` (Undo). Null when it cannot be kept. */
export function withOften(list: readonly string[], text: string, at = list.length): string[] | null {
  return oftenProblem(list, text) ? null : [...list.slice(0, at), tidy(text), ...list.slice(at)];
}
export const withoutOften = (list: readonly string[], text: string): string[] => list.filter((x) => key(x) !== key(text));

/** Changes the list from what is kept now. Rejects when that failed; answers false when `change` had nothing to do. */
export async function changeOften(store: FixStore, change: (list: string[]) => string[] | null): Promise<boolean> {
  const stored = await store.get(OFTEN_KEY), next = change(readOften(stored));
  if (!next) return false;
  const all = [...next, ...oddRows(stored, (row) => readOften([row]).length > 0, "What you ask often")];
  await (all.length ? store.set(OFTEN_KEY, all) : store.delete(OFTEN_KEY));
  return true;
}
