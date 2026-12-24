// Tab groups the team shares: a group's pages as one set that people in a workspace or project open as tabs of their own and add to.
// The pure part: what may leave this computer, what is believed of what comes in, and which pages are missing on either side. The
// changes are in ../teamGroups.ts, the rows in ui/TeamGroups.tsx, the dialog in ui/TeamGroupDialog.tsx.
//
// The set is what is shared, never the tabs: which of them somebody has open, reads or closed is not told. A page goes to the team
// only from the dialog that lists it. Pages teammates add arrive as sleeping tabs, so nothing is loaded for them, and a tab that is
// open is never closed by somebody else's change.
//
// It lives in the reading list's room (core/teamPages.ts): one entry for the set (`g:<group>`) and one for each page
// (`t:<group>:<page>`), so two people who add a page at once never undo each other. The set has the id of the tab group it was made
// from, and a teammate's own group for it has the same id: that is how the two are known to belong together.
import type { CollabEntry } from "@mini/types";
import { laterKey, laterTitle } from "./readLater";
import { TITLE_MAX, isObj, isPerson, isText, isTime, teamOffer, teamUrl, type Offer, type Person } from "./teamPages";
import { isQuote } from "./teamPassages";
import type { Group, Tab } from "./types";

export const TEAM_GROUPS_MAX = 30;
export const TEAM_GROUP_PAGES_MAX = 40;
export const GROUP_NAME_MAX = 60;

export interface TeamGroup { v: 1; name: string; at: number; by: Person }
/** `quote`: the words shown on it, for a page kept from a live walkthrough. */
export interface TeamGroupPage { v: 1; url: string; title: string; quote?: string; at: number; by: Person }

const ID = "[A-Za-z0-9_-]{4,64}";
const GROUP_ID = new RegExp(`^g:(${ID})$`), GROUP_PAGE_ID = new RegExp(`^t:(${ID}):(${ID})$`), LOCAL_ID = new RegExp(`^${ID}$`);
export const groupEntryId = (group: string) => `g:${group}`;
export const groupPageEntryId = (group: string, page: string) => `t:${group}:${page}`;

export const cleanGroupName = (s: string): string => laterTitle(s, "").slice(0, GROUP_NAME_MAX).trim();

const isGroup = (v: unknown): v is TeamGroup => isObj(v) && v.v === 1 && isText(v.name, GROUP_NAME_MAX) && v.name !== "" && cleanGroupName(v.name) === v.name && isTime(v.at) && isPerson(v.by);
const isGroupPage = (v: unknown): v is TeamGroupPage => isObj(v) && v.v === 1 && typeof v.url === "string" && teamUrl(v.url) === v.url
  && isText(v.title, TITLE_MAX) && laterTitle(v.title, "") === v.title && v.why === undefined && (v.quote === undefined || isQuote(v.quote)) && isTime(v.at) && isPerson(v.by);

/** What is wrong with an entry of a shared group, null when nothing is, or undefined when the id is not one of theirs. */
export function teamGroupProblem(id: string, value: unknown): string | null | undefined {
  if (id.startsWith("g:")) return GROUP_ID.test(id) && isGroup(value) ? null : "That is not a shared tab group.";
  if (id.startsWith("t:")) return GROUP_PAGE_ID.test(id) && isGroupPage(value) ? null : "That is not a page of a shared tab group.";
  return undefined;
}

export interface TeamGroupPageRow extends TeamGroupPage { id: string; mine: boolean; pending: boolean }
export interface TeamGroupRow extends TeamGroup { id: string; mine: boolean; pending: boolean; pages: TeamGroupPageRow[] }

/**
 * The shared groups, newest first, each with its pages in the order they were added. An entry counts only as what the Portal says its
 * writer wrote, as on the reading list. A page two people added at once shows once, and pages of a group that is gone are left out.
 */
export function teamGroupRows(entries: readonly CollabEntry<unknown>[], me: string | undefined): TeamGroupRow[] {
  const pages = new Map<string, TeamGroupPageRow[]>();
  for (const e of entries) {
    const [, group, id] = GROUP_PAGE_ID.exec(e.id) ?? [];
    if (!group || !id || !isGroupPage(e.value) || e.value.by.id !== e.by) continue;
    const row = { ...e.value, id, mine: e.by === me, pending: !!e.pending }, held = pages.get(group);
    if (held) held.push(row); else pages.set(group, [row]);
  }
  return entries.flatMap((e): TeamGroupRow[] => {
    const id = GROUP_ID.exec(e.id)?.[1];
    if (!id || !isGroup(e.value) || e.value.by.id !== e.by) return [];
    const seen = new Set<string>();
    const own = (pages.get(id) ?? []).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
      .filter((p) => { const k = laterKey(p.url); return !seen.has(k) && !!seen.add(k); }).slice(0, TEAM_GROUP_PAGES_MAX);
    return [{ ...e.value, id, mine: e.by === me, pending: !!e.pending, pages: own }];
  }).sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)).slice(0, TEAM_GROUPS_MAX);
}

/** The shared groups a page can still go to, and the names of those that have it. A full group is in neither. */
export function groupsFor(rows: readonly TeamGroupRow[], url: string): { open: TeamGroupRow[]; has: string[] } {
  const key = laterKey(url), holds = (g: TeamGroupRow) => g.pages.some((p) => laterKey(p.url) === key);
  return { open: rows.filter((g) => !holds(g) && g.pages.length < TEAM_GROUP_PAGES_MAX), has: rows.filter(holds).map((g) => g.name) };
}

/** The pages as one short line of sites, "example.com, example.org and 2 more". */
export function sitesWords(pages: readonly { url: string }[]): string {
  const sites = [...new Set(pages.map((p) => { try { return new URL(p.url).hostname.replace(/^www\./, ""); } catch { return ""; } }).filter(Boolean))];
  const [a, b, c] = sites;
  if (!a) return "";
  if (!b) return a;
  if (!c) return `${a} and ${b}`;
  return `${a}, ${b} and ${sites.length - 2} more`;
}

// ---------------------------------------------------------------- which pages are missing, on either side

const pageKey = (url: string): string | null => { const clean = teamUrl(url); return clean && laterKey(clean); };

export interface Unshared {
  /** Pages of the group that the team does not have, as it would get them. */
  offers: Offer[];
  /** Tabs with a page that cannot be shared: one of Mini's own, one only this computer can open. An empty new tab is not counted. */
  left: number;
}
/** What the person could still share of a tab group, given the team's set for it when there is one. */
export function unshared(groupId: string, tabs: readonly Tab[], row?: TeamGroupRow): Unshared {
  const seen = new Set((row?.pages ?? []).map((p) => laterKey(p.url)));
  const offers: Offer[] = [];
  let left = 0;
  for (const t of tabs) {
    if (t.group !== groupId || t.private || t.agent) continue;
    const offer = teamOffer(t);
    if (typeof offer === "string") { if (t.url && !/^(about:blank|mini:\/\/(start|newtab)?)$/.test(t.url)) left++; continue; }
    const key = laterKey(offer.url);
    if (seen.has(key)) continue;
    seen.add(key);
    offers.push(offer);
  }
  return { offers, left };
}

/** Whether a tab group can be shared at all: not one an agent works in, and one whose id the room takes. */
export const canShareGroup = (g: Group, tabs: readonly Tab[]): boolean => LOCAL_ID.test(g.id) && !tabs.some((t) => t.group === g.id && t.agent);

/** Whether a tab group here follows the team's set of the same id: it was shared or opened here, and still has a tab. */
export const follows = (g: Group | undefined, tabs: readonly Tab[]): g is Group & { team: string[] } => !!g?.team && tabs.some((t) => t.group === g.id);
/** The team's pages this computer's group was not handed yet. None for a group that does not follow the team's set. */
export function arrivals(g: Group | undefined, row: TeamGroupRow, tabs: readonly Tab[]): TeamGroupPageRow[] {
  if (!follows(g, tabs)) return [];
  const had = new Set(g.team);
  return row.pages.filter((p) => !had.has(p.id));
}
/** Of the pages handed over, the ones that no tab of the group shows already. */
export function missingTabs<P extends { url: string }>(pages: readonly P[], groupId: string, tabs: readonly Tab[]): P[] {
  const open = new Set(tabs.filter((t) => t.group === groupId).map((t) => pageKey(t.url)));
  return pages.filter((p) => !open.has(laterKey(p.url)));
}

/** "Ben added “Tide tables” to Trip.", "Ben added 2 pages to Trip.", "The team added 3 pages to Trip." */
export function arrivedWords(pages: readonly TeamGroupPageRow[], group: string): string {
  const who = new Set(pages.map((p) => p.by.id)).size === 1 ? pages[0]?.by.name || "A teammate" : "The team";
  const title = pages.length === 1 ? pages[0]?.title : "";
  const what = pages.length > 1 ? `${pages.length} pages` : title ? `“${title.length > 40 ? `${title.slice(0, 39)}…` : title}”` : "a page";
  return `${who} added ${what} to ${group || "a shared tab group"}.`;
}
