// Comments on shared items that did not get out: written without a connection, or Mini closed while one was on its way
// (docs/design/collaboration-framework.md, "A comment without a connection"). Each is written down before it is sent and taken out
// once the Portal has it, and goes by itself when its account is online again. It carries the same `clientId` each time, so the
// Portal keeps one.
//
// On this computer only (localStorage), with its words, until it is sent. The sending is itemThread.ts, loaded when there is one.
import { effect, signal, untracked } from "@preact/signals";
import type { CollabScope, Context } from "@mini/types";
import type { Person } from "@mini/sdk/conversations";
import { scopeFor } from "./collabScope";
import { discussionSheet, entryOf, indexOf, loadIndex, openDiscussion, openItemOf, titleOf } from "./itemDiscussions";
import type { DiscussedItem } from "./itemDiscussionsLogic";
import type { PickedLink } from "./itemThreadLogic";
import { sharedRef, sharedViews } from "./sharedItems";
import { connection, contexts, toast } from "./store";

const KEY = "mini.discussions.waiting.v1";
const KEEP_MS = 30 * 86_400_000;
export const WAITING_MAX = 50;
/** One that is on its way, from this window or another. Past this, whoever was sending it is gone. */
const TRYING_MS = 60_000;
const SETTLE_MS = 500;
const AGAIN_MS = 30_000, AGAIN_MAX_MS = 600_000;

export interface WaitingComment {
  /** The message's `clientId`. */
  id: string;
  /** Who wrote it. Another person who signs in here does not send it. */
  by: string;
  /** `sharedRef` of the item. */
  ref: string;
  at: Context; appId: string; viewId?: string; key: string; title: string;
  /** What is sent. */
  body: string;
  /** What was written, to go back into the box. */
  text: string; picked: Person[]; items?: PickedLink[];
  written: number;
  /** When it last went off, while no answer has come. */
  trying?: number;
  /** The Portal does not take it, and why. */
  why?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const texts = (v: Record<string, unknown>, ...keys: string[]) => keys.every((k) => typeof v[k] === "string");
export function parseWaiting(raw: unknown, now: number): WaitingComment[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((w): w is WaitingComment => isObj(w) && texts(w, "id", "by", "ref", "appId", "key", "title", "body", "text") && !!w.body
    && typeof w.written === "number" && now - w.written < KEEP_MS && isObj(w.at) && texts(w.at, "account", "workspace")
    && Array.isArray(w.picked) && w.picked.every((p) => isObj(p) && texts(p, "address", "name"))
    && (w.items === undefined || Array.isArray(w.items) && w.items.every((i) => isObj(i) && texts(i, "name", "link")))).slice(-WAITING_MAX);
}

const ls = typeof localStorage === "undefined" ? undefined : localStorage;
function stored(): WaitingComment[] | null { try { return parseWaiting(JSON.parse(ls?.getItem(KEY) ?? "[]"), Date.now()); } catch { return null; } }
/** In the order they were written. */
export const waitingComments = signal<readonly WaitingComment[]>(stored() ?? []);
/** Another window may have sent some meanwhile, so what is stored is read again first. */
function change(f: (list: readonly WaitingComment[]) => readonly WaitingComment[]): void {
  const next = f(stored() ?? waitingComments.peek());
  waitingComments.value = next;
  try { if (next.length) ls?.setItem(KEY, JSON.stringify(next)); else ls?.removeItem(KEY); } catch { /* storage is full or off: it waits for as long as the window lives */ }
}
const put = (id: string, p: Partial<WaitingComment>) => change((list) => list.map((w) => (w.id === id ? { ...w, ...p } : w)));

export const onItsWay = (w: WaitingComment): boolean => w.trying !== undefined && Date.now() - w.trying < TRYING_MS;
/** Those of one item that the person should see. One sent from the box for the first time is still in the box. */
const fromBox = signal<ReadonlySet<string>>(new Set());
export const waitingAt = (ref: string): WaitingComment[] => waitingComments.value.filter((w) => w.ref === ref && !fromBox.value.has(w.id));

const accountOf = (id: string | undefined) => contexts.value?.accounts.find((a) => a.id === id);
/** Known to be out of reach, so that nobody waits for a call to fail. */
export const isAway = (scope: CollabScope): boolean => connection.value !== "online" || accountOf(scope.account)?.status === "offline";
export const outOfReach = (scope: CollabScope): boolean => untracked(() => isAway(scope));
const online = (w: WaitingComment): boolean => connection.value === "online" && accountOf(w.at.account)?.status === "online";
const itemOf = (w: WaitingComment, scope: CollabScope): DiscussedItem => ({ appId: w.appId, ...(w.viewId ? { viewId: w.viewId } : {}), key: w.key, title: w.title, scope });
const shown = (ref: string): boolean => [...sharedViews.value.values()].some((v) => sharedRef(v.scope.key, v.appId, v.key) === ref);

/** What the person reads under one that waits. */
export function waitingWords(w: WaitingComment): string {
  if (w.why) return `Not sent. ${w.why}`;
  if (!online(w)) return "Not sent yet. It goes out when you are online.";
  return onItsWay(w) ? "Sending" : "Not sent yet. Mini tries again shortly.";
}

/** Write a comment down. `box`: it is being sent from the box right now, and shows there. False when too many wait already. */
export function addWaiting(item: DiscussedItem, w: Pick<WaitingComment, "id" | "body" | "text" | "picked" | "items">, box: boolean): boolean {
  const { scope } = item;
  if (!scope.account || waitingComments.peek().length >= WAITING_MAX) return false;
  if (box) fromBox.value = new Set(fromBox.peek()).add(w.id);
  const at: Context = { account: scope.account, ...(scope.orgId ? { org: scope.orgId } : {}), workspace: scope.workspaceId, ...(scope.projectId ? { project: scope.projectId } : {}) };
  const one: WaitingComment = { ...w, by: scope.self?.id ?? "", ref: sharedRef(scope.key, item.appId, item.key), at, appId: item.appId, ...(item.viewId ? { viewId: item.viewId } : {}), key: item.key, title: item.title, written: Date.now(), ...(box ? { trying: Date.now() } : {}) };
  change((list) => [...list.filter((x) => x.id !== w.id), one]);
  return true;
}
function outOfBox(id: string): void { if (fromBox.peek().has(id)) fromBox.value = new Set([...fromBox.peek()].filter((x) => x !== id)); }
/** It is sent, or back in the box. */
export function dropWaiting(id: string): void { change((list) => list.filter((w) => w.id !== id)); outOfBox(id); }
/** It did not get through: it waits from here on. */
export function leaveWaiting(id: string): void { put(id, { trying: undefined }); outOfBox(id); tryLater(); }
/** The person asks for one that was refused to be sent again. */
export function sendAgain(id: string): void { put(id, { why: undefined, trying: undefined }); void sendWaiting(); }

// ---------------------------------------------------------------- sending

let timer: ReturnType<typeof setTimeout> | undefined, wait = AGAIN_MS;
function tryLater(): void { clearTimeout(timer); timer = setTimeout(() => void sendWaiting(), wait); wait = Math.min(wait * 2, AGAIN_MAX_MS); }

let running: Promise<void> | null = null, more = false;
/** Send what waits and can go. One round at a time. */
export function sendWaiting(): Promise<void> {
  more = true;
  running ??= (async () => { while (more) { more = false; await round(); } })().finally(() => { running = null; });
  return running;
}

const on = (title: string): string => (title ? ` on ${title}` : "");
async function round(): Promise<void> {
  const tree = contexts.peek();
  if (!tree) return;
  // The account was taken off this computer, and what was written in it goes with it.
  if (waitingComments.peek().some((w) => !accountOf(w.at.account))) change((list) => list.filter((w) => tree.accounts.some((a) => a.id === w.at.account)));
  const stuck = new Set<string>(), went: { item: DiscussedItem; title: string }[] = [];
  let again = false;
  for (const { id } of waitingComments.peek()) {
    // Read anew each time: the person may have taken one back, or another window sent it.
    const w = (stored() ?? waitingComments.peek()).find((x) => x.id === id);
    if (!w || w.why || fromBox.peek().has(id) || !untracked(() => online(w)) || stuck.has(w.ref)) continue;
    const scope = scopeFor({ ...tree, active: w.at }, "team");
    if (!scope || (scope.self?.id ?? "") !== w.by) continue;
    if (onItsWay(w)) { stuck.add(w.ref); again = true; continue; }
    const item = itemOf(w, scope);
    if (!scope.capabilities.canRead || !scope.capabilities.canWrite) { refused(w, item, scope.capabilities.canRead ? "You can read this discussion but not write in it." : `You are no longer in this ${scope.kind}.`); continue; }
    put(id, { trying: Date.now() });
    if (untracked(() => indexOf(scope))?.status !== "ready") await loadIndex(scope).catch(() => {});
    // The first comment names the item to everyone. It may have been made private since, so that waits until the item is open and
    // its app still says that it is the team's.
    if (!untracked(() => entryOf(item) || shown(w.ref))) {
      stuck.add(w.ref);
      if (untracked(() => indexOf(scope))?.status === "ready") refused(w, item, "Nobody has commented here yet. Open the item, then send it.", true);
      else { put(id, { trying: undefined }); again = true; }
      continue;
    }
    const title = untracked(() => titleOf(item)) || w.title;
    const { sendKept } = await import("./itemThread");
    const r = await sendKept({ ...item, title }, w.picked, w.body, id);
    if (r.ok) {
      dropWaiting(id);
      wait = AGAIN_MS;
      if (r.warning) toast(r.warning, { icon: "warn" }); else went.push({ item, title });
    } else if (r.later) { put(id, { trying: undefined }); stuck.add(w.ref); again = true; } else refused(w, { ...item, title }, r.message);
  }
  const sheet = discussionSheet.peek();
  const news = went.filter(({ item }) => !(sheet?.mode === "item" && sheet.item.key === item.key && sheet.item.appId === item.appId && sheet.item.scope.key === item.scope.key));
  if (news.length) toast(news.length === 1 ? `Your comment${on(news[0].title)} is sent.` : `${news.length} comments you wrote offline are sent.`, { icon: "check" });
  if (again) tryLater();
}
function refused(w: WaitingComment, item: DiscussedItem, why: string, open = false): void {
  put(w.id, { why, trying: undefined });
  toast(`Your comment${on(item.title)} is not sent. ${why}`, { icon: "warn", action: open ? "Open the item" : "Show it", onAction: () => { if (open) openItemOf(item, item.scope); openDiscussion(item); }, ttl: 12_000 });
}

let stop: (() => void) | null = null;
/** Send what waits when its account comes online: the start of Mini counts too. Costs nothing while nothing waits. */
export function wireWaitingComments(): () => void {
  if (stop) return stop;
  let was = "", soon: ReturnType<typeof setTimeout> | undefined;
  const end = effect(() => {
    const up = [...new Set(waitingComments.value.filter((w) => !w.why && !fromBox.value.has(w.id) && online(w)).map((w) => w.at.account))].sort().join(" ");
    if (up === was) return;
    was = up;
    clearTimeout(soon);
    if (up) soon = setTimeout(() => { wait = AGAIN_MS; void sendWaiting(); }, SETTLE_MS);
  });
  const heard = (e: StorageEvent) => { if (e.key === KEY) waitingComments.value = stored() ?? []; };
  window.addEventListener("storage", heard);
  stop = () => { end(); clearTimeout(soon); clearTimeout(timer); window.removeEventListener("storage", heard); stop = null; };
  return stop;
}
export function resetWaitingForTests(): void { stop?.(); fromBox.value = new Set(); waitingComments.value = stored() ?? []; wait = AGAIN_MS; }
