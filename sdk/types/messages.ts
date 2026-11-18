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
}

export interface Message {
  id: string; conversation: string;
  /** 1, 2, 3, … within the conversation. */
  seq: number;
  from: Address;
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
  /** A notice the portal wrote into the sender's conversation ("not delivered"), not something `from` said. */
  notice?: MessageNotice;
  pending?: false;
}

export interface MessageNotice {
  code: "not_delivered";
  /** The message it is about. */
  message: string;
  /** Who it did not reach. */
  to: Address[];
}

/** A message still waiting in this app's offline queue. It has no id or `seq` until the portal takes it. */
export interface PendingMessage {
  pending: true; clientId: string;
  /** Empty for mail whose conversation is created when the queue flushes. */
  conversation: string;
  from?: Address; body: string; subject?: string; replyTo?: string; at: number;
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

/** A message from the wire, or `null` when it is not one. */
export function parseMessage(x: unknown): Message | null {
  if (!isObj(x) || !str(x.id) || !str(x.conversation) || !num(x.seq) || !str(x.body) || !num(x.hops) || !num(x.at)) return null;
  const from = parseAddress(x.from);
  if (!from || !optStr(x.via) || !optStr(x.subject) || !optStr(x.replyTo) || !optStr(x.clientId) || !optStr(x.origin)) return null;
  const mentions = Array.isArray(x.mentions) ? x.mentions.map(parseAddress).filter((a): a is Address => a !== null) : [];
  const notice = parseNotice(x.notice);
  return {
    id: x.id, conversation: x.conversation, seq: x.seq, from, body: x.body, mentions, hops: x.hops, at: x.at,
    ...(str(x.via) ? { via: x.via } : {}), ...(str(x.subject) ? { subject: x.subject } : {}),
    ...(str(x.replyTo) ? { replyTo: x.replyTo } : {}), ...(str(x.clientId) ? { clientId: x.clientId } : {}),
    ...(str(x.origin) ? { origin: x.origin } : {}), ...(notice ? { notice } : {}),
  };
}

/** A portal notice. Any `notice` object marks the message as one, so a reader never takes it for something `from` said. */
function parseNotice(x: unknown): MessageNotice | undefined {
  if (!isObj(x)) return undefined;
  const to = Array.isArray(x.to) ? x.to.map(parseAddress).filter((a): a is Address => a !== null) : [];
  return { code: "not_delivered", message: str(x.message) ? x.message : "", to };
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
  const last = isObj(x.last) ? x.last : null;
  const lastFrom = last ? parseAddress(last.from) : null;
  if (last && lastFrom && str(last.id) && num(last.seq) && num(last.at) && str(last.preview)) {
    out.last = { id: last.id, seq: last.seq, from: lastFrom, at: last.at, preview: last.preview, ...(str(last.subject) ? { subject: last.subject } : {}) };
  }
  return out;
}
