// A team's own first steps for everybody new to a workspace or project (docs/design/project-starters.md, "First steps"): what the list
// may hold, who has done what, and how long it stays on somebody's Home. Pure. What is read and written is firstStepsStore.ts; the
// card is frame/FirstStepsCard.tsx, the dialog frame/FirstStepsDialog.tsx.
//
// The list is one entry of the place's core room `starters`, `first-steps`. What somebody has ticked is an entry of their own,
// `steps-<them>`: the Portal says who wrote an entry, so one whose id names somebody else is nobody's word. Any teammate's Mini can
// write the room, so each part is checked, cut, and drawn as text.
import type { CoreEntry } from "@mini/types/coreRoom";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { parseSharedItem } from "@mini/types/sharedItem";

export const LIST_ID = "first-steps";
const DONE = "steps-";
/** More than a day or two of work is not a first step. */
export const STEPS_MAX = 10;
export const STEP_MAX = 120;
/** The list stays on somebody's Home for this long, if they neither finish it nor put it away. */
export const STEPS_MS = 30 * 864e5;
/** What somebody ticked is taken out of the room this long after, by whoever changes the list next. */
export const DONE_KEPT_MS = 180 * 864e5;
const PLACES = 60;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const line = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, max).join("").trim() : "");
const ID = /^[a-z0-9][a-z0-9._-]{0,79}$/i;

/** What a step opens: an item of the team's, by the address its app gave it. */
export interface StepItem { app: string; view?: string; key: string; title: string }
export interface Step { /** Stays when the words change, so ticks do too. */ id: string; text: string; item?: StepItem }
export interface StepList { steps: Step[]; by: { id: string; name: string }; at: number; seq: number; value: unknown }
export interface Progress { who: { id: string; name: string }; done: string[]; at: number }

export const itemKey = (i: Pick<StepItem, "app" | "key">): string => discussionEntryId(i.app, i.key);
function parseItem(v: unknown): StepItem | undefined {
  const item = isObj(v) ? parseSharedItem(v) : null;
  if (!item || !isObj(v) || typeof v.app !== "string" || !ID.test(v.app)) return undefined;
  return { app: v.app, key: item.key, title: item.title, ...(typeof v.view === "string" && ID.test(v.view) ? { view: v.view } : {}) };
}
/** Steps as they may be kept: one line each, no two under one id, no empty ones. */
export function cleanSteps(raw: readonly unknown[]): Step[] {
  const seen = new Set<string>();
  return raw.flatMap((s) => {
    const text = isObj(s) ? line(s.text, STEP_MAX) : "", id = isObj(s) && typeof s.id === "string" ? s.id : "";
    if (!isObj(s) || !text || !ID.test(id) || seen.has(id)) return [];
    seen.add(id);
    const item = parseItem(s.item);
    return [{ id, text, ...(item ? { item } : {}) }];
  }).slice(0, STEPS_MAX);
}
export function parseList(e: CoreEntry): StepList | null {
  if (e.id !== LIST_ID || !isObj(e.value) || e.value.v !== 1 || !Array.isArray(e.value.steps)) return null;
  const steps = cleanSteps(e.value.steps);
  return steps.length ? { steps, by: { id: e.by, name: line(e.value.byName, 60) || "A teammate" }, at: e.at, seq: e.seq, value: e.value } : null;
}
export const listValue = (steps: readonly Step[], byName: string): Record<string, unknown> => ({ v: 1, steps: cleanSteps(steps), byName });

export const doneId = (who: string): string => `${DONE}${who}`;
export function parseDone(e: CoreEntry): Progress | null {
  if (!e.by || e.id !== doneId(e.by) || !isObj(e.value) || e.value.v !== 1 || !Array.isArray(e.value.done)) return null;
  const done = e.value.done.filter((x): x is string => typeof x === "string" && ID.test(x));
  return { who: { id: e.by, name: line(e.value.byName, 60) || "A teammate" }, done: [...new Set(done)].slice(-STEPS_MAX * 3), at: e.at };
}
export const doneValue = (done: readonly string[], byName: string): Record<string, unknown> => ({ v: 1, done: done.slice(-STEPS_MAX * 3), byName });
/** Entries whose time is over: somebody's ticks from long ago. */
export const oldDone = (entries: readonly CoreEntry[], now: number): CoreEntry[] => entries.filter((e) => e.id.startsWith(DONE) && now - e.at > DONE_KEPT_MS).slice(0, 20);

/** How many of today's steps are ticked: one that was taken off the list does not count. */
export const countDone = (steps: readonly Step[], done: readonly string[]): number => steps.filter((s) => done.includes(s.id)).length;
export const ticked = (done: readonly string[], id: string, on: boolean): string[] => (on ? [...done.filter((x) => x !== id), id] : done.filter((x) => x !== id));
/** "2 of 5 done", "None done yet", "All 5 done". */
export const doneWords = (n: number, of: number): string => (n === 0 ? "None done yet" : n < of ? `${n} of ${of} done` : of === 1 ? "Done" : `All ${of} done`);
/** Who is working through it: whoever ticked something last first, and nobody who has nothing ticked. */
export const walkers = (steps: readonly Step[], all: readonly Progress[]): { who: Progress["who"]; n: number; at: number }[] =>
  all.map((p) => ({ who: p.who, n: countDone(steps, p.done), at: p.at })).filter((w) => w.n > 0).sort((a, b) => b.at - a.at);

// ------------------------------------------------------------------ writing the list

export function moveStep<T>(list: readonly T[], from: number, by: -1 | 1): T[] {
  const to = from + by, next = [...list];
  if (from < 0 || from >= list.length || to < 0 || to >= list.length) return next;
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}
/** Would saving change nothing? */
export const sameSteps = (a: readonly Step[], b: readonly Step[]): boolean => JSON.stringify(cleanSteps(a)) === JSON.stringify(cleanSteps(b));

// ------------------------------------------------------------------ on whose Home

/** One place for one person on this computer: since when the list is on their Home, whether they put it away, and, for somebody who
 *  may only look at the place, their ticks. */
export interface Mine { on: number; away?: boolean; done?: string[] }
export type StepsBook = Record<string, Mine>;
export function parseStepsBook(v: unknown): StepsBook {
  return Object.fromEntries(Object.entries(isObj(v) ? v : {}).flatMap(([place, m]): [string, Mine][] => (!isObj(m) || typeof m.on !== "number" || !Number.isFinite(m.on) ? [] : [[place, {
    on: m.on, ...(m.away === true ? { away: true } : {}), ...(Array.isArray(m.done) ? { done: m.done.filter((x): x is string => typeof x === "string") } : {}),
  }]])).slice(-PLACES));
}
export const putMine = (book: StepsBook, place: string, mine: Mine): StepsBook => { const { [place]: _old, ...rest } = book; return Object.fromEntries([...Object.entries(rest), [place, mine] as const].slice(-PLACES)); };
/**
 * Is the list on their Home? It is put there when they are welcomed to the place, or when they ask for it. On another computer the
 * ticks they left with the team say that they have begun.
 */
export const isOn = (mine: Mine | undefined, begun: Progress | undefined, now: number): boolean =>
  mine ? !mine.away && now - mine.on < STEPS_MS : !!begun?.done.length && now - begun.at < STEPS_MS;
