// Takeaways: what each person took from a page of the team reading list, in a sentence or two, so whoever has no time to read it gets the
// point and whoever reads it later knows what the others made of it. The pure part: what is believed of what comes in, and which
// takeaways belong to which page. The changes are in ../teamTakes.ts, the dialog in ui/TeamTakeDialog.tsx, the words in ui/TeamPages.tsx.
//
// Nothing is worked out from what somebody reads: a takeaway is only ever what its writer typed and pressed Share on.
//
// It lives in the reading list's room (core/teamPages.ts), one entry for each takeaway (`h:<page>:<id>`), and each person has one on a
// page: where the same person wrote two at once, on two computers, the newer one counts.
import type { CollabEntry } from "@mini/types";
import { plainLine } from "./readLater";
import { goneLong, pageRows, type GoneAt } from "./teamPassages";
import { isObj, isPerson, isText, isTime, type Person, type TeamRow } from "./teamPages";

/** On all pages together. */
export const TEAM_TAKES_MAX = 300;
export const TAKE_MAX = 400;

/** `at` is when it was last changed. */
export interface TeamTake { v: 1; take: string; at: number; by: Person }
export interface TeamTakeRow extends TeamTake { id: string; mine: boolean; pending: boolean }
export type TeamTakes = Readonly<Record<string, readonly TeamTakeRow[]>>;

const TAKE_ID = /^h:([A-Za-z0-9_-]{4,64}):[A-Za-z0-9_-]{4,64}$/;
/** `page` is the page's own entry id, `p:<page>`. */
export const takeEntryId = (page: string, id: string) => `h:${page.slice(2)}:${id}`;
/** The entry id of the page a takeaway is on, or undefined for any other entry. */
export const pageOfTake = (entry: string): string | undefined => { const page = TAKE_ID.exec(entry)?.[1]; return page && `p:${page}`; };

export const cleanTake = (s: string): string => plainLine(s).slice(0, TAKE_MAX).replace(/[\ud800-\udbff]$/, "").trim();
const isTake = (v: unknown): v is TeamTake => isObj(v) && v.v === 1 && isText(v.take, TAKE_MAX) && v.take !== "" && cleanTake(v.take) === v.take && isTime(v.at) && isPerson(v.by);

/** What is wrong with a takeaway, null when nothing is, or undefined when the id is not one of theirs. */
export function teamTakeProblem(id: string, value: unknown): string | null | undefined {
  if (!id.startsWith("h:")) return undefined;
  return TAKE_ID.test(id) && isTake(value) ? null : "That is not a takeaway from a page of the reading list.";
}

/** The takeaways of each page of the list, by its row's id, the oldest first. Only what the Portal says its writer wrote as themselves. */
export function teamTakeRows(entries: readonly CollabEntry<unknown>[], rows: readonly TeamRow[], me: string | undefined): TeamTakes {
  const pageOf = pageRows(entries, rows), out: Record<string, TeamTakeRow[]> = {};
  for (const e of entries) {
    const on = pageOfTake(e.id), page = on && pageOf.get(on);
    if (!page || !isTake(e.value) || e.value.by.id !== e.by) continue;
    const row = { ...e.value, id: e.id, mine: e.by === me, pending: !!e.pending }, held = out[page] ?? [], same = held.find((x) => x.by.id === e.by);
    if (same && same.at >= row.at) continue;
    out[page] = [...held.filter((x) => x !== same), row];
  }
  for (const list of Object.values(out)) list.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  return out;
}

/** My takeaways that nothing shows any more: on pages that left the list long enough ago that nobody is about to put them back. */
export const spentTakes = (entries: readonly CollabEntry<unknown>[], me: string, now: number, goneAt?: GoneAt): string[] => {
  const pages = new Set(entries.filter((e) => e.id.startsWith("p:")).map((e) => e.id));
  return entries.filter((e) => { const on = pageOfTake(e.id); return !!on && !pages.has(on) && e.by === me && isTake(e.value) && goneLong(on, e.value.at, now, goneAt); }).map((e) => e.id);
};
