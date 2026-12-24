// Choosing between the pages of a shared tab group: each person picks the pages they like, everyone sees who picked what, and somebody
// says which one it is. The pure part: what is believed of what comes in, and what each group shows. The changes are in ../teamPicks.ts,
// the rows in ui/TeamGroups.tsx.
//
// A pick is only ever a press on a page the team has already. Opening a page, or how long somebody looked at it, tells nobody anything.
//
// It lives in the reading list's room (core/teamPages.ts): one entry for each person (`k:<person>`, the pages they picked), so two
// people who pick at once never undo each other, and one for each group's choice (`c:<group>`), which the last person to choose holds.
import type { CollabEntry } from "@mini/types";
import type { TeamGroupRow } from "./teamGroups";
import { isObj, isPerson, isTime, peopleWords, teamPageName, type Person } from "./teamPages";

/** On every group together. */
export const TEAM_PICKS_MAX = 300;

export interface TeamPicked { v: 1; picks: string[]; by: Person }
export interface TeamChoice { v: 1; page: string; at: number; by: Person }

const ID = "[A-Za-z0-9_-]{4,64}";
const PICK = new RegExp(`^${ID}:${ID}$`), PAGE = new RegExp(`^${ID}$`), CHOICE_ID = new RegExp(`^c:(${ID})$`);
export const pickKey = (group: string, page: string) => `${group}:${page}`;
export const picksEntryId = (person: string) => `k:${person}`;
export const choiceEntryId = (group: string) => `c:${group}`;

const isPicked = (v: unknown): v is TeamPicked => isObj(v) && v.v === 1 && isPerson(v.by) && Array.isArray(v.picks) && v.picks.length <= TEAM_PICKS_MAX && v.picks.every((x) => typeof x === "string" && PICK.test(x));
const isChoice = (v: unknown): v is TeamChoice => isObj(v) && v.v === 1 && typeof v.page === "string" && PAGE.test(v.page) && isTime(v.at) && isPerson(v.by);

/** What is wrong with a pick or a choice, null when nothing is, or undefined when the id is not one of theirs. */
export function teamPickProblem(id: string, value: unknown): string | null | undefined {
  if (id.startsWith("k:")) return isPicked(value) ? null : "That is not a list of picked pages.";
  if (id.startsWith("c:")) return CHOICE_ID.test(id) && isChoice(value) ? null : "That is not the page a group chose.";
  return undefined;
}

export interface PagePicks { mine: boolean; others: readonly Person[] }
export interface GroupPicks {
  /** By the page's id. A page nobody picked is not here. */
  pages: Readonly<Record<string, PagePicks>>;
  chosen?: { page: string; by: Person; mine: boolean };
}
export type TeamPicks = Readonly<Record<string, GroupPicks>>;

/**
 * What each group shows, by the group's id: only for pages it has now, and only what the Portal says the writer wrote as themselves. A
 * group with neither a pick nor a choice is left out.
 */
export function teamPickRows(entries: readonly CollabEntry<unknown>[], groups: readonly TeamGroupRow[], me: string | undefined): TeamPicks {
  const by = new Map<string, Person[]>(), choices = new Map<string, TeamChoice>();
  for (const e of entries) {
    if (e.id.startsWith("k:") && isPicked(e.value) && e.value.by.id === e.by && e.id === picksEntryId(e.by)) {
      for (const k of new Set(e.value.picks)) { const held = by.get(k); if (held) held.push(e.value.by); else by.set(k, [e.value.by]); }
    }
    const group = CHOICE_ID.exec(e.id)?.[1];
    if (group && isChoice(e.value) && e.value.by.id === e.by) choices.set(group, e.value);
  }
  const out: Record<string, GroupPicks> = {};
  for (const g of groups) {
    const pages: Record<string, PagePicks> = {};
    for (const p of g.pages) {
      const who = by.get(pickKey(g.id, p.id));
      if (who) pages[p.id] = { mine: who.some((x) => x.id === me), others: who.filter((x) => x.id !== me).sort((a, b) => (a.id < b.id ? -1 : 1)) };
    }
    const c = choices.get(g.id), chosen = c && g.pages.some((p) => p.id === c.page) ? { page: c.page, by: c.by, mine: c.by.id === me } : undefined;
    if (chosen || Object.keys(pages).length) out[g.id] = { pages, ...(chosen ? { chosen } : {}) };
  }
  return out;
}

/** My picks with one page in or out, and pages no group has any more let go. */
export const withPick = (old: TeamPicked | undefined, me: Person, key: string, on: boolean, live: ReadonlySet<string>): TeamPicked => {
  const rest = (old?.picks ?? []).filter((k) => k !== key && live.has(k));
  return { v: 1, picks: on ? [...rest, key].slice(-TEAM_PICKS_MAX) : rest, by: me };
};
export const livePicks = (groups: readonly TeamGroupRow[]): ReadonlySet<string> => new Set(groups.flatMap((g) => g.pages.map((p) => pickKey(g.id, p.id))));

export const pickCount = (p: PagePicks | undefined): number => (p ? p.others.length + (p.mine ? 1 : 0) : 0);
/** "Picked by you and Ben". Empty when nobody did. */
export const pickedWords = (p: PagePicks | undefined): string => (pickCount(p) ? `Picked by ${peopleWords([...(p?.mine ? ["you"] : []), ...(p?.others ?? []).map((x) => x.name || "someone")])}` : "");
/** What a group's own row says of it: the page that was chosen, or how many were picked. */
export function groupPickWords(g: TeamGroupRow, picks: GroupPicks | undefined): string {
  const chosen = picks?.chosen && g.pages.find((p) => p.id === picks.chosen?.page);
  if (chosen) return `Chosen: ${teamPageName(chosen)}`;
  const n = Object.values(picks?.pages ?? {}).reduce((sum, p) => sum + pickCount(p), 0);
  return n ? `${n} ${n === 1 ? "pick" : "picks"}` : "";
}
