// mini.messages (docs/design/collaboration-framework.md): chat channels, direct messages, @mentions and mail between people
// and bots, through the host's /api/v1/messages routes (capability `collab.messages`) to the portal.
//
// Every send goes through one ordered queue in kv (`messages/v1/queue`), each item with its `clientId`. An item is written
// before it is sent and removed only once the portal answered, so a crash or a lost answer sends it again with the same
// clientId and the portal keeps one message. While the portal cannot be reached the queue waits, the send resolves with a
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
/** How long a send may wait in the queue before it is dropped and reported (an org you left, a portal gone for good). */
export const QUEUE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Which portal account and org a call goes to (the app's context), and who "me" is when known. */
export interface MessagesTarget { account?: string; org?: string; self?: string }

/** What `mini.messages` needs from its surroundings. `createMini` supplies it; tests pass fakes. */
export interface MessagesHost {
  kv: Kv;
  request<R = unknown>(method: string, path: string, body?: unknown): Promise<R>;
  target(): MessagesTarget;
  /** Host events (`portal.message.created`, `portal.resync`). May throw while the socket is not ready. */
  hostEvent?(type: string, cb: (e: MiniEvent) => void): () => void;
  /** Resolves once kv and host events can be used; a queue left by an earlier run is sent from then on. Default: now. */
  ready?(): Promise<unknown>;
  newId?(): string;
  now?(): number;
}

type Target = { account?: string; org?: string };

/** One send waiting for the portal. Mail creates its conversation first, idempotently on `<clientId>:conversation`. */
export type QueuedSend =
  | { k: "message"; clientId: string; target: Target; conversation: string; body: string; subject?: string; replyTo?: string; from?: Address; at: number }
  | { k: "mail"; clientId: string; target: Target; to: Address[]; subject: string; body: string; from?: Address; at: number };

/** A queued send the portal refused for good (`403`, `404`, `409`, `413`, …), or one that waited too long. It is out of the queue. */
export interface MessageSendFailure { clientId: string; conversation: string; error: MiniApiError }

export interface SendInput { body: string; subject?: string; replyTo?: string; from?: Address }
export interface MailInput { to: Address[]; subject: string; body: string; from?: Address }
export interface CreateConversationInput {
  kind: ConversationKind; title?: string; members: Address[]; from?: Address;
  scope?: { kind: "org" } | { kind: "workspace"; id: string } | { kind: "project"; id: string };
  /** A channel anyone who may write in its scope joins by asking for the same title again (`create` then returns it). */
  open?: boolean;
}
export interface MembersInput { add?: Address[]; remove?: Address[] }

export interface ConversationHandle {
  readonly id: string;
  /** Messages after `since` (or the latest page), then this app's queued sends to it as pending. */
  history(since?: number, limit?: number): Promise<ChatMessage[]>;
  /** Resolves with the stored message, or with a PendingMessage when the portal cannot be reached now. */
  send(m: SendInput): Promise<ChatMessage>;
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
  if (x.k === "message") return str(x.conversation);
  return x.k === "mail" && str(x.subject) && Array.isArray(x.to) && x.to.every((a) => parseAddress(a) !== null);
}
const readQueue = (v: unknown): QueuedSend[] => (Array.isArray(v) ? v.filter(validQueued) : []);
const targetKey = (t: Target) => `${t.account ?? ""}\n${t.org ?? ""}`;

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
  const handles = new Set<Handle>();

  const load = (): Promise<QueuedSend[]> => {
    if (queue) return Promise.resolve(queue);
    return (loading ??= host.kv.get<unknown>(MESSAGES_QUEUE_KEY).then(
      (v) => (queue ??= readQueue(v)),
      () => (queue ??= []),
    ));
  };
  /**
   * Writes the queue, one write at a time in call order, each with the state as it is when it runs, so the last one always
   * holds the latest queue. Items another window queued meanwhile are kept: it sends them, and a later run picks them up.
   */
  let saving: Promise<void> = Promise.resolve();
  const save = (): Promise<void> => (saving = saving.then(async () => {
    try {
      const mine = queue ?? [];
      const ids = new Set(mine.map((i) => i.clientId));
      let others: QueuedSend[] = [];
      try { others = readQueue(await host.kv.get<unknown>(MESSAGES_QUEUE_KEY)).filter((i) => !ids.has(i.clientId) && !done.has(i.clientId)); } catch { /* keep ours */ }
      await host.kv.set(MESSAGES_QUEUE_KEY, [...mine, ...others]);
    } catch (e) { console.error("[mini] could not save the message queue", e); }
  }));
  const take = async (q: QueuedSend[], item: QueuedSend) => {
    const at = q.indexOf(item);
    if (at >= 0) q.splice(at, 1);
    done.add(item.clientId);
    await save();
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
  const toHandles = (conversation: string, m: ChatMessage) => handles.forEach((h) => { if (h.id === conversation) emit(h, m); });

  /** The item is waiting: its sender gets the pending message, and so does every open handle of its conversation, once. */
  function waiting(i: QueuedSend) {
    const p = pendingOf(i);
    const w = waiters.get(i.clientId);
    if (w) { waiters.delete(i.clientId); w.resolve(p); }
    if (!announced.has(i.clientId)) { announced.add(i.clientId); if (p.conversation) toHandles(p.conversation, p); }
  }
  function confirmed(i: QueuedSend, m: Message) {
    announced.delete(i.clientId);
    const w = waiters.get(i.clientId);
    if (w) { waiters.delete(i.clientId); w.resolve(m); }
    toHandles(m.conversation, m);
  }
  function refused(i: QueuedSend, e: unknown) {
    announced.delete(i.clientId);
    const error = e instanceof MiniApiError ? e : new MiniApiError("internal", String(e));
    const w = waiters.get(i.clientId);
    if (w) { waiters.delete(i.clientId); w.reject(error); return; }
    const f: MessageSendFailure = { clientId: i.clientId, conversation: i.k === "message" ? i.conversation : "", error };
    handles.forEach((h) => { if (h.id === f.conversation || !f.conversation) h.errors.forEach((cb) => { try { cb(f); } catch (x) { console.error("[mini] message listener failed", x); } }); });
    if (!handles.size) console.error("[mini] a queued message was refused", f);
  }

  function schedule() {
    if (timer) return;
    timer = setTimeout(() => { timer = null; void flush(); }, Math.min(60_000, 5_000 * 2 ** retries++));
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
          const item = q[at]!;
          const key = targetKey(item.target);
          if (now() - item.at > QUEUE_TTL_MS) {
            await take(q, item);
            refused(item, new MiniApiError("request_expired", `This message could not be sent for ${QUEUE_TTL_MS / 86_400_000} days and was dropped.`, 410));
            continue;
          }
          if (blocked.has(key)) { waiting(item); at++; continue; }
          let m: Message;
          try { m = await deliver(item); } catch (e) {
            if (isRetryable(e)) { blocked.add(key); waiting(item); at++; continue; }
            await take(q, item);
            refused(item, e);
            continue;
          }
          await take(q, item);
          offline.delete(key);
          confirmed(item, m);
        }
        offline.clear();
        blocked.forEach((k) => offline.add(k));
        if (offline.size) schedule();
        else { retries = 0; if (timer) { clearTimeout(timer); timer = null; } }
      } finally { flushing = null; }
    })());
  }

  async function submit(item: QueuedSend): Promise<ChatMessage> {
    listen();
    const q = await load();
    q.push(item);
    await save();
    const answer = new Promise<ChatMessage>((resolve, reject) => waiters.set(item.clientId, { resolve, reject }));
    // Already known to be offline: do not knock on every send, the retry timer and reconnect events will.
    if (offline.has(targetKey(item.target)) && timer) waiting(item);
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
        const queued = (await load()).filter((i) => i.k === "message" && i.conversation === id).map(pendingOf);
        return [...got, ...queued];
      },
      async send(m) {
        checkText(m?.body, m?.subject);
        const from = m.from === undefined ? undefined : checkAddress(m.from, "from");
        if (m.replyTo !== undefined && (typeof m.replyTo !== "string" || !m.replyTo)) throw invalid("replyTo is a message id.");
        return submit({
          k: "message", clientId: newId(), target: h.target, conversation: id, body: m.body, at: now(),
          ...(m.subject?.trim() ? { subject: m.subject } : {}), ...(m.replyTo ? { replyTo: m.replyTo } : {}), ...(from ? { from } : {}),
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
