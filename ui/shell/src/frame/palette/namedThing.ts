// A question that names a thing of the person's own without "@": "summarise Budget for spring", "what does "Trip plan" say".
// The launcher then offers to add that thing, as a second row that waits: the question goes as typed unless the person picks it.
// Pure: where a name stands in the words, and which thing is called exactly that. useMention.ts looks for it.
import type { ActionInfo } from "@mini/types";
import type { CrossHit } from "../../state/crossSearch";
import type { PaletteItem } from "../../state/rank";
import { fold } from "../../state/words";
import type { PaletteGroup } from "./bar";
import { kindOf, offered } from "./mention";

/** A name in the question, and where it stands with its quotes. */
export interface Named { start: number; end: number; name: string }

const NAME_MIN = 3, NAME_MAX = 80;
const QUOTED = /(?<![\p{L}\p{N}])(?:"([^"\n]+)"|“([^”\n]+)”|«([^»\n]+)»|'([^'\n]+)'(?![\p{L}\p{N}])|‘([^’\n]+)’)/u;
const KIND = String.raw`(?:note|file|document|doc|task|event|chat|tab|bookmark|page)`;
/** Words in front of what is to be worked on. */
const ASKED: readonly RegExp[] = [
  new RegExp(String.raw`^\s*(?:please\s+)?(?:translate|explain|summari[sz]e|sum\s+up|rewrite|rephrase|reword|paraphrase|simplify|proofread|shorten)\s+(?:(?:the|my|our)\s+)?(?:${KIND}\s+(?:(?:called|named)\s+)?)?`, "i"),
  /^\s*what(?:['’]s|\s+is)\s+in\s+(?:(?:the|my|our)\s+)?/i,
  /^\s*what\s+does\s+(?:(?:the|my|our)\s+)?(?=.+\s+say\b)/i,
];
/** Words after it that say how, and are no part of a name. */
const HOW = new RegExp(String.raw`(?:\s+${KIND})?(?:\s+(?:for\s+me|briefly|shortly|please|say\b.*|(?:in|to|into)\s+(?:(?:a\s+few|one|two|three|\d+|plain|simple|short|bullets?)\b.*|\p{L}+)|as\s+.+))?\s*[?.!]*\s*$`, "iu");

/** What the question may be naming, the surest reading first. */
export function namesIn(text: string): Named[] {
  const out: Named[] = [];
  const add = (start: number, end: number, name: string) => { const n = name.trim(); if (n.length >= NAME_MIN && n.length <= NAME_MAX && !out.some((o) => o.name === n)) out.push({ start, end, name: n }); };
  const q = QUOTED.exec(text), inside = q?.slice(1).find((x) => x !== undefined);
  if (q && inside) {
    if (/[\p{L}\p{N}]/u.test(text.slice(0, q.index) + text.slice(q.index + q[0].length))) add(q.index, q.index + q[0].length, inside);
    return out;
  }
  const lead = ASKED.map((r) => r.exec(text)?.[0].length ?? 0).find((n) => n > 0);
  if (!lead) return out;
  // "Budget in detail" may be the whole name, so it is tried as it stands before the words that may only say how are taken off.
  const all = text.slice(lead).replace(/\s*[?.!]*\s*$/, "");
  add(lead, lead + all.length, all);
  const how = HOW.exec(text.slice(lead));
  if (how?.index) add(lead, lead + how.index, text.slice(lead, lead + how.index));
  return out;
}

const SUGGEST = "mention:named:";
export interface Suggested { hit: CrossHit; at: Named }
const same = (a: string, b: string): boolean => { const one = (s: string) => fold(s).trim().replace(/\s+/g, " "); return one(a) === one(b); };

/** The one thing that is called exactly what the question names, of those that may go with one. A guess by a slip is no name. */
export function thingNamed(names: readonly Named[], found: readonly CrossHit[], actions: readonly ActionInfo[]): Suggested | null {
  for (const at of names) {
    const hit = offered(at.name, found.filter((h) => !h.close && same(h.title, at.name)), [], actions)[0];
    if (hit) return { hit, at };
  }
  return null;
}

export const suggestRow = (it: PaletteItem, s: Suggested): PaletteItem => ({ id: `${SUGGEST}${s.hit.id}`, kind: "view", title: `Add “${it.title}” to your question`, sub: kindOf(s.hit), icon: it.icon, data: { mention: s.hit, at: s.at } });
/** Where the name stands that a suggested row would replace. */
export const suggestedAt = (it: PaletteItem | undefined): Named | null => (it?.id.startsWith(SUGGEST) ? (it.data as { at: Named }).at : null);

/** The row as the second of the ways to ask; nowhere when nothing is there to ask. */
export function placeSuggested(groups: readonly PaletteGroup[], row: PaletteItem | null): PaletteGroup[] {
  const at = row ? groups.findIndex((g) => g.items.some((i) => i.id === "agent:ask" || i.id === "agent:here")) : -1;
  return groups.map((g, i) => (i === at && row ? { ...g, items: [...g.items.slice(0, 1), row, ...g.items.slice(1)] } : g));
}
