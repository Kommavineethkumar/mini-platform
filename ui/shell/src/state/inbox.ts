// The shell inbox: the Portal's notifications for the team the person is connected to, read through the host's portal
// proxy (`api.portal`, the same path the Dashboard layout uses) and kept live by the host's `portal.event` stream.
// Presence comes from the host's `portal.collab.presence` events. All the rules live in `inboxLogic.ts`.

import { computed, effect, signal } from "@preact/signals";
import type { MiniEvent, OrgNotification } from "@mini/types";
import { api, explain } from "../api/client";
import { announce } from "./announce";
import { arrivalSentence, arrivals, applyPresence, markRead, mergeOrg, onlineIn, pruneBook, targetOf, toItems, unreadCount, type InboxItem, type PresenceBook, type PresenceEvent } from "./inboxLogic";
import { contexts, eventTaps, openView, toast } from "./store";

export const inboxOpen = signal(false);
export const inboxItems = signal<InboxItem[]>([]);
export const inboxLoading = signal(false);
export const inboxError = signal<string | null>(null);
const now = signal(Date.now());
const book = signal<PresenceBook>(new Map());

/** The organisation the inbox reads: the active team context, or `null` when the person is not connected to one. */
export const inboxTeam = computed(() => {
  const t = contexts.value;
  const act = t?.active;
  if (!t || !act?.account || !act.org) return null;
  const acct = t.accounts.find((a) => a.id === act.account);
  const org = acct?.orgs.find((o) => o.id === act.org);
  return acct && org ? { account: acct.id, org: org.id, orgName: org.name } : null;
});

export const inboxUnread = computed(() => unreadCount(inboxItems.value));
export const teammatesOnline = computed(() => onlineIn(book.value, contexts.value?.active, now.value));

const bareId = (id: string): string => id.slice(id.lastIndexOf("/") + 1);
let known: Set<string> | null = null;
let teamKey = "";
const locallyRead = new Set<string>();
let reading = 0;

/** Read the organisation's notifications. Rows that arrived since the last read are announced politely, at most every 6 s. */
export async function refreshInbox(): Promise<void> {
  const team = inboxTeam.value;
  if (!team) return;
  const seq = ++reading;
  inboxLoading.value = true;
  try {
    const r = await api.portal<{ notifications?: OrgNotification[] }>(team.account, "GET", `orgs/${encodeURIComponent(team.org)}/notifications`);
    if (seq !== reading || inboxTeam.peek()?.org !== team.org) return;
    const incoming = toItems(team.account, team.org, team.orgName, Array.isArray(r.notifications) ? r.notifications : []);
    const merged = mergeOrg(inboxItems.peek(), team.account, team.org, incoming, locallyRead);
    const fresh = arrivals(known, incoming.filter((i) => !locallyRead.has(i.key)));
    known = new Set(merged.map((i) => i.key));
    inboxItems.value = merged;
    inboxError.value = null;
    if (fresh.length && !inboxOpen.peek()) announce(arrivalSentence(contexts.peek(), fresh, Date.now()), { key: "inbox", coalesceMs: 6000 });
  } catch (e) {
    if (seq === reading) inboxError.value = explain(e);
  } finally {
    if (seq === reading) inboxLoading.value = false;
  }
}

/** `POST /orgs/{org}/notifications/{id}/read`. The row is marked read at once and put back if the portal refuses. */
export async function markInboxRead(key: string): Promise<void> {
  const it = inboxItems.peek().find((i) => i.key === key);
  if (!it || it.note.readAt !== null) return;
  const before = inboxItems.peek();
  locallyRead.add(key);
  inboxItems.value = markRead(before, key, Date.now());
  try {
    await api.portal(it.account, "POST", `orgs/${encodeURIComponent(it.org)}/notifications/${encodeURIComponent(it.note.id)}/read`, {});
  } catch (e) {
    locallyRead.delete(key);
    inboxItems.value = inboxItems.peek().map((i) => (i.key === key ? before.find((b) => b.key === key) ?? i : i));
    toast(`Could not mark it read. ${explain(e)}`, { icon: "warn" });
  }
}

/** Open what a row is about through `openView` (Team Board's task sheet, or Portal's Messages), and mark it read. */
export function openInboxItem(key: string): void {
  const it = inboxItems.peek().find((i) => i.key === key);
  if (!it) return;
  const t = targetOf(it);
  const id = openView({ appId: t.appId, viewId: t.viewId, params: t.params, ...(t.context ? { context: t.context } : {}) });
  if (id === null) { toast("That app could not be opened. Check that it is installed for this workspace.", { icon: "warn" }); return; }
  inboxOpen.value = false;
  void markInboxRead(key);
}

/** The existing way to connect to a team: Settings → Accounts. */
export const connectToTeam = (): void => { inboxOpen.value = false; openView({ appId: "core", viewId: "settings", params: { section: "accounts" } }); };

export const openInbox = (): void => { inboxOpen.value = true; };

let wired = false;
let readTimer: ReturnType<typeof setTimeout> | undefined;
/** Hook the inbox up to the host's events and to the active team. Safe to call twice. */
export function wireInbox(): void {
  if (wired) return;
  wired = true;
  eventTaps.add((ev: MiniEvent) => {
    if (ev.type === "portal.event") {
      const team = inboxTeam.peek();
      if (team && ev.account === team.account && typeof ev.orgId === "string" && bareId(ev.orgId) === bareId(team.org)) {
        clearTimeout(readTimer);
        readTimer = setTimeout(() => { void refreshInbox(); }, 400);
      }
    } else if (ev.type === "portal.collab.presence") {
      book.value = applyPresence(book.peek(), ev as unknown as PresenceEvent, Date.now());
    }
  });
  // A different team (or none): start from a clean inbox, then read.
  effect(() => {
    const team = inboxTeam.value;
    const k = team ? `${team.account}|${team.org}` : "";
    if (k === teamKey) return;
    teamKey = k;
    known = null;
    locallyRead.clear();
    inboxItems.value = [];
    inboxError.value = null;
    if (!team) inboxOpen.value = false;
    if (team) void refreshInbox();
  });
  setInterval(() => {
    now.value = Date.now();
    const pruned = pruneBook(book.peek(), now.value);
    if (pruned !== book.peek()) book.value = pruned;
  }, 15_000);
}
