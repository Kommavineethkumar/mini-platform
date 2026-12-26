// What somebody wants to keep from a book, a series or a podcast while they are at it: a thought, or a line in its own words, with the
// page or episode it belongs to. Kept beside the title, not in it, so that a long list stays quick to read. Pure.
import { isDay } from "./days";
import { fold, problem } from "./title";

export interface Thought { id: string; text: string; /** The day it was written down. */ on: string; /** Where in it: "Page 143". */ at?: string; /** The words are its own, not the person's. */ quote?: true }
/** So many with so much text stay under what one record may hold. */
export const THOUGHTS_MAX = 150, THOUGHT_MAX = 2000, AT_MAX = 60;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** What is stored, with anything odd left out. */
export function readThoughts(v: unknown): Thought[] {
  return isObj(v) && Array.isArray(v.items) ? v.items.flatMap((x: unknown): Thought[] => (isObj(x) && typeof x.id === "string" && typeof x.text === "string" && x.text.trim() ? [{ id: x.id, text: x.text, on: isDay(x.on) ? x.on : "2000-01-01", ...(typeof x.at === "string" && x.at ? { at: x.at } : {}), ...(x.quote === true ? { quote: true as const } : {}) }] : [])) : [];
}

export interface ThoughtFields { text?: unknown; at?: unknown; quote?: unknown }
/** With what was given: a field left out stays. */
export function withThought(t: Thought, f: ThoughtFields): Thought {
  const next: Thought = { ...t };
  if (f.text !== undefined) {
    next.text = typeof f.text === "string" ? f.text.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]/gu, "").trim() : "";
    if (next.text.length > THOUGHT_MAX) throw problem(`One can be at most ${THOUGHT_MAX} characters. This is ${next.text.length}.`);
  }
  // Marks around a whole line say that it is a quote, and are drawn where it is shown.
  const marked = f.quote === undefined && !t.text ? /^[“"«]([^“”"«»]+)[”"»]$/.exec(next.text) : null;
  if (marked?.[1]) { next.text = marked[1].trim(); next.quote = true; }
  if (!next.text) throw problem("Write down what you want to keep first.");
  if (f.at !== undefined) { const at = typeof f.at === "string" ? f.at.replace(/[\s\p{Cc}]+/gu, " ").trim() : ""; if (at.length > AT_MAX) throw problem(`Where it is can be at most ${AT_MAX} characters.`); if (at) next.at = at; else delete next.at; }
  if (f.quote !== undefined) { if (f.quote === true) next.quote = true; else delete next.quote; }
  return next;
}
/** As a change would give them: what an Undo puts back. */
export const thoughtFields = (t: Thought): { text: string; at: string; quote: boolean } => ({ text: t.text, at: t.at ?? "", quote: !!t.quote });

/** The last written first. */
export const latestFirst = (all: readonly Thought[]): Thought[] => all.map((t, i) => [t, i] as const).sort(([a, i], [b, j]) => (a.on < b.on ? 1 : a.on > b.on ? -1 : j - i)).map(([t]) => t);
export const holds = (t: Thought, query: string): boolean => { const all = fold(`${t.text}\n${t.at ?? ""}`); return fold(query).split(/\s+/).filter(Boolean).every((w) => all.includes(w)); };
/** One title's as text, in the order they were written. */
export const thoughtsText = (name: string, all: readonly Thought[]): string => [name, ...all.map((t) => `${t.quote ? `“${t.text}”` : t.text}${t.at ? ` (${t.at.charAt(0).toLowerCase()}${t.at.slice(1)})` : ""}`)].join("\n\n");
