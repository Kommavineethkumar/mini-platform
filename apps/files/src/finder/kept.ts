// Find a file (Labs): searches a person kept, with their names. Up to twenty for each workspace, in the app's own storage. Only the
// question is kept, never what it found.
import { normalizePath } from "../policy";
import type { Clock } from "./dates";
import { KINDS, SIZES, kindWord, plainName, whenOf, type KindPick, type Query, type WhenPick } from "./model";
import { understand } from "./phrases";

/** What is asked: the text as typed, and what was chosen beside it. */
export interface Asked { text: string; kinds: KindPick[]; when?: WhenPick; /** An id of SIZES. */ size?: string }
export interface Kept extends Asked { id: string; name: string; /** The folder it looks in. */ root: string }
export const KEPT_KEY = "files:searches";
export const MAX_KEPT = 20;
export const MAX_NAME = 80;
const MAX_TEXT = 300;

export const noFilters = (a: Asked): boolean => !a.text.trim() && !a.kinds.length && !a.when && !a.size;
/** What is looked for: what the text says, and beside it what was chosen. */
export function queryOf(a: Asked, clock: Clock): Query {
  const p = understand(a.text, clock);
  // A word that was read as a kind, a time or a size may be a word of the file's name after all ("Video script.docx").
  const named = p.taken.length && p.words.length && !a.kinds.length && !a.when && !a.size ? plainName(a.text) : "";
  return {
    words: p.words.map((w) => w.text), kinds: p.kinds.length ? p.kinds : a.kinds, when: p.when ?? (a.when && whenOf(a.when, clock)), size: p.size ?? SIZES.find((s) => s.id === a.size)?.size,
    ...(named ? { named } : {}),
  };
}
const shape = (a: Asked & { root: string }) => JSON.stringify([a.text.replace(/\s+/g, " ").trim().toLowerCase(), [...a.kinds].sort(), a.when ?? null, a.size ?? null, a.root]);
export const sameSearch = (a: Asked & { root: string }, b: Asked & { root: string }): boolean => shape(a) === shape(b);
/** The list with one more, the newest first; nothing when it is full. */
export const addKept = (all: readonly Kept[], one: Kept): Kept[] | undefined => { const rest = all.filter((k) => k.id !== one.id); return rest.length >= MAX_KEPT ? undefined : [one, ...rest]; };

const text = (value: unknown, most: number): string | undefined => typeof value === "string" && value.length <= most ? value : undefined;
const pickOf = (value: unknown): WhenPick | undefined => {
  const w = value as { t?: unknown; date?: unknown; from?: unknown; to?: unknown } | null | undefined, day = (x: unknown): x is string => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x);
  if (w?.t === "today" || w?.t === "week" || w?.t === "month" || w?.t === "year") return { t: w.t };
  if (w?.t === "before" && day(w.date)) return { t: "before", date: w.date };
  return w?.t === "between" && day(w.from) && day(w.to) ? { t: "between", from: w.from, to: w.to } : undefined;
};
/** What storage holds, as far as it can be used. */
export function readKept(value: unknown): Kept[] {
  const items = (value as { items?: unknown } | null | undefined)?.items;
  if (!Array.isArray(items)) return [];
  return items.slice(0, MAX_KEPT).flatMap((item): Kept[] => {
    const i = item as Record<string, unknown> | null, id = text(i?.id, 80), name = text(i?.name, MAX_NAME)?.trim(), typed = text(i?.text, MAX_TEXT);
    if (!i || !id || !name || typed === undefined) return [];
    const kinds = (Array.isArray(i.kinds) ? i.kinds : []).filter((k): k is KindPick => typeof k === "string" && (KINDS.some((x) => x.id === k) || /^\.[a-z0-9]{1,5}$/.test(k)));
    const when = pickOf(i.when), size = SIZES.find((s) => s.id === i.size)?.id;
    let root = "";
    try { root = normalizePath(i.root); } catch { /* Then it looks everywhere here. */ }
    return [{ id, name, text: typed, kinds, root, ...(when ? { when } : {}), ...(size ? { size } : {}) }];
  });
}

/** The rows `readKept` leaves out, to be kept beside the ones it reads. Undefined when none of it can be read: nothing may be written over it then. */
export function oddKept(value: unknown): unknown[] | undefined {
  if (value === undefined || value === null) return [];
  const items = (value as { items?: unknown }).items;
  return Array.isArray(items) ? items.filter((item) => item && !readKept({ items: [item] }).length) : undefined;
}

const small = (label: string) => /^[A-Z]{2}|^(Word|Excel|PowerPoint|Markdown) /.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1);
/** A search in a few words: “invoice”, spreadsheets, this week. */
export function summaryOf(a: Asked, clock: Clock): string {
  const p = understand(a.text, clock), kinds = p.kinds.length ? p.kinds : a.kinds, when = p.when ?? (a.when && whenOf(a.when, clock)), size = p.size ?? SIZES.find((s) => s.id === a.size)?.size;
  return [...(p.words.length ? [`“${p.words.map((w) => w.text).join(" ")}”`] : []), ...(kinds.length ? [kinds.map((k) => small(kindWord(k))).join(" or ")] : []), ...(when ? [relative(when.label)] : []), ...(size ? [small(size.label)] : [])].join(", ");
}
const relative = (label: string) => /^(Today|Yesterday|This|Last|Since|Before|After|Until|A few|A couple|About)/.test(label) ? small(label) : label;
/** A name to begin with: what was typed, else the filters in words. */
export function nameFor(a: Asked, clock: Clock): string {
  const said = a.text.replace(/\s+/g, " ").trim() || summaryOf(a, clock);
  return `${said.charAt(0).toUpperCase()}${said.slice(1)}`.slice(0, MAX_NAME);
}
