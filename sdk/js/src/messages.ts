// mini.messages (docs/design/collaboration-framework.md): chat channels, direct messages, @mentions and mail between people
// and bots, through the host's /api/v1/messages routes (capability `collab.messages`) to the portal.
//
// Every send goes through one ordered queue in kv (`messages/v1/queue`), each item with its `clientId`. An item is written
// before it is sent and removed only once the portal answered, so a crash or a lost answer sends it again with the same
// clientId and the portal keeps one message. While the portal cannot be reached the queue waits, the send resolves with a
// PendingMessage, and the queue flushes in order on reconnect.

import {
  MESSAGE_LIMITS, parseAddress, parseConversation, parseMessage, utf8Bytes,
  type Address, type ChatMessage, type Conversation, type ConversationKind, type MailItem, type Message, type MiniEvent, type PendingMessage,
} from "@mini/types";
import type { Kv } from "./caps";
import { MiniApiError } from "./errors";
import { isRecord } from "./protocol";

export const MESSAGES_QUEUE_KEY = "messages/v1/queue";

/** Which portal account and org a call goes to (the app's context), and who "me" is when known. */
export interface MessagesTarget { account?: string; org?: string; self?: string }

/** What `mini.messages` needs from its surroundings. `createMini` supplies it; tests pass fakes. */
export interface MessagesHost {
  kv: Kv;
  request<R = unknown>(method: string, path: string, body?: unknown): Promise<R>;
  target(): MessagesTarget;
  /** Host events (`portal.message.created`, `portal.resync`). May throw while the socket is not ready. */
  hostEvent?(type: string, cb: (e: MiniEvent) => void): () => void;
  newId?(): string;
  now?(): number;
}

type Target = { account?: string; org?: string };

/** One send waiting for the portal. Mail creates its conversation first, idempotently on `<clientId>:conversation`. */
export type QueuedSend =
  | { k: "message"; clientId: string; target: Target; conversation: string; body: string; subject?: string; replyTo?: string; from?: Address; at: number }
  | { k: "mail"; clientId: string; target: Target; to: Address[]; subject: string; body: string; from?: Address; at: number };

/** A queued send the portal refused for good (`403`, `404`, `409`, `413`, …). It is out of the queue. */
export interface MessageSendFailure { clientId: string; conversation: string; error: MiniApiError }

export interface SendInput { body: string; subject?: string; replyTo?: string; from?: Address }
export interface MailInput { to: Address[]; subject: string; body: string; from?: Address }
export interface CreateConversationInput {
  kind: ConversationKind; title?: string; members: Address[]; from?: Address;
  scope?: { kind: "org" } | { kind: "workspace"; id: string } | { kind: "project"; id: string };
}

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

const str = (x: unknown): x is string => typeof x === "string";
function validQueued(x: unknown): x is QueuedSend {
  if (!isRecord(x) || !str(x.clientId) || !str(x.body) || typeof x.at !== "number" || !isRecord(x.target)) return false;
  if (x.from !== undefined && !parseAddress(x.from)) return false;
  if (x.k === "message") return str(x.conversation);
  return x.k === "mail" && str(x.subject) && Array.isArray(x.to) && x.to.every((a) => parseAddress(a) !== null);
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
}

export function makeMessages(host: MessagesHost): MiniMessages {
  const now = host.now ?? Date.now;
  const newId = host.newId ?? (() => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
  const enc = encodeURIComponent;
  const target = (): Target => { const t = host.target(); return { ...(t.account ? { account: t.account } : {}), ...(t.org ? { org: t.org } : {}) }; };
  const qs = (t: Target, extra: Record<string, string | number | undefined> = {}) => {
    const parts = Object.entries({ ...t, ...extra }).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${enc(k)}=${enc(String(v))}`);
    return parts.length ? `?${parts.join("&")}` : "";
  };
  const base = "/api/v1/messages";

  let queue: QueuedSend[] | null = null;
  let loading: Promise<QueuedSend[]> | null = null;
  let flushing: Promise<void> | null = null;
  let offline = false, retries = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const waiters = new Map<string, { resolve: (m: ChatMessage) => void; reject: (e: unknown) => void }>();
  /** clientIds already shown as pending, so each is announced once. */
  const announced = new Set<string>();
  const handles = new Set<Handle>();

  const load = (): Promise<QueuedSend[]> => {
    if (queue) return Promise.resolve(queue);
    return (loading ??= host.kv.get<unknown>(MESSAGES_QUEUE_KEY).then(
      (v) => (queue ??= Array.isArray(v) ? v.filter(validQueued) : []),
      () => (queue ??= []),
    ));
  };
  const save = async () => {
    try { await host.kv.set(MESSAGES_QUEUE_KEY, queue ?? []); } catch (e) { console.error("[mini] could not save the message queue", e); }
  };

  const selfAddress = (): Address | undefined => { const s = host.target().self; return s ? parseAddress(`user:${s}`) ?? undefined : undefined; };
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
  function goOffline(q: QueuedSend[]) {
    offline = true;
    q.forEach(waiting);
    schedule();
  }
  function goOnline() {
    offline = false; retries = 0;
    if (timer) { clearTimeout(timer); timer = null; }
  }

  async function deliver(i: QueuedSend): Promise<Message> {
    let conversation = i.k === "message" ? i.conversation : "";
    if (i.k === "mail") {
      const r = await host.request<Record<string, unknown>>("POST", `${base}/conversations${qs(i.target)}`, {
        kind: "mail", title: i.subject, members: i.to, ...(i.from ? { from: i.from } : {}), clientId: `${i.clientId}:conversation`,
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

  /** Sends the queue in order, one at a time. Only one flush runs; a send during it is picked up by the same loop. */
  function flush(): Promise<void> {
    return (flushing ??= (async () => {
      try {
        const q = await load();
        while (q.length) {
          const item = q[0]!;
          let m: Message;
          try { m = await deliver(item); } catch (e) {
            if (isRetryable(e)) { goOffline(q); return; }
            q.splice(q.indexOf(item), 1);
            await save();
            refused(item, e);
            continue;
          }
          q.splice(q.indexOf(item), 1);
          await save();
          goOnline();
          confirmed(item, m);
        }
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
    if (offline && timer) waiting(item);
    else void flush();
    return answer;
  }

  /** Fetches what the handle misses after `since`. One fetch at a time, and one more when asked meanwhile. */
  function catchUp(h: Handle, since: number): Promise<void> {
    if (h.catching) { h.again = true; return h.catching; }
    h.catching = (async () => {
      let from = since;
      try {
        do {
          h.again = false;
          const r = await host.request<Record<string, unknown>>("GET", `${base}/conversations/${enc(h.id)}/messages${qs(h.target, { since: from, limit: MESSAGE_LIMITS.page })}`);
          const list = Array.isArray(r?.messages) ? r.messages : [];
          for (const x of list) { const m = parseMessage(x); if (m) emit(h, m); }
          from = h.last;
        } while (h.again && handles.has(h));
      } catch (e) { if (!isRetryable(e)) console.error("[mini] could not fetch new messages", e); }
      finally { h.catching = null; }
    })();
    return h.catching;
  }

  function onCreated(e: MiniEvent) {
    const d = isRecord(e.data) ? e.data : null;
    if (!d || typeof d.conversation !== "string" || typeof d.seq !== "number") return;
    if (offline) void reconnect();
    const m = parseMessage(d.message);
    handles.forEach((h) => {
      if (h.id !== d.conversation) return;
      // In order (or the first this handle sees): show it. A gap, or a message too large to ride along: fetch what is missing.
      if (m && (h.last === 0 || m.seq <= h.last + 1)) emit(h, m);
      else void catchUp(h, h.last || Math.max(0, (d.seq as number) - 1));
    });
  }
  function reconnect(): Promise<void> {
    if (timer) { clearTimeout(timer); timer = null; }
    return flush();
  }

  let offs: (() => void)[] | null = null;
  function listen() {
    if (offs || !host.hostEvent) return;
    try {
      offs = [
        host.hostEvent("portal.message.created", onCreated),
        host.hostEvent("portal.resync", () => { void reconnect(); handles.forEach((h) => { if (h.last) void catchUp(h, h.last); }); }),
      ];
    } catch { offs = null; /* the event socket is not open yet: the next call tries again */ }
  }

  const fetchConversation = async (id: string, t: Target): Promise<Conversation> => {
    const r = await host.request<Record<string, unknown>>("GET", `${base}/conversations/${enc(id)}${qs(t)}`);
    const c = parseConversation(r?.conversation);
    if (!c) throw new MiniApiError("upstream_error", "The portal sent a conversation Mini cannot read.", 502);
    return c;
  };

  function open(id: string): ConversationHandle {
    if (typeof id !== "string" || !id) throw invalid("Open a conversation by its id.");
    listen();
    const h: Handle = { id, target: target(), seen: new Set(), last: 0, messages: new Set(), errors: new Set(), catching: null, again: false };
    handles.add(h);
    return {
      id,
      async history(since, limit) {
        const r = await host.request<Record<string, unknown>>("GET", `${base}/conversations/${enc(id)}/messages${qs(h.target, { since, limit })}`);
        const got = (Array.isArray(r?.messages) ? r.messages : []).map(parseMessage).filter((m): m is Message => m !== null);
        for (const m of got) { h.seen.add(m.id); if (m.seq > h.last) h.last = m.seq; }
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
      close() { handles.delete(h); h.messages.clear(); h.errors.clear(); },
    } as ConversationHandle;
  }

  return {
    async conversations(o = {}) {
      const r = await host.request<Record<string, unknown>>("GET", `${base}/conversations${qs(target(), { kind: o.kind })}`);
      return (Array.isArray(r?.conversations) ? r.conversations : []).map(parseConversation).filter((c): c is MailItem => c !== null);
    },
    get: (id) => fetchConversation(id, target()),
    async create(o) {
      const members = (o?.members ?? []).map((a, i) => checkAddress(a, `members[${i}]`));
      const from = o.from === undefined ? undefined : checkAddress(o.from, "from");
      const r = await host.request<Record<string, unknown>>("POST", `${base}/conversations${qs(target())}`, {
        kind: o.kind, members, clientId: newId(), ...(o.title ? { title: o.title } : {}), ...(o.scope ? { scope: o.scope } : {}), ...(from ? { from } : {}),
      });
      const c = parseConversation(r?.conversation);
      if (!c) throw new MiniApiError("upstream_error", "The portal sent a conversation Mini cannot read.", 502);
      return c;
    },
    open,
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
  };
}
