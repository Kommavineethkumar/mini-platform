// Finding an app by what it does. A person types what they need ("rent", "words to learn", "birthday"), not an app's name, so the
// search reads an app's name, its description, everyday words for what it helps with, and the titles of the things it can do. Best
// match first, and a card whose name does not show the match says why it is there. Pure; nothing typed here is stored or sent.
import type { RichEntry } from "./logic";

/** Everyday words for Mini's own apps that their descriptions do not use, by the last part of the id. Another maker's come from `keywords`. */
const HELPS: Readonly<Record<string, readonly string[]>> = {
  agent: ["ai assistant", "chatbot", "questions", "help"],
  belongings: ["inventory", "receipts", "guarantee", "lost things", "insurance", "home"],
  bills: ["rent", "subscriptions", "electricity", "insurance", "loans", "phone bill", "due dates", "money"],
  browser: ["internet", "websites", "bookmarks", "google"],
  builder: ["make an app", "create an app", "no code"],
  canvas: ["drawing", "whiteboard", "diagrams"],
  capital: ["time tracking", "planner", "hours", "focus"],
  checkin: ["standup", "status updates", "team"],
  chores: ["cleaning", "laundry", "housework", "maintenance", "reminders", "home"],
  cookbook: ["recipes", "food", "meals", "groceries", "cooking", "dinner"],
  creative: ["brainstorming", "ideas", "voting", "workshop"],
  dashboard: ["home screen", "widgets", "overview"],
  editor: ["programming", "source code", "text files"],
  files: ["documents", "folders", "photos", "backup"],
  flashcards: ["words to learn", "vocabulary", "languages", "studying", "exams", "memory", "school"],
  focus: ["pomodoro", "concentration", "timer", "breaks"],
  habits: ["exercise", "routines", "streaks", "health", "water", "goals"],
  keepintouch: ["birthdays", "friends", "family", "contacts", "gifts", "anniversaries"],
  notes: ["writing", "to-do list", "journal", "diary", "lists"],
  reader: ["books", "documents", "ebooks", "articles"],
  recipes: ["automation", "routines", "shortcuts"],
  remote: ["phone", "mobile", "remote control"],
  schedule: ["calendar", "appointments", "events", "meetings"],
  sharedcosts: ["splitting bills", "roommates", "flatmates", "group trips", "debts", "money"],
  spending: ["budget", "expenses", "money", "groceries", "savings"],
  sysmon: ["performance", "slow computer", "battery"],
  tables: ["spreadsheet", "excel", "csv", "figures", "totals"],
  teamboard: ["to-do list", "projects", "kanban", "tickets"],
  terminal: ["command line", "shell", "ssh"],
  trips: ["travel", "flights", "hotels", "holiday", "vacation", "packing list", "itinerary"],
  vault: ["passwords", "logins", "two-step codes", "security"],
  voice: ["dictation", "speaking", "microphone", "read aloud"],
};

/** The everyday words for what an app helps with: its maker's keywords, then Mini's own list. */
export const helpsWith = (e: Pick<Findable, "packageId" | "id" | "keywords">): string[] =>
  [...(e.keywords ?? []), ...(HELPS[/^dev\.mini\.([a-z0-9-]+)$/.exec(e.packageId ?? e.id ?? "")?.[1] ?? ""] ?? [])];

/** Words that carry nothing to look for; a search made only of these is taken as it is. */
const SMALL = new Set("a an and app apps are at by can do find for from get how i in is it me my of on or something that the thing things to track what when where which who with".split(" "));
/** What an app says about the things it can do is written for the agent too: past this many characters a card no longer shows the match. */
const CARD_CHARS = 110;

export interface Findable {
  name: string; packageId?: string; id?: string; description?: string; summary?: string | null; publisher?: string; keywords?: string[]; manifest?: unknown;
}
/** `why`: the reason to show when neither the name nor the card's own text shows it. */
export interface Found { rank: number; why?: string }

const lower = (s: string | null | undefined) => s?.toLowerCase() ?? "";
/** "To-do", "to do" and "todos" are one word here: apart, both halves say nothing. */
const wordsOf = (s: string) => lower(s).replace(/\bto[- ]?dos?\b/g, "todo").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** The words of a search worth looking for. */
export const queryWords = (q: string): string[] => { const all = wordsOf(q); const kept = all.filter((w) => !SMALL.has(w)); return kept.length ? kept : all; };

/** A typed word meets a written one when either begins the other, so "birthday" finds "birthdays" and "cooking" finds "cook". */
const meets = (typed: string, written: string) => written.startsWith(typed) || (written.length >= 4 && typed.startsWith(written) && typed.length - written.length <= 3);
const holds = (text: string, typed: string) => wordsOf(text).some((w) => meets(typed, w));

const actionTitles = (e: Findable): string[] => {
  const list = (e.manifest as { actions?: unknown } | null | undefined)?.actions;
  return Array.isArray(list) ? list.map((a) => (a as { title?: unknown } | null)?.title).filter((t): t is string => typeof t === "string" && !/\bwidget\b/i.test(t)) : [];
};

/** The part of a long description around the first match, whole words only. */
function around(text: string, words: readonly string[]): string {
  const parts = text.split(/\s+/);
  const at = parts.findIndex((p) => words.some((w) => holds(p, w)));
  const from = Math.max(0, at - 3), to = Math.min(parts.length, at + 5);
  return `${from > 0 ? "…" : ""}${parts.slice(from, to).join(" ").replace(/[,.;:]$/, "")}${to < parts.length ? "…" : ""}`;
}

/** How well an app answers a search (0 is best), or undefined when some word of it is nowhere. */
export function findIn(e: Findable, query: string): Found | undefined {
  const q = lower(query.trim());
  if (!q) return { rank: 0 };
  const name = lower(e.name);
  if (name.startsWith(q)) return { rank: 0 };
  if (name.includes(q)) return { rank: 1 };
  const words = queryWords(q);
  if (!words.length) return undefined;
  const says = e.summary || e.description || "";
  const id = lower(e.packageId ?? e.id);
  const helps = helpsWith(e);
  const titles = actionTitles(e);
  // One field that holds every word is a better answer than words spread over several.
  const all = (text: string) => words.every((w) => holds(text, w));
  if (all(e.name)) return { rank: 1 };
  if (all(says)) {
    const shown = all(says.slice(0, CARD_CHARS));
    return { rank: 2, ...(shown ? {} : { why: `“${around(says, words)}”` }) };
  }
  const help = helps.find(all);
  if (help) return { rank: 2, why: `Helps with ${help}` };
  const title = titles.find(all);
  if (title) return { rank: 3, why: `Can do: ${title}` };
  if (e.description && e.description !== says && all(e.description)) return { rank: 3, why: `“${around(e.description, words)}”` };
  // An exact id or a maker's name, for someone who has one.
  if (lower(e.publisher).includes(q) || id.includes(q)) return { rank: 5 };
  if (!words.every((w) => [e.name, says, e.description ?? "", ...helps, ...titles].some((t) => holds(t, w)))) return undefined;
  const also = helps.filter((h) => words.some((w) => holds(h, w)));
  const first = also[0] ?? titles.find((t) => words.some((w) => holds(t, w)));
  return { rank: 4, ...(also.length ? { why: `Helps with ${also.slice(0, 2).join(" and ")}` } : first ? { why: `Can do: ${first}` } : {}) };
}

/** The part of a text a search meets, as [start, end] pairs, to mark it. A whole phrase first, else each word of it. */
export function hitsIn(text: string, query: string | undefined): [number, number][] {
  const q = lower(query?.trim());
  if (!q) return [];
  const at = lower(text).indexOf(q);
  if (at >= 0 && (at === 0 || !/[\p{L}\p{N}]/u.test(text.charAt(at - 1)))) return [[at, at + q.length]];
  const words = queryWords(q);
  return [...text.matchAll(/[\p{L}\p{N}]+/gu)].flatMap((m): [number, number][] => {
    const w = words.find((x) => meets(x, m[0].toLowerCase()));
    return w ? [[m.index, m.index + Math.min(w.length, m[0].length)]] : [];
  });
}

export const whyFound = (e: Findable, query: string | undefined): string | undefined => (query?.trim() ? findIn(e, query)?.why : undefined);

/** The better answers first; apps that answer equally well keep the order they came in. */
export const bestFirst = <T extends Findable & Partial<RichEntry>>(entries: readonly T[], query: string): T[] =>
  entries.map((e, i) => ({ e, i, rank: findIn(e, query)?.rank ?? 9 })).sort((a, b) => a.rank - b.rank || a.i - b.i).map((x) => x.e);
