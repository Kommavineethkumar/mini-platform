// Passages the team points each other to: words on a page of the team reading list that somebody marked for the others, with what they
// say about them. The pure part: what may leave this computer, what is believed of what comes in, and which passages belong to which
// page. The changes are in ../teamPassages.ts, the dialog in ui/TeamPassageDialog.tsx, the line over a page in ui/TeamPageNote.tsx.
//
// Only what the person read in the dialog and pressed Point out on is shared: the words they had selected, their own words, and the
// page's address as the reading list has it. Whether anybody looked at a passage is told to nobody.
//
// It lives in the reading list's room (core/teamPages.ts), one entry for each passage (`q:<page>:<id>`), so two people who mark a
// page at once never undo each other.
import type { CollabEntry } from "@mini/types";
import { laterKey, plainLine } from "./readLater";
import { isObj, isPerson, isText, isTime, type Person, type TeamRow } from "./teamPages";

/** The row in every menu on selected words. */
export const POINT_OUT_LABEL = "Point this out to the team…";

/** On all pages together, and on one of them. */
export const TEAM_PASSAGES_MAX = 300;
export const PAGE_PASSAGES_MAX = 20;
export const QUOTE_MAX = 600;
export const SAY_MAX = 300;

export interface TeamPassage { v: 1; quote: string; say?: string; at: number; by: Person }

const PASSAGE_ID = /^q:([A-Za-z0-9_-]{4,64}):([A-Za-z0-9_-]{4,64})$/;
/** `page` is the page's own entry id, `p:<page>`. */
export const passageEntryId = (page: string, id: string) => `q:${page.slice(2)}:${id}`;
/** The entry id of the page a passage is on, or undefined for any other entry. */
export const pageOfPassage = (entry: string): string | undefined => { const page = PASSAGE_ID.exec(entry)?.[1]; return page && `p:${page}`; };

/** The selected words as the team gets them: one line, cut at a word when they are long. */
export function cleanQuote(raw: string): { quote: string; cut: boolean } {
  const all = plainLine(raw);
  if (all.length <= QUOTE_MAX) return { quote: all, cut: false };
  const head = all.slice(0, QUOTE_MAX), at = head.lastIndexOf(" ");
  // Never half of a character that takes two.
  return { quote: (at > QUOTE_MAX / 2 ? head.slice(0, at) : head).replace(/[\ud800-\udbff]$/, "").trim(), cut: true };
}
export const cleanSay = (s: string): string => plainLine(s).slice(0, SAY_MAX).trim();

export const isQuote = (v: unknown): v is string => isText(v, QUOTE_MAX) && v !== "" && plainLine(v) === v;
const isPassage = (v: unknown): v is TeamPassage => isObj(v) && v.v === 1 && isQuote(v.quote)
  && (v.say === undefined || (isText(v.say, SAY_MAX) && v.say !== "" && cleanSay(v.say) === v.say)) && isTime(v.at) && isPerson(v.by);

/** What is wrong with a passage, null when nothing is, or undefined when the id is not one of theirs. */
export function teamPassageProblem(id: string, value: unknown): string | null | undefined {
  if (!id.startsWith("q:")) return undefined;
  return PASSAGE_ID.test(id) && isPassage(value) ? null : "That is not a passage on a page of the reading list.";
}

/** When an entry that is gone was taken away, as the room knows it. Undefined when it no longer says. */
export type GoneAt = (id: string) => number | undefined;
/** Long enough since: an entry that was on `on` may go. Words from last week on a page that went a minute ago stay, for its Undo. */
export const goneLong = (on: string, written: number, now: number, goneAt: GoneAt | undefined, after = 3_600_000): boolean => now - Math.max(written, goneAt?.(on) ?? 0) > after;

export interface TeamPassageRow extends TeamPassage { id: string; mine: boolean; pending: boolean }
export type TeamPassages = Readonly<Record<string, readonly TeamPassageRow[]>>;

/** The row each page's entry is drawn as, by the entry's id: two people who added a page at once have an entry each and one row. */
export function pageRows(entries: readonly CollabEntry<unknown>[], rows: readonly TeamRow[]): ReadonlyMap<string, string> {
  const byAddress = new Map(rows.map((r) => [laterKey(r.url), r.id])), out = new Map<string, string>();
  for (const e of entries) {
    const row = e.id.startsWith("p:") && isObj(e.value) && typeof e.value.url === "string" ? byAddress.get(laterKey(e.value.url)) : undefined;
    if (row) out.set(e.id, row);
  }
  return out;
}

/**
 * The passages on each page of the list, by the page's id, in the order they were marked. An entry counts only as what the Portal says
 * its writer wrote, as on the list itself. A page that two people added at once is one row there, so the passages on either are here
 * together; those on a page that is gone are left out.
 */
export function teamPassageRows(entries: readonly CollabEntry<unknown>[], rows: readonly TeamRow[], me: string | undefined): TeamPassages {
  const pageOf = pageRows(entries, rows);
  const out: Record<string, TeamPassageRow[]> = {};
  for (const e of entries) {
    const on = pageOfPassage(e.id), page = on && pageOf.get(on);
    if (!page || !isPassage(e.value) || e.value.by.id !== e.by) continue;
    const row = { ...e.value, id: e.id, mine: e.by === me, pending: !!e.pending }, held = out[page];
    if (held) held.push(row); else out[page] = [row];
  }
  for (const [page, list] of Object.entries(out)) out[page] = list.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)).slice(0, PAGE_PASSAGES_MAX);
  return out;
}

/** My passages on pages that left the list long enough ago that nobody is about to put the page back. */
export const orphans = (entries: readonly CollabEntry<unknown>[], me: string, now: number, goneAt?: GoneAt): string[] => {
  const pages = new Set(entries.filter((e) => e.id.startsWith("p:")).map((e) => e.id));
  return entries.filter((e) => { const on = pageOfPassage(e.id); return !!on && !pages.has(on) && e.by === me && isPassage(e.value) && goneLong(on, e.value.at, now, goneAt); }).map((e) => e.id);
};

/** The words in a line of a list or a sentence: cut at a word, with an ellipsis when something is left out. */
export function shortQuote(quote: string, max: number): string {
  if (quote.length <= max) return quote;
  const head = quote.slice(0, max - 1), at = head.lastIndexOf(" ");
  return `${(at > max / 2 ? head.slice(0, at) : head).replace(/[\ud800-\udbff]$/, "").replace(/[\s,;:.]+$/, "")}…`;
}
