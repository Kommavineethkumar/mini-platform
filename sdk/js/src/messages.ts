// mini.messages (docs/design/collaboration-framework.md): chat channels, direct messages, @mentions and mail between people
// and bots, through the host's /api/v1/messages routes (capability `collab.messages`) to the portal.
//
// Every send goes through one ordered queue in kv (`messages/v1/queue`), each item with its `clientId`. An item is written
// before it is sent. A prepared send that waited checks for an exact receipt first; if it must try again it uses the same
// clientId, so the portal keeps one message. While the portal cannot be reached the queue waits, the send resolves with a
// PendingMessage, and the queue flushes in order on reconnect. Order holds per account and org: an org that cannot be
// reached holds back only its own sends, and a send that could not go for QUEUE_TTL_MS is dropped and reported.

import {
  MESSAGE_LIMITS, parseAddress, parseConversation, parseMessage, userAddress, utf8Bytes,
  type Address, type ChatMessage, type Conversation, type ConversationKind, type MailItem, type Message, type MiniEvent, type PendingMessage,
} from "@mini/types";
import type { Kv } from "./caps";
import { MiniApiError } from "./errors";
import { isRecord } from "./protocol";

export const MESSAGES_QUEUE_KEY = "messages/v1/queue";
const REFUSAL_KEY = "messages/v1/read-only-receipts";
const REFUSAL_BODY_TTL_MS = 24 * 60 * 60 * 1000;
const REFUSAL_LIMIT = 24;
/** How long a send may wait in the queue before it is dropped and reported (an org you left, a portal gone for good). */
export const QUEUE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Which portal account and org a call goes to (the app's context), and who "me" is when known. */
export interface MessagesTarget { account?: string; org?: string; self?: string }

/** What `mini.messages` needs from its surroundings. `createMini` supplies it; tests pass fakes. */
export interface MessagesHost {
  kv: Kv;
  request<R = unknown>(method: string, path: string, body?: unknown): Promise<R>;
  target(): MessagesTarget;
  /** Host events (`portal.message.created`, `portal.resync`, `portal.feed`). May throw while the socket is not ready. */
  hostEvent?(type: string, cb: (e: MiniEvent) => void): () => void;
  /** Resolves once kv and host events can be used; a queue left by an earlier run is sent from then on. Default: now. */
  ready?(): Promise<unknown>;
  /** How many sends the queue still holds for a portal that cannot be reached; 0 when none. Said once at the start and then on every change. */
  waits?(count: number): void;
  newId?(): string;
  now?(): number;
}

type Target = { account?: string; org?: string };

/** One send waiting for the portal. Mail creates its conversation first, idempotently on `<clientId>:conversation`. */
type QueuedMessage = { k: "message"; clientId: string; target: Target; conversation: string; body: string; subject?: string; replyTo?: string;
  from?: Address; at: number; retainOnReadOnly?: true; waited?: true; prepared?: true };
export type QueuedSend =
  | QueuedMessage
  | { k: "mail"; clientId: string; target: Target; to: Address[]; subject: string; body: string; from?: Address; at: number };

/** A queued send the portal refused for good (`403`, `404`, `409`, `413`, …), or one that waited too long. It is out of the queue. */
export interface MessageSendFailure { clientId: string; conversation: string; error: MiniApiError }

export interface SendInput {
  body: string; subject?: string; replyTo?: string; from?: Address;
  /** Optional UUID from a private draft handoff. Persist it first; never use it to resend an uncertain attempt. */
  attemptId?: string;
  /** Explicitly retain a bounded private receipt if a queued, addressed send is later refused as read-only. */
  retainOnReadOnly?: true;
}
export interface MessageSendReceipt {
  messageId: string; conversationId: string; clientId: string; from: Address; seq: number; at: number;
}
export interface RefusedMessage { clientId: string; conversation: string; from: Address; body: string; at: number }
type RefusalRow = Omit<RefusedMessage, "body"> & { body?: string; target: Target; closedAt: number };
export interface MailInput { to: Address[]; subject: string; body: string; from?: Address }
export interface CreateConversationInput {
  kind: ConversationKind; title?: string; members: Address[]; from?: Address;
  scope?: { kind: "org" } | { kind: "workspace"; id: string } | { kind: "project"; id: string };
  /** A channel anyone who may write in its scope joins by asking for the same title again (`create` then returns it). */
  open?: boolean;
}
export interface MembersInput { add?: Address[]; remove?: Address[] }
/** `personal` is true on the portal this Mini keeps for itself (a personal workspace), false on a team's. */
export interface MessagesIdentity { account: string; org: string; personal: boolean; self: { id: string; name: string } }

export interface ConversationHandle {
  readonly id: string;
  /** Messages after `since` (or the latest page), then this app's queued sends to it as pending. */
  history(since?: number, limit?: number): Promise<ChatMessage[]>;
  /** Local read-only refusals for the exact account, org, conversation and Portal-verified author. Does not retry sends. */
  refusals?(author: Address): Promise<RefusedMessage[]>;
  /** Remove the private body, retaining the terminal receipt so an outdated queue won't send it. */
  dismissRefusal?(author: Address, clientId: string): Promise<boolean>;
  /** Resolves with the stored message, or with a PendingMessage when the portal cannot be reached now. */
  send(m: SendInput): Promise<ChatMessage>;
  /** Read only the signed-in human sender's receipt. Undefined means unconfirmed, never permission to resend. */
  sendReceipt?(attemptId: string, author: Address): Promise<MessageSendReceipt | undefined>;
  /**
   * `message`: each new message once, your own included, and a PendingMessage when a send of yours is queued; the confirmed
   * message keeps its `clientId`, so key rows by it. `error`: a queued send the portal refused.
   */
  subscribe(type: "message", cb: (m: ChatMessage) => void): () => void;
  subscribe(type: "error", cb: (e: MessageSendFailure) => void): () => void;
  /** Moves your read mark (or one of your bot's, with `as`) to `seq`, by default to the latest message. */
  markRead(o?: { seq?: number; as?: Address }): Promise<void>;
  /** Adds and removes members (the creator or an org admin), or takes your own addresses out. Returns the conversation. */
  members(o: MembersInput): Promise<Conversation>;
  close(): void;
}

export interface MiniMessages {
  /** Your conversations, most recent first. */
  conversations(o?: { kind?: ConversationKind }): Promise<Conversation[]>;
  get(id: string): Promise<Conversation>;
  create(o: CreateConversationInput): Promise<Conversation>;
  open(id: string): ConversationHandle;
  /** Where calls from here go and who you are there. A personal workspace has an answer too: the portal this Mini keeps for itself. */
  me(): Promise<MessagesIdentity>;
  mail: {
    /** Mail where you or one of your bots (only `as`, when given) is a member, unread first. */
    inbox(o?: { as?: Address }): Promise<MailItem[]>;
    send(m: MailInput): Promise<ChatMessage>;
  };
  /** Sends still waiting in the queue. */
  pending(): Promise<PendingMessage[]>;
  /** Try the queue now. */
  flush(): Promise<void>;
  /**
   * The same client aimed at another account and org than the app's context (an app that lets the person pick the org, as
   * Portal does). It shares the queue, the open conversations and the events; only where its calls go differs.
   */
  at(target: { account?: string; org?: string }): MiniMessages;
}

const RETRY_CODES: readonly string[] = ["network_error", "timeout", "not_ready", "unauthenticated", "rate_limited", "upstream_error"];
const RETRY_STATUS = new Set([0, 401, 408, 429, 500, 502, 503, 504]);
/**
 * The portal cannot take it now (no connection, signed out, overloaded): keep it queued. collab's `isOffline` also counts
 * 404, because a room route may not exist yet; here a 404 is the portal's real answer (no such conversation), so it is final.
 */
export const isRetryable = (e: unknown): boolean => !(e instanceof MiniApiError) || RETRY_CODES.includes(e.code) || RETRY_STATUS.has(e.status);

const invalid = (message: string) => new MiniApiError("invalid_input", message, 400);

function checkAddress(a: unknown, what: string): Address {
  const p = parseAddress(a);
  if (!p) throw invalid(`${what} must be user:<id> or bot:<ownerId>/<botId>.`);
  return p;
}

function checkText(body: unknown, subject: unknown) {
  if (typeof body !== "string" || !body.trim()) throw invalid("Write a message.");
  if (utf8Bytes(body) > MESSAGE_LIMITS.bodyBytes) throw invalid(`A message is at most ${MESSAGE_LIMITS.bodyBytes / 1024} KB.`);
  if (subject !== undefined && (typeof subject !== "string" || utf8Bytes(subject) > MESSAGE_LIMITS.subjectBytes)) throw invalid(`A subject is at most ${MESSAGE_LIMITS.subjectBytes} bytes.`);
}

/** Mail's conversation is titled by its subject, cut to the portal's title length (the message keeps the whole subject). */
export const mailTitle = (subject: string): string => [...subject.trim()].slice(0, MESSAGE_LIMITS.titleChars).join("").trim();

const str = (x: unknown): x is string => typeof x === "string";
function validQueued(x: unknown): x is QueuedSend {
  if (!isRecord(x) || !str(x.clientId) || !str(x.body) || typeof x.at !== "number" || !isRecord(x.target)) return false;
  if (x.from !== undefined && !parseAddress(x.from)) return false;
  if (x.k === "message") return str(x.conversation) && (x.prepared !== true ||
    (preparedId(x.clientId) && isPersonal(x.from) && str(x.target.account) && !!x.target.account && str(x.target.org) && !!x.target.org));
  return x.k === "mail" && str(x.subject) && Array.isArray(x.to) && x.to.every((a) => parseAddress(a) !== null);
}
const readQueue = (v: unknown): QueuedSend[] => (Array.isArray(v) ? v.filter(validQueued) : []);
/** Tries at one write of the queue while other windows write it too. */
const SAVE_TRIES = 12;
const targetKey = (t: Target) => `${t.account ?? ""}\n${t.org ?? ""}`;

const sameTarget = (a: Target, b: Target) => a.account === b.account && a.org === b.org;

const isPersonal = (a: unknown): a is Address => {
  const parsed = parseAddress(a);
  return parsed?.startsWith("user:") === true;
};
const preparedId = (id: unknown): id is string =>
  typeof id === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
const shouldRetain = (i: QueuedSend): i is QueuedMessage & { from: Address } =>
  i.k === "message" && i.retainOnReadOnly === true && !!i.target.account && !!i.target.org && isPersonal(i.from);
const readOnlyError = (e: unknown): boolean =>
  e instanceof MiniApiError && e.status === 403 && isRecord(e.detail) && e.detail.code === "read_only";
const closedError = () => new MiniApiError("forbidden", "Portal refused this message because the chat is read-only.", 403, { code: "read_only" });
const receiptFor = (r: RefusalRow, i: QueuedMessage): boolean =>
  r.clientId === i.clientId && r.conversation === i.conversation && r.from === i.from && sameTarget(r.target, i.target);

function refusalRow(v: unknown): v is RefusalRow {
  return isRecord(v) && str(v.clientId) && str(v.conversation) && isPersonal(v.from)
    && isRecord(v.target) && str(v.target.account) && str(v.target.org)
    && typeof v.at === "number" && Number.isFinite(v.at) && typeof v.closedAt === "number" && Number.isFinite(v.closedAt)
    && (v.body === undefined || str(v.body));
}

interface Handle {
  id: string;
  target: Target;
  seen: Set<string>;
  /** Highest seq delivered or loaded: 0 until the handle has seen any. */
  last: number;
  messages: Set<(m: ChatMessage) => void>;
  errors: Set<(e: MessageSendFailure) => void>;
  catching: Promise<void> | null;
  /** Another catch-up was asked for while one ran: its answer may predate the message that asked. */
  again: boolean;
  /** history() answered: `last` is what the portal had then, even 0 for an empty conversation. */
  loaded: boolean;
}

export function makeMessages(host: MessagesHost): MiniMessages {
  const now = host.now ?? Date.now;
  const newId = host.newId ?? (() => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
  const enc = encodeURIComponent;
  const clean = (t: Target): Target => ({ ...(t.account ? { account: t.account } : {}), ...(t.org ? { org: t.org } : {}) });
  const contextTarget = (): Target => clean(host.target());
  const qs = (t: Target, extra: Record<string, string | number | undefined> = {}) => {
    const parts = Object.entries({ ...t, ...extra }).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${enc(k)}=${enc(String(v))}`);
    return parts.length ? `?${parts.join("&")}` : "";
  };
  const base = "/api/v1/messages";

  let queue: QueuedSend[] | null = null;
  let loading: Promise<QueuedSend[]> | null = null;
  let flushing: Promise<void> | null = null;
  /** Targets whose portal could not be reached on the last try: their sends wait for a reconnect or the retry timer. */
  const offline = new Set<string>();
  let retries = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const waiters = new Map<string, { resolve: (m: ChatMessage) => void; reject: (e: unknown) => void }>();
  /** clientIds already shown as pending, so each is announced once. */
  const announced = new Set<string>();
  /** clientIds this instance took out of the queue: another window's copy of the queue must not bring them back. */
  const done = new Set<string>();
  /** clientIds the stored queue holds: the only sends that may be called waiting. */
  const kept = new Set<string>();
  const handles = new Set<Handle>();
  /** The count last given to `host.waits`: Mini names what a closed app still holds, so a queue that went out must say so too. */
  let told = -1;
  const tell = () => {
    const n = (queue ?? []).reduce((sum, i) => sum + (offline.has(targetKey(i.target)) ? 1 : 0), 0);
    if (n !== told) { told = n; host.waits?.(n); }
  };

  const load = (): Promise<QueuedSend[]> => {
    if (queue) return Promise.resolve(queue);
    return (loading ??= host.kv.get<unknown>(MESSAGES_QUEUE_KEY).then(
      (v) => {
        if (!queue) { queue = readQueue(v); for (const i of queue) kept.add(i.clientId); if (!queue.length) tell(); }
        return queue;
      },
      () => (queue ??= []),
    ));
  };
  /**
   * Writes the queue, one write at a time in call order, each with the state as it is when it runs, so the last one always
   * holds the latest queue. Items another window queued meanwhile are kept: it sends them, and a later run picks them up.
   * A stored queue that cannot be read now is not written over: what waits in it may be nowhere else.
   */
  let saving: Promise<void> = Promise.resolve();
  const save = (): Promise<void> => (saving = saving.then(async () => {
    try {
      for (let tries = 1; ; tries++) {
        const raw = await host.kv.get<unknown>(MESSAGES_QUEUE_KEY);
        const mine = queue ?? [];
        const ids = new Set(mine.map((i) => i.clientId));
        const next = [...mine, ...readQueue(raw).filter((i) => !ids.has(i.clientId) && !done.has(i.clientId))];
        // Written only over what was just read: another window may have queued a message since, and a plain write would drop it.
        const swapped = await host.kv.compareExchange?.(MESSAGES_QUEUE_KEY, raw ?? undefined, next);
        if (swapped === false) { if (tries < SAVE_TRIES) continue; throw new Error("another window kept changing it"); }
        if (swapped === undefined) await host.kv.set(MESSAGES_QUEUE_KEY, next); // a host without the atomic write
        for (const id of ids) kept.add(id);
        return;
      }
    } catch (e) { console.error("[mini] could not save the message queue", e); }
  }));
  const take = async (q: QueuedSend[], item: QueuedSend) => {
    const at = q.indexOf(item);
    if (at >= 0) q.splice(at, 1);
    done.add(item.clientId);
    await save();
  };

  const refusalRows = (raw: unknown): RefusalRow[] => {
    const at = now();
    return (Array.isArray(raw) ? raw.filter(refusalRow) : [])
      .filter(row => at - row.at <= QUEUE_TTL_MS)
      .sort((a, b) => b.closedAt - a.closedAt).slice(0, REFUSAL_LIMIT)
      .map(row => at - row.closedAt <= REFUSAL_BODY_TTL_MS ? row : { ...row, body: undefined });
  };
  const storeRefusal = async (i: QueuedMessage & { from: Address }) => {
    if (!host.kv.compareExchange) return;
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const raw = await host.kv.get<unknown>(REFUSAL_KEY);
        const rows = refusalRows(raw);
        if (rows.some(row => receiptFor(row, i))) return;
        const row: RefusalRow = { clientId: i.clientId, conversation: i.conversation, from: i.from, body: i.body,
          at: i.at, target: i.target, closedAt: now() };
        const stored = await host.kv.compareExchange(REFUSAL_KEY, raw, [row, ...rows].slice(0, REFUSAL_LIMIT));
        if (stored !== false) return;
      }
    } catch { /* A local-storage problem cannot put a definitive refusal back in the send queue. */ }
  };
  const checkedRefusal = async (i: QueuedMessage) => {
    try { return refusalRows(await host.kv.get<unknown>(REFUSAL_KEY)).some(row => receiptFor(row, i)); }
    catch { throw new MiniApiError("upstream_error", "Mini couldn't check whether this send was already refused."); }
  };

  const selfAddress = (): Address | undefined => { const s = host.target().self; return s ? userAddress(s) ?? undefined : undefined; };
  const pendingOf = (i: QueuedSend): PendingMessage => {
    const from = i.from ?? selfAddress();
    return {
      pending: true, clientId: i.clientId, conversation: i.k === "message" ? i.conversation : "", body: i.body, at: i.at,
      ...(from ? { from } : {}), ...(i.subject ? { subject: i.subject } : {}), ...(i.k === "message" && i.replyTo ? { replyTo: i.replyTo } : {}),
    };
  };

  function emit(h: Handle, m: ChatMessage) {
    if (!m.pending) {
      if (h.seen.has(m.id)) return;
      h.seen.add(m.id);
      if (m.seq > h.last) h.last = m.seq;
    }
    h.messages.forEach((cb) => { try { cb(m); } catch (e) { console.error("[mini] message listener failed", e); } });
  }
  // Conversation IDs belong to a Portal. The local queue shares one client, but not one message feed.
  const toHandles = (target: Target, m: ChatMessage) => handles.forEach((h) => {
    if (h.id === m.conversation && sameTarget(h.target, target)) emit(h, m);
  });

  /** The sender and open handles in the same account, org and conversation see a pending item once. */
  // Only opt-in sends pay for the additional durable transition. Announce after the marker is stored.
  const markWaited = (i: QueuedSend): Promise<void> | undefined => {
    if (i.k !== "message" || (!shouldRetain(i) && i.prepared !== true) || i.waited === true) return;
    i.waited = true;
    return save();
  };
  function waiting(i: QueuedSend) {
    const p = pendingOf(i);
    const w = waiters.get(i.clientId);
    if (w) { waiters.delete(i.clientId); w.resolve(p); }
    if (!announced.has(i.clientId)) { announced.add(i.clientId); if (p.conversation) toHandles(i.target, p); }
  }
  function confirmed(i: QueuedSend, m: Message) {
    announced.delete(i.clientId);
    const w = waiters.get(i.clientId);
    if (w) { waiters.delete(i.clientId); w.resolve(m); }
    toHandles(i.target, m);
  }
  function refused(i: QueuedSend, e: unknown) {
    announced.delete(i.clientId);
    const error = e instanceof MiniApiError ? e : new MiniApiError("internal", String(e));
    const w = waiters.get(i.clientId);
    if (w) { waiters.delete(i.clientId); w.reject(error); return; }
    const f: MessageSendFailure = { clientId: i.clientId, conversation: i.k === "message" ? i.conversation : "", error };
    handles.forEach((h) => {
      if (sameTarget(h.target, i.target) && (h.id === f.conversation || !f.conversation)) {
        h.errors.forEach((cb) => { try { cb(f); } catch (x) { console.error("[mini] message listener failed", x); } });
      }
    });
    if (!handles.size) console.error("[mini] a queued message was refused", f);
  }

  /**
   * The send cannot go now, so it waits. When this computer's storage does not take it (the disk is full), closing Mini would
   * lose it: it goes back to its sender with the reason, and is not sent later. Returns whether it is still in the queue.
   */
  async function hold(q: QueuedSend[], i: QueuedSend): Promise<boolean> {
    const stored = markWaited(i);
    if (stored) await stored;
    if (!kept.has(i.clientId)) await save();
    if (!kept.has(i.clientId) && waiters.has(i.clientId)) {
      await take(q, i);
      refused(i, new MiniApiError("internal", "This message could not be sent now, and Mini could not keep it to send later. Check that this computer's storage is not full, then send it again.", 507));
      return false;
    }
    waiting(i);
    return true;
  }

  function schedule() {
    if (timer) return;
    timer = setTimeout(() => { timer = null; void flush(); }, Math.min(60_000, 5_000 * 2 ** retries++));
  }

  async function readReceipt(target: Target, id: string, attemptId: string, author: Address): Promise<MessageSendReceipt | undefined> {
    let result: Record<string, unknown>;
    try {
      result = await host.request<Record<string, unknown>>("GET", `${base}/conversations/${enc(id)}/messages/receipts/${enc(attemptId)}${qs(target)}`);
    } catch (e) {
      if (e instanceof MiniApiError && e.status === 404) return undefined;
      throw e;
    }
    const r = result?.receipt;
    if (!isRecord(r) || !str(r.messageId) || !r.messageId || r.conversationId !== id || r.clientId !== attemptId || r.from !== author
      || typeof r.seq !== "number" || !Number.isSafeInteger(r.seq) || r.seq < 1 || typeof r.at !== "number" || !Number.isFinite(r.at)) {
      throw new MiniApiError("upstream_error", "Portal did not confirm this exact send receipt.", 502);
    }
    return { messageId: r.messageId, conversationId: id, clientId: attemptId, from: author, seq: r.seq, at: r.at };
  }

  async function recoverPrepared(i: QueuedSend): Promise<Message | undefined> {
    if (i.k !== "message" || i.prepared !== true || i.waited !== true || !isPersonal(i.from)) return;
    const receipt = await readReceipt(i.target, i.conversation, i.clientId, i.from);
    // Missing includes older hosts without the route. Only the already authorized, same-ID queue may retry.
    if (!receipt) return;
    // A confirmed operation must not fall through to another POST just because history is unavailable.
    const list = await host.request<Record<string, unknown>>("GET",
      `${base}/conversations/${enc(i.conversation)}/messages${qs(i.target, { since: receipt.seq - 1, limit: 1 })}`)
      .catch(() => { throw new MiniApiError("upstream_error", "Portal confirmed the send, but its message could not be read.", 502); });
    const message = Array.isArray(list?.messages) ? parseMessage(list.messages[0]) : null;
    if (!message || message.id !== receipt.messageId || message.seq !== receipt.seq || message.conversation !== receipt.conversationId ||
        message.from !== receipt.from || message.clientId !== receipt.clientId) {
      throw new MiniApiError("upstream_error", "Portal confirmed the send, but its message could not be read.", 502);
    }
    return message;
  }

  async function deliver(i: QueuedSend): Promise<Message> {
    let conversation = i.k === "message" ? i.conversation : "";
    if (i.k === "mail") {
      const r = await host.request<Record<string, unknown>>("POST", `${base}/conversations${qs(i.target)}`, {
        kind: "mail", title: mailTitle(i.subject), members: i.to, ...(i.from ? { from: i.from } : {}), clientId: `${i.clientId}:conversation`,
      });
      const c = parseConversation(r?.conversation);
      if (!c) throw new MiniApiError("upstream_error", "The portal sent a conversation Mini cannot read.", 502);
      conversation = c.id;
    }
    const body = {
      body: i.body, clientId: i.clientId, ...(i.subject ? { subject: i.subject } : {}),
      ...(i.k === "message" && i.replyTo ? { replyTo: i.replyTo } : {}), ...(i.from ? { from: i.from } : {}),
    };
    const r = await host.request<Record<string, unknown>>("POST", `${base}/conversations/${enc(conversation)}/messages${qs(i.target)}`, body);
    const m = parseMessage(r?.message);
    if (!m) throw new MiniApiError("upstream_error", "The portal sent a message Mini cannot read.", 502);
    if (i.k === "message" && i.prepared === true && (m.clientId !== i.clientId || m.conversation !== i.conversation || m.from !== i.from)) {
      throw new MiniApiError("upstream_error", "Portal did not confirm this exact send.", 502);
    }
    return m;
  }

  /**
   * Sends the queue in order, one at a time. A target that cannot be reached keeps its sends, in order, and the others go
   * on. Only one flush runs; a send during it is picked up by the same loop.
   */
  function flush(): Promise<void> {
    return (flushing ??= (async () => {
      try {
        const q = await load();
        const blocked = new Set<string>();
        for (let at = 0; at < q.length;) {
          const item = q[at];
          if (!item) break;
          const key = targetKey(item.target);
          if (now() - item.at > QUEUE_TTL_MS) {
            await take(q, item);
            refused(item, new MiniApiError("request_expired", `This message could not be sent for ${QUEUE_TTL_MS / 86_400_000} days and was dropped.`, 410));
            continue;
          }
          if (blocked.has(key)) { if (await hold(q, item)) at++; continue; }
          let m: Message;
          try {
            if (shouldRetain(item) && await checkedRefusal(item)) {
              await take(q, item);
              refused(item, closedError());
              continue;
            }
            m = await recoverPrepared(item) ?? await deliver(item);
          } catch (e) {
            if (isRetryable(e)) {
              blocked.add(key);
              if (await hold(q, item)) at++;
              continue;
            }
            if (shouldRetain(item) && item.waited === true && readOnlyError(e)) await storeRefusal(item);
            await take(q, item);
            refused(item, e);
            continue;
          }
          await take(q, item);
          offline.delete(key);
          confirmed(item, m);
        }
        offline.clear();
        for (const k of blocked) offline.add(k);
        if (offline.size) schedule();
        else { retries = 0; if (timer) { clearTimeout(timer); timer = null; } }
        tell();
      } finally { flushing = null; }
    })());
  }

  async function submit(item: QueuedSend): Promise<ChatMessage> {
    listen();
    const q = await load();
    if (item.k === "message" && item.prepared === true && (done.has(item.clientId) || q.some(entry => entry.clientId === item.clientId))) {
      throw new MiniApiError("conflict", "This send has already been attempted. Check its receipt instead.", 409);
    }
    q.push(item);
    await save();
    const answer = new Promise<ChatMessage>((resolve, reject) => waiters.set(item.clientId, { resolve, reject }));
    // Already known to be offline: do not knock on every send, the retry timer and reconnect events will.
    if (offline.has(targetKey(item.target)) && timer) { await hold(q, item); tell(); }
    else void flush();
    return answer;
  }

  /** Fetches what the handle misses after `since`, page after page. One fetch at a time, and one more when asked meanwhile. */
  function catchUp(h: Handle, since: number): Promise<void> {
    if (h.catching) { h.again = true; return h.catching; }
    h.catching = (async () => {
      let from = since;
      try {
        for (;;) {
          h.again = false;
          const r = await host.request<Record<string, unknown>>("GET", `${base}/conversations/${enc(h.id)}/messages${qs(h.target, { since: from, limit: MESSAGE_LIMITS.page })}`);
          const list = Array.isArray(r?.messages) ? r.messages : [];
          for (const x of list) { const m = parseMessage(x); if (m) emit(h, m); }
          const moved = h.last > from;
          from = h.last;
          if (!handles.has(h) || !(h.again || (r?.more === true && moved))) break;
        }
      } catch (e) { if (!isRetryable(e)) console.error("[mini] could not fetch new messages", e); }
      finally { h.catching = null; }
    })();
    return h.catching;
  }

  function onCreated(e: MiniEvent) {
    const d = isRecord(e.data) ? e.data : null;
    if (!d || typeof d.conversation !== "string" || typeof d.seq !== "number") return;
    if (offline.size) void reconnect();
    const m = parseMessage(d.message);
    // where it was written: a conversation id is the portal's, and at() opens conversations of several accounts and orgs
    const ev = e as unknown as Record<string, unknown>;
    const account = typeof ev.account === "string" ? ev.account : undefined;
    const org = typeof ev.orgId === "string" ? ev.orgId : undefined;
    handles.forEach((h) => {
      if (h.id !== d.conversation) return;
      if ((h.target.account && account && h.target.account !== account) || (h.target.org && org && h.target.org !== org)) return;
      // In order (or the first this handle sees): show it. A gap, or a message too large to ride along: fetch what is missing.
      if (m && ((h.last === 0 && !h.loaded) || m.seq <= h.last + 1)) emit(h, m);
      else void catchUp(h, h.loaded ? h.last : h.last || Math.max(0, (d.seq as number) - 1));
    });
  }
  function reconnect(): Promise<void> {
    if (timer) { clearTimeout(timer); timer = null; }
    return flush();
  }

  function catchUpOpenChats() {
    void reconnect();
    for (const h of handles) {
      if (h.last || h.loaded) void catchUp(h, h.last);
    }
  }

  let offs: (() => void)[] | null = null;
  function listen() {
    if (offs || !host.hostEvent) return;
    try {
      offs = [
        host.hostEvent("portal.message.created", onCreated),
        host.hostEvent("portal.resync", catchUpOpenChats),
        host.hostEvent("hello", catchUpOpenChats),
        host.hostEvent("events.lagged", catchUpOpenChats),
        // The portal answers again: what waits goes out now, not when the back-off ends. The feed itself brings what was missed.
        host.hostEvent("portal.feed", (e) => {
          const d = isRecord(e.data) ? e.data : (e as unknown as Record<string, unknown>);
          if (d.open === true) { retries = 0; void reconnect(); }
        }),
      ];
    } catch { offs = null; /* the event socket is not open yet: the next call tries again */ }
  }

  // A queue left by an earlier run (a reload, a crash) goes out without waiting for the app to send or open anything.
  void (host.ready?.() ?? Promise.resolve()).then(load).then((q) => { if (q.length) { listen(); void flush(); } }, () => {});

  const conversationOf = (r: Record<string, unknown> | undefined): Conversation => {
    const c = parseConversation(r?.conversation);
    if (!c) throw new MiniApiError("upstream_error", "The portal sent a conversation Mini cannot read.", 502);
    return c;
  };
  const fetchConversation = async (id: string, t: Target): Promise<Conversation> =>
    conversationOf(await host.request<Record<string, unknown>>("GET", `${base}/conversations/${enc(id)}${qs(t)}`));

  function open(id: string, target: () => Target): ConversationHandle {
    if (typeof id !== "string" || !id) throw invalid("Open a conversation by its id.");
    listen();
    const h: Handle = { id, target: target(), seen: new Set(), last: 0, messages: new Set(), errors: new Set(), catching: null, again: false, loaded: false };
    handles.add(h);
    return {
      id,
      async history(since, limit) {
        const r = await host.request<Record<string, unknown>>("GET", `${base}/conversations/${enc(id)}/messages${qs(h.target, { since, limit })}`);
        const got = (Array.isArray(r?.messages) ? r.messages : []).map(parseMessage).filter((m): m is Message => m !== null);
        for (const m of got) { h.seen.add(m.id); if (m.seq > h.last) h.last = m.seq; }
        if (since === undefined || since <= h.last) h.loaded = true;
        const queued = (await load()).filter((i) => i.k === "message" && i.conversation === id && sameTarget(i.target, h.target) &&
          (i.prepared !== true || !got.some(m => m.conversation === id && m.clientId === i.clientId && m.from === i.from))).map(pendingOf);
        return [...got, ...queued];
      },
      async refusals(author) {
        if (!h.target.account || !h.target.org || !isPersonal(author)) return [];
        const raw = await host.kv.get<unknown>(REFUSAL_KEY);
        const rows = refusalRows(raw);
        if (raw !== undefined && JSON.stringify(raw) !== JSON.stringify(rows)) {
          try { await host.kv.compareExchange?.(REFUSAL_KEY, raw, rows); } catch { /* still hide expired bodies */ }
        }
        return rows.flatMap(row => typeof row.body === "string" && row.conversation === id && row.from === author && sameTarget(row.target, h.target)
          ? [{ clientId: row.clientId, conversation: id, from: author, body: row.body, at: row.at }] : []);
      },
      async dismissRefusal(author, clientId) {
        if (!h.target.account || !h.target.org || !isPersonal(author) || !host.kv.compareExchange) return false;
        for (let attempt = 0; attempt < 4; attempt++) {
          const raw = await host.kv.get<unknown>(REFUSAL_KEY);
          const rows = refusalRows(raw);
          const i = rows.findIndex(row => row.clientId === clientId && row.conversation === id && row.from === author && sameTarget(row.target, h.target));
          if (i < 0) return false;
          const row = rows[i];
          if (!row) return false;
          if (row.body === undefined) return true;
          const { body: _discarded, ...tombstone } = row;
          rows[i] = tombstone;
          const swapped = await host.kv.compareExchange(REFUSAL_KEY, raw, rows);
          if (swapped !== false) return swapped === true;
        }
        return false;
      },
      async sendReceipt(attemptId, author) {
        if (!preparedId(attemptId) || !isPersonal(author) || !h.target.account || !h.target.org || !handles.has(h)) {
          throw invalid("Open the original conversation with its signed-in sender before checking the send.");
        }
        return readReceipt(h.target, id, attemptId, author);
      },
      async send(m) {
        checkText(m?.body, m?.subject);
        const from = m.from === undefined ? undefined : checkAddress(m.from, "from");
        if (m.replyTo !== undefined && (typeof m.replyTo !== "string" || !m.replyTo)) throw invalid("replyTo is a message id.");
        if (m.attemptId !== undefined && (!preparedId(m.attemptId) || !isPersonal(from) || !h.target.account || !h.target.org || !handles.has(h))) {
          throw invalid("A prepared send requires an open conversation, a Portal account and a personal sender.");
        }
        return submit({
          k: "message", clientId: m.attemptId ?? newId(), target: h.target, conversation: id, body: m.body, at: now(),
          ...(m.attemptId !== undefined ? { prepared: true } : {}),
          ...(m.subject?.trim() ? { subject: m.subject } : {}), ...(m.replyTo ? { replyTo: m.replyTo } : {}), ...(from ? { from } : {}),
          ...(m.retainOnReadOnly === true && isPersonal(from) && h.target.account && h.target.org ? { retainOnReadOnly: true } : {}),
        });
      },
      subscribe(type: "message" | "error", cb: (x: never) => void) {
        const set = (type === "error" ? h.errors : h.messages) as Set<(x: never) => void>;
        set.add(cb);
        return () => { set.delete(cb); };
      },
      async markRead(o = {}) {
        const as = o.as === undefined ? undefined : checkAddress(o.as, "as");
        await host.request("POST", `${base}/conversations/${enc(id)}/read${qs(h.target)}`, { ...(o.seq !== undefined ? { seq: o.seq } : {}), ...(as ? { as } : {}) });
      },
      async members(o) {
        const add = (o?.add ?? []).map((a, i) => checkAddress(a, `add[${i}]`)), remove = (o?.remove ?? []).map((a, i) => checkAddress(a, `remove[${i}]`));
        return conversationOf(await host.request<Record<string, unknown>>("POST", `${base}/conversations/${enc(id)}/members${qs(h.target)}`, { add, remove }));
      },
      close() { handles.delete(h); h.messages.clear(); h.errors.clear(); },
    } as ConversationHandle;
  }

  const api = (target: () => Target): MiniMessages => ({
    async conversations(o = {}) {
      const r = await host.request<Record<string, unknown>>("GET", `${base}/conversations${qs(target(), { kind: o.kind })}`);
      return (Array.isArray(r?.conversations) ? r.conversations : []).map(parseConversation).filter((c): c is MailItem => c !== null);
    },
    get: (id) => fetchConversation(id, target()),
    async create(o) {
      const members = (o?.members ?? []).map((a, i) => checkAddress(a, `members[${i}]`));
      const from = o.from === undefined ? undefined : checkAddress(o.from, "from");
      return conversationOf(await host.request<Record<string, unknown>>("POST", `${base}/conversations${qs(target())}`, {
        kind: o.kind, members, clientId: newId(), ...(o.title ? { title: o.title } : {}), ...(o.scope ? { scope: o.scope } : {}), ...(from ? { from } : {}),
        ...(o.open ? { open: true } : {}),
      }));
    },
    open: (id) => open(id, target),
    async me() {
      const r = await host.request<Record<string, unknown>>("GET", `${base}/me${qs(target())}`);
      const self = isRecord(r?.self) ? r.self : {};
      const { account, org } = r ?? {};
      const { id, name } = self;
      if (!str(account) || !account || !str(org) || !org || !str(id) || !id) throw new MiniApiError("upstream_error", "Mini sent an identity this app cannot read.", 502);
      return { account, org, personal: r?.personal === true, self: { id, name: str(name) ? name : "" } };
    },
    mail: {
      async inbox(o = {}) {
        const as = o.as === undefined ? undefined : checkAddress(o.as, "as");
        const r = await host.request<Record<string, unknown>>("GET", `${base}/mailbox${qs(target(), { as })}`);
        return (Array.isArray(r?.mail) ? r.mail : []).map(parseConversation).filter((c): c is MailItem => c !== null);
      },
      async send(m) {
        checkText(m?.body, m?.subject);
        if (typeof m.subject !== "string" || !m.subject.trim()) throw invalid("Mail needs a subject.");
        if (!Array.isArray(m.to) || !m.to.length) throw invalid("Mail needs at least one address in to.");
        const to = m.to.map((a, i) => checkAddress(a, `to[${i}]`));
        const from = m.from === undefined ? undefined : checkAddress(m.from, "from");
        return submit({ k: "mail", clientId: newId(), target: target(), to, subject: m.subject, body: m.body, at: now(), ...(from ? { from } : {}) });
      },
    },
    async pending() { return (await load()).map(pendingOf); },
    flush: () => reconnect(),
    at: (t) => { const fixed = clean({ account: t?.account, org: t?.org }); return api(() => fixed); },
  });
  return api(contextTarget);
}
