// Finding an app by what it does. A person types what they need ("rent", "words to learn", "birthday"), not an app's name, so the
// search reads an app's name, its description, everyday words for what it helps with, and the titles of the things it can do. Best
// match first, and a card whose name does not show the match says why it is there. Pure; nothing typed here is stored or sent.
import { everydayWords, meantFirst, meets, plainer, queryWords, wordsOf } from "../../state/appWords";
import { meantWord, variantsOf } from "../../state/words";
import type { RichEntry } from "./logic";

export { queryWords };

/** The everyday words for what an app helps with (state/appWords.ts). */
export const helpsWith = (e: Pick<Findable, "packageId" | "id" | "keywords">): string[] => everydayWords(e.packageId ?? e.id, e.keywords);

/** What an app says about the things it can do is written for the agent too: past this many characters a card no longer shows the match. */
const CARD_CHARS = 110;

export interface Findable {
  name: string; packageId?: string; id?: string; description?: string; summary?: string | null; publisher?: string; keywords?: string[]; manifest?: unknown;
}
/** `why`: the reason to show when neither the name nor the card's own text shows it. */
export interface Found { rank: number; why?: string }

const lower = (s: string | null | undefined) => s?.toLowerCase() ?? "";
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

/** How well an app answers a search (0 is best), or undefined when some word of it is nowhere. Words that are nowhere as typed
 *  are looked for in plainer ones ("bday", "expense tracker"), just behind an app that has them as typed. */
export function findIn(e: Findable, query: string): Found | undefined {
  const q = lower(query.trim());
  if (!q) return { rank: 0 };
  const name = lower(e.name);
  if (name.startsWith(q)) return { rank: 0 };
  if (name.includes(q)) return { rank: 1 };
  const words = queryWords(q);
  if (!words.length) return undefined;
  const lead = meantFirst(e.packageId ?? e.id, words);
  const typed = findWords(e, q, words);
  if (typed && typed.rank < 3) return lead ? { ...typed, rank: 0 } : typed;
  const other = plainer(words);
  const plain = other ? findWords(e, other.join(" "), other) : undefined;
  const found = plain && (!typed || plain.rank + 0.5 < typed.rank) ? { ...plain, rank: plain.rank + 0.5 } : typed;
  return found && lead ? { ...found, rank: 0 } : found;
}

/** What was meant when no app answers a search and a slip explains it ("recipie", "warrenty"), or null. */
export function meantSearch(entries: readonly Findable[], query: string): string | null {
  const typed = queryWords(query);
  if (!typed.length || entries.some((e) => findIn(e, query))) return null;
  const known = new Map<string, number>();
  for (const e of entries) for (const text of [e.name, ...helpsWith(e)]) for (const w of wordsOf(text)) for (const x of w.endsWith("s") ? [w, ...variantsOf(w)] : [w]) known.set(x, 1); // one of it too: "recipe"
  const meant = typed.map((w) => (entries.some((e) => findIn(e, w)) ? w : meantWord(w, known) ?? w)).join(" ");
  return meant !== typed.join(" ") && entries.some((e) => findIn(e, meant)) ? meant : null;
}

function findWords(e: Findable, q: string, words: readonly string[]): Found | undefined {
  const says = e.summary || e.description || "";
  const id = lower(e.packageId ?? e.id);
  const helps = helpsWith(e);
  const titles = actionTitles(e);
  // One field that holds every word is a better answer than words spread over several.
  const all = (text: string) => words.every((w) => holds(text, w));
  if (all(e.name)) return { rank: 1 };
  // Exactly what it helps with ("savings") before a description that only holds another form of the word ("save").
  if (helps.includes(q) && !wordsOf(lower(says)).includes(q)) return { rank: 1.9, why: `Helps with ${q}` };
  if (all(says)) {
    const shown = all(says.slice(0, CARD_CHARS));
    return { rank: 2, ...(shown ? {} : { why: `“${around(says, words)}”` }) };
  }
  // The words and nothing more ("expenses") before a longer way to say something else ("shared expenses").
  const help = helps.find((h) => all(h) && queryWords(h).length <= words.length) ?? helps.find(all);
  if (help) return { rank: queryWords(help).length <= words.length ? 2 : 2.2, why: `Helps with ${help}` };
  // Each word names something it helps with ("subscription renewal").
  const each = words.map((w) => helps.find((h) => holds(h, w)));
  if (each.every((h) => h)) return { rank: 2.4, why: `Helps with ${[...new Set(each)].slice(0, 2).join(" and ")}` };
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
