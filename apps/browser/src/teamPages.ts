// The team's reading list: the room of the workspace or project Mini is in, what a press does, and what it says. What may be shared
// and what is believed is in core/teamPages.ts; the list, the dialog and the line over a page in ui/TeamPages.tsx, TeamPageDialog.tsx
// and TeamPageNote.tsx.
//
// Nothing goes to the team but by a press of Add in the dialog, where the person reads exactly what is sent. Which pages they have
// open is not told: whether the page in front is on the list is worked out here, and the page is named to Mini as a shared item
// (which shows who has it open) only from when they press Discuss, or open it from a teammate's link, until they leave it. No agent
// action writes the list. What is on it can be asked for (`browser.team.pages.v1`, from the copy teamCopy.ts reads): it is what
// people chose to put in front of the whole team, and never which pages anybody has open.
import { effect, signal, type Signal } from "@preact/signals";
import type { CollabRoom } from "@mini/sdk";
import type { CollabEntry } from "@mini/types";
import { laterKey } from "./core/readLater";
import { TEAM_PAGES_MAX, TEAM_PAGES_ROOM, cleanWhy, findTeamPage, isNew, markedReads, teamOffer, teamPageName, teamRows, type Offer, type Person, type Refusal, type TeamEntry, type TeamPage, type TeamReads, type TeamRow } from "./core/teamPages";
import { teamGroupRows, type TeamGroup, type TeamGroupPage, type TeamGroupRow } from "./core/teamGroups";
import { teamOldRows, type TeamOld, type TeamOldRow } from "./core/teamOld";
import { teamPassageRows, type TeamPassage, type TeamPassages } from "./core/teamPassages";
import { teamReplyRows, type TeamReplies, type TeamReply } from "./core/teamReplies";
import { teamSiteRows, type TeamSiteNote, type TeamSiteRow } from "./core/teamSites";
import { teamTakeRows, type TeamTake, type TeamTakes } from "./core/teamTakes";
import { teamWantRows, type TeamFind, type TeamWant, type TeamWantRow } from "./core/teamWants";
import { teamLinkRows, type TeamLink, type TeamLinkRow } from "./core/teamLinks";
import { teamRoomProblem } from "./core/teamRoom";
import { isWalkKey, parseWalkKey, walkCallRows, type WalkCall, type WalkCallRow } from "./core/walkthroughCall";
import { teamPickRows, type TeamChoice, type TeamPicked, type TeamPicks } from "./core/teamPicks";
import type { Tab } from "./core/types";
import { mini } from "./mini";
import { keepMe } from "./teamCopy";
import { activeTab, tabs, uid } from "./state";
import { activate, openTab } from "./tabActions";
import { joinWalkthrough, walkItem } from "./ui/walkthroughState";

/** "none": there is no team here, so nothing about the list is shown. */
export type TeamPagesStatus = "none" | "loading" | "unavailable" | "ready";
export const teamPagesStatus = signal<TeamPagesStatus>("none");
export const teamPages = signal<readonly TeamRow[]>([]);
/** The tab groups the team shares (teamGroups.ts), which live in the same room. */
export const teamGroups = signal<readonly TeamGroupRow[]>([]);
/** The passages teammates point each other to on the pages of the list, by page (teamPassages.ts), also from that room. */
export const teamPassages = signal<TeamPassages>({});
/** The replies to those passages, by passage (teamReplies.ts), also from that room. */
export const teamReplies = signal<TeamReplies>({});
/** What people took from the pages of the list, by page (teamTakes.ts), also from that room. */
export const teamTakes = signal<TeamTakes>({});
/** What teammates look for, and the pages given for it (teamWants.ts), also from that room. */
export const teamWants = signal<readonly TeamWantRow[]>([]);
/** Who picked which pages of the shared groups, and what was chosen (teamPicks.ts), also from that room. */
export const teamPicks = signal<TeamPicks>({});
/** The notes the team keeps on sites (teamSites.ts), also from that room. */
export const teamSites = signal<readonly TeamSiteRow[]>([]);
/** The short names the team gave to pages (teamLinks.ts), also from that room. */
export const teamLinks = signal<readonly TeamLinkRow[]>([]);
/** The pages teammates say are out of date (teamOld.ts), also from that room. */
export const teamOld = signal<readonly TeamOldRow[]>([]);
/** The live walkthroughs teammates have open to everybody (walkthroughCall.ts), also from that room. */
export const teamWalks = signal<readonly WalkCallRow[]>([]);
/** The workspace or project whose list it is, by name, and whether the person may only look. */
export const teamPlace = signal<{ name: string; project: boolean; readOnly: boolean }>({ name: "", project: false, readOnly: true });
/** Which list the Read later page shows. "team" counts only while there is a team. */
export const laterSide = signal<"mine" | "team">("mine");
/** What a dialog asks about this workspace. It goes when the workspace does: what was asked in one is never saved in another. */
const asks: Signal<unknown>[] = [];
export function askOfTeam<T>(): Signal<T | null> { const ask = signal<T | null>(null); asks.push(ask); return ask; }
/** What the dialog is asked to add or change. */
export const teamAsk = askOfTeam<{ offer: Offer; row?: TeamRow; /** Once it is on the list, pick the teammate to send it to. */ send?: true }>();
/** Pages whose line over the page was put away here. It comes back with the next start, until the page is marked as read. */
const hidden = signal<ReadonlySet<string>>(new Set());
/** The page being discussed, in the tab it is in. */
const discussed = signal<{ key: string; tab: string; url: string } | null>(null);

type Held = TeamEntry | TeamGroup | TeamGroupPage | TeamPassage | TeamReply | TeamPicked | TeamChoice | TeamSiteNote | TeamTake | TeamWant | TeamFind | TeamLink | TeamOld | WalkCall;
type Room = CollabRoom<Held, never>;
const listEntries = (r: Room) => r.entries().filter((e): e is CollabEntry<TeamEntry> => /^[pr]:/.test(e.id));
let room: Room | null = null;
let opening = 0;
/** A teammate's link that came before the list did. */
let wanted: string | null = null;

const collab = () => { try { return mini.collab; } catch { return undefined; } };
const me = (): Person | undefined => room?.scope.self;

export const REFUSED: Record<Refusal, string> = {
  private: "Pages in private tabs are not shared.",
  notWeb: "Only web pages can go on the team reading list.",
  here: "Only this computer can open that page, so it can’t go on the team reading list.",
};
const FULL = `The team reading list is full (${TEAM_PAGES_MAX} pages). Remove some, then add this one.`;
export const GONE = "That page is no longer on the team reading list.";
/** The reason a change did not go, after what did not happen. */
export function teamWhy(e: unknown, what: string, full = FULL): string {
  const code = String((e as { collabCode?: unknown } | null)?.collabCode ?? "");
  if (code === "collab_too_large") return full;
  if (code === "collab_forbidden") return `${what} Your access here is view only.`;
  if (code === "collab_closed") return `${what} The workspace changed. Open the list again.`;
  return `${what} Check your connection, then try again.`;
}

// ---------------------------------------------------------------- the room

function look() {
  if (!room) return;
  const rows = teamRows(listEntries(room), me()?.id), was = teamPages.peek();
  const groups = teamGroupRows(room.entries(), me()?.id), passages = teamPassageRows(room.entries(), rows, me()?.id), picks = teamPickRows(room.entries(), groups, me()?.id), sites = teamSiteRows(room.entries(), me()?.id), links = teamLinkRows(room.entries(), me()?.id);
  // Set only when something a person can see changed: a confirmed write tells the room's listeners even when it did not.
  if (JSON.stringify(rows) !== JSON.stringify(was)) teamPages.value = rows;
  if (JSON.stringify(groups) !== JSON.stringify(teamGroups.peek())) teamGroups.value = groups;
  if (JSON.stringify(passages) !== JSON.stringify(teamPassages.peek())) teamPassages.value = passages;
  const replies = teamReplyRows(room.entries(), passages, me()?.id);
  if (JSON.stringify(replies) !== JSON.stringify(teamReplies.peek())) teamReplies.value = replies;
  const takes = teamTakeRows(room.entries(), rows, me()?.id);
  if (JSON.stringify(takes) !== JSON.stringify(teamTakes.peek())) teamTakes.value = takes;
  const wants = teamWantRows(room.entries(), me()?.id);
  if (JSON.stringify(wants) !== JSON.stringify(teamWants.peek())) teamWants.value = wants;
  if (JSON.stringify(picks) !== JSON.stringify(teamPicks.peek())) teamPicks.value = picks;
  if (JSON.stringify(sites) !== JSON.stringify(teamSites.peek())) teamSites.value = sites;
  if (JSON.stringify(links) !== JSON.stringify(teamLinks.peek())) teamLinks.value = links;
  const old = teamOldRows(room.entries(), me()?.id);
  if (JSON.stringify(old) !== JSON.stringify(teamOld.peek())) teamOld.value = old;
  const walks = walkCallRows(room.entries(), me()?.id);
  if (JSON.stringify(walks) !== JSON.stringify(teamWalks.peek())) teamWalks.value = walks;
  const { label, projectId } = room.scope;
  const place = { name: label.project ?? label.workspace, project: !!projectId, readOnly: room.readOnly }, before = teamPlace.peek();
  if (place.name !== before.name || place.project !== before.project || place.readOnly !== before.readOnly) teamPlace.value = place;
  if (teamPagesStatus.peek() !== "ready") teamPagesStatus.value = "ready";
  if (wanted) { const key = wanted; wanted = null; void openShared(key); }
}

function leave() {
  room?.close();
  room = null;
  teamPages.value = [];
  teamGroups.value = [];
  teamPassages.value = {};
  teamReplies.value = {};
  teamTakes.value = {};
  teamWants.value = [];
  teamPicks.value = {};
  teamSites.value = [];
  teamLinks.value = [];
  teamOld.value = [];
  teamWalks.value = [];
  for (const ask of asks) ask.value = null;
  discussed.value = null;
  hidden.value = new Set();
}

/** Open the list of the team Mini is in now. Also "Try again" when it did not open. */
export async function openTeamPages(): Promise<void> {
  const c = collab(), turn = ++opening;
  leave();
  const scope = c?.scope();
  if (!c || !scope || scope.kind === "personal") { teamPagesStatus.value = "none"; return; }
  teamPagesStatus.value = "loading";
  try {
    // No presence: that somebody looks at the list, or is in the Browser at all, is nobody else's to know.
    const next = await c.room<Held, never>(TEAM_PAGES_ROOM, { scope: "team", validate: teamRoomProblem, presenceMs: 0, notifySetConfirmation: true });
    if (turn !== opening) { next.close(); return; }
    room = next;
    // For what is asked of the list while it is not open. Not kept: then Mini's search says nothing about this team.
    const { self, key, label } = next.scope;
    if (self) keepMe(mini.cap, key, self.id, label.project ?? label.workspace).catch(() => {});
    for (const ev of ["change", "status", "access", "replaced"] as const) next.subscribe(ev, () => { if (room === next) look(); });
    look();
  } catch {
    if (turn === opening) teamPagesStatus.value = "unavailable";
  }
}

export function startTeamPages(): () => void {
  const c = collab();
  const stops: ((() => void) | undefined)[] = [
    c?.onScope((s) => {
      if (!room || room.status === "closed" || room.scope.key !== s.key || room.scope.self?.id !== s.self?.id) void openTeamPages();
    }),
    mini.shared?.onOpen((key) => {
      if (teamPagesStatus.peek() === "ready") return void openShared(key);
      // The list is still on its way, or the workspace the link is from is.
      wanted = key;
    }),
    // The page is a shared item while it is being discussed in the tab in front, and is still on the list. Otherwise the person's own
    // walkthrough is, once they invited a teammate to it.
    effect(() => {
      const d = discussed.value, t = activeTab.value;
      const row = d && t && t.id === d.tab && laterKey(t.url) === laterKey(d.url) ? teamPages.value.find((r) => r.id === d.key) : undefined;
      mini.shared?.show(row ? { key: row.id, title: teamPageName(row) } : walkItem.value);
      if (d && !row) discussed.value = null;
    }),
  ];
  // `ready` and not `onScope`: a scope that is known already is not told again.
  void Promise.resolve(mini.ready?.()).then(() => { if (!room && teamPagesStatus.peek() === "none") return openTeamPages(); }).catch(() => { /* outside Mini there is no team */ });
  return () => { for (const stop of stops) stop?.(); opening++; leave(); wanted = null; teamPagesStatus.value = "none"; };
}

// ---------------------------------------------------------------- asking

/** The person's ordinary tab with a page the team could be given. A private tab, and a tab an agent works in, never. */
const theirs = (t: Tab | null | undefined): t is Tab => !!t && !t.private && !t.agent;

/** Whether "Add to team reading list" belongs in the menus of this tab. */
export const canAskTeamPage = (t: Tab | null | undefined): boolean =>
  teamPagesStatus.value === "ready" && !teamPlace.value.readOnly && theirs(t) && typeof teamOffer(t) === "object";
export const teamRowOf = (t: Tab | null | undefined): TeamRow | undefined => (theirs(t) ? findTeamPage(teamPages.value, t.url) : undefined);

/** The row of the list for an address, when it is on it. */
export const teamRowOfUrl = (url: string): TeamRow | undefined => findTeamPage(teamPages.value, url);

/** Show what would be shared of a page, for the person to add, or say why it cannot be. Nothing has gone anywhere yet. */
export function askTeamPage(p: { url: string; title: string; private?: boolean }): void {
  const offer = teamOffer(p);
  if (typeof offer === "string") { mini.ui.toast(REFUSED[offer]); return; }
  teamAsk.value = { offer, row: findTeamPage(teamPages.peek(), offer.url) };
}
/** Send a page to one teammate: from the list where it is on it, and otherwise once the person has added it, as the dialog says. */
export function sendPage(p: { url: string; title: string; private?: boolean }): void {
  const offer = teamOffer(p);
  if (typeof offer === "string") { mini.ui.toast(REFUSED[offer]); return; }
  const row = findTeamPage(teamPages.peek(), offer.url);
  if (row) void discussTeamPage(row, "handOver"); else teamAsk.value = { offer, send: true };
}
/** Add the page, then ask who it is for. */
export async function addAndSend(offer: Offer, title: string, words: string, needed = ""): Promise<string | null> {
  const sorry = await putTeamPage(`p:${uid("t")}`, offer, title, words, needed);
  if (sorry) return sorry;
  const row = findTeamPage(teamPages.peek(), offer.url);
  if (row) void discussTeamPage(row, "handOver");
  return null;
}
export const editTeamPage = (row: TeamRow): void => {
  const offer = teamOffer(row);
  if (typeof offer === "object") teamAsk.value = { offer, row };
};

// ---------------------------------------------------------------- changing. Each answers why it did not happen, or null.

export const teamHere = () => (room && room.status !== "closed" && !room.readOnly ? { room, self: me() } : null);
export const TEAM_CLOSED = "The team reading list is not open. Try again in a moment.";

/** When the Portal took an entry of the list away, for the clean-up of what was on it. */
export const goneAt = (at: Room) => (id: string): number | undefined => at.removedBy?.(id)?.at;

/** Said by the shell: the dialog it was done in has closed, and a page the system draws would cover the Browser's own corner. */
export const said = (at: Room, id: string, words: string) => { mini.ui.toast(at.get(id)?.pending ? `${words} The team sees it when you’re back online.` : words); };

export async function addTeamPage(offer: Offer, title: string, words: string, needed = ""): Promise<string | null> {
  const id = `p:${uid("t")}`, sorry = await putTeamPage(id, offer, title, words, needed), at = teamHere();
  if (!sorry && at) said(at.room, id, "Added to the team reading list.");
  return sorry;
}
/** The page as an entry of its own, and nothing said when it went. */
export async function putTeamPage(id: string, offer: Offer, title: string, words: string, needed = ""): Promise<string | null> {
  const at = teamHere();
  if (!at?.self) return TEAM_CLOSED;
  if (at.room.entries().filter((e) => e.id.startsWith("p:")).length >= TEAM_PAGES_MAX) return FULL;
  const reason = cleanWhy(words);
  // Its title goes through the same cleaning as the page's own.
  const named = teamOffer({ url: offer.url, title });
  const value: TeamPage = { v: 1, url: offer.url, title: typeof named === "object" ? named.title : "", ...(reason ? { why: reason } : {}), ...(needed ? { needed } : {}), at: Date.now(), by: { id: at.self.id, name: at.self.name } };
  try { await at.room.update(id, value); return null; } catch (e) { return teamWhy(e, "That page was not added."); }
}

export async function changeTeamPage(id: string, title: string, words: string, needed = ""): Promise<string | null> {
  const at = teamHere(), was = at?.room.get(id);
  if (!at) return TEAM_CLOSED;
  if (!was || !("url" in was.value) || was.by !== at.self?.id) return GONE;
  const { why: _old, needed: _day, ...rest } = was.value as TeamPage, reason = cleanWhy(words), named = teamOffer({ url: rest.url, title });
  try { await at.room.update(id, { ...rest, title: typeof named === "object" ? named.title : "", ...(reason ? { why: reason } : {}), ...(needed ? { needed } : {}) }); said(at.room, id, "Saved."); return null; } catch (e) { return teamWhy(e, "That was not saved."); }
}

/**
 * The entries a row stands for, its own first. Two people who added one page at the same moment have an entry each, drawn as one row:
 * with only the first gone, the row would be back.
 */
export function entriesOf(id: string): string[] {
  const all = teamHere()?.room.entries() ?? [], was = all.find((e) => e.id === id)?.value;
  return [id, ...(was && "url" in was ? all.filter((e) => e.id !== id && e.id.startsWith("p:") && "url" in e.value && laterKey(e.value.url) === laterKey(was.url)).map((e) => e.id) : [])];
}
export async function removeTeamPage(id: string): Promise<string | null> {
  const at = teamHere();
  if (!at) return TEAM_CLOSED;
  if (!at.room.get(id)) return null;
  const same = entriesOf(id);
  // Mini lets go of the page's name in what it keeps for the team.
  try { await at.room.batch(same.map((x) => ({ op: "del", id: x }))); for (const x of same) mini.shared?.gone?.(x); return null; } catch (e) { return teamWhy(e, "That page was not removed."); }
}

/**
 * Put a page the person took off back as it was: theirs only, so it is in their own name again. `all`: every entry the row stood for
 * (`entriesOf`), so that what teammates pointed out on the others is back too. Those come a moment later, and the row stays the first.
 */
export async function restoreTeamPage(row: TeamRow, all: readonly string[] = [row.id]): Promise<string | null> {
  const at = teamHere();
  if (!at?.self) return TEAM_CLOSED;
  const { v, url, title, at: added, by, why: reason, needed } = row;
  try { await at.room.batch(all.map((id, i) => ({ op: "set", id, value: { v, url, title, at: added + i, by, ...(reason ? { why: reason } : {}), ...(needed ? { needed } : {}) } }))); return null; } catch (e) { return teamWhy(e, "That page is not back."); }
}

export async function markTeamPage(id: string, read: boolean): Promise<string | null> {
  const at = teamHere();
  if (!at?.self) return TEAM_CLOSED;
  const { room: r, self } = at, key = `r:${self.id}`;
  const old = r.get(key)?.value;
  const live = new Set(r.entries().map((e) => e.id));
  try { await r.update(key, markedReads(old && "read" in old ? old as TeamReads : undefined, { id: self.id, name: self.name }, id, read, live)); return null; } catch (e) { return teamWhy(e, "That was not saved."); }
}

// ---------------------------------------------------------------- the line over a page, and talking about it

/** The page in front, when a teammate put it on the list and this person has neither read it nor put the line away. */
export const teamNoteFor = (t: Tab | null | undefined): TeamRow | undefined => {
  const row = teamRowOf(t);
  return row && isNew(row) && !hidden.value.has(row.id) ? row : undefined;
};
export const hideNote = (id: string): void => { hidden.value = new Set([...hidden.value, id]); };

const DISCUSS_WAIT_MS = 6_000;
/** Open the discussion of a page that is in front, or is opened for it; or, there, "Hand to a teammate", where Mini tells the one picked. */
export async function discussTeamPage(row: TeamRow, act: "discuss" | "handOver" = "discuss"): Promise<void> {
  if (!await bringUp(row)) return;
  await askMini(act, () => discussed.peek()?.key === row.id);
}
/** Open Mini's own part for the item that was just named, while `still` says it is the one. */
export async function askMini(act: "discuss" | "handOver", still: () => boolean): Promise<void> {
  // Mini says what it has on an item a moment after the item was named, unless it was named already.
  let off = () => {};
  const opened = await new Promise<boolean>((done) => {
    const late = setTimeout(() => done(false), DISCUSS_WAIT_MS);
    off = mini.shared.onInfo((i) => { if (i.available && still()) { clearTimeout(late); done(true); } });
  });
  off();
  if (!still()) return;
  if (opened) mini.shared[act](); else mini.ui.toastError(`Couldn’t ${act === "discuss" ? "open the discussion" : "look up your teammates"}. Check your connection, then try again.`);
}

/** The page in the tab in front, in one that has it already, or in a new one: the tab, or undefined when it is not in front after all. */
export async function frontTeamPage(row: { url: string }): Promise<Tab | undefined> {
  const has = (t: Tab | null | undefined) => theirs(t) && findTeamPage([row], t.url) !== undefined;
  const front = activeTab.peek();
  let id = has(front) ? front?.id : undefined;
  try {
    if (!id) {
      const open = tabs.peek().tabs.find((t) => has(t) && !t.snoozedUntil);
      if (open) { await activate(open.id); id = open.id; } else id = await openTab(row.url, { after: front?.id });
    }
  } catch { mini.ui.toastError("Couldn’t open that page. Try again."); return undefined; }
  const at = activeTab.peek();
  return at?.id === id ? at : undefined;
}

/** The page in front, and a shared item from here on until the person leaves it. */
async function bringUp(row: TeamRow): Promise<boolean> {
  const at = await frontTeamPage(row);
  if (at) discussed.value = { key: row.id, tab: at.id, url: at.url };
  return !!at;
}

async function openShared(key: string): Promise<void> {
  if (isWalkKey(key)) { const walk = parseWalkKey(key); if (walk) await joinWalkthrough(walk); return; }
  const row = teamPages.peek().find((r) => r.id === key);
  if (row) await bringUp(row); else mini.ui.toast(GONE);
}
