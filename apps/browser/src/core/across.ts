// Tabs going from one of the person's workspaces to another (Labs, Pages across workspaces; docs/design/pages-across-workspaces.md).
// Pure. A Browser only ever reaches its own workspace, so the shell carries them as the person: this side says what each tab is as it
// may leave (`tabsToGive`), and the worker of the other workspace's Browser adds them there (`receiveTabs`) or takes the same ones
// back out (`takeBack`). No cookie, no sign-in and no scroll position goes along, and a private or agent tab is never among them.
import { isCleanPageUrl, pageUrl } from "@mini/types/pageAddress";
import { CLOSED_CAP } from "./closed";
import { MAX_GROUP_NAME } from "./groupName";
import { historyTitle } from "./history";
import { identityOf, STORE_PREFIX, validKey, type ProjectProfile } from "./identity";
import { groupTail, tabName, tabsReducer } from "./tabs";
import { GROUP_COLORS, type Group, type Tab, type TabsState } from "./types";

/** The most tabs one move takes: as many as recently closed tabs hold, so Undo can always bring every one of them back. */
export const ACROSS_MAX = CLOSED_CAP;

/** The sidebar actions the shell sends this workspace's Browser: say what these tabs are, close the ones that arrived, reopen them. */
export const ACROSS_GIVE = "across:give";
export const ACROSS_CLOSE = "across:close";
export const ACROSS_BACK = "across:back";
export type AcrossAction = typeof ACROSS_GIVE | typeof ACROSS_CLOSE | typeof ACROSS_BACK;
export const isAcrossAction = (v: unknown): v is AcrossAction => v === ACROSS_GIVE || v === ACROSS_CLOSE || v === ACROSS_BACK;
/** What this workspace's Browser answers: the tabs that may go and the ones that stay; the ones it closed; the ones it brought back. */
export interface AcrossAnswer { given?: AcrossGiven; closed?: string[]; back?: string[] }

/** A tab as it goes across. */
export interface AcrossTab {
  url: string;
  title: string;
  name?: string;
  group?: { name: string; color: string };
  /** The project profile it is in: its key and the project it is for. It arrives in that same profile or not at all. */
  profile?: { key: string; projectId: string };
}
/** Why a tab stays where it is. */
export type AcrossStays = "private" | "agent" | "snoozed" | "page" | "profile" | "policy";
export interface AcrossGiven { tabs: (AcrossTab & { id: string; /** The project's plain name, for the words when it can't go. */ project?: string })[]; stays: { id: string; why: AcrossStays }[] }

/** Why this tab may not leave the workspace, or null. */
function staysFor(t: Tab): AcrossStays | null {
  if (t.private || t.peek) return "private";
  if (t.agent) return "agent";
  if (t.snoozedUntil) return "snoozed";
  return pageUrl(t.url) ? null : "page";
}

/** What these tabs are, in the list's order, and which of them stay. `mayLeave` false: the organisation lets nothing out. */
export function tabsToGive(s: TabsState, ids: readonly string[], profiles: readonly ProjectProfile[], mayLeave: boolean): AcrossGiven {
  const want = new Set(ids);
  const groups = new Map(s.groups.map((g) => [g.id, g]));
  const out: AcrossGiven = { tabs: [], stays: [] };
  for (const t of s.tabs) {
    if (!want.has(t.id)) continue;
    const why = staysFor(t) ?? (mayLeave ? null : "policy");
    const url = pageUrl(t.url);
    if (why || !url) { out.stays.push({ id: t.id, why: why ?? "page" }); continue; }
    const id = identityOf(t);
    const profile = id.kind === "project" ? profiles.find((p) => p.key === id.key) : undefined;
    // A tab waiting for a profile that is gone has sign-ins nobody can name: it stays. So does one whose saved profile reads as nothing.
    if ((id.kind === "project" && !profile) || (id.kind === "personal" && t.profile)) { out.stays.push({ id: t.id, why: "profile" }); continue; }
    const g = t.group ? groups.get(t.group) : undefined;
    const name = tabName(t.name);
    out.tabs.push({
      id: t.id, url, title: historyTitle(t.title),
      ...(name ? { name } : {}),
      ...(g ? { group: { name: g.name.trim() || "Group", color: g.color } } : {}),
      ...(profile ? { profile: { key: profile.key, projectId: profile.projectId }, project: profile.name } : {}),
    });
  }
  return out;
}

/** Is this open tab still the page that went across? One that moved on since is not closed. */
export const stillGiven = (t: Tab, url: string): boolean => !staysFor(t) && pageUrl(t.url) === url;

// ---------------------------------------------------------------- the workspace they arrive in

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const COLOR = /^#[0-9a-f]{6}$/i;

/** The tabs of a request, every field checked, or a sentence that says what is wrong. Nothing is cleaned: the sender does that. */
export function readAcross(v: unknown): AcrossTab[] | string {
  if (!Array.isArray(v) || v.length < 1 || v.length > ACROSS_MAX) return `Give between 1 and ${ACROSS_MAX} tabs.`;
  const out: AcrossTab[] = [];
  for (const raw of v as unknown[]) {
    if (!isObj(raw)) return "Each tab must say its address and title.";
    if (!isCleanPageUrl(raw.url)) return "Each tab needs a web address with no sign-in details in it.";
    if (typeof raw.title !== "string") return "Each tab needs a title, which may be empty.";
    const tab: AcrossTab = { url: raw.url, title: historyTitle(raw.title) };
    if (raw.name !== undefined) {
      const name = tabName(raw.name);
      if (!name || name !== raw.name) return "A tab's own name must be plain text of at most 60 characters.";
      tab.name = name;
    }
    if (raw.group !== undefined) {
      const g = raw.group;
      if (!isObj(g) || typeof g.name !== "string" || !g.name.trim() || typeof g.color !== "string") return "A group needs a name and a colour.";
      tab.group = { name: g.name.trim().slice(0, MAX_GROUP_NAME), color: g.color };
    }
    if (raw.profile !== undefined) {
      const p = raw.profile;
      if (!isObj(p) || typeof p.key !== "string" || !validKey(p.key) || typeof p.projectId !== "string" || !p.projectId) return "A tab's project profile must name its key and its project.";
      tab.profile = { key: p.key, projectId: p.projectId };
    }
    out.push(tab);
  }
  return out;
}

/** A tab that was added, as it was: Undo takes it out only while it is still exactly this. */
export interface AcrossAdded { /** Its place in the request. */ index: number; id: string; url: string; name?: string; group: string | null }
export interface AcrossReceipt { added: AcrossAdded[]; stays: { index: number; why: "profile" }[]; /** Groups made for them. */ groups: string[] }

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Add the tabs: in the background, asleep, in their order, each in the group of its name here (made when there is none). One in a
 * project profile is added only when this workspace has the very same profile: never in another one, and never in Personal.
 */
export function receiveTabs(s: TabsState, tabs: readonly AcrossTab[], profiles: readonly ProjectProfile[], env: { now: number; id: (p: string) => string }): { state: TabsState; receipt: AcrossReceipt } {
  let state = s;
  const receipt: AcrossReceipt = { added: [], stays: [], groups: [] };
  tabs.forEach((t, index) => {
    if (t.profile && !profiles.some((p) => p.key === t.profile?.key && p.projectId === t.profile.projectId)) { receipt.stays.push({ index, why: "profile" }); return; }
    let group: Group | undefined;
    if (t.group) {
      const { name, color } = t.group;
      group = state.groups.find((g) => sameName(g.name, name));
      if (!group) {
        const gid = env.id("g");
        state = tabsReducer(state, { type: "createGroup", id: gid, name, color: COLOR.test(color) ? color : GROUP_COLORS[state.groups.length % GROUP_COLORS.length] });
        receipt.groups.push(gid);
        group = state.groups.find((g) => g.id === gid);
      }
    }
    const id = env.id("t");
    const after = group ? groupTail(state, group.id)?.id : undefined;
    state = tabsReducer(state, {
      type: "open", id, url: t.url, title: t.title, group: group?.id ?? null, activate: false, now: env.now,
      ...(t.name ? { name: t.name } : {}), ...(after ? { after } : {}), ...(t.profile ? { profile: STORE_PREFIX + t.profile.key } : {}),
    });
    state = tabsReducer(state, { type: "sleep", id });
    receipt.added.push({ index, id, url: t.url, ...(t.name ? { name: t.name } : {}), group: group?.id ?? null });
  });
  return { state, receipt };
}

const isId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,120}$/.test(v);

/** The receipt an Undo hands back, checked, or a sentence that says what is wrong. */
export function readReceipt(v: unknown): Pick<AcrossReceipt, "added" | "groups"> | string {
  if (!isObj(v) || !Array.isArray(v.added) || !Array.isArray(v.groups) || v.added.length > ACROSS_MAX || v.groups.length > ACROSS_MAX || !v.groups.every(isId)) return "Give the answer the tabs were added with.";
  const added: AcrossAdded[] = [];
  for (const raw of v.added as unknown[]) {
    if (!isObj(raw) || !isId(raw.id) || typeof raw.url !== "string" || typeof raw.index !== "number" || (raw.group !== null && !isId(raw.group)) || (raw.name !== undefined && typeof raw.name !== "string")) return "Give the answer the tabs were added with.";
    added.push({ index: raw.index, id: raw.id, url: raw.url, group: raw.group, ...(raw.name ? { name: raw.name } : {}) });
  }
  return { added, groups: v.groups as string[] };
}

/** Nobody has touched it since it arrived: never opened (still asleep, last used when it was made), named, moved, pinned or snoozed. */
const untouched = (t: Tab, was: AcrossAdded): boolean =>
  t.sleeping === true && !t.private && !t.agent && !t.pinned && !t.snoozedUntil && t.openedAt !== undefined && t.lastActive === t.openedAt
  && t.url === was.url && (t.name ?? "") === (was.name ?? "") && (t.group ?? null) === was.group;

/**
 * Undo: take exactly those tabs out again, each only while nobody has used it. `kept` are the ones that stay because they were used,
 * `gone` the ones that are not here any more. A group made for them goes with its last tab; `whole` false (part of a long tab
 * list was not read) keeps it, since a tab of it may be in the part that was not.
 */
export function takeBack(s: TabsState, r: Pick<AcrossReceipt, "added" | "groups">, whole = true): { state: TabsState; removed: number[]; kept: number[]; gone: number[] } {
  let state = s;
  const removed: number[] = [], kept: number[] = [], gone: number[] = [];
  for (const was of r.added) {
    const t = state.tabs.find((x) => x.id === was.id);
    if (!t) { gone.push(was.index); continue; }
    if (!untouched(t, was) || t.id === state.activeId) { kept.push(was.index); continue; }
    state = tabsReducer(state, { type: "close", id: t.id });
    removed.push(was.index);
  }
  if (whole && removed.length) for (const g of r.groups) {
    if (state.groups.some((x) => x.id === g) && !state.tabs.some((t) => t.group === g)) state = tabsReducer(state, { type: "removeGroup", id: g });
  }
  return { state, removed, kept, gone };
}
