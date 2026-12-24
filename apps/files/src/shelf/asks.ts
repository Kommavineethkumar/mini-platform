// "Ask for a file" (Labs, `labsShelf`): what one request is, what answers it, and the words for it. Pure: no SDK, no page.
// Requests have a room of their own, beside the list: an older copy of Files checks every entry of the list and knows none of this.
// Everything that comes out of the room passes `checkAsk` before anything else sees it.
import { cleanLine, holdsWords, isPerson, isRecord, LATEST, only, type Person, type Row, type SharedFile, stampOf, TOKEN, whole } from "./shelf";

export const ASKS_ROOM = "shelf-asks";
export const ASK_MAX = 120;
/** So many stand above the files; the rest wait behind "Show all". */
export const ASKS_SHOWN = 3;
/** How long an answered request still shows to people other than the one who asked. */
export const DONE_SHOWN_MS = 24 * 60 * 60 * 1000;
/** An answer whose request or file is gone goes away after this: its own writer's soon, anyone's in the end. */
const LOOSE_MS = 10 * 60 * 1000, LEFT_MS = 7 * 24 * 60 * 60 * 1000;

/** "I need the March budget by Friday, from Ben." `due` is a day (2026-12-31), the same day for everyone. */
export interface Ask { v: 1; kind: "ask"; id: string; what: string; by: Person; at: number; due?: string; to?: Person }
/** "This file is for that request." Its id is the shared file's, and only the person who shared the file can say it. */
export interface Answer { v: 1; kind: "answer"; id: string; ask: string; by: Person; at: number }
export interface Draft { what: string; due?: string; to?: Person }

export const cleanAsk = (text: string): string => cleanLine(text, ASK_MAX);

const two = (n: number) => String(n).padStart(2, "0");
/** The day `at` is here, as 2026-12-31. */
export const dayOf = (at: number): string => { const d = new Date(at); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
const parts = (day: string): Date | undefined => {
  const [, y, m, d] = /^(2[01]\d\d)-(\d\d)-(\d\d)$/.exec(day) ?? [];
  const date = new Date(Number(y), Number(m) - 1, Number(d));
  return y && dayOf(date.getTime()) === day ? date : undefined;
};
export const isDay = (v: unknown): v is string => typeof v === "string" && parts(v) !== undefined;

/** Nothing when `value` is a request or an answer this app can show, otherwise what is wrong (for the SDK, never for the screen). */
export function checkAsk(id: string, value: unknown): string | null {
  if (!isRecord(value) || value.v !== 1) return "not a request";
  if (!TOKEN.test(id) || value.id !== id) return "wrong id";
  if (!isPerson(value.by)) return "no author";
  if (!whole(value.at, 1, LATEST)) return "time not allowed";
  if (value.kind === "answer") return only(value, ["v", "kind", "id", "ask", "by", "at"]) && typeof value.ask === "string" && TOKEN.test(value.ask) ? null : "not an answer";
  if (value.kind !== "ask" || !only(value, ["v", "kind", "id", "what", "by", "at", "due", "to"])) return "not a request";
  if (typeof value.what !== "string" || !value.what || cleanAsk(value.what) !== value.what) return "words not allowed";
  if (value.due !== undefined && !isDay(value.due)) return "day not allowed";
  return value.to === undefined || isPerson(value.to) ? null : "person not allowed";
}

export interface Need {
  ask: Ask;
  /** The files that answered it, first one first. None: still needed. */
  files: SharedFile[];
  mine: boolean;
  /** Asked of this very person. */
  forMe: boolean;
  sending: boolean;
}

const written = <T extends Ask | Answer>(rows: readonly Row[], kind: T["kind"]): (T & { sending: boolean })[] => rows.flatMap((row) => {
  if (checkAsk(row.id, row.value) !== null) return [];
  const entry = row.value as T;
  // Words that name someone other than the person who wrote them are left out.
  return entry.kind === kind && entry.by.id === row.by ? [{ ...entry, at: stampOf(entry.at, row), sending: row.pending === true }] : [];
});

/**
 * The requests to show. First the person's own that are answered, then what is still needed: asked of them, then by day, then the
 * newest. Other people's answered ones come last and go after a day.
 */
export function needRows(rows: readonly Row[], files: readonly SharedFile[], me: string | undefined, now: number): Need[] {
  const byId = new Map(files.map((f) => [f.id, f])), answers = new Map<string, { file: SharedFile; at: number }[]>();
  for (const answer of written<Answer>(rows, "answer")) {
    const file = byId.get(answer.id);
    if (file?.by.id === answer.by.id) answers.set(answer.ask, [...answers.get(answer.ask) ?? [], { file, at: answer.at }]);
  }
  const place = (n: Need) => n.files.length ? n.mine ? 0 : 3 : n.forMe ? 1 : 2;
  return written<Ask>(rows, "ask").flatMap(({ sending, ...ask }): Need[] => {
    const got = (answers.get(ask.id) ?? []).filter((a) => a.file.by.id !== ask.by.id).sort((a, b) => a.at - b.at), mine = ask.by.id === me;
    if (!mine && got.length && got.every((a) => now - a.at > DONE_SHOWN_MS)) return [];
    return [{ ask, files: got.map((a) => a.file), mine, forMe: me !== undefined && ask.to?.id === me && !mine, sending }];
  }).sort((a, b) => place(a) - place(b) || (a.ask.due ?? "9").localeCompare(b.ask.due ?? "9") || b.ask.at - a.ask.at || (a.ask.id < b.ask.id ? -1 : 1));
}

/** What a person can still do something about: other people's requests that no file has answered. */
export const openNeeds = (needs: readonly Need[]): number => needs.filter((n) => !n.mine && !n.files.length).length;

export const filterNeeds = (needs: readonly Need[], query: string): Need[] =>
  needs.filter((n) => holdsWords([n.ask.what, n.ask.by.name, n.ask.to?.name ?? "", ...n.files.map((f) => f.name)].join("\n"), query));

/** Everyone who has shared or asked here, by name, without `me`. A file or a request says who wrote it, so nobody is made up. */
export function knownPeople(rows: readonly Row[], files: readonly SharedFile[], me: string | undefined): Person[] {
  const all = new Map<string, string>();
  for (const { by } of [...files, ...written<Ask>(rows, "ask"), ...written<Answer>(rows, "answer")]) if (by.id !== me && !all.has(by.id)) all.set(by.id, by.name.trim());
  return [...all].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

/** Answers nothing needs any more, for `me` to clear: the request was closed, or the file is no longer shared. */
export function looseAnswers(rows: readonly Row[], files: readonly SharedFile[], me: string, now: number): string[] {
  const asks = new Set(rows.flatMap((r) => isRecord(r.value) && r.value.kind === "ask" ? [r.id] : [])), shared = new Set(files.map((f) => f.id));
  return written<Answer>(rows, "answer").filter((a) => !a.sending && !(asks.has(a.ask) && shared.has(a.id)) && now - a.at > (a.by.id === me ? LOOSE_MS : LEFT_MS)).map((a) => a.id);
}

export interface Due { words: string; late: boolean }
/** "Today", "Tomorrow", "By Fri, Jan 2", "Overdue since Dec 20". */
export function dueWords(due: string, now: number): Due {
  const today = dayOf(now), date = parts(due) ?? new Date(now), day = new Date(now);
  if (due === today) return { words: "Today", late: false };
  day.setDate(day.getDate() + 1);
  if (due === dayOf(day.getTime())) return { words: "Tomorrow", late: false };
  const late = due < today, year = date.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" as const };
  const said = date.toLocaleDateString(undefined, { ...(late ? {} : { weekday: "short" as const }), month: "short", day: "numeric", ...year });
  return { words: late ? `Overdue since ${said}` : `By ${said}`, late };
}

/** The Why line a file shared for a request starts with. */
export const whyFor = (ask: Ask): string => `For ${ask.by.name.trim()}: ${ask.what}`;
