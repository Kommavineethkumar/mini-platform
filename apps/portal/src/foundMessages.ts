// What was written, found by its words (docs/design/collaboration-framework.md § Finding what was written). Pure.
import { previewText, type Names } from "@mini/sdk/conversations";
import type { Address } from "@mini/types";

export interface FoundMessage { conversation: string; /** The conversation's own title, as the portal keeps it. */ title: string; id: string; seq: number; from: Address; at: number; text: string; cutBefore: boolean; cutAfter: boolean }
export interface Found { matches: FoundMessage[]; names: Names; /** More matched than were asked for. */ more: boolean; /** Not everything was looked at. */ partial: boolean }

/** Shorter than this is still being typed: one letter is in nearly every message. */
export const LEAST = 2;
/** The longest search the portal takes. */
const LONGEST = 200;

/** What to look for, or nothing while there is too little of it. */
export const askedFor = (q: string): string => {
  const words = q.replace(/\s+/g, " ").trim(), n = [...words].length;
  return n < LEAST || n > LONGEST ? "" : words;
};

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export function parseFound(raw: unknown): Found {
  const r = isObj(raw) ? raw : {};
  const matches = (Array.isArray(r.matches) ? r.matches : []).flatMap((m): FoundMessage[] =>
    isObj(m) && typeof m.conversation === "string" && typeof m.id === "string" && typeof m.from === "string" && typeof m.text === "string" && Number.isSafeInteger(m.seq) && typeof m.at === "number"
      ? [{ conversation: m.conversation, title: typeof m.title === "string" ? m.title : "", id: m.id, seq: m.seq as number, from: m.from as Address, at: m.at, text: m.text, cutBefore: m.cutBefore === true, cutAfter: m.cutAfter === true }] : []);
  const names = Object.fromEntries(Object.entries(isObj(r.names) ? r.names : {}).filter(([, n]) => typeof n === "string")) as Names;
  return { matches, names, more: r.more === true, partial: r.partial === true };
}

export interface Piece { text: string; hit: boolean }
/** Room for this much before the first word found, so that word is on the first line of its row. */
const BEFORE = 24;
/** As much as a row's two lines can show. */
const ROW = 160;

/** The words found, marked, with a little of what stands around them. */
export function piecesOf(m: Pick<FoundMessage, "text" | "cutBefore" | "cutAfter">, asked: string, names: Names): Piece[] {
  const flat = previewText(m.text, names, Number.MAX_SAFE_INTEGER);
  const words = [...new Set(asked.toLowerCase().split(/\s+/).filter(Boolean))].sort((a, b) => b.length - a.length);
  const any = words.length ? new RegExp(words.map((w) => w.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&")).join("|"), "giu") : null;
  const first = any ? flat.search(any) : -1;
  // Cut before a whole word: "…chose Postgres", never "…ose Postgres".
  const gap = first > BEFORE ? flat.indexOf(" ", first - BEFORE) : -1;
  const from = gap >= 0 && gap < first ? gap + 1 : first > BEFORE ? first : 0;
  const end = flat.length - from > ROW ? from + ROW : flat.length, shown = flat.slice(from, end);
  const out: Piece[] = [];
  const put = (text: string, hit: boolean) => { if (text) out.push({ text, hit }); };
  let last = 0;
  if (from > 0 || m.cutBefore) put("…", false);
  for (const x of any ? shown.matchAll(any) : []) { put(shown.slice(last, x.index), false); put(x[0], true); last = x.index + x[0].length; }
  put(shown.slice(last) + (end < flat.length || m.cutAfter ? "…" : ""), false);
  return out;
}
