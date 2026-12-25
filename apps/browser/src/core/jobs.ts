// Jobs from the address field: what the person asked Mini to do on the web while they keep browsing, and the answer that came
// back with the pages it came from. Pure: the store, the run and the tabs are in ../jobs.ts, what is drawn in ui/Jobs.tsx.
//
// The answer is the Agent's, and it read web pages to write it, so its words are shown as plain text and never as links. A page
// stands under an answer only when the Browser saw this job open it: an address the answer merely names is not vouched for.
import { readPageAnswer } from "../pageAnswer/core/answer";
import type { PageAnswer, Speak } from "../pageAnswer/core/types";
import { historyUrlKey } from "./history";
import { isSearchPage, isSignInPage } from "./noteText";
import type { HistoryEntry } from "./types";
import { displayUrl, isWebUrl } from "./url";

export type JobState = "working" | "done" | "stopped" | "failed";
export interface JobPage { url: string; title: string }
export interface Job {
  id: string;
  /** The person's own words. */
  ask: string;
  state: JobState;
  startedAt: number;
  endedAt?: number;
  /** The Agent's run and chat, once they are known: to follow it, stop it and go on with it. */
  runId?: string;
  chatId?: string;
  answer?: string;
  /** Why there is no answer, in words. */
  problem?: string;
  pages?: JobPage[];
  /** The answer named these pages itself. Without it they are the pages the job opened. */
  cited?: true;
  /** The person pressed Stop and the run has not ended yet. */
  stopping?: true;
  // ---- "Get one thing from a page" (pageAnswer/): no run of the Agent, the Browser reads that one page itself.
  /** The page it is about. Its presence is what makes a row one of these. */
  on?: JobPage;
  /** What the page said, with the lines to check it by. `answer` has the same in words. */
  said?: PageAnswer;
  /** When the page said so (ms). A later look that failed moves `endedAt`, never this. */
  readAt?: number;
  /** What it said before, when that was something else. */
  was?: string;
  /** Read by a visitor who is not signed in, not in the person's own tab. */
  visitor?: true;
  /** It comes again by itself: the page watch behind it (watch/). */
  repeat?: { watch: string; when: string; speak: Speak };
  /** It waits for the person's yes to have their AI service read the page. */
  needs?: "model";
  /** The person put the card away. It stays on the Answers page. */
  seen?: true;
}

export const JOBS_KEPT = 50;
/** More at once would fight over the computer, and over the person's attention. */
export const JOBS_AT_ONCE = 3;
export const ASK_MAX = 2_000;
export const ANSWER_MAX = 6_000;
export const PAGES_MAX = 5;
/** A run cannot take longer than this (`agent.ask.v1`: ten minutes, and a pause of a few more), so a job that did is over. */
export const JOB_LOST_MS = 30 * 60_000;

export const PRIVATE_JOB = "Mini keeps the answer to a job, so it does not start one from a private tab.";

/** What `agent.ask.v1` says started the run. The Browser finds its run by it, and the Agent says "Started from the address bar". */
const SOURCE = "addressbar:";
export const jobSource = (id: string): string => `${SOURCE}${id}`;

/**
 * What the Agent is asked: the person's words first (they name the chat), then how to bring the answer back. What the run may do
 * without asking is not decided here: the person's mode and rules hold as for any other run.
 */
export function jobPrompt(ask: string): string {
  // A sentence of its own: the chat and the run are named after the first one, and that is the person's.
  const first = /[.?!]$/.test(ask) ? ask : `${ask}.`;
  return `${first}

(Asked from the Browser's address bar. The person keeps browsing while you do this, and sees only your last message, on a small card. Use the Browser to look on the web, in a tab of your own. Give the answer itself first, in at most three short sentences or a short list, in the language of the request. If you could not find it, say so and what you tried; never guess. Do not sign in, buy, book, send or post anything unless the request above asks for it. End with a line that says only "Pages:" and, under it, the full address of each page the answer comes from, one on a line, at most ${PAGES_MAX}.)`;
}

/** Whether the words read as something to do on the web rather than a plain search, so the list offers it. The keys always work. */
export function looksLikeJob(text: string): boolean {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length >= 4 || (words.length >= 3 && text.trim().endsWith("?"));
}

// ---------------------------------------------------------------- the answer

/** The line that opens the list of pages: "Pages:", also when the model made it bold or a heading, or called it Sources. */
const PAGES_LINE = /^[\s>#*_-]*(?:pages|sources)[\s*_]*:?[\s*_]*$/i;
const ADDRESS = /https?:\/\/[^\s<>"'`)\]]+/gi;
const addressesIn = (text: string): string[] => (text.match(ADDRESS) ?? []).map((u) => u.replace(/[.,;:!?*_]+$/, ""));

/** Markdown marks taken off, so the words read as words on a card that draws no Markdown. */
function plainWords(text: string): string {
  return text
    .replace(/^\s*```.*$/gm, "")
    .replace(/!?\[([^\]\n]*)\]\((?:[^()\s]|\([^()\s]*\))*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^(\s*)[*+-]\s+/gm, "$1• ")
    .replace(/(\*\*|__)(?=\S)([^\n]*?\S)\1/g, "$2")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The run's last message as the card shows it: the words, and the addresses it says they came from. */
export function readAnswer(raw: string): { answer: string; named: string[] } {
  const lines = raw.replace(/\r\n?/g, "\n").trim().split("\n");
  let at = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (PAGES_LINE.test(lines[i] ?? "")) { at = i; break; }
  // Only a list of addresses at the very end is the list of pages: words after it belong to the answer.
  const tail = at < 0 ? [] : lines.slice(at + 1).filter((l) => l.trim());
  const isList = tail.length > 0 && tail.every((l) => /https?:\/\//i.test(l));
  const body = isList ? lines.slice(0, at).join("\n") : raw;
  const named = isList ? addressesIn(tail.join("\n")) : addressesIn(raw);
  const answer = plainWords(body);
  return { answer: answer.length > ANSWER_MAX ? `${answer.slice(0, ANSWER_MAX - 1).trimEnd()}…` : answer, named };
}

/**
 * The pages under an answer, from what the job's own tabs opened (`visits`, oldest first): those the answer names, in its order,
 * else the last few it opened. Result lists and sign-in pages are where it passed through, not where an answer comes from.
 */
export function pagesOf(visits: readonly Pick<HistoryEntry, "url" | "title">[], named: readonly string[]): { pages: JobPage[]; cited: boolean } {
  const opened = new Map<string, JobPage>();
  for (const v of visits) {
    if (!isWebUrl(v.url) || isSearchPage(v.url) || isSignInPage(v.url)) continue;
    const key = historyUrlKey(v.url);
    opened.delete(key);
    opened.set(key, { url: v.url, title: v.title.trim() || displayUrl(v.url) });
  }
  const cited = [...new Set(named.map(historyUrlKey))].flatMap((k) => opened.get(k) ?? []).slice(0, PAGES_MAX);
  return cited.length ? { pages: cited, cited: true } : { pages: [...opened.values()].slice(-PAGES_MAX).reverse(), cited: false };
}

/** When an answer from one page was read, or undefined where that is not known: rows from before `readAt` only say when they last ended. */
export const readTime = (j: Pick<Job, "on" | "said" | "readAt" | "endedAt" | "problem" | "repeat">): number | undefined =>
  (j.on && j.said ? j.readAt ?? (j.problem || j.repeat ? undefined : j.endedAt) : undefined);
/** An answer to paste somewhere else: the words, then where they came from and, for one page, when it said so: a page changes. */
export function answerText(j: Pick<Job, "answer" | "pages" | "on" | "said" | "readAt" | "endedAt" | "problem" | "repeat">): string {
  const at = readTime(j), read = at === undefined ? [] : [`Read ${new Date(at).toLocaleString([], { dateStyle: "long", timeStyle: "short" })}`];
  return [j.answer ?? "", ...(j.pages?.length ? ["", ...j.pages.map((p) => `${p.title}: ${p.url}`), ...read] : [])].join("\n").trim();
}

// ---------------------------------------------------------------- the list (newest first)

const rec = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v ? v.slice(0, max) : undefined);
const STATES: readonly string[] = ["working", "done", "stopped", "failed"];

function readJob(v: unknown): Job | undefined {
  const o = rec(v), id = str(o?.id, 80), ask = str(o?.ask, ASK_MAX);
  if (!o || !id || !ask || typeof o.state !== "string" || !STATES.includes(o.state) || typeof o.startedAt !== "number") return undefined;
  const pages = (Array.isArray(o.pages) ? o.pages : []).flatMap((p): JobPage[] => {
    const r = rec(p), url = str(r?.url, 4_000);
    return url && isWebUrl(url) ? [{ url, title: str(r?.title, 300) ?? displayUrl(url) }] : [];
  }).slice(0, PAGES_MAX);
  const runId = str(o.runId, 100), chatId = str(o.chatId, 200), answer = str(o.answer, ANSWER_MAX), problem = str(o.problem, 500);
  const on = rec(o.on), onUrl = str(on?.url, 4_000), said = readPageAnswer(o.said), was = str(o.was, ANSWER_MAX), again = rec(o.repeat), watch = str(again?.watch, 80);
  const page = onUrl && isWebUrl(onUrl) ? {
    on: { url: onUrl, title: str(on?.title, 300) ?? displayUrl(onUrl) }, ...(said ? { said } : {}), ...(was ? { was } : {}), ...(typeof o.readAt === "number" ? { readAt: o.readAt } : {}), ...(o.visitor === true ? { visitor: true as const } : {}), ...(o.needs === "model" ? { needs: "model" as const } : {}),
    ...(watch ? { repeat: { watch, when: str(again?.when, 80) ?? "", speak: again?.speak === "each" ? "each" as const : "different" as const } } : {}),
  } : {};
  return {
    ...page, id, ask, state: o.state as JobState, startedAt: o.startedAt,
    ...(typeof o.endedAt === "number" ? { endedAt: o.endedAt } : {}), ...(runId ? { runId } : {}), ...(chatId ? { chatId } : {}),
    ...(answer ? { answer } : {}), ...(problem ? { problem } : {}), ...(pages.length ? { pages } : {}),
    ...(o.cited === true ? { cited: true as const } : {}), ...(o.stopping === true ? { stopping: true as const } : {}), ...(o.seen === true ? { seen: true as const } : {}),
  };
}

/** The stored list. A row that cannot be used is left out; undefined when it is not a list at all, and then nothing is written over it. */
export function readJobs(raw: unknown): Job[] | undefined {
  if (raw === undefined || raw === null) return [];
  return Array.isArray(raw) ? raw.flatMap((v) => readJob(v) ?? []).slice(0, JOBS_KEPT) : undefined;
}

export const isWorking = (j: Pick<Job, "state">): boolean => j.state === "working";
/** A new job on top. The oldest finished ones make room; one that is still working is never dropped. */
export function addJob(list: readonly Job[], job: Job): Job[] {
  const out = [job, ...list];
  for (let i = out.length - 1; out.length > JOBS_KEPT && i > 0; i--) {
    const old = out[i];
    if (old && !isWorking(old)) out.splice(i, 1);
  }
  return out;
}
/** Change one job. The same list comes back when it is not there or nothing changed. */
export function patchJob(list: readonly Job[], id: string, fn: (j: Job) => Job): Job[] {
  const at = list.findIndex((j) => j.id === id), was = list[at];
  const next = was && fn(was);
  if (!next || next === was) return list as Job[];
  return list.map((j, i) => (i === at ? next : j));
}
export const removeJob = (list: readonly Job[], id: string): Job[] => (list.some((j) => j.id === id) ? list.filter((j) => j.id !== id) : (list as Job[]));

export type JobEnd = { state: "done"; answer: string; pages: JobPage[]; cited: boolean } | { state: "stopped"; answer?: string } | { state: "failed"; problem: string };
/** A job that ended. One that has ended already stays as it is, so of two views that hear the end only one tells the person. */
export function endJob(j: Job, end: JobEnd, at: number, ids: { runId?: string; chatId?: string } = {}): Job {
  if (!isWorking(j)) return j;
  const { stopping: _stopping, ...rest } = j;
  return {
    ...rest, state: end.state, endedAt: at, ...(ids.runId ? { runId: ids.runId } : {}), ...(ids.chatId ? { chatId: ids.chatId } : {}),
    ...(end.state === "done" ? { answer: end.answer, ...(end.pages.length ? { pages: end.pages } : {}), ...(end.cited ? { cited: true as const } : {}) }
      : end.state === "stopped" ? { seen: true as const, ...(end.answer ? { answer: end.answer } : {}) } : { problem: end.problem }),
  };
}

/**
 * The one job the card under the page is about: one that waits for the person, else the answer that came first and was not put
 * away, else the job that began last. `waiting` holds the ids of jobs whose run asked something.
 */
export function frontJob(list: readonly Job[], waiting: ReadonlySet<string>): Job | undefined {
  const open = list.filter((j) => isWorking(j) || !j.seen);
  return open.find((j) => isWorking(j) && waiting.has(j.id)) ?? open.filter((j) => !isWorking(j)).at(-1) ?? open[0];
}
