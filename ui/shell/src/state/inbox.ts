// The shell inbox: the Portal's notifications for the team the person is connected to, read through the host's portal
// proxy (`api.portal`, the same path the Dashboard layout uses) and kept live by the host's `portal.event` stream.
// Presence comes from the host's `portal.collab.presence` events. All the rules live in `inboxLogic.ts`.

import { computed, effect, signal, untracked } from "@preact/signals";
import { isKeepingNotification, type AppListingNotification, type Context, type MiniEvent } from "@mini/types";
import { SHARED_PARAM } from "@mini/types/sharedItem";
import { keepRequest } from "./keepApp";
import { api, explain } from "../api/client";
import { announce } from "./announce";
import { besidePortal, holdApps, keptWords } from "./inboxAppsLogic";
import { appChoices, keepMadeRead, wireInboxApps } from "./inboxApps";
import { madeRows as appRows, wireMade } from "./inboxAppsAll";
import { together } from "./recordFollowLogic";
import { recordRows, wireFollows } from "./recordFollows";
import { arrivalSentence, arrivals, applyPresence, contextOf, hush, leadsTo, madeOf, markRead, mergeOrg, onlineIn, packShares, pruneBook, isDiscussion, noteTitle, sameWork, targetOf, toItems, unreadCount, waiting, workKey, type InboxItem, type InboxNote, type PresenceBook, type PresenceEvent } from "./inboxLogic";
import { bellWaiting, wireBell } from "./inboxBell";
import { inSight, keepBack, muteInSight } from "./inboxMuteLogic";
import { mutes, wireMutes } from "./inboxMutes";
import { backWords, beyond, putAway, snoozeKey } from "./inboxSnoozeLogic";
import { resnooze, snoozeNow, snoozes, unsnooze, wireSnoozes } from "./inboxSnoozes";
import { discussedIn, noteWords, openDiscussed } from "./itemDiscussions";
import { openShared, viewsOnShow } from "./sharedItems";
import { resolveContext, sameContext } from "./contextSwitch";
import { tapPeople } from "./earlyPeople";
import { appById, contexts, eventTaps, openView, failToast, toast, windowAttended } from "./store";
import { visibleInterval } from "./visibleInterval";
import { focusDimActive } from "./focusDimSignals";

export const inboxOpen = signal(false);
/** Someone's request to share an app, open in front of the person who may let it through (frame/AppReview.tsx). */
export const appReview = signal<{ account: string; org: string; note: AppListingNotification } | null>(null);
export const inboxItems = signal<InboxItem[]>([]);
export const inboxLoading = signal(false);
export const inboxError = signal<string | null>(null);
const now = signal(Date.now());
const book = signal<PresenceBook>(new Map());

const bareId = (id: string): string => id.slice(id.lastIndexOf("/") + 1);

/** The organisation the inbox reads: the active team context, or `null` when the person is not connected to one. */
export const inboxTeam = computed(() => {
  const t = contexts.value;
  const act = t?.active;
  if (!t || !act?.account || !act.org) return null;
  const acct = t.accounts.find((a) => a.id === act.account);
  const org = acct?.orgs.find((o) => o.id === act.org);
  return acct && org ? { account: acct.id, org: org.id, orgName: org.name } : null;
});

/** What is snoozed, taken out first: what the person set aside themselves is not kept back by a mute when it is due. */
const awake = computed(() => putAway(inboxItems.value, snoozes.value, snoozeNow.value));
export const inboxSnoozed = computed(() => awake.value.away);
/** The work (`workKey`) that is back from a snooze and not looked at yet. */
export const inboxBack = computed(() => awake.value.back);
/** This organisation's mutes, and the rows they leave and keep back. What rings, counts or shows outside the Snoozed and Muted groups reads `inboxHeard`. */
export const inboxMutes = computed(() => { const t = inboxTeam.value; return t ? mutes.value.filter((m) => m.account === t.account && bareId(m.org) === bareId(t.org) && muteInSight(contexts.value, m)) : []; });
/** This organisation's apps that send nothing, and what each kept back, by `choiceKey` (inboxApps.ts). */
export const inboxAppsOff = computed(() => { const t = inboxTeam.value; return t ? appChoices.value.filter((c) => c.level === "none" && c.account === t.account && bareId(c.org) === bareId(t.org)) : []; });
const sorted = computed(() => {
  const { here, back } = awake.value, due = back.size ? here.filter((i) => back.has(workKey(i))) : [];
  const apps = holdApps(due.length ? here.filter((i) => !back.has(workKey(i))) : here, inboxAppsOff.value, noteWords);
  const { heard, held } = keepBack(apps.heard, inboxMutes.value, (account) => noteWords.me?.(account));
  return { heard: [...due, ...heard], held, apps: apps.held };
});
export const inboxHeard = computed(() => sorted.value.heard);
export const inboxHeld = computed(() => sorted.value.held);
export const inboxHeldApps = computed(() => sorted.value.apps);
export const heldAppWords = (key: string): string => keptWords(inboxHeldApps.value.get(key) ?? [], (account) => noteWords.me?.(account));
/** Of `items`, what the bell counts and Mini brings up: all of it, or only what waits on the person and what they snoozed until now (state/inboxBell.ts). */
export function counted(items: readonly InboxItem[]): readonly InboxItem[] {
  if (!bellWaiting.value) return items;
  const due = inboxBack.value, waits = new Set(waiting(items, noteWords).map((i) => i.key));
  return items.filter((i) => waits.has(i.key) || due.has(workKey(i)));
}
export const inboxUnread = computed(() => unreadCount(counted(inboxHeard.value)));
export const teammatesOnline = computed(() => onlineIn(book.value, contexts.value?.active, now.value));

let known: Set<string> | null = null;
let teamKey = "";
const locallyRead = new Set<string>();
let reading = 0;

/** The rows made here: of the apps the person wants everything of (inboxAppsAll.ts), and of the records they asked for (recordFollows.ts). */
const madeRows = computed(() => together(appRows.value, recordRows.value));
/** Those, beside what the Portal said. */
const madeBeside = (portal: readonly InboxItem[]): InboxItem[] => besidePortal(madeRows.peek(), portal, (it) => discussedIn(it)?.entry.conversation);
/**
 * What is new is read out politely, when it counts and the inbox is not open. With no window in front it waits for the one catch-up
 * (inboxCatchUp.ts), and during a focus block (labs.focusdim) it shows as the band chip's soft dot.
 */
function readOut(fresh: readonly InboxItem[]): void {
  const heard = new Set(inboxHeard.peek().map((i) => i.key)), aloud = counted(fresh.filter((i) => heard.has(i.key)));
  if (aloud.length && windowAttended() && !inboxOpen.peek() && !focusDimActive.peek()) announce(arrivalSentence(contexts.peek(), aloud, Date.now(), noteWords), { key: "inbox", coalesceMs: 6000 });
}
/** Later than this it was there before anybody looked, and is not said as news. */
const JUST_NOW_MS = 120_000;
/** The rows made here changed: a teammate wrote something, one was read, or the person chose again. */
function placeMade(): void {
  const team = inboxTeam.peek(), was = inboxItems.peek(), portal = was.filter((i) => !madeOf(i.note)), made = madeBeside(portal);
  if (!team || (!made.length && portal.length === was.length)) return;
  const fresh = arrivals(known, made).filter((i) => !locallyRead.has(i.key) && i.note.createdAt > Date.now() - JUST_NOW_MS);
  inboxItems.value = mergeOrg([], team.account, team.org, [...portal, ...made], locallyRead);
  if (known) known = new Set(inboxItems.peek().map((i) => i.key));
  readOut(fresh);
}

/** Read the organisation's notifications. Rows that arrived since the last read are announced politely, at most every 6 s. */
export async function refreshInbox(): Promise<void> {
  const team = inboxTeam.value;
  if (!team) return;
  const seq = ++reading;
  inboxLoading.value = true;
  try {
    const r = await api.portal<{ notifications?: InboxNote[] }>(team.account, "GET", `orgs/${encodeURIComponent(team.org)}/notifications?apps=1&news=1&away=1&keeping=1&shares=1`);
    if (seq !== reading || inboxTeam.peek()?.org !== team.org) return;
    const told = hush(toItems(team.account, team.org, team.orgName, Array.isArray(r.notifications) ? r.notifications : []), noteWords.me?.(team.account)), incoming = [...told, ...madeBeside(told)];
    const merged = packShares(mergeOrg(inboxItems.peek(), team.account, team.org, incoming, locallyRead)), came = new Set(incoming.map((i) => i.key));
    const fresh = arrivals(known, merged.filter((i) => came.has(i.key) && !locallyRead.has(i.key)));
    known = new Set(merged.map((i) => i.key));
    merged.push(...beyond(incoming, snoozes.peek(), team.account, team.org).filter((i) => inSight(contexts.peek(), i)));
    inboxItems.value = merged;
    inboxError.value = null;
    readOut(fresh);
  } catch (e) {
    if (seq === reading) inboxError.value = explain(e);
  } finally {
    if (seq === reading) inboxLoading.value = false;
  }
}

/** Rows read here that the Portal is not told of yet: it has no way to make one unread again, so Undo is possible until `send`. */
export interface HeldRead {
  /** Unread again, with the snooze it came back from. False when the Portal knows already. */
  undo(): Promise<boolean>;
  /** Tell the Portal. `last`: the page is going, and the request has to outlive it. */
  send(last?: boolean): Promise<void>;
}
const held = new Set<HeldRead>();
/** Tell the Portal of every row that still could be taken back. */
export const flushReads = (last = false): void => { for (const h of [...held]) void h.send(last); };
let flushing = false;
/** What is held goes out before this page can: a window that is hidden may never say that it closes. */
function flushOnLeave(): void {
  if (flushing) return;
  flushing = true;
  window.addEventListener("pagehide", () => flushReads(true));
  document.addEventListener("visibilitychange", () => { if (document.hidden) flushReads(true); });
}

/**
 * Mark every unread notification about the same work as `key` (one row of the inbox) read here, and tell the Portal when `send` is
 * called: `POST /orgs/{org}/notifications/{id}/read` for each. Any it refuses are put back. `which`: only these of them.
 */
export function holdRead(key: string, upTo = Number.POSITIVE_INFINITY, which: (n: InboxNote) => boolean = () => true): HeldRead {
  const it = inboxItems.peek().find((i) => i.key === key), work = it && workKey(it), asleep = work && snoozes.peek().find((s) => snoozeKey(s) === work);
  if (work) void unsnooze(work);
  const unread = sameWork(inboxItems.peek(), key).filter((i) => i.note.readAt === null && i.note.createdAt <= upTo && which(i.note)), at = Date.now();
  let next = inboxItems.peek(), over = false;
  for (const u of unread) { locallyRead.add(u.key); next = markRead(next, u.key, at); }
  if (unread.length) inboxItems.value = next;
  const end = (): boolean => { const was = over; over = true; held.delete(h); return !was; };
  const putBack = (rows: readonly InboxItem[]): void => {
    const keys = new Set(rows.map((r) => r.key));
    for (const k of keys) locallyRead.delete(k);
    inboxItems.value = inboxItems.peek().map((i) => (keys.has(i.key) ? { ...i, note: { ...i.note, readAt: null } } : i));
  };
  const h: HeldRead = {
    async undo() {
      if (!end()) return false;
      putBack(unread);
      return !asleep || resnooze(asleep);
    },
    async send(last = false) {
      if (!end() || !unread.length) return;
      const told = unread.filter((u) => !madeOf(u.note));
      void keepMadeRead(unread.filter((u) => madeOf(u.note)));
      const results = await Promise.allSettled(told.map((u) => api.portal(u.account, "POST", `orgs/${encodeURIComponent(u.org)}/notifications/${encodeURIComponent(u.note.id)}/read`, {}, last ? { keepalive: true } : undefined)));
      const refused = told.filter((_, i) => results[i].status === "rejected");
      if (!refused.length) return;
      putBack(refused);
      failToast(results.find((r): r is PromiseRejectedResult => r.status === "rejected")?.reason, { lead: "Could not mark it read. " });
    },
  };
  if (unread.length || asleep) { held.add(h); flushOnLeave(); }
  return h;
}

/** The same with no Undo: the Portal is told at once. Read state lives there, so it holds across reopen, reconnect and other devices. */
export const markInboxRead = (key: string, upTo?: number, which?: (n: InboxNote) => boolean): Promise<void> => holdRead(key, upTo, which).send();

/**
 * Open what a row is about through `openView` (Team Board's task sheet, Canvas's chat, or Portal's Messages), and mark
 * the row's work read. A row in another workspace switches there first (`openView` returns no id for that).
 */
export function openInboxItem(key: string, how: { conversation?: boolean } = {}): void {
  const it = inboxItems.peek().find((i) => i.key === key);
  if (it) openItem(it, how);
}
/**
 * The same for something that is no notification, such as a question the reader asked, or that is not in this inbox: `seen` marks it read in
 * place of `markInboxRead`, and `from` is where what names no workspace opens.
 */
export function openItem(it: InboxItem, { conversation = false, from, seen }: { conversation?: boolean; from?: Context | undefined; seen?: (which?: (n: InboxNote) => boolean) => void } = {}): void {
  const { key } = it, read = seen ?? ((which?: (n: InboxNote) => boolean) => void markInboxRead(key, undefined, which));
  // Letting someone share an app is one yes or no, asked where the person is.
  if (it.note.kind === "app_review") { inboxOpen.value = false; appReview.value = { account: it.account, org: it.org, note: it.note }; read(); return; }
  // Who looks after an app, or that it was retired: said and answered in a window of its own.
  if (isKeepingNotification(it.note)) {
    inboxOpen.value = false;
    keepRequest.value = { account: it.account, org: bareId(it.org), packageId: it.note.packageId, name: it.note.title?.trim() || "this app", ...(it.note.kind === "app_alone" || it.note.kind === "app_declined" ? { start: "handOver" as const } : {}) };
    read();
    return;
  }
  // Several shared apps in one row: the page with all that the team made, in the place they were shared with.
  if (it.pack && it.note.kind === "app_shared") {
    const rows = sameWork(inboxItems.peek(), key), unread = rows.filter((i) => i.note.readAt === null).length;
    if (unread !== 1 && rows.length > 1) {
      const { context } = targetOf(it), there = context ? resolveContext(contexts.peek(), context) : null, moves = there !== null && !sameContext(there, contexts.peek()?.active);
      if (openView({ appId: "core", viewId: "library", params: { made: "all" }, ...(context ? { context } : {}) }) === null && !moves) return;
      inboxOpen.value = false;
      read();
      return;
    }
  }
  // Already added since: open it.
  if (it.note.kind === "app_shared") {
    const own = appById.peek().get(it.note.packageId);
    if (own?.enabled) { inboxOpen.value = false; read(); openView({ appId: own.id }); return; }
  }
  // What a teammate did in an app: the record it was done to, or the app for several at once.
  const made = madeOf(it.note);
  if (made) {
    const there = resolveContext(contexts.peek(), contextOf(it)), switching = there !== null && !sameContext(there, contexts.peek()?.active);
    // Asked for by its id, not looked up first: the app may be in the workspace that is opened and not in this one.
    if (!there || (openView({ appId: made.app, ...(made.key ? { params: { [SHARED_PARAM]: made.key } } : {}), context: there }) === null && !switching)) return;
    inboxOpen.value = false;
    read((n) => !!madeOf(n));
    return;
  }
  const t = targetOf(it);
  // A mention in an item's discussion: the item, with the discussion beside it. One that leads to no item is read in Portal.
  if (isDiscussion(it.note)) {
    const { workspaceId, projectId } = it.note, bare = bareId(workspaceId ?? "");
    const at = bare ? resolveContext(contexts.peek(), { account: it.account, org: bareId(it.org), workspace: `${it.account}/${bare}`, ...(projectId ? { project: bareId(projectId) } : {}) }) : null;
    // A project this person no longer sees would read as its workspace, which has other discussions.
    if (at && (!projectId || at.project)) {
      inboxOpen.value = false;
      void openDiscussed(it.note.title ?? "", at).then((opened) => {
        if (opened || openView({ appId: t.appId, viewId: t.viewId, params: t.params, ...(from ? { context: from } : {}) }) !== null) read();
      });
      return;
    }
  }
  // A message about a place in an item: that place. The conversation is a line under More, and what opens when the item is not to be had here.
  const link = conversation ? null : leadsTo(it.note, noteWords), own = link && appById.peek().get(link.app);
  if (link?.workspace && own?.enabled) {
    const at = resolveContext(contexts.peek(), { account: it.account, org: bareId(it.org), workspace: `${it.account}/${link.workspace}`, ...(link.project ? { project: link.project } : {}) });
    if (at && (!link.project || at.project)) {
      const switching = !sameContext(at, contexts.peek()?.active);
      if (openShared(link.app, link.key, link.view, at) !== null || switching) {
        inboxOpen.value = false;
        // Only this place was seen: what the same conversation says of others stays unread.
        read((n) => { const l = leadsTo(n, noteWords); return l?.app === link.app && l.key === link.key && l.workspace === link.workspace; });
        return;
      }
    }
  }
  // a workspace the person no longer has resolves to nothing: that is not a switch, and the row stays as it is
  const to = t.context ?? from, there = to ? resolveContext(contexts.peek(), to) : null;
  const switching = there !== null && !sameContext(there, contexts.peek()?.active);
  const id = openView({ appId: t.appId, viewId: t.viewId, params: t.params, ...(to ? { context: to } : {}) });
  // without a switch, no id means the app or its view is not there, and `openView` has said so: the row stays unread
  if (id === null && !switching) return;
  inboxOpen.value = false;
  read();
}

/** The existing way to connect to a team: Settings → Accounts. */
export const connectToTeam = (): void => { inboxOpen.value = false; openView({ appId: "core", viewId: "settings", params: { section: "accounts" } }); };

export const openInbox = (): void => { inboxOpen.value = true; };

let wired = false;
let readTimer: ReturnType<typeof setTimeout> | undefined, readBy = 0;
/** What comes together is one read, and a team that never pauses doesn't put that read off for longer than `READ_BY_MS`. */
const REST_MS = 400, READ_BY_MS = 2000;
/** Hook the inbox up to the host's events and to the active team. Safe to call twice. */
export function wireInbox(): void {
  if (wired) return;
  wired = true;
  wireMutes();
  wireSnoozes();
  wireBell();
  wireInboxApps();
  const soon = (): void => {
    const at = Date.now();
    if (readTimer === undefined || readBy - at > READ_BY_MS) readBy = at + READ_BY_MS; // the second: the clock was set back
    clearTimeout(readTimer);
    readTimer = setTimeout(() => { readTimer = undefined; void refreshInbox(); }, Math.max(0, Math.min(REST_MS, readBy - at)));
  };
  eventTaps.add((ev: MiniEvent) => {
    if (ev.type === "portal.event") {
      const team = inboxTeam.peek();
      // An edit in a shared room never makes a row here: the Portal writes those for tasks and messages alone.
      if (team && !(typeof ev.action === "string" && ev.action.startsWith("collab.")) && ev.account === team.account && typeof ev.orgId === "string" && bareId(ev.orgId) === bareId(team.org)) soon();
    } else if (ev.type === "portal.resync" || ev.type === "events.lagged" || ev.type === "contexts.changed") {
      // News was missed, or what this person can see is not what it was: the list may hold what is no longer theirs.
      if (!ev.account || inboxTeam.peek()?.account === ev.account) soon();
    } else if (ev.type === "inbox.read") {
      // A conversation was read in an app, and its rows with it.
      if (inboxTeam.peek()?.account === ev.account) soon();
    }
  });
  tapPeople((ev) => { if (ev.type === "portal.collab.presence") book.value = applyPresence(book.peek(), ev as unknown as PresenceEvent, Date.now()); });
  // A different team (or none): start from a clean inbox, then read.
  effect(() => {
    const team = inboxTeam.value;
    const k = team ? `${team.account}|${team.org}` : "";
    if (k === teamKey) return;
    teamKey = k;
    flushReads();
    known = null;
    locallyRead.clear();
    inboxItems.value = [];
    inboxError.value = null;
    if (!team) inboxOpen.value = false;
    if (team) void refreshInbox();
  });
  wireMade(() => inboxTeam.value);
  wireFollows(() => inboxTeam.value);
  effect(() => { void madeRows.value; untracked(placeMade); });
  // A record that is open in front of the person tells its own news.
  effect(() => {
    const open = viewsOnShow.value;
    if (!open.length || !inboxItems.value.some((i) => madeOf(i.note)) || !windowAttended()) return;
    const seen = inboxItems.peek().filter((i) => { const m = i.note.readAt === null ? madeOf(i.note) : undefined; return !!m?.key && open.some((v) => v.appId === m.app && v.key === m.key && v.scope.account === i.account && bareId(v.scope.workspaceId ?? "") === bareId(i.note.workspaceId ?? "")); });
    if (seen.length) untracked(() => { for (const i of seen) void markInboxRead(i.key, undefined, (n) => !!madeOf(n)); });
  });
  // A row whose time has come is said once, in the window that is in front. One that came back because something new arrived is that news.
  let away = new Set<string>();
  effect(() => {
    const now = new Set(inboxSnoozed.value.map((a) => a.snooze.item.key)), was = away;
    away = now;
    const due = snoozes.peek().filter((s) => was.has(s.item.key) && !now.has(s.item.key) && s.until <= snoozeNow.peek() && snoozeNow.peek() - s.until < 60_000); // later than that, the person was away: inboxCatchUp.ts says it
    if (!due.length || inboxOpen.peek() || !windowAttended() || focusDimActive.peek()) return;
    toast(backWords(noteTitle(due[0].item, noteWords), due.length - 1), { icon: "clock", private: true, ttl: 12_000, action: due.length > 1 ? "Open inbox" : "Open", onAction: () => { if (due.length > 1) openInbox(); else openInboxItem(due[0].item.key); } });
  });
  // Presence ages out only for someone looking at it: paused while the window is hidden, caught up when it is shown.
  visibleInterval(() => {
    now.value = Date.now();
    const pruned = pruneBook(book.peek(), now.value);
    if (pruned !== book.peek()) book.value = pruned;
  }, 15_000);
}
