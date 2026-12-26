// Finding anything said in any chat, message by message (ui/said/SaidSearch.tsx). The chat list's own search answers "which chat";
// this answers "where in it", so it keeps each message apart: who said it, when, and what came with it. Pure, no I/O.
// docs/design/agent-search.md
import { searchSnippet } from "./store";
import type { Conversation, ConversationSummary, Run } from "./types";

/** One message of a chat, as it is searched. */
export interface SaidLine {
  /** The item in the thread, to land on it. */
  item: string;
  who: "you" | "agent";
  at: number;
  text: string;
  /** The same in small letters, so a search does not make it again. */
  low: string;
  code?: true;
  link?: true;
  /** The names of the files and pictures that went with it. */
  files?: string[];
}
export interface SaidChat { id: string; at: number; lines: SaidLine[] }

export type SaidWho = "all" | "you" | "agent";
export type SaidWhen = "any" | "day" | "week" | "month" | "year";
export type SaidHas = "any" | "code" | "file" | "link";
export type SaidSort = "best" | "newest" | "oldest";
/** `where`: "" for every chat, `project:<key>`, "bots", or `bot:<id>`. */
export interface SaidFilters { who: SaidWho; when: SaidWhen; has: SaidHas; where: string }
export const NO_FILTERS: SaidFilters = { who: "all", when: "any", has: "any", where: "" };
export const filtersOn = (f: SaidFilters): number => Number(f.who !== "all") + Number(f.when !== "any") + Number(f.has !== "any") + Number(f.where !== "");

const LINE_MAX = 60_000;
const FILE_KINDS = new Set(["file", "image", "pdf", "doc", "document", "table", "audio", "video"]);

/** Words without the marks an answer is written with, so that they read as they do in the chat: "**Total**: `4`" is "Total: 4". */
export function plainWords(text: string): string {
  return text.replace(/^[ \t]*```.*$/gm, "").replace(/!?\[([^\]\n]*)\]\((\S+?)\)/g, "$1 $2").replace(/^[ \t]*(?:#{1,6}|>)[ \t]+/gm, "").replace(/^[ \t]*[-*+][ \t]+/gm, "• ").replace(/\*\*|__|`/g, "");
}

/** What a chat says, message by message. `runs` by id: the Agent's answers live there. */
export function saidIn(conv: Pick<Conversation, "id" | "items" | "updatedAt">, runs: ReadonlyMap<string, Run>): SaidChat {
  const lines: SaidLine[] = [];
  const add = (item: string, who: SaidLine["who"], at: number, words: string, files: string[] = []) => {
    const text = words.slice(0, LINE_MAX).trim();
    if (!text && !files.length) return;
    // On one line, so words in quotes are found also where the line was broken between them.
    const low = `${who === "agent" ? plainWords(text) : text} ${files.join(" ")}`.replace(/\s+/g, " ").trim().toLowerCase();
    lines.push({ item, who, at, text, low, ...(/```/.test(text) ? { code: true as const } : {}), ...(/https?:\/\/\S/.test(low) ? { link: true as const } : {}), ...(files.length ? { files } : {}) });
  };
  for (const it of conv.items ?? []) {
    if (it.kind === "user") add(it.id, "you", it.at, it.text ?? "", (it.attachments ?? []).filter((a) => !a.private && (FILE_KINDS.has(a.kind) || a.mediaType)).map((a) => a.label));
    else if (it.kind === "run") {
      const run = runs.get(it.runId);
      if (run) add(it.id, "agent", run.endedAt ?? run.startedAt ?? it.at, (run.segments ?? []).flatMap((g) => (g.type === "text" ? [g.text] : [])).join("\n\n"));
    }
  }
  return { id: conv.id, at: conv.updatedAt, lines };
}

/** What is looked for, in small letters: words, and "words in quotes" as one. */
export function saidTerms(query: string): string[] {
  const out: string[] = [];
  for (const m of query.toLowerCase().matchAll(/["“”]([^"“”]+)["“”]?|(\S+)/g)) {
    const t = (m[1] ?? m[2] ?? "").replace(/\s+/g, " ").replace(/^["“”]+|["“”]+$/g, "").trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 12);
}

const DAY = 86_400_000;
/** The earliest moment a time filter lets through. "Today" starts at midnight here. */
export function sinceOf(when: SaidWhen, now: number): number {
  if (when === "any") return -Infinity;
  if (when === "day") { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); }
  return now - (when === "week" ? 7 : when === "month" ? 31 : 366) * DAY;
}

/** The key a project is filtered by, as the chat list has it. */
export const projectOf = (c: Pick<ConversationSummary, "project" | "projectId" | "projectWorkspace">): string => (c.projectId ? `${c.projectWorkspace ?? ""}/${c.projectId}` : c.project ?? "");

export function chatPasses(c: ConversationSummary, f: SaidFilters, now: number): boolean {
  // Nothing in a chat is newer than its last change.
  if (c.updatedAt < sinceOf(f.when, now)) return false;
  if (!f.where) return true;
  if (f.where === "bots") return !!c.bot;
  return f.where.startsWith("bot:") ? c.id === f.where.slice(4) : projectOf(c) === f.where.slice("project:".length);
}

function linePasses(l: SaidLine, f: SaidFilters, since: number): boolean {
  if (l.at < since || (f.who !== "all" && l.who !== f.who)) return false;
  return f.has === "any" || (f.has === "code" ? !!l.code : f.has === "file" ? !!l.files?.length : !!l.link);
}

export interface SaidHit { line: SaidLine; /** Its place in the chat's lines. */ index: number; excerpt: string; score: number }
export interface SaidGroup {
  chat: ConversationSummary;
  hits: SaidHit[];
  /** The words are all in this chat, but no one message holds every one of them. */
  apart?: true;
  /** Only its name holds the words. */
  named?: true;
}
export interface SaidResult { groups: SaidGroup[]; messages: number }

/** A word starts here, so "port" at "port" counts for more than at "report". */
const startsWord = (low: string, at: number) => at === 0 || !/[\p{L}\p{N}]/u.test(low[at - 1] ?? "");

function scoreOf(l: SaidLine, terms: readonly string[], whole: string): number {
  let score = terms.length > 1 && l.low.includes(whole) ? 6 : 0;
  for (const t of terms) { const at = l.low.indexOf(t); if (at >= 0) score += startsWord(l.low, at) ? 3 : 1; }
  // Said in few words is more likely to be about it.
  return score + (l.text.length < 400 ? 1 : 0);
}

const flat = (s: string) => s.replace(/\s+/g, " ").trim();
/** The part of a message that shows the words, on one line. */
export function saidExcerpt(l: SaidLine, terms: readonly string[], max = 200): string {
  const text = flat(l.who === "agent" ? plainWords(l.text) : l.text), low = text.toLowerCase(), here = terms.filter((t) => low.includes(t));
  if (here.length) return searchSnippet([text], here, max);
  const inFile = l.files?.find((f) => terms.some((t) => f.toLowerCase().includes(t)));
  if (inFile) return inFile;
  return text.length > max ? `${text.slice(0, max).replace(/\s+\S*$/, "")}…` : text || l.files?.join(", ") || "";
}

/**
 * The messages that hold every word, by chat. A chat whose words are spread over several messages comes after those that hold them
 * in one, with the messages that hold most; one with them only in its name comes last. With filters and no words: every message
 * the filters let through.
 */
export function searchSaid(chats: readonly ConversationSummary[], said: ReadonlyMap<string, SaidChat>, query: string, f: SaidFilters, sort: SaidSort, now: number): SaidResult {
  const terms = saidTerms(query), whole = terms.join(" "), since = sinceOf(f.when, now);
  if (!terms.length && !filtersOn(f)) return { groups: [], messages: 0 };
  const ranked: { g: SaidGroup; score: number; first: number; last: number }[] = [];
  let messages = 0;
  for (const chat of chats) {
    if (!chatPasses(chat, f, now)) continue;
    const lines = said.get(chat.id)?.lines ?? [], hits: SaidHit[] = [];
    const title = (chat.title ?? "").toLowerCase(), titled = terms.length > 0 && terms.every((t) => title.includes(t));
    const take = (line: SaidLine, index: number) => { hits.push({ line, index, excerpt: "", score: scoreOf(line, terms, whole) }); };
    lines.forEach((l, i) => { if (linePasses(l, f, since) && terms.every((t) => l.low.includes(t))) take(l, i); });
    let apart = false;
    if (!hits.length && terms.length > 1) {
      const open = lines.map((l, i) => ({ l, i })).filter(({ l }) => linePasses(l, f, since));
      if (terms.every((t) => title.includes(t) || open.some(({ l }) => l.low.includes(t))) && !titled) {
        const count = (l: SaidLine) => terms.filter((t) => l.low.includes(t)).length;
        const most = open.filter(({ l }) => count(l) > 0).sort((a, b) => count(b.l) - count(a.l) || b.l.at - a.l.at).slice(0, 3);
        for (const { l, i } of most) take(l, i);
        apart = hits.length > 0;
      }
    }
    if (!hits.length && !(titled && f.who === "all" && f.has === "any")) continue;
    messages += hits.length;
    hits.sort((a, b) => (sort === "oldest" ? a.line.at - b.line.at : sort === "newest" ? b.line.at - a.line.at : b.score - a.score || b.line.at - a.line.at));
    const times = hits.map((h) => h.line.at), best = Math.max(0, ...hits.map((h) => h.score));
    ranked.push({
      g: { chat, hits, ...(apart ? { apart: true as const } : {}), ...(hits.length ? {} : { named: true as const }) },
      score: best + (titled ? 5 : 0) + Math.min(3, Math.log2(hits.length + 1)) - (apart ? 20 : 0), first: Math.min(chat.updatedAt, ...times), last: hits.length ? Math.max(...times) : chat.updatedAt,
    });
  }
  // By the day for the best match, so of two chats that say it alike the newer one leads.
  ranked.sort((a, b) => (sort === "oldest" ? a.first - b.first : sort === "newest" ? b.last - a.last : b.score - a.score || b.last - a.last));
  return { groups: ranked.map((r) => r.g), messages };
}

/** What the find bar of the chat looks for when a result is opened: the words as typed if the message has them so, else its longest. */
export function findFor(line: SaidLine, query: string): string {
  const terms = saidTerms(query), whole = terms.join(" "), text = line.low;
  if (whole && text.includes(whole)) return whole;
  return [...terms].sort((a, b) => b.length - a.length).find((t) => text.includes(t)) ?? "";
}

export const RECENT_MOST = 8;
/** The searches kept, newest first, one of each. */
export function withRecent(list: readonly string[], query: string): string[] {
  const q = flat(query).slice(0, 120);
  return q.length < 2 ? [...list] : [q, ...list.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, RECENT_MOST);
}
export const readRecent = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).slice(0, RECENT_MOST) : []);
