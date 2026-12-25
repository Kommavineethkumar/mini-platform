// `platform.git.log.v1`: which commits are asked for, and the same ones in words, by day. Pure: the host reads the repository.
// A commit's subject is someone else's words: one line, cut short, and never the start of a heading or a list.
import { bounded, coded } from "./core";

type Json = Record<string, unknown>;
export interface LogAsk { limit?: number; days?: number; sinceMs?: number; author?: string }

const DAYS_MAX = 366;
/** The most the host lists. A filter looks through these. */
const LOOKED_AT = 500;
const SUBJECT_MAX = 160;
const invalid = (message: string) => coded("invalid_input", message);
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayOf = (at: number): string => { const d = new Date(at); return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`; };

export const NO_PROJECT = "This workspace’s folder is not a Git project, so there are no commits to list.";
/** What to say when the folder has no commits because it is no Git project. Any other problem stays as the host says it. */
export function noProject(e: unknown): unknown {
  const reason = (e as { detail?: { reason?: unknown } | null } | null)?.detail?.reason;
  return reason === "not_a_repository" ? coded("not_found", NO_PROJECT) : e;
}

/** What to ask the host for, and which of its commits to keep. With no filter it asks exactly what it always did. */
export function logPlan(input: LogAsk, now: number): { ask: number; limit: number; since: number | null; author: string } {
  const has = (v: unknown) => v !== undefined && v !== null && v !== "";
  let since: number | null = null;
  if (has(input.days) && has(input.sinceMs)) throw invalid("Give days or sinceMs, not both.");
  if (has(input.days)) {
    if (!Number.isInteger(input.days) || Number(input.days) < 1 || Number(input.days) > DAYS_MAX) throw invalid(`days must be a whole number from 1 to ${DAYS_MAX}. 1 is today.`);
    const d = new Date(now);
    since = new Date(d.getFullYear(), d.getMonth(), d.getDate() - Number(input.days) + 1).getTime();
  } else if (has(input.sinceMs)) {
    if (typeof input.sinceMs !== "number" || !Number.isFinite(input.sinceMs) || input.sinceMs < 0) throw invalid("sinceMs must be a time in milliseconds, such as 1700000000000.");
    since = input.sinceMs;
  }
  if (has(input.author) && typeof input.author !== "string") throw invalid("author must be a name or an email address, or a part of one.");
  const author = (input.author ?? "").trim().toLowerCase();
  const filtered = since !== null || author !== "";
  const limit = bounded(input.limit, filtered ? 100 : 20, 1, 100);
  return { ask: filtered ? LOOKED_AT : limit, limit, since, author };
}

function subjectWords(raw: unknown): string {
  const line = String(raw ?? "").replace(/[\p{Cc}\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/gu, " ").replace(/\s+/g, " ").trim().replace(/^(?:(?:#{1,6}|[>*+-]|\[[ xX]?\])(?:\s+|$))+/, "");
  return line.length > SUBJECT_MAX ? `${line.slice(0, SUBJECT_MAX - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()}…` : line || "A commit with no message";
}

/** The host's answer with only the commits asked for, how many there are, and their subjects under the day each was made. */
export function logAnswer(found: Json, plan: ReturnType<typeof logPlan>): Json & { commits: unknown[]; count: number; text: string } {
  const all = Array.isArray(found.commits) ? (found.commits as Json[]) : [];
  const fits = all.filter((c) => (plan.since === null || Number(c.at) >= plan.since)
    && (!plan.author || [c.author, c.email].some((x) => typeof x === "string" && x.toLowerCase().includes(plan.author))));
  const commits = fits.slice(0, plan.limit);
  const days = new Map<string, string[]>();
  for (const c of commits) {
    const day = dayOf(Number(c.at)), rows = days.get(day) ?? [];
    rows.push(`- ${subjectWords(c.subject)}`);
    days.set(day, rows);
  }
  const parts = [...days].map(([day, rows]) => [day, ...rows].join("\n"));
  const left = fits.length - commits.length;
  if (left > 0) parts.push(`${left} more ${left === 1 ? "is" : "are"} not listed here.`);
  return { ...found, commits, count: commits.length, text: parts.join("\n\n") || "No commits found." };
}
