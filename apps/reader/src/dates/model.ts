// "Keep a PDF's dates" (Labs, `labsKeepDates`): what is kept of a date the person circled, in the Reader's own storage on this
// device: one record a workspace, so that the worker answers Schedule and the start screen has its line from one read. A date is
// found again by its sentence, on its page. What Schedule hears of it is here too. Pure: no DOM, no SDK, and small enough for the worker.
import { leftOut } from "../stored";
import type { DateItem } from "@mini/sdk/dates";
import { oneClean, clipWords } from "../passon/text";
import { requirePdfPath } from "../policy";

export interface KeptDate {
  /** "d" and ten letters or digits, made here. All that Schedule is given to open it by. */
  id: string;
  path: string;
  /** What the PDF is called. */
  pdf: string;
  page: number;
  /** The sentence, as it stands on that page, and the date's own words in it. */
  quote: string;
  mark: [number, number];
  /** Which one it is when the page has the same sentence more than once, from 0. */
  nth: number;
  /** `YYYY-MM-DD`. */
  day: string;
  /** The person's own words for it. */
  label: string;
  /** Also a week before. */
  week?: true;
  /** Seen to: it is not shown outside its PDF any more. */
  done?: true;
  at: number;
}
/** `told`: where these dates can show has been said once. */
export interface Kept { told: boolean; items: readonly KeptDate[] }

export const DATES_PREFIX = "mini.reader.dates.v1:";
export const datesKey = (workspace: string): string => `${DATES_PREFIX}${encodeURIComponent(workspace)}`;
export const LIMITS = { dates: 200, quote: 1000, pdf: 120, label: 80 } as const;
export const NONE: Kept = { told: false, items: [] };
/** The Reader's Labs switch, as the worker is handed the app's settings. Anything but `true` is off. */
export const keepsDates = (settings: unknown): boolean => rec(settings).labsKeepDates === true;

/** What another app opens the Reader with to come back to a date: `{ task: "date:<id>" }` (`openTask`, passon/switch.ts). */
export const DATE_TASK = "date:";
export const DONE_ACTION = "reader.dates.done.v1";

const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const ID = /^d[a-z0-9]{10}$/;
export const isDateId = (v: unknown): v is string => typeof v === "string" && ID.test(v);
export function dateId(random: () => number = Math.random): string {
  let out = "d";
  for (let i = 0; i < 10; i++) out += Math.floor(random() * 36).toString(36);
  return out;
}

const DAY_MS = 86_400_000;
/** Days since 1970 as `YYYY-MM-DD`, and back; null for text that is no day. */
export const dayText = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);
export function dayOf(text: unknown): number | null {
  if (typeof text !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const at = Date.parse(`${text}T00:00:00Z`);
  return Number.isFinite(at) && dayText(at / DAY_MS) === text ? at / DAY_MS : null;
}
/** Today on the person's own calendar. Here too, so that the worker does without the rules of labs/facts.ts. */
export const todayDay = (now: Date): number => Math.round(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY_MS);
export const WEEK = 7;

const isPath = (v: unknown): v is string => { try { return typeof v === "string" && requirePdfPath(v) === v; } catch { return false; } };
const count = (v: unknown, least: number): v is number => Number.isSafeInteger(v) && (v as number) >= least;

function readDate(v: unknown): KeptDate | null {
  const r = rec(v), quote = oneClean(r.quote).slice(0, LIMITS.quote), label = clipWords(oneClean(r.label), LIMITS.label), [a, b] = Array.isArray(r.mark) ? (r.mark as unknown[]) : [];
  if (!isDateId(r.id) || !isPath(r.path) || !count(r.page, 1) || !quote || !label || dayOf(r.day) === null || !count(a, 0) || !count(b, 1) || b <= a || b > quote.length) return null;
  return {
    id: r.id, path: r.path, pdf: clipWords(oneClean(r.pdf), LIMITS.pdf) || "A PDF", page: r.page, quote, mark: [a, b], nth: count(r.nth, 0) ? Math.min(r.nth, 9999) : 0, day: r.day as string, label,
    ...(r.week === true ? { week: true as const } : {}), ...(r.done === true ? { done: true as const } : {}), at: count(r.at, 0) ? r.at : 0,
  };
}
/** What was stored, each date checked on its own: a bad one is left out, never the lot. */
export function readDates(raw: unknown): Kept {
  const r = rec(raw), seen = new Set<string>();
  if (r.v !== 1 || !Array.isArray(r.items)) return NONE;
  const items = r.items.slice(0, LIMITS.dates * 2).map(readDate).filter((d): d is KeptDate => !!d && !seen.has(d.id) && !!seen.add(d.id));
  return { told: r.told === true, items: items.slice(0, LIMITS.dates) };
}
export const writeDates = (k: Kept) => ({ v: 1, ...(k.told ? { told: true } : {}), items: k.items });
/** The same in place of `raw`: a date that could not be read stays with the rest. Throws when none could. */
export function writeDatesOver(raw: unknown, k: Kept) {
  const rest = leftOut(raw, "items", readDates(raw).items.map((d) => d.id)), made = writeDates(k);
  return rest.length ? { ...made, items: [...made.items, ...rest] } : made;
}

/** With this date, at its old place when it is put back. A full list lets go of the day longest past; null when none is. */
export function withDate(k: Kept, d: KeptDate, today: number, index = k.items.length): Kept | null {
  if (k.items.some((x) => x.id === d.id || (x.path === d.path && x.day === d.day))) return k;
  let items = [...k.items];
  if (items.length >= LIMITS.dates) {
    const oldest = items.reduce((a, x) => (x.day < a.day ? x : a));
    if (oldest.day >= dayText(today)) return null;
    items = items.filter((x) => x !== oldest);
  }
  items.splice(index, 0, d);
  return { ...k, items };
}
export const withoutDate = (k: Kept, id: string): Kept => (k.items.some((d) => d.id === id) ? { ...k, items: k.items.filter((d) => d.id !== id) } : k);

export interface DatePatch { label?: string; week?: boolean; done?: boolean }
/** One date changed. The same object when there is nothing to change. */
export function patched(k: Kept, id: string, p: DatePatch): Kept {
  const was = k.items.find((d) => d.id === id);
  if (!was) return k;
  const { week = !!was.week, done = !!was.done } = p, label = clipWords(oneClean(p.label), LIMITS.label) || was.label;
  if (label === was.label && week === !!was.week && done === !!was.done) return k;
  const { week: _w, done: _d, ...rest } = was;
  return { ...k, items: k.items.map((d) => (d === was ? { ...rest, label, ...(week ? { week: true as const } : {}), ...(done ? { done: true as const } : {}) } : d)) };
}

/** The dates of the PDF at `from` taken to `to`, where a day that is kept there already stays as it is. Null when `from` has none. */
export function moveDates(k: Kept, from: string, to: string): Kept | null {
  if (from === to || !k.items.some((d) => d.path === from)) return null;
  const there = new Set(k.items.flatMap((d) => (d.path === to ? [d.day] : [])));
  return { ...k, items: k.items.flatMap((d) => (d.path !== from ? [d] : there.has(d.day) ? [] : [{ ...d, path: to }])) };
}
/** Undo of that: what was kept at the old path is there again, as it is now where it still is. */
export function moveBack(k: Kept, was: readonly KeptDate[]): Kept {
  const now = new Map(k.items.map((d) => [d.id, d]));
  const back = was.map((d) => ({ ...(now.get(d.id) ?? d), path: d.path })), ids = new Set(back.map((d) => d.id));
  return { ...k, items: [...k.items.filter((d) => !ids.has(d.id)), ...back].slice(0, LIMITS.dates) };
}

/**
 * What Schedule shows (`dates.items`, developer/dates-items.md): each date from today on that is not done, by the person's label and
 * the PDF's title, and the day a week before where they asked for one. Never the file's place; a press comes back by the id alone.
 */
export function dateItems(k: Kept, today: number): DateItem[] {
  return k.items.flatMap((d): DateItem[] => {
    const day = dayOf(d.day);
    if (d.done || day === null || day < today) return [];
    const same = { detail: d.pdf, open: { view: "main", params: { task: `${DATE_TASK}${d.id}` } }, done: { label: "Mark done", said: "Marked done", action: DONE_ACTION, input: { id: d.id } } };
    return [{ id: d.id, title: d.label, day: d.day, ...same }, ...(d.week && day - WEEK >= today ? [{ id: `${d.id}/week`, title: `A week left: ${d.label}`, day: dayText(day - WEEK), ...same }] : [])];
  });
}
