// Messaging: conversations, messages and mail between people and bots (docs/design/collaboration-framework.md § Data shapes).
// The wire shapes of the portal's /orgs/{org}/conversations and /orgs/{org}/mailbox (crates/mini-portal/src/service/messages.rs).
// Addresses are ./address. Pure functions.
import { parseAddress, type Address } from "./address";
export * from "./address";

export type ConversationKind = "channel" | "dm" | "mail";
export const CONVERSATION_KINDS: readonly ConversationKind[] = ["channel", "dm", "mail"];

/** What the portal accepts. Bytes are UTF-8 bytes. */
export const MESSAGE_LIMITS = {
  bodyBytes: 16 * 1024,
  subjectBytes: 256,
  titleChars: 200,
  members: 256,
  /** Bot messages in a row stop after this many until a person writes (the Agent's `MAX_HANDOFF_HOPS`). */
  hops: 8,
  /** Most messages one history page returns. */
  page: 200,
  clientIdBytes: 128,
} as const;

export type ConversationScope =
  | { kind: "org"; id: string }
  | { kind: "workspace"; id: string }
  | { kind: "project"; id: string; workspaceId: string };

/** One of the reader's own member addresses and how far it has read. */
export interface ConversationReader { address: Address; readSeq: number; unread: number }

export interface Conversation {
  id: string; org: string; kind: ConversationKind; title?: string; scope: ConversationScope;
  members: Address[]; createdBy: string; createdAt: number;
  /** Highest message `seq`. */
  head: number; lastAt: number;
  /** The member addresses the reader answers for; `unread` is the largest of theirs. */
  mine: ConversationReader[]; unread: number;
  /** A channel joined by asking for its title in its scope again (`create({open: true})`). */
  open?: boolean;
  /** What to call each member (a person's name, a bot's id). Only on one conversation (`get`, `create`, `members`). */
  names?: Partial<Record<Address, string>>;
  /**
   * Where each member is, as the portal knows it: `org` (the conversation's org), `local` (another org on the portal) or the
   * other portal's host. A member it does not name is from outside, to anyone deciding by it.
   */
  origins?: Partial<Record<Address, string>>;
}

interface StoredMessage {
  id: string; conversation: string;
  /** 1, 2, 3, … within the conversation. */
  seq: number;
  /** The bot (for a `bot:` sender) or agent that wrote it for the person. */
  via?: string;
  body: string; subject?: string; mentions: Address[]; replyTo?: string; hops: number; at: number;
  /** The sender's retry key: a queued message keeps it, so the confirmed one can replace it. */
  clientId?: string;
  /**
   * Where a message from outside the org came from: another portal's host, or `local` for another org on this portal
   * (docs/design/company-and-federation.md § 3). Absent for the org's own messages.
   */
  origin?: string;
  /** When its writer last corrected it. */
  edited?: number;
  /** When its writer took it back. The body then says so, and nothing it said is left. */
  removed?: number;
  pending?: false;
}

/** A message a person or bot wrote. */
export interface PersonMessage extends StoredMessage {
  from: Address;
  notice?: undefined;
}

/**
 * A notice the portal wrote into the sender's conversation ("not delivered"): `from` is the portal itself. Show it as a
 * line from the portal ({@link noticeText}), never as a message from anyone, and never answer it.
 */
export interface NoticeMessage extends StoredMessage {
  from: SystemAddress;
  notice: MessageNotice;
}

/** A stored message; `notice` tells a portal notice from what someone wrote. */
export type Message = PersonMessage | NoticeMessage;

/**
 * The portal itself as the author of a notice (`system:federation`). It is not an {@link Address}: nobody answers for
 * it, and it can be neither written to nor named as a member.
 */
export type SystemAddress = `system:${string}`;

export const isSystemAddress = (x: unknown): x is SystemAddress => typeof x === "string" && /^system:[A-Za-z0-9_.-]{1,128}$/.test(x);

export interface MessageNotice {
  code: "not_delivered";
  /** The message it is about. */
  message: string;
  /** Who it did not reach. */
  to: Address[];
  /** Why, per address, as an error code (`unknown_recipient`, `federation_denied`, `gave_up`, …). */
  reasons: { to: Address; code: string }[];
}

/** What a notice's codes mean, in the words the portal uses for them. */
const NOT_DELIVERED: Record<string, string> = {
  not_here: "that address is not on the portal it names",
  unknown_recipient: "nobody there receives mail at that address",
  federation_denied: "their organisation does not accept mail from yours",
  hop_limit: "bots there stop answering each other until a person writes",
  not_a_member: "they are not in this conversation there",
  not_origin: "their side does not know this conversation",
  too_large: "the conversation is full there",
  bad_delivery: "their portal could not take this message",
  gave_up: "gave up after 5 days of trying to reach their portal",
};

/** A notice as one line from the portal, built from its codes alone (never from the message body or a receiver's words). */
export function noticeText(n: MessageNotice): string {
  const why = (to: Address) => NOT_DELIVERED[n.reasons.find((r) => r.to === to)?.code ?? ""] ?? "their portal refused it";
  if (!n.to.length) return "Not delivered.";
  return `Not delivered to ${n.to.map((a) => `${a} (${why(a)})`).join(", ")}.`;
}

/** A message still waiting in this app's offline queue. It has no id or `seq` until the portal takes it. */
export interface PendingMessage {
  pending: true; clientId: string;
  /** Empty for mail whose conversation is created when the queue flushes. */
  conversation: string;
  from?: Address; body: string; subject?: string; replyTo?: string; at: number;
  notice?: undefined;
}

export type ChatMessage = Message | PendingMessage;

export interface MailItem extends Conversation {
  last?: { id: string; seq: number; from: Address; at: number; preview: string; subject?: string };
}

/** `data` of the host event `portal.message.created`. Without `message` (over 8 KB) fetch the history after `seq - 1`. */
export interface MessageCreatedData { conversation: string; seq: number; kind: ConversationKind; message?: Message }

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown): x is string => typeof x === "string";
const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const optStr = (x: unknown) => x === undefined || x === null || str(x);

export const utf8Bytes = (s: string): number => new TextEncoder().encode(s).length;

/**
 * A message from the wire, or `null` when it is not one. A notice is always the portal's (`from` a {@link SystemAddress}),
 * whatever `from` it came with; anything else must be from a person or bot.
 */
export function parseMessage(x: unknown): Message | null {
  if (!isObj(x) || !str(x.id) || !str(x.conversation) || !num(x.seq) || !str(x.body) || !num(x.hops) || !num(x.at)) return null;
  if (!optStr(x.via) || !optStr(x.subject) || !optStr(x.replyTo) || !optStr(x.clientId) || !optStr(x.origin)) return null;
  const mentions = Array.isArray(x.mentions) ? x.mentions.map(parseAddress).filter((a): a is Address => a !== null) : [];
  const base: StoredMessage = {
    id: x.id, conversation: x.conversation, seq: x.seq, body: x.body, mentions, hops: x.hops, at: x.at,
    ...(str(x.via) ? { via: x.via } : {}), ...(str(x.subject) ? { subject: x.subject } : {}),
    ...(str(x.replyTo) ? { replyTo: x.replyTo } : {}), ...(str(x.clientId) ? { clientId: x.clientId } : {}),
    ...(str(x.origin) ? { origin: x.origin } : {}), ...(num(x.edited) ? { edited: x.edited } : {}), ...(num(x.removed) ? { removed: x.removed } : {}),
  };
  const notice = parseNotice(x.notice);
  if (notice) return { ...base, from: isSystemAddress(x.from) ? x.from : "system:federation", notice };
  const from = parseAddress(x.from);
  return from ? { ...base, from } : null;
}

/** A portal notice. Any `notice` object marks the message as one, so a reader never takes it for something `from` said. */
function parseNotice(x: unknown): MessageNotice | undefined {
  if (!isObj(x)) return undefined;
  const to = Array.isArray(x.to) ? x.to.map(parseAddress).filter((a): a is Address => a !== null) : [];
  const reasons = Array.isArray(x.reasons)
    ? x.reasons.flatMap((r) => {
      const a = isObj(r) ? parseAddress(r.to) : null;
      return a && isObj(r) && str(r.code) ? [{ to: a, code: r.code }] : [];
    })
    : [];
  return { code: "not_delivered", message: str(x.message) ? x.message : "", to, reasons };
}

function parseScope(x: unknown): ConversationScope | null {
  if (!isObj(x) || !str(x.id)) return null;
  if (x.kind === "org" || x.kind === "workspace") return { kind: x.kind, id: x.id };
  if (x.kind === "project" && str(x.workspaceId)) return { kind: "project", id: x.id, workspaceId: x.workspaceId };
  return null;
}

/** A conversation (or mailbox item) from the wire, or `null`. */
export function parseConversation(x: unknown): MailItem | null {
  if (!isObj(x) || !str(x.id) || !str(x.org) || !CONVERSATION_KINDS.includes(x.kind as ConversationKind)) return null;
  const scope = parseScope(x.scope);
  if (!scope || !num(x.head) || !num(x.createdAt) || !num(x.lastAt) || !str(x.createdBy)) return null;
  const members = Array.isArray(x.members) ? x.members.map(parseAddress).filter((a): a is Address => a !== null) : [];
  const mine = (Array.isArray(x.mine) ? x.mine : []).flatMap((m): ConversationReader[] => {
    const address = isObj(m) ? parseAddress(m.address) : null;
    return address && isObj(m) && num(m.readSeq) && num(m.unread) ? [{ address, readSeq: m.readSeq, unread: m.unread }] : [];
  });
  const out: MailItem = {
    id: x.id, org: x.org, kind: x.kind as ConversationKind, scope, members, createdBy: x.createdBy, createdAt: x.createdAt,
    head: x.head, lastAt: x.lastAt, mine, unread: num(x.unread) ? x.unread : 0, ...(str(x.title) ? { title: x.title } : {}),
    ...(x.open === true ? { open: true } : {}),
  };
  if (isObj(x.names)) {
    const names: Partial<Record<Address, string>> = {};
    for (const [k, v] of Object.entries(x.names)) { const a = parseAddress(k); if (a && str(v)) names[a] = v; }
    out.names = names;
  }
  if (isObj(x.origins)) {
    const origins: Partial<Record<Address, string>> = {};
    for (const [k, v] of Object.entries(x.origins)) { const a = parseAddress(k); if (a && str(v) && v) origins[a] = v.slice(0, 255); }
    out.origins = origins;
  }
  const last = isObj(x.last) ? x.last : null;
  const lastFrom = last ? parseAddress(last.from) : null;
  if (last && lastFrom && str(last.id) && num(last.seq) && num(last.at) && str(last.preview)) {
    out.last = { id: last.id, seq: last.seq, from: lastFrom, at: last.at, preview: last.preview, ...(str(last.subject) ? { subject: last.subject } : {}) };
  }
  return out;
}
