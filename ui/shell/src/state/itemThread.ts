// The one discussion the sheet shows (frame/ItemDiscussion.tsx): its messages from the Portal, kept live, and everything a person
// does in it: write, resolve, hand over, mark what was decided. Loaded with the sheet; the index and the counts are itemDiscussions.ts.
//
// The channel is found by the item's title (`discussionTitle`), never by the id a teammate's index entry names. It is made by the
// first message, not by looking.
import { effect, signal, untracked } from "@preact/signals";
import { latestSeq, mergeOlder, oldestSeq, olderPage, upsert, type Names, type Person } from "@mini/sdk/conversations";
import { MESSAGE_LIMITS, parseConversation, parseMessage, userAddress, utf8Bytes, type Address, type CollabScope, type MailItem, type Message, type MiniEvent } from "@mini/types";
import { discussionTitle } from "@mini/types/itemDiscussion";
import { DID_ITS_DISCUSSION, didHandOver } from "@mini/types/teamActivity";
import { HostError, api, explain } from "../api/client";
import { forgetHanded } from "./awayHanded";
import { bareId, changeEntry, entryOf, eventIn, indexOf, loadIndex, markRead, offIndex, orgPath, wroteIn } from "./itemDiscussions";
import type { Actor, Decision, DiscussedItem, DiscussionChange } from "./itemDiscussionsLogic";
import { HANDOVER_SUBJECT, NO_WORDS, handoverBody, lineOf, wireBody, withLinks, type Looked, type PickedLink } from "./itemThreadLogic";
import { itemDid, itemHanded, itemMoment, sharedRef } from "./sharedItems";
import { eventTaps } from "./store";
import { addWaiting, dropWaiting, isAway, leaveWaiting, outOfReach, sendWaiting, waitingAt } from "./waitingComments";

export interface Thread {
  ref: string;
  item: DiscussedItem;
  /** `outside`: there is a discussion, and this person cannot read it until someone mentions them. */
  status: "loading" | "ready" | "failed" | "outside";
  error?: string;
  /** The Portal was out of reach when this was asked for: the messages are as they were last seen here, or not known when there are none. */
  away?: true;
  /** It is being read again: what is on screen, and what is being written there, stays. */
  reading?: true;
  /** The Portal's channel, or null while nobody has written. */
  conversation: string | null;
  canWrite: boolean;
  names: Names;
  messages: Message[];
  /** There are older messages than these. */
  more: boolean;
  /** Decided messages that are not among these, as they were found (`lookFor`). */
  looked: Looked;
}
export const thread = signal<Thread | null>(null);

const PAGE = 50;
const enc = encodeURIComponent;
export const refOf = (i: Pick<DiscussedItem, "scope" | "appId" | "key">): string => sharedRef(i.scope.key, i.appId, i.key);
const meIn = (scope: CollabScope): Actor => ({ id: scope.self?.id ?? "", name: scope.self?.name || "A teammate" });
const call = <T>(scope: CollabScope, method: string, path: string, body?: unknown): Promise<T> => api.portal<T>(scope.account ?? "", method, orgPath(scope, path), body);
/** The name the Portal gives for an address, if it gave one. */
export const nameFor = (names: Names, address: string): string | undefined => (names as Record<string, string | undefined>)[address];
const isReadOnly = (e: unknown): boolean => e instanceof HostError && e.status === 403 && (e.detail as { code?: unknown } | undefined)?.code === "read_only";

/** The discussions looked at last, by whom, to read again without a connection. In memory only: gone with the window. */
const held = new Map<string, Thread>();
const HELD_MAX = 30, HELD_MESSAGES = 200;
function hold(t: Thread): void {
  if (t.status !== "ready" || t.away) return;
  held.delete(t.ref);
  if (!t.conversation) return;
  const messages = t.messages.slice(-HELD_MESSAGES);
  held.set(t.ref, { ...t, messages, more: t.more || messages.length < t.messages.length, error: undefined });
  if (held.size > HELD_MAX) for (const [ref] of held) { held.delete(ref); break; }
}
/** The Portal cannot be asked now: what this person last saw of it, or only the place to write. */
function showHeld(ref: string, error?: string): void {
  patch(ref, (t) => {
    if (t.messages.length) return { status: "ready", away: true, reading: undefined, error };
    const was = held.get(ref);
    return was && was.item.scope.self?.id === t.item.scope.self?.id ? { ...was, item: t.item, away: true, reading: undefined, error } : { status: "ready", away: true, reading: undefined, error };
  });
}

/** Change the open thread, if it is still the one asked about. */
function patch(ref: string, change: Partial<Thread> | ((t: Thread) => Partial<Thread>)): void {
  const t = thread.peek();
  if (t?.ref !== ref) return;
  const next = { ...t, ...(typeof change === "function" ? change(t) : change) };
  thread.value = next;
  hold(next);
}

const scopeRef = (scope: CollabScope) => ({ kind: scope.kind, id: bareId(scope.kind === "project" ? scope.projectId : scope.workspaceId) });

/** Join the item's channel, made now if there is none. The Portal answers the one with this title when there is. */
async function join(item: DiscussedItem): Promise<MailItem> {
  const r = await call<{ conversation?: unknown }>(item.scope, "POST", "conversations", { kind: "channel", title: discussionTitle(item.appId, item.key), open: true, scope: scopeRef(item.scope) });
  const c = parseConversation(r?.conversation);
  if (!c) throw new Error("The Portal did not answer properly.");
  return c;
}

/** The item's channel among the ones I am in, or null. Reads only. */
async function mineFor(item: DiscussedItem): Promise<MailItem | null> {
  const r = await call<{ conversations?: unknown[] }>(item.scope, "GET", "conversations?kind=channel");
  const title = discussionTitle(item.appId, item.key), at = scopeRef(item.scope);
  const found = (Array.isArray(r?.conversations) ? r.conversations : []).map(parseConversation).find((c) => c?.open && c.title === title && c.scope.kind === at.kind && c.scope.id === at.id);
  return found ? parseConversation((await call<{ conversation?: unknown }>(item.scope, "GET", `conversations/${enc(found.id)}`))?.conversation) ?? found : null;
}

async function history(scope: CollabScope, conversation: string, query: string): Promise<Message[]> {
  const r = await call<{ messages?: unknown[] }>(scope, "GET", `conversations/${enc(conversation)}/messages?${query}`);
  return (Array.isArray(r?.messages) ? r.messages : []).map(parseMessage).filter((m): m is Message => m?.conversation === conversation);
}
const withMessages = (t: Thread, more: readonly Message[]): Message[] => more.reduce((list, m) => upsert(list, m) as Message[], t.messages);

const visible = (): boolean => typeof document === "undefined" || document.visibilityState !== "hidden";
/** What is on screen has been read: here at once, and on the Portal, which clears it on the person's other computers. */
export function readThread(): void {
  const t = thread.peek();
  const seq = t ? latestSeq(t.messages) : 0, id = t?.conversation;
  if (!t || !id || !seq || !visible()) return;
  markRead(t.item.scope, id, seq);
  if (sentRead.get(id) === seq) return;
  sentRead.set(id, seq);
  // Kept here either way: a refused read mark is no news to the person.
  void call(t.item.scope, "POST", `conversations/${enc(id)}/read`, { seq }).catch(() => sentRead.delete(id));
}
const sentRead = new Map<string, number>();

/** What the index should say the newest message is. */
const healFrom = (item: DiscussedItem, last: Message, names: Names): DiscussionChange =>
  ({ kind: "heal", seq: last.seq, at: last.at, by: { id: last.from.startsWith("user:") ? last.from.slice(5) : item.scope.self?.id ?? "", name: nameFor(names, last.from) ?? "A teammate" } });

/** Show an item's discussion. What another item's thread was doing no longer counts. */
export async function openThread(item: DiscussedItem): Promise<void> {
  const ref = refOf(item), before = thread.peek();
  // The same item again (a retry, a reconnect, a teammate's first comment) keeps its messages on screen while it reads, and the form beside them.
  thread.value = before?.ref === ref && (before.conversation || before.status === "ready") ? { ...before, item, reading: true } : { ref, item, status: "loading", conversation: null, canWrite: item.scope.capabilities.canWrite, names: {}, messages: [], more: false, looked: {} };
  // Known to be out of reach: nobody waits for a call to fail. It is read when the account is back (`followThread`).
  if (outOfReach(item.scope)) { showHeld(ref); return; }
  try {
    if (untracked(() => indexOf(item.scope))?.status !== "ready") await loadIndex(item.scope);
    const entry = untracked(() => entryOf(item)), off = untracked(() => offIndex(item)), known = !!entry || off !== undefined, may = item.scope.capabilities.canWrite;
    let canWrite = may, found: MailItem | null = null;
    if (known && may) {
      try { found = await join(item); } catch (e) { if (!isReadOnly(e)) throw e; canWrite = false; }
    }
    found ??= await mineFor(item);
    if (!found) { patch(ref, { status: known && !canWrite ? "outside" : "ready", canWrite, conversation: null, messages: [], error: undefined, away: undefined, reading: undefined }); held.delete(ref); return; }
    const c = found;
    const page = await history(item.scope, c.id, `limit=${PAGE}`);
    patch(ref, (t) => {
      const messages = withMessages({ ...t, messages: t.conversation === c.id ? t.messages : [] }, page);
      // Read again after a long gap, the newest page may not reach what was held: only the page then, with the rest above it.
      const joined = !page.length || !t.messages.length || oldestSeq(page) <= latestSeq(t.messages) + 1;
      const list = joined ? messages : page;
      return { status: "ready", error: undefined, away: undefined, reading: undefined, conversation: c.id, canWrite, names: { ...t.names, ...c.names }, messages: list, more: oldestSeq(list) > 1 && list.length > 0,
        // What could not be read before is asked for again.
        looked: Object.fromEntries(Object.entries(t.looked).filter(([, m]) => m !== "unread")) };
    });
    readThread();
    // Written on another computer: this one learns it here.
    if (page.some((m) => m.from === `user:${item.scope.self?.id}`)) wroteIn(item);
    // The index can lag when whoever wrote last lost their connection right after, and it can be plain wrong. A settled discussion
    // whose line left the index stays out until something is said: looking does not put it back.
    const last = page.at(-1);
    if (last && canWrite && (entry ? entry.lastSeq !== last.seq : off === undefined || last.seq > off)) {
      await changeEntry(item, c.id, healFrom(item, last, c.names ?? {})).catch(() => {});
    }
  } catch (e) {
    if (noWayOut(e)) { showHeld(ref, explain(e)); return; }
    // Refused: what was held of it is not for them any more.
    patch(ref, (t) => ({ status: t.messages.length ? "ready" : "failed", error: explain(e), reading: undefined }));
    held.delete(ref);
  }
}

export async function loadOlder(): Promise<void> {
  const t = thread.peek();
  if (!t?.conversation) return;
  const at = oldestSeq(t.messages), page = olderPage(at, PAGE);
  if (!page) { patch(t.ref, { more: false }); return; }
  const got = await history(t.item.scope, t.conversation, `since=${page.since}&limit=${page.limit}`);
  patch(t.ref, (now) => { const r = mergeOlder(now.messages, got, at); return { messages: r.list as Message[], more: r.more }; });
}

/** Read back until a message is here. False when it is not in the discussion, or could not be reached. */
export async function reach(ref: string, m: Pick<Message, "id" | "seq">): Promise<boolean> {
  for (;;) {
    const t = thread.peek();
    if (t?.ref !== ref) return false;
    if (t.messages.some((x) => x.id === m.id)) return true;
    const at = oldestSeq(t.messages);
    if (!t.more || at <= m.seq) return false;
    try { await loadOlder(); } catch { return false; }
    const now = thread.peek();
    if (now?.ref === ref && now.more && oldestSeq(now.messages) >= at) return false;
  }
}

/** Look for messages that are older than what is on screen, one read each. The ids the discussion does not have are answered. */
export async function lookUp(ref: string, list: readonly Pick<Message, "id" | "seq">[]): Promise<string[]> {
  const t = thread.peek(), id = t?.conversation;
  if (t?.ref !== ref || !id) return [];
  const found = await Promise.all(list.map(async (d): Promise<[string, Message | null | "unread"]> => {
    try { return [d.id, (await history(t.item.scope, id, `since=${d.seq - 1}&limit=1`)).find((m) => m.id === d.id) ?? null]; } catch { return [d.id, "unread"]; }
  }));
  patch(ref, (now) => (now.conversation === id ? { looked: { ...now.looked, ...Object.fromEntries(found) } } : {}));
  void learnNames(ref);
  return found.flatMap(([gone, m]) => (m === null ? [gone] : []));
}

/** Look for decided messages. A decision whose message is not there is taken off the item, by someone who may write: nobody can say what it rests on. */
export async function lookFor(ref: string, list: readonly Decision[]): Promise<void> {
  const t = thread.peek(), gone = await lookUp(ref, list);
  if (t?.canWrite && t.conversation) for (const id of gone) await changeEntry(t.item, t.conversation, { kind: "undecide", id }).catch(() => {});
}

// ---------------------------------------------------------------- live

async function catchUp(t: Thread): Promise<void> {
  if (!t.conversation) return;
  const id = t.conversation, since = latestSeq(t.messages);
  try {
    const got = await history(t.item.scope, id, `since=${since}&limit=${MESSAGE_LIMITS.page}`);
    patch(t.ref, (now) => (now.conversation === id ? { messages: withMessages(now, got), error: undefined } : {}));
    readThread();
    void learnNames(t.ref);
  } catch { /* the next event or reconnect reads again */ }
}

/** Someone wrote, was mentioned or is among `also` whose name is not known: the conversation has the names. */
export async function learnNames(ref: string, also: readonly string[] = []): Promise<void> {
  const t = thread.peek();
  if (t?.ref !== ref || !t.conversation || also.every((a) => nameFor(t.names, a)) && t.messages.every((m) => nameFor(t.names, m.from) && m.mentions.every((a) => nameFor(t.names, a) || a.includes("@")))) return;
  try {
    const c = parseConversation((await call<{ conversation?: unknown }>(t.item.scope, "GET", `conversations/${enc(t.conversation)}`))?.conversation);
    if (c?.names) patch(ref, (now) => ({ names: { ...now.names, ...c.names } }));
  } catch { /* shown as "Someone" until then */ }
}

export function onThreadEvent(ev: MiniEvent): void {
  const t = thread.peek();
  if (!t) return;
  if (ev.type === "portal.resync" || ev.type === "events.lagged") { if (t.status !== "loading") void openThread(t.item); return; }
  // Somebody may just have mentioned this person, who could not read it until now.
  if (ev.type === "portal.message.created" && t.status === "outside" && eventIn(ev, t.item.scope)) { void openThread(t.item); return; }
  if (ev.type !== "portal.message.created" || ev.account !== t.item.scope.account || !t.conversation) return;
  const data = ev.data as { conversation?: unknown; seq?: unknown; message?: unknown } | null | undefined;
  if (data?.conversation !== t.conversation) return;
  const m = parseMessage(data.message);
  // Too large to come with the event, or one before it was missed: read from where we are.
  if (!m || m.conversation !== t.conversation || m.seq > latestSeq(t.messages) + 1) { void catchUp(t); return; }
  patch(t.ref, (now) => ({ messages: withMessages(now, [m]) }));
  readThread();
  void learnNames(t.ref);
}
/** While the sheet is up. Returns the undo. */
export function followThread(): () => void {
  const seen = () => { if (visible()) readThread(); };
  eventTaps.add(onThreadEvent);
  document.addEventListener("visibilitychange", seen);
  // A teammate wrote the first message while this person looked at an empty one.
  const stop = effect(() => {
    const t = thread.value;
    if (t?.status === "ready" && !t.away && !t.reading && !t.conversation && entryOf(t.item)) untracked(() => void openThread(t.item));
  });
  // The account is back: read what could not be read. The feed's own "resync" does not come when nothing was missed.
  let was: boolean | undefined;
  const back = effect(() => {
    const t = thread.value, off = t ? isAway(t.item.scope) : undefined;
    if (was && off === false && t?.away) untracked(() => void openThread(t.item));
    was = off;
  });
  return () => { stop(); back(); eventTaps.delete(onThreadEvent); document.removeEventListener("visibilitychange", seen); thread.value = null; };
}

// ---------------------------------------------------------------- drafts, for as long as the window lives

export interface Draft { text: string; picked: Person[]; /** The team's items in it, by the name after "#". */ items?: PickedLink[]; /** The send that failed: the same words go again as the same message. */ sent?: { body: string; clientId: string } }
const drafts = new Map<string, Draft>();
export const draftOf = (ref: string): Draft => drafts.get(ref) ?? { text: "", picked: [] };
export function keepDraft(ref: string, d: Draft): void { if (d.text) drafts.set(ref, d); else drafts.delete(ref); }

// ---------------------------------------------------------------- what a person does

const TOO_LONG = "That is too long for one comment. Split it in two.";
const newId = (): string => `itm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

/** Send one message, in a channel made for it when there is none yet, and note it in the index. */
async function say(t: Thread, body: string, clientId: string, then: (m: Message, by: Actor) => DiscussionChange, subject?: string, via?: string, replyTo?: string): Promise<{ message: Message; noted: string | null }> {
  if (utf8Bytes(body) > MESSAGE_LIMITS.bodyBytes) throw new Error(TOO_LONG);
  const { item, ref } = t, by = meIn(item.scope);
  const open = thread.peek();
  let id = open?.ref === ref ? open.conversation : t.conversation;
  const made = !id;
  if (!id) {
    const c = await join(item);
    id = c.id;
    patch(ref, (now) => ({ conversation: c.id, names: { ...now.names, ...c.names } }));
  }
  const r = await call<{ message?: unknown }>(item.scope, "POST", `conversations/${enc(id)}/messages`, { body, clientId, ...(subject ? { subject } : {}), ...(via ? { via } : {}), ...(replyTo ? { replyTo } : {}) });
  const message = parseMessage(r?.message);
  if (!message) throw new Error("The Portal did not answer properly.");
  patch(ref, (now) => ({ messages: withMessages(now, [message]) }));
  wroteIn(item);
  // Somebody had already started one, and nobody here knew.
  if (made && message.seq > 1) void openThread(item);
  readThread();
  void learnNames(ref);
  try { await changeEntry(item, id, then(message, by)); return { message, noted: null }; } catch (e) { return { message, noted: explain(e) }; }
}

/** What became of something said. `warning`: it went, and there is something the person should still know. `later`: it could not get out. `there`: it went before, in other words. */
export type Said = { ok: true; warning?: string; later?: true } | { ok: false; message: string; later?: true; there?: true };
/** No connection, or no answer in time: the same message can go again. */
const noWayOut = (e: unknown): boolean => e instanceof TypeError || (e instanceof HostError && (e.code === "upstream_error" || e.code === "timeout"));
/** The Portal has a message with this `clientId`, and it says something else. */
export const saidBefore = (e: unknown): boolean => e instanceof HostError && e.status === 409 && (e.detail as { code?: unknown } | undefined)?.code === "client_id_reused";
const notSaid = (e: unknown): Said => ({ ok: false, message: isReadOnly(e) ? "You can read this discussion but not write in it." : explain(e), ...(noWayOut(e) ? { later: true } : {}), ...(saidBefore(e) ? { there: true } : {}) });

/** Send what is in the composer. Without a connection it waits and goes by itself (waitingComments.ts); a refused one stays the draft. */
export async function sendComment(t: Thread, d: Draft): Promise<Said> {
  const body = wireBody(withLinks(d.text, d.items), d.picked);
  if (!body) return { ok: true };
  if (utf8Bytes(body) > MESSAGE_LIMITS.bodyBytes) return { ok: false, message: TOO_LONG };
  const clientId = d.sent?.body === body ? d.sent.clientId : newId();
  // After the ones that wait here already, so that they come in the order they were written.
  const behind = untracked(() => waitingAt(t.ref)).some((w) => !w.why), wait = behind || outOfReach(t.item.scope);
  const kept = addWaiting(t.item, { id: clientId, body, text: d.text, picked: d.picked, ...(d.items ? { items: d.items } : {}) }, !wait);
  if (kept && wait) { drafts.delete(t.ref); if (behind) void sendWaiting(); return { ok: true, later: true }; }
  keepDraft(t.ref, { ...d, sent: { body, clientId } });
  const r = await sendWords(t, d.picked, body, clientId, () => { drafts.delete(t.ref); dropWaiting(clientId); });
  if (r.ok || !kept) return r;
  if (!r.later) { dropWaiting(clientId); return r; }
  drafts.delete(t.ref);
  leaveWaiting(clientId);
  return { ok: true, later: true };
}

/** Send a comment's body, or a question's. `gone`: it is on the Portal, whatever else is to be said of it. */
export async function sendWords(t: Thread, picked: readonly Person[], body: string, clientId: string, gone: (m: Message) => void, subject?: string, replyTo?: string): Promise<Said> {
  try {
    const known = !!untracked(() => entryOf(t.item));
    const { message, noted } = await say(t, body, clientId, (m, by) => ({ kind: "said", seq: m.seq, at: m.at, by }), subject, undefined, replyTo);
    gone(message);
    // When the index did not take it, the next person to open the discussion puts that right. For the first comment nobody can.
    if (noted && !known) return { ok: true, warning: `Your comment is sent, but teammates will not see this discussion listed. ${noted}` };
    const missed = message.mentions.length ? await notReached(t, message.mentions, picked) : [];
    return missed.length ? { ok: true, warning: cannotOpen(missed, t.item.scope) } : { ok: true };
  } catch (e) { return notSaid(e); }
}

/** This person is in an item's discussion from now on: only who is in it may read what was said there. */
export const joinTalk = async (item: DiscussedItem): Promise<void> => { await join(item); };

/** Send a comment that waited, whether or not its item's sheet is open. `replyTo`: the message it answers, whose writer hears of it. */
export async function sendKept(item: DiscussedItem, picked: readonly Person[], body: string, clientId: string, replyTo?: string): Promise<Said> {
  try {
    const open = thread.peek(), here = open?.ref === refOf(item) && open.status === "ready" && open.conversation;
    return await sendWords(here ? { ...open, item } : quietThread(item, await join(item)), picked, body, clientId, () => {}, undefined, replyTo);
  } catch (e) { return notSaid(e); }
}

/** An item's thread while its sheet need not be open: only what sending needs. */
const quietThread = (item: DiscussedItem, c: MailItem): Thread => ({ ref: refOf(item), item, status: "ready", conversation: c.id, canWrite: true, names: c.names ?? {}, messages: [], more: false, looked: {} });

/** Write one line in an item's discussion while its sheet need not be open. The same `clientId` is the same message. `via`: who wrote it
 *  for this person, when they did not themselves. Null when it went, else why not. */
export async function answerThread(item: DiscussedItem, text: string, clientId: string, via?: string): Promise<string | null> {
  try {
    await say(quietThread(item, await join(item)), text, clientId, (m, by) => ({ kind: "said", seq: m.seq, at: m.at, by }), undefined, via);
    return null;
  } catch (e) { return isReadOnly(e) ? "You can read this discussion but not write in it." : explain(e); }
}

/** Resolve, reopen, or take back who it is with. Null when done, else why not. */
export async function mark(t: Thread, kind: "resolve" | "reopen" | "done"): Promise<string | null> {
  if (!t.conversation) return null;
  // Whoever gave it has it again. When the one who got it is done with it, it was theirs all the same.
  const me = meIn(t.item.scope).id, was = kind === "done" ? untracked(() => entryOf(t.item))?.with : undefined;
  try { await changeEntry(t.item, t.conversation, kind === "reopen" ? { kind } : { kind, at: Date.now(), by: meIn(t.item.scope) }); }
  catch (e) { return explain(e); }
  // Settled by this person themselves: no news when they are back.
  if (kind !== "reopen") forgetHanded(t.item);
  if (was?.by.id === me && was.to.id !== me) itemHanded(t.item, null);
  if (kind === "resolve") { itemDid(t.item, DID_ITS_DISCUSSION); itemMoment(t.item, { m: "settled" }); }
  return null;
}

/** The index does not have the item when whoever wrote last lost their connection right after. */
async function listed(t: Thread, conversation: string): Promise<void> {
  const last = t.messages.at(-1);
  if (last && !untracked(() => entryOf(t.item))) await changeEntry(t.item, conversation, healFrom(t.item, last, t.names));
}

/** Say at a message which task was made from it, for everyone and for good. Whether that worked. */
export async function noteTask(t: Thread, message: string, task: string): Promise<boolean> {
  if (!t.conversation) return false;
  try {
    await listed(t, t.conversation);
    await changeEntry(t.item, t.conversation, { kind: "task", task: { id: message, task, by: meIn(t.item.scope), at: Date.now() } });
    return true;
  } catch { return false; }
}

/** Put a message among what was decided about the item, or put one back as it was. `text`: its line, when that is not all of the message. `instead`: the id of the decision it takes the place of. Null when done, else why not. */
export async function decide(t: Thread, what: Message | Decision, nameOf: (address: string) => string, { text, instead }: { text?: string; instead?: string } = {}): Promise<string | null> {
  if (!t.conversation) return null;
  const decision = "body" in what ? { id: what.id, seq: what.seq, text: text ?? (lineOf(what, nameOf) || NO_WORDS), by: meIn(t.item.scope), at: Date.now() } : what;
  try {
    await listed(t, t.conversation);
    await changeEntry(t.item, t.conversation, { kind: "decide", decision, ...(instead ? { instead } : {}) });
    // One put back as it was is not decided anew.
    if ("body" in what) itemMoment(t.item, { m: "decided", text: decision.text });
    return null;
  } catch (e) { return isReadOnly(e) ? "You can read this discussion but not change it." : explain(e); }
}
/** `back`: the decision this one had taken the place of, which stands again. */
export async function undecide(t: Thread, id: string, back?: Decision): Promise<string | null> {
  if (!t.conversation) return null;
  if (back && untracked(() => entryOf(t.item))?.decided?.find((d) => d.id === id)?.was?.id !== back.id) return "Someone changed what is decided here a moment ago.";
  try { await changeEntry(t.item, t.conversation, { kind: "undecide", id, ...(back ? { back } : {}) }); return null; }
  catch (e) { return isReadOnly(e) ? "You can read this discussion but not change it." : explain(e); }
}

/** Hand the item to someone: a message in the discussion that mentions them, and "With Priya, from Sara" for everyone. */
export async function handOver(t: Thread, to: Actor, note: string, clientId: string, via?: string): Promise<Said> {
  if (!userAddress(to.id)) return { ok: false, message: "That person cannot be reached from here." };
  try {
    const { noted } = await say(t, handoverBody(to.id, note), clientId, (m, by) => ({ kind: "hand", seq: m.seq, at: m.at, by, to }), HANDOVER_SUBJECT, via);
    itemDid(t.item, didHandOver(to.name));
    if (noted) return { ok: true, warning: `${to.name} was told, but Mini could not show the item as with them. ${noted}` };
    if (!(await notReached(t, [`user:${to.id}`], [])).length) { itemHanded(t.item, to.id); if (!via) itemMoment(t.item, { m: "handed", to }); return { ok: true }; }
    // Nobody is told an item is with someone who cannot open it.
    const id = onScreen(t).conversation;
    if (id) await changeEntry(t.item, id, { kind: "done" }).catch(() => {});
    return { ok: true, warning: cannotOpen([to.name], t.item.scope) };
  } catch (e) { return { ok: false, message: isReadOnly(e) ? "You can look here but not hand things over." : explain(e) }; }
}
/** The same while its sheet need not be open, as before somebody is away. The same `clientId` is the same message. */
export async function handQuietly(item: DiscussedItem, to: Actor, note: string, clientId: string, via?: string): Promise<Said> {
  try { return await handOver(quietThread(item, await join(item)), to, note, clientId, via); }
  catch (e) { return { ok: false, message: isReadOnly(e) ? "You can look here but not hand things over." : explain(e) }; }
}
/**
 * Hand an item over without its discussion being up, as when somebody hands over all of their work at once. The line goes into the
 * discussion the item has. Throws when either half did not happen.
 */
export async function handItem(item: DiscussedItem, to: Actor, clientId: string): Promise<void> {
  const by = meIn(item.scope), { id } = await join(item);
  const r = await call<{ message?: unknown }>(item.scope, "POST", `conversations/${enc(id)}/messages`, { body: handoverBody(to.id, ""), clientId, subject: HANDOVER_SUBJECT });
  const m = parseMessage(r?.message);
  if (!m) throw new Error("The Portal did not answer properly.");
  await changeEntry(item, id, { kind: "hand", seq: m.seq, at: m.at, by, to });
  itemHanded(item, to.id);
}

export const newClientId = newId;

/** The thread as the sheet has it now, when it shows this item. */
const onScreen = (t: Thread): Thread => { const open = thread.peek(); return open?.ref === t.ref ? open : t; };
const cannotOpen = (names: string[], s: CollabScope): string => `${new Intl.ListFormat("en").format(names)} cannot open this ${s.kind}, so they were not told.`;
/** Who a mention did not reach, by name: the Portal brings in whoever may see the place. Nobody when it cannot be asked. */
async function notReached(of: Thread, who: readonly Address[], picked: readonly Person[]): Promise<string[]> {
  const t = onScreen(of);
  if (!t.conversation) return [];
  try {
    const c = parseConversation((await call<{ conversation?: unknown }>(t.item.scope, "GET", `conversations/${enc(t.conversation)}`))?.conversation);
    return who.filter((a) => c && a.startsWith("user:") && !c.members.includes(a)).map((a) => picked.find((p) => p.address === a)?.name ?? nameFor(t.names, a) ?? "Someone");
  } catch { return []; }
}
export function resetThreadForTests(): void { thread.value = null; held.clear(); }
