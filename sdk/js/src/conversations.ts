// What a messages screen works out, shared by the Portal's Messages and the Board (docs/design/collaboration-framework.md, docs/design/company-and-federation.md § 3): what to
// call an address, a conversation's title and preview, the list's filter, @mentions in the composer, recipients typed by
// hand (remote ones only when the org exchanges mail outside), and paging a thread back. Pure (unit-tested).
import * as MINI from "@mini/types/appIds";
import { viaName } from "@mini/types/appNames";
import { addressParts, noticeText, parseAddress, type Address, type ChatMessage, type Conversation, type ConversationKind, type MailItem } from "@mini/types";
import { conversationWords } from "@mini/types/itemDiscussion";
import { itemLink, parseItemLink, withoutItemLinks } from "@mini/types/itemLink";
import { SHARED_TITLE_MAX, parseSharedItem } from "@mini/types/sharedItem";

export type Names = Partial<Record<Address, string>>;
/** Someone to mention, message or mail: a person of the org (or a member of the conversation) by name. */
export interface Person { address: Address; name: string; email?: string }

/** Messages one history page asks for. */
export const PAGE = 50;

// ---------------------------------------------------------------- addresses

/**
 * The other portals a message to these addresses travels to (PTL-03), each once, in the order first named. Empty when
 * every address is on this portal, so the composer says nothing about leaving.
 */
export function outsideHosts(addresses: readonly Address[]): string[] {
  const out: string[] = [];
  for (const a of addresses) {
    const host = addressParts(a)?.host;
    if (host && !out.includes(host)) out.push(host);
  }
  return out;
}


export interface AddressLabel {
  /** A person's or bot's name, or the id when nobody here knows it (an address on another portal). */
  name: string;
  /** The other portal it lives on, shown as `@host`; `null` here. */
  host: string | null;
  bot: boolean;
  /** For a bot: whose it is. */
  owner?: string;
}

/** What to call an address. Names of remote addresses are never looked up here: their id and `@host` are all there is. */
export function addressLabel(a: string, names: Names): AddressLabel {
  const p = addressParts(a);
  if (!p) return { name: a, host: null, bot: false };
  const known = p.host === null ? names[a as Address] : undefined;
  if (p.kind === "user") return { name: known ?? p.id, host: p.host, bot: false };
  const ownerAddress = `user:${p.owner}${p.host ? `@${p.host}` : ""}` as Address;
  return { name: known ?? p.bot, host: p.host, bot: true, owner: p.host === null ? names[ownerAddress] ?? p.owner : p.owner };
}

/** One line for an address: "Ann", "ann@portal.example", "Scout (Bea's bot)", or "You". */
export function whoText(a: string, names: Names, me?: string): string {
  if (me && a === me) return "You";
  const l = addressLabel(a, names);
  const base = l.host ? `${l.name}@${l.host}` : l.name;
  return l.bot ? `${base} (${l.owner ? `${l.owner}'s` : "a"} bot)` : base;
}

// ---------------------------------------------------------------- conversations

/** The reader's own unread count: their person address only. A bot's mark is the Agent's to move, never this view's. */
export const unreadOf = (c: Pick<Conversation, "mine">, me: Address): number => c.mine.find((x) => x.address === me)?.unread ?? 0;
export const readSeqOf = (c: Pick<Conversation, "mine">, me: Address): number => c.mine.find((x) => x.address === me)?.readSeq ?? 0;
/** Only a member writes; a thread the reader sees through one of their bots is read-only here. */
export const canWrite = (c: Pick<Conversation, "members">, me: Address): boolean => c.members.includes(me);

/** The members other than the reader's own addresses (person and bots). */
export function others(c: Pick<Conversation, "members" | "mine">, me: Address): Address[] {
  const mine = new Set<string>([me, ...c.mine.map((m) => m.address)]);
  const rest = c.members.filter((a) => !mine.has(a));
  return rest.length ? rest : c.members.filter((a) => a !== me);
}

/** A channel by its title (Mini's own channels in words, never `comments:…` or `canvas:…`), a DM by the other person, mail by its subject. */
export function conversationTitle(c: MailItem, names: Names, me: Address): string {
  if (c.kind === "channel") return conversationWords(c.title) ?? (c.title?.trim() || "Untitled channel");
  if (c.kind === "mail") return c.last?.subject?.trim() || c.title?.trim() || "(no subject)";
  const o = others(c, me);
  return o.length ? o.map((a) => whoText(a, names)).join(", ") : "Just you";
}

export const KIND_LABEL: Record<ConversationKind, string> = { channel: "Channel", dm: "Direct message", mail: "Mail" };

// ---------------------------------------------------------------- items put in a message

/** A task on the board, or a project, that a message carries. Only ids travel: each reader sees what their own access shows. */
export interface MessageItem { kind: "task" | "project"; id: string; /** Where it is, as the Portal's own ids, so that the link also opens there when it is copied out. */ workspace?: string; project?: string }

/** Items one message can carry. */
export const MAX_ITEMS = 5;
const ITEM_APP: Record<MessageItem["kind"], string> = { task: MINI.teamboard, project: MINI.portal };
const ITEM_ID = /^[A-Za-z0-9_-]{1,80}$/;

/** The line an item is sent as: the same link "Copy link" gives for a shared item, so a screen without cards still names it and opens it. */
export const itemLine = (i: MessageItem): string => (ITEM_ID.test(i.id) && itemLink({ app: ITEM_APP[i.kind], key: `${i.kind}:${i.id}`, ...(i.workspace ? { workspace: i.workspace, ...(i.project ? { project: i.project } : {}) } : {}) })) || "";
/** The item a whole line names, or null. */
function itemOfLine(line: string): MessageItem | null {
  const link = parseItemLink(line.trim()), [, kind, id] = /^(task|project):(.+)$/s.exec(link?.key ?? "") ?? [];
  if (!link || !id || !ITEM_ID.test(id) || link.app !== ITEM_APP[kind as MessageItem["kind"]]) return null;
  return { kind: kind as MessageItem["kind"], id, ...(link.workspace ? { workspace: link.workspace } : {}), ...(link.project ? { project: link.project } : {}) };
}

/** What is written with its items under it. An id no link can hold is left out. */
export function withItems(text: string, items: readonly MessageItem[]): string {
  const lines = items.map(itemLine).filter(Boolean).slice(0, MAX_ITEMS);
  return [text.trim(), ...lines].filter(Boolean).join("\n");
}

/** A body as what was written and the items under it. Only whole lines at its end count, so a link quoted in a sentence stays text. */
export function splitItems(body: string): { text: string; items: MessageItem[] } {
  const lines = body.split("\n"), items: MessageItem[] = [];
  let end = lines.length;
  while (end > 0 && items.length < MAX_ITEMS) {
    const item = itemOfLine(lines[end - 1] ?? "");
    if (!item) break;
    items.unshift(item);
    end--;
  }
  if (!items.length) return { text: body, items };
  return { text: lines.slice(0, end).join("\n").trimEnd(), items: items.filter((i, n) => items.findIndex((x) => x.kind === i.kind && x.id === i.id) === n) };
}

/** Items in words, for a preview: "Shared a task". What they are called is for those who can open them. */
export function itemsWords(items: readonly MessageItem[]): string {
  const kind = items[0]?.kind;
  if (!kind) return "";
  return items.length === 1 ? `Shared a ${kind}` : items.every((i) => i.kind === kind) ? `Shared ${items.length} ${kind}s` : `Shared ${items.length} items`;
}

const ITEM_STARTS = Object.entries(ITEM_APP).map(([kind, app]) => `mini://open?app=${app}&item=${kind}%3A`);
/** The portal's own preview of a mail is cut to a length: a link cut off in it is not words anyone wrote. */
const cutItem = (line: string): boolean => line.startsWith("mini://") && !parseItemLink(line) && ITEM_STARTS.some((p) => p.startsWith(line) || line.startsWith(p));

/** A body as one line, with each `@{address}` as `@Name` and each link to a shared item in words; a message of items alone says so in words. */
export function previewText(message: string, names: Names, max = 140): string {
  const nl = message.lastIndexOf("\n");
  const { text: written, items } = splitItems(nl >= 0 && cutItem(message.slice(nl + 1)) ? message.slice(0, nl) : message);
  const body = written.trim() || !items.length ? written : itemsWords(items);
  const flat = withoutItemLinks(body).replace(TOKEN, (_, a: string) => `@${addressLabel(a, names).name}`).replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** A message as the one line a decision is noted by: names for mentions, an item's link in words, cut at a length. Empty when nothing in it can be seen. */
export function noteLine(body: string, names: Names): string {
  const all = [...previewText(body, names, 4 * SHARED_TITLE_MAX)];
  const cut = all.length > SHARED_TITLE_MAX ? `${all.slice(0, SHARED_TITLE_MAX - 1).join("").trimEnd()}…` : all.join("");
  return parseSharedItem({ key: "n", title: cut })?.title ?? "";
}
/** For a message with nothing in it that can be seen. */
export const NO_WORDS = "A comment";

/** The list's preview of the last message: who and what, or the portal's own line. */
export function lastLine(m: ChatMessage | undefined, names: Names, me: Address): string {
  if (!m) return "";
  if (m.notice) return `Portal: ${noticeText(m.notice)}`;
  const who = m.from ? whoText(m.from, names, me) : "You";
  return `${who}: ${previewText(m.body, names)}`;
}

export type KindFilter = "all" | ConversationKind;

/** The list as shown: of the kind picked, matching the search on its title or any member's name or address. */
export function filterConversations(list: readonly MailItem[], kind: KindFilter, q: string, names: Names, me: Address): MailItem[] {
  const words = q.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((c) => {
    if (kind !== "all" && c.kind !== kind) return false;
    if (!words.length) return true;
    const hay = [conversationTitle(c, names, me), c.title ?? "", ...c.members.flatMap((a) => [a, whoText(a, names)])].join(" ").toLocaleLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Most recent first, as the portal lists them; a live message moves its conversation up. */
export const byRecent = (a: Pick<Conversation, "lastAt">, b: Pick<Conversation, "lastAt">) => b.lastAt - a.lastAt;

// ---------------------------------------------------------------- mentions

export type Segment = { text: string } | { mention: Address };

const TOKEN = /@\{(user:[A-Za-z0-9_.-]{1,128}|bot:[A-Za-z0-9_.-]{1,128}\/[A-Za-z0-9_.-]{1,128})\}/g;
export const mentionToken = (a: Address): string => `@{${a}}`;

/** The subject of the message that hands an item over, and what it says: it mentions the person, so the Portal tells them. */
export const HANDOVER_SUBJECT = "handover";
export const handoverBody = (to: string, note: string): string => `${mentionToken(`user:${to}`)} over to you${note.trim() ? `: ${note.trim()}` : "."}`;

/** The bot, agent or app that wrote a message for the person, in words. Portal is where people write their own messages,
 *  so it is not named; an app goes by its name ("Check-ins"), never by its id. */
export function viaWords(via: string | undefined): string | undefined {
  if (!via || via === MINI.portal) return undefined;
  return viaName(via);
}

/** A body as text and the explicit mentions in it (`@{user:<id>}`, `@{bot:<owner>/<bot>}`), as the portal reads them. */
export function segments(body: string): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  for (const m of body.matchAll(TOKEN)) {
    if (m.index > last) out.push({ text: body.slice(last, m.index) });
    out.push({ mention: m[1] as Address });
    last = m.index + m[0].length;
  }
  if (last < body.length) out.push({ text: body.slice(last) });
  return out;
}

/** The `@word` being typed just before `caret`: where its `@` is and what follows. `null` inside an email or a word. `mark`: another sign than "@". */
export function mentionQuery(text: string, caret: number, mark = "@"): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf(mark);
  if (at < 0 || (at > 0 && !/\s/.test(before.charAt(at - 1)))) return null;
  const query = before.slice(at + 1);
  return /[\s@{}]/.test(query) || query.length > 40 ? null : { start: at, query };
}

/** People whose name (or a word of it) or email starts with `query`, by name. */
export function suggest(people: readonly Person[], query: string, limit = 6): Person[] {
  const q = query.trim().toLocaleLowerCase();
  return people
    .filter((p) => !q || p.name.toLocaleLowerCase().startsWith(q) || p.name.toLocaleLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || !!p.email?.toLocaleLowerCase().startsWith(q))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, limit);
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The composer shows `@Name` for each person picked from the list; what is sent names them by address. */
export function encodeMentions(text: string, picked: readonly Person[]): string {
  let out = text;
  for (const p of [...picked].sort((a, b) => b.name.length - a.name.length)) {
    out = out.replace(new RegExp(`(^|\\s)@${escapeRegex(p.name)}(?=$|[\\s.,!?;:)])`, "g"), (_, lead: string) => `${lead}${mentionToken(p.address)}`);
  }
  return out;
}

/** Everyone to suggest: the conversation's members first (by the names it gives), then the org's people; never the reader. */
export function mentionPeople(members: readonly Address[], names: Names, directory: readonly Person[], me: Address): Person[] {
  const out = new Map<Address, Person>();
  for (const a of members) {
    const p = addressParts(a);
    if (!p || p.host !== null || a === me) continue; // a mention never reaches another portal
    out.set(a, { address: a, name: whoText(a, names) });
  }
  for (const p of directory) if (p.address !== me && !out.has(p.address)) out.set(p.address, p);
  return [...out.values()];
}

// ---------------------------------------------------------------- the thread

/** A row's key: a send keeps its clientId from pending to stored, so it stays one row. */
export const rowKey = (m: ChatMessage): string => m.clientId ?? (m.pending ? "" : m.id);

/** Stored messages in order, then the ones still waiting to go, in the order they were written. */
export function upsert(list: readonly ChatMessage[], m: ChatMessage): ChatMessage[] {
  const key = rowKey(m);
  const at = list.findIndex((x) => rowKey(x) === key);
  // a late "pending" never hides the stored message that already replaced it
  const held = list[at];
  if (held && !held.pending && m.pending) return list as ChatMessage[];
  const next = at >= 0 ? list.map((x, i) => (i === at ? m : x)) : [...list, m];
  return next.sort((a, b) => (a.pending ? 1 : 0) - (b.pending ? 1 : 0) || (!a.pending && !b.pending ? a.seq - b.seq : a.at - b.at));
}

export const oldestSeq = (list: readonly ChatMessage[]): number => list.reduce((s, m) => (m.pending ? s : Math.min(s, m.seq)), Infinity);
export const latestSeq = (list: readonly ChatMessage[]): number => list.reduce((s, m) => (m.pending ? s : Math.max(s, m.seq)), 0);

/**
 * The page before the oldest message held: `history(since, limit)` for the `limit` messages before seq `oldest`. `null` when
 * the thread starts there. Seqs run 1, 2, 3… in a conversation, so "after `since`" reaches back exactly that far.
 */
export function olderPage(oldest: number, page = PAGE): { since: number; limit: number } | null {
  if (!Number.isFinite(oldest) || oldest <= 1) return null;
  const since = Math.max(0, oldest - 1 - page);
  return { since, limit: oldest - 1 - since };
}

/**
 * Merges an older page. The portal reads a late joiner's mail from where they joined, so asking further back can answer with
 * messages already held: only those before `oldest` are new, and none means the thread starts there (`more: false`).
 */
export function mergeOlder(list: readonly ChatMessage[], page: readonly ChatMessage[], oldest: number): { list: ChatMessage[]; more: boolean } {
  const older = page.filter((m): m is Exclude<ChatMessage, { pending: true }> => !m.pending && m.seq < oldest);
  if (!older.length) return { list: list as ChatMessage[], more: false };
  return { list: older.reduce(upsert, list as ChatMessage[]), more: Math.min(...older.map((m) => m.seq)) > 1 };
}

// ---------------------------------------------------------------- recipients

export type Recipient = { address: Address; label: string } | { error: string };

/**
 * One recipient as typed: an address (`user:<id>`, `bot:<owner>/<bot>`, either with `@host` for another portal), or the email
 * or full name of someone in the org. A remote address needs the org to exchange mail outside (`outside`), and only mail and
 * direct messages may have one (`remote`).
 */
export function resolveRecipient(text: string, people: readonly Person[], o: { outside: boolean; remote: boolean; orgName: string }): Recipient {
  const t = text.trim().replace(/^@/, "");
  if (!t) return { error: "Type a name, an email or an address." };
  const a = parseAddress(t);
  if (a) {
    if ((addressParts(a)?.host ?? null) !== null) {
      if (!o.remote) return { error: "Channels stay inside the organisation: only mail and direct messages reach another portal." };
      if (!o.outside) return { error: `${o.orgName} does not exchange mail with other organisations, so ${t} cannot be reached. An owner or admin turns it on under Organisation › Mail outside the organisation.` };
    }
    const known = people.find((x) => x.address === a);
    return { address: a, label: known?.name ?? whoText(a, {}) };
  }
  const low = t.toLocaleLowerCase();
  const byEmail = people.find((x) => x.email?.toLocaleLowerCase() === low);
  if (byEmail) return { address: byEmail.address, label: byEmail.name };
  const byName = people.filter((x) => x.name.toLocaleLowerCase() === low);
  const only = byName[0];
  if (only && byName.length === 1) return { address: only.address, label: only.name };
  if (byName.length > 1) return { error: `More than one person is called ${t}: pick one from the list.` };
  if (/^(user|bot):/.test(t)) return { error: `${t} is not an address. Write user:<id> or bot:<owner>/<bot>, with @host for another portal.` };
  return { error: `Nobody in ${o.orgName} is called ${t}. For someone on another portal, write user:<id>@host.` };
}
