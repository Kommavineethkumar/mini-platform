// The journal of a trip: a few words, the best moment and photos for each of its days, a cover, and what the person says of the whole
// trip. It is the person's own, also on a trip that a team shares: it stays on this computer and no action answers with any of it.
// `storyOf` puts it beside the plan, the stays and the days, for the page that is kept of a trip and the file that is saved of it. Pure.
import { clip } from "./core";
import { dayTitle, isDay } from "./days";
import type { Entry } from "./plan";
import type { TripOut } from "./worker";

export const TITLE_MAX = 80;
export const TEXT_MAX = 6000;
export const BEST_MAX = 160;
export const CAPTION_MAX = 140;
export const DAY_PHOTOS = 24;
export const TRIP_PHOTOS = 300;

/** `ratio`: its width by its height, so that its place is there before it is read. */
export interface PhotoRef { id: string; ratio: number; caption?: string }
export interface DayPage { v: 1; day: string; title?: string; text?: string; best?: string; photos: PhotoRef[] }
/** What is said of the trip as a whole. `cuts`: photos taken off lately, whose pictures wait here for an Undo, and when. */
export interface Book { v: 1; cover?: string; words?: string; cuts?: { id: string; at: number }[] }
export interface Journal { pages: Map<string, DayPage>; book: Book }
export const emptyJournal = (): Journal => ({ pages: new Map(), book: { v: 1 } });

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);
const some = <T extends object>(fields: T): Partial<T> => Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as Partial<T>;
export const readPhoto = (v: unknown): PhotoRef[] => (isObj(v) && text(v.id) ? [{ id: v.id as string, ratio: typeof v.ratio === "number" && v.ratio > 0.1 && v.ratio < 10 ? v.ratio : 1.5, ...some({ caption: text(v.caption) }) }] : []);
/** A stored value as the page of a day, or null when it is none. */
export function readPage(v: unknown): DayPage | null {
  if (!isObj(v) || !isDay(v.day)) return null;
  return { v: 1, day: v.day, ...some({ title: text(v.title), text: text(v.text), best: text(v.best) }), photos: (Array.isArray(v.photos) ? v.photos : []).flatMap(readPhoto) };
}
export function readBook(v: unknown): Book {
  const o = isObj(v) ? v : {}, cuts = (Array.isArray(o.cuts) ? o.cuts : []).flatMap((c) => (isObj(c) && text(c.id) && typeof c.at === "number" ? [{ id: c.id as string, at: c.at }] : []));
  return { v: 1, ...some({ cover: text(o.cover), words: text(o.words) }), ...(cuts.length ? { cuts } : {}) };
}
export const isBlank = (p: DayPage | undefined): boolean => !p || (!p.title && !p.text && !p.best && !p.photos.length);

const oneLine = (s: string, max: number): string => clip(s.replace(/\s+/g, " ").trim(), max);
export interface DayWords { title: string; text: string; best: string }
/** What was typed for a day, over what was there. A field that is empty now is gone, and one left out stays. */
export function withWords(was: DayPage, f: Partial<DayWords>): DayPage {
  const now = { title: was.title, text: was.text, best: was.best, ...some(f) }, { title: _t, text: _x, best: _b, ...rest } = was;
  return { ...rest, ...some({ title: text(oneLine(now.title ?? "", TITLE_MAX)), text: text(clip((now.text ?? "").replace(/\r\n?/g, "\n").trim(), TEXT_MAX)), best: text(oneLine(now.best ?? "", BEST_MAX)) }) };
}
/** What takes the change from `before` to `after` back in what is there `now`: a field that was written again since stays. */
export const wordsBack = (before: DayPage, after: DayPage, now: DayPage): Partial<DayWords> =>
  Object.fromEntries((["title", "text", "best"] as const).filter((k) => before[k] !== after[k] && now[k] === after[k]).map((k) => [k, before[k] ?? ""]));
export const withCaption = (p: DayPage, id: string, caption: string): DayPage => ({ ...p, photos: p.photos.map((x) => { if (x.id !== id) return x; const { caption: _c, ...rest } = x; return { ...rest, ...some({ caption: text(oneLine(caption, CAPTION_MAX)) }) }; }) });

export const photosOf = (j: Journal): (PhotoRef & { day: string })[] => [...j.pages.values()].sort((a, b) => (a.day < b.day ? -1 : 1)).flatMap((p) => p.photos.map((x) => ({ ...x, day: p.day })));
/** The photo the person chose for the cover, else the first wide one, else the first. */
export function coverOf(j: Journal): PhotoRef | undefined {
  const all = photosOf(j);
  return all.find((p) => p.id === j.book.cover) ?? all.find((p) => p.ratio >= 1.2) ?? all[0];
}

/** "Uffizi, until 11:00" was the plan; afterwards only what it was counts. */
const did = (e: Entry): string => e.text.replace(/, until [\d:]{5}$/, "");
/** What the person did on a day, as planned: each thing once, without what they sat out or never booked. Where they slept is told by itself. */
export const didOn = (entries: readonly Entry[]): string[] => [...new Set(entries.filter((e) => e.type !== "stay" && !e.iSitOut && !e.open && !(e.forOthers && !e.forYou)).map(did))];

/** A day to write about: one of the trip's so far, or one that was written about before the dates changed (`number` 0). */
export interface JournalDay { day: string; name: string; number: number; today: boolean; did: string[]; page?: DayPage }
export function daysToTell(data: Pick<TripOut, "days" | "today">, j: Journal): JournalDay[] {
  const own = data.days.filter((d) => d.day <= data.today).map((d): JournalDay => { const page = j.pages.get(d.day); return { day: d.day, name: d.title, number: d.number, today: d.today, did: didOn(d.entries), ...(isBlank(page) ? {} : { page }) }; });
  const others = [...j.pages.values()].filter((p) => !isBlank(p) && !own.some((d) => d.day === p.day)).map((page): JournalDay => ({ day: page.day, name: dayTitle(page.day), number: data.days.find((d) => d.day === page.day)?.number ?? 0, today: false, did: [], page }));
  return [...own, ...others].sort((a, b) => (a.day < b.day ? -1 : 1));
}

export interface Stop { title: string; from: string; nights: number; way: boolean }
export interface Story { name: string; dates: string; places?: string; cover?: PhotoRef; words?: string; facts: { count: number; what: string }[]; stops: Stop[]; best: { day: string; name: string; text: string }[]; days: JournalDay[] }

const many = (count: number, one: string, more = `${one}s`): { count: number; what: string }[] => (count ? [{ count, what: count === 1 ? one : more }] : []);
/** The trip as it is told afterwards. Days that are still to come are left out. */
export function storyOf(data: Pick<TripOut, "trip" | "days" | "nights" | "today">, j: Journal): Story {
  const days = daysToTell(data, j), cover = coverOf(j);
  const stops = (data.nights ?? []).filter((n) => n.kind !== "none" && !n.open && n.title && n.from <= data.today).map((n): Stop => ({ title: n.title as string, from: n.from, nights: n.nights, way: n.kind === "way" }));
  const stays = new Set(stops.filter((s) => !s.way).map((s) => s.title)).size;
  return {
    name: data.trip.name, dates: data.trip.dates ?? "", ...some({ places: data.trip.places, cover, words: j.book.words }),
    facts: [...many(days.length, "day"), ...many(stays, "place to stay", "places to stay"), ...many(new Set(days.flatMap((d) => d.did)).size, "thing done", "things done"), ...many(photosOf(j).length, "photo")],
    stops, best: days.flatMap((d) => (d.page?.best ? [{ day: d.day, name: d.name, text: d.page.best }] : [])), days: days.filter((d) => d.page || d.did.length),
  };
}

/** Which day each file goes to: the one it was taken on, when that is one of the trip's days so far. */
export function sortByDay<T>(files: readonly { file: T; day: string | null }[], days: readonly string[]): { of: Map<string, T[]>; left: T[] } {
  const of = new Map<string, T[]>(), left: T[] = [];
  for (const { file, day } of files) if (day && days.includes(day)) of.set(day, [...(of.get(day) ?? []), file]); else left.push(file);
  return { of, left };
}
