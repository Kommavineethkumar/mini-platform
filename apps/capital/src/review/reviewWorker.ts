// The worker's side of weekly reviews: read a week, keep what was written, and take it back. worker.ts gives it storage. What was
// written is bound to the fields a change touched, so an Undo never writes over words that came after it (`isStill`).
import { isStill, leftAs } from "@mini/sdk/undo";
import type { Row } from "../core";
import type { CapitalUndo } from "../undo";
import { UNDO_INPUT_MAX } from "../undo";
import { ANSWER_MAX, ANSWERS, hasWords, isDate, lineOf, readCarried, readReview, type Review, reviewOf, weekFacts, weekStart, weekToOffer } from "./reviewModel";
import { dayOf } from "../todayGlanceModel";

type Input = Record<string, unknown>;
/** What a review needs of the worker, held to the workspace the call was made for. */
export interface ReviewStore {
  all(): Promise<Row[]>;
  hours(): Promise<Row[]>;
  get(id: string): Promise<Row | null>;
  set(row: Row): Promise<void>;
  drop(id: string): Promise<void>;
  /** A new `updatedAt`, later than the one it replaces. */
  stamp(before?: unknown): string;
  /** The first day of the person's week, and the days they have off. */
  week: { first: number; off: readonly number[] };
  now: Date;
  workspace: unknown;
  /** The person's own press: its way back may be longer than what the bar and the Agent take. */
  own: boolean;
}

const wrong = (message: string, code = "invalid_input") => Object.assign(new Error(message), { code });
const FIELDS = ["well", "blocked", "change", "finishedAt", "carried", "declined"] as const;
const only = (row: Input | null, fields: readonly string[]): Input => Object.fromEntries(fields.map(f => [f, row?.[f] ?? null]));

/** The week a call is about. Capital's page gives its first day; the Agent may give any day of it. A week that began on another day when it was reviewed keeps that review. */
async function weekFrom(i: Input, s: ReviewStore): Promise<{ id: string; row: Row | null }> {
  if (!isDate(i.from)) throw wrong("Give a day of the week as YYYY-MM-DD, such as 2026-03-09.");
  const rows = await s.all(), from = s.own ? i.from : weekStart(i.from, s.week.first), row = rows.find(r => r.id === i.from) ?? reviewOf(rows, from) ?? null;
  return { id: row?.id ?? from, row };
}
/** The week meant by "my week": the one worth looking back on now, as Today offers it, else this one. */
async function weekMeant(s: ReviewStore): Promise<string> {
  const [rows, hours] = await Promise.all([s.all(), s.hours()]);
  return weekToOffer({ hours, reviews: rows.flatMap(r => readReview(r) ?? []), declined: [], now: s.now, firstDay: s.week.first, off: s.week.off }) ?? weekStart(dayOf(s.now), s.week.first);
}
function way(s: ReviewStore, input: Input, title: string): CapitalUndo | null {
  const full = typeof s.workspace === "string" ? { ...input, expectedWorkspace: s.workspace } : input;
  return !s.own && new TextEncoder().encode(JSON.stringify(full)).length > UNDO_INPUT_MAX ? null : { action: "capital.review.restore.v1", input: full, title };
}
/** A review as it is answered. */
const told = (r: Review) => ({ from: r.id, finished: r.finishedAt !== "", well: r.well, blocked: r.blocked, change: r.change, carried: r.carried, ...(r.finishedAt ? { finishedAt: r.finishedAt } : {}), ...(typeof r.updatedAt === "string" ? { updatedAt: r.updatedAt } : {}) });
const kept = (r: Review) => hasWords(r) || r.finishedAt !== "";
const toReview = (row: Row | null): Review | null => { const r = row && readReview(row); return r && kept(r) ? r : null; };

/** What a week holds, with its review when there is one. */
export async function lookBack(i: Input, s: ReviewStore) {
  const { id, row } = await weekFrom(i.from === undefined ? { from: await weekMeant(s) } : i, s), f = weekFacts(await s.hours(), id), review = toReview(row);
  return {
    from: f.from, to: f.to, closed: f.now.count, closedBefore: f.before.count, averageValue: f.now.averageValue, averageValueBefore: f.before.averageValue, withOutput: f.now.outputCount, interruptions: f.now.interruptions,
    categories: f.went.map(c => ({ category: c.category, hours: c.hours, before: c.before })),
    done: f.days.flatMap(d => d.hours).filter(h => h.status === "completed").map(h => ({ id: h.id, date: h.date, intention: h.intention, category: lineOf(h), ...(h.output ? { output: h.output } : {}), ...(typeof h.score === "number" ? { score: h.score } : {}) })),
    open: f.open.map(h => ({ id: h.id, date: h.date, startTime: h.startTime, intention: h.intention })),
    review: review && told(review),
  };
}
/** Every review that says something, the latest week first, and the weeks the person wants no offer for. */
export async function listReviews(i: Input, s: ReviewStore) {
  const rows = (await s.all()).flatMap(r => readReview(r) ?? []).sort((a, b) => b.id.localeCompare(a.id));
  return { reviews: rows.filter(kept).slice(0, typeof i.limit === "number" ? Math.max(1, Math.floor(i.limit)) : undefined).map(told), declined: rows.filter(r => r.declined === true).map(r => r.id) };
}
export async function saveReview(i: Input, s: ReviewStore) {
  const { id, row } = await weekFrom(i, s), patch: Input = {};
  for (const a of ANSWERS) if (i[a] !== undefined) {
    if (typeof i[a] !== "string") throw wrong(`${a} must be text`);
    if (String(i[a]).length > ANSWER_MAX) throw wrong(`${a} can be at most ${ANSWER_MAX} letters`);
    patch[a] = i[a];
  }
  if (i.finished !== undefined) {
    if (typeof i.finished !== "boolean") throw wrong("finished must be true or false");
    // One that is finished keeps the day it was finished on.
    patch.finishedAt = i.finished ? (row?.finishedAt || s.stamp()) : "";
  }
  if (i.carried !== undefined) patch.carried = readCarried(i.carried);
  if (i.declined !== undefined) { if (typeof i.declined !== "boolean") throw wrong("declined must be true or false"); patch.declined = i.declined; }
  const fields = Object.keys(patch);
  if (!fields.length) throw wrong("Say what to write in the review: what went well, what got in the way, what to change, or that it is finished.");
  if (row && isStill(patch, only(row, fields))) return { review: told(readReview(row) as Review), undo: null };
  const at = s.stamp(row?.updatedAt), next: Row = { createdAt: at, well: "", blocked: "", change: "", carried: [], finishedAt: "", ...row, ...patch, id, updatedAt: at };
  await s.set(next);
  const undo = way(s, { from: id, was: row ? only(row, fields) : null, expected: leftAs(only(next, row ? fields : FIELDS)) }, "Put the week review back as it was");
  return { review: told(readReview(next) as Review), ...(undo ? { undo } : {}) };
}
/** The way back from a save or a delete. Refused when what it would put back was written again since. */
export async function restoreReview(i: Input, s: ReviewStore) {
  if (!isDate(i.from)) throw wrong("Invalid from");
  const row = await s.get(i.from), was = i.was;
  if (was !== null && (typeof was !== "object" || Array.isArray(was))) throw wrong("Invalid was");
  if (i.expected === undefined ? row !== null : !row || !isStill(i.expected, only(row, Object.keys(i.expected as object)))) throw wrong("That review was changed again since, so it was left as it is.", "conflict");
  if (was === null) { await s.drop(i.from); return { restored: true }; }
  const values = Object.fromEntries(Object.entries(was as Input).filter(([k, v]) => (FIELDS as readonly string[]).includes(k) && v !== null));
  const gone = Object.keys(was as Input).filter(k => (was as Input)[k] === null), at = s.stamp(row?.updatedAt);
  const next: Row = { createdAt: at, well: "", blocked: "", change: "", carried: [], finishedAt: "", ...row, ...values, id: i.from, updatedAt: at };
  for (const k of gone) delete next[k];
  await s.set(next);
  return { restored: true, review: told(readReview(next) as Review) };
}
export async function deleteReview(i: Input, s: ReviewStore) {
  const { id, row } = await weekFrom(i, s);
  if (!row) throw wrong("There is no review of that week.", "not_found");
  await s.drop(id);
  const undo = way(s, { from: id, was: only(row, FIELDS) }, "Put the deleted week review back");
  return { deleted: true, ...(undo ? { undo } : {}) };
}
