// The person's own Messages for an agent: who wrote to them, what was said in one conversation, and writing to a teammate or a
// channel for them. What is said beside an item is its discussion (team.ts) and left out here. Reads move no read mark, so what the
// person has not read stays unread. Writing asks the person first, in every mode, and the message carries the agent's name.
import type { WorkerCtx } from "@mini/sdk/worker";
import { byRecent, canWrite, conversationTitle, encodeMentions, others, previewText, readSeqOf, unreadOf, type Names } from "@mini/sdk/conversations";
import { parseConversation, parseMessage, userAddress, type Address, type MailItem } from "@mini/types";
import { parseDiscussionTitle } from "@mini/types/itemDiscussion";
import { bounded, coded } from "./core";
import { TEAM_WORDS, messagesOf, named, orgPath, personNamed, placeOf, portal, refusedFor, whereabouts, type Place, type TeamMessage, type Untrusted } from "./team";
import { COMMENT_MAX, flat, mentioned, newId, saidBy } from "./teamWrite";

export interface ConversationRow {
  conversation: string; kind: "direct" | "channel" | "mail"; title: string; /** The workspace or project of a channel. */ where?: string;
  /** How many the person has not read. */
  unread: number; lastAt: string; last?: { from: string; text: string };
}
export interface TeamMessages {
  conversations?: ConversationRow[]; more?: number;
  /** One conversation, when it was asked for. */
  conversation?: string; kind?: ConversationRow["kind"]; title?: string; unread?: number; messages?: (TeamMessage & { unread?: true })[]; before?: number;
  untrusted: Untrusted;
}

const enc = encodeURIComponent;
const KIND = { dm: "direct", channel: "channel", mail: "mail" } as const;
/** Mini's own channels: an item's discussion and a Canvas room's chat. They are read by their item. */
const isTalk = (c: MailItem): boolean => !parseDiscussionTitle(c.title) && !c.title?.startsWith("canvas:");
const titleOf = (c: MailItem, me: Address): string => conversationTitle(c, c.names ?? {}, me);

/** One conversation with what to call its people, as the person may read it. */
async function conversationAt(ctx: WorkerCtx, at: Place, me: Address, id: string): Promise<MailItem> {
  const c = parseConversation((await portal<{ conversation?: unknown }>(ctx, "GET", orgPath(at, `conversations/${enc(id)}`)))?.conversation);
  if (!c?.mine.some((m) => m.address === me)) throw coded("not_found", "There is no such conversation for the person.");
  return c;
}
const conversationsOf = async (ctx: WorkerCtx, at: Place, me: Address): Promise<MailItem[]> => {
  const r = await portal<{ conversations?: unknown[] }>(ctx, "GET", orgPath(at, "conversations"));
  // One that only a bot of theirs is in is the bot's.
  return (Array.isArray(r?.conversations) ? r.conversations : []).map(parseConversation).filter((c): c is MailItem => !!c && isTalk(c) && c.mine.some((m) => m.address === me));
};
/** The workspace or project a conversation belongs to, by its name. Empty for one of the whole organization. */
async function placesOf(ctx: WorkerCtx, at: Place): Promise<(c: MailItem) => string> {
  const spaces = (await whereabouts(ctx).catch(() => null))?.orgs?.find((o) => o.id === at.org)?.workspaces ?? [];
  return ({ scope: s }) => (s.kind === "org" ? "" : named((s.kind === "workspace" ? spaces : spaces.flatMap((w) => w.projects ?? [])).find((x) => x.id === s.id)?.name, ""));
}
const idOf = (v: unknown): string => {
  if (typeof v !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(v)) throw coded("invalid_input", "conversation must be the id that platform.team.messages.v1 gives.");
  return v;
};

export const conversationById = (ctx: WorkerCtx, at: Place, id: unknown): Promise<MailItem> => conversationAt(ctx, at, userAddress(at.me.id) as Address, idOf(id));

export async function teamMessages(ctx: WorkerCtx, input: { with?: unknown; conversation?: unknown; limit?: unknown; before?: unknown }): Promise<TeamMessages> {
  const one = input.with !== undefined || input.conversation !== undefined, limit = bounded(input.limit, one ? 20 : 10, 1, one ? 100 : 20);
  if (input.with !== undefined && input.conversation !== undefined) throw coded("invalid_input", "Give with or conversation, not both.");
  if (input.before !== undefined && !(one && Number.isSafeInteger(input.before) && (input.before as number) > 0)) throw coded("invalid_input", "before must be the number an earlier read of that conversation gave.");
  const at = await placeOf(ctx), me = userAddress(at.me.id) as Address;
  if (!one) {
    const [all, where] = await Promise.all([conversationsOf(ctx, at, me), placesOf(ctx, at)]);
    const rows = all.filter((c) => c.head > 0).sort((a, b) => Number(unreadOf(b, me) > 0) - Number(unreadOf(a, me) > 0) || byRecent(a, b)), top = rows.slice(0, limit);
    const conversations = await Promise.all(top.map(async (c): Promise<ConversationRow> => {
      const full = await conversationAt(ctx, at, me, c.id).catch(() => c), names: Names = full.names ?? {}, last = (await messagesOf(ctx, at, full, null, 1).catch(() => null))?.messages.at(-1);
      return { conversation: c.id, kind: KIND[c.kind], title: conversationTitle(c, names, me), ...(where(c) ? { where: where(c) } : {}), unread: unreadOf(c, me), lastAt: new Date(c.lastAt).toISOString(), ...(last ? { last: { from: last.from, text: previewText(last.text, names) } } : {}) };
    }));
    return { conversations, ...(rows.length > top.length ? { more: rows.length - top.length } : {}), untrusted: TEAM_WORDS };
  }
  let id = input.conversation === undefined ? "" : idOf(input.conversation);
  if (!id) {
    const who = await personNamed(ctx, at, input.with), them = userAddress(who.id);
    id = (await conversationsOf(ctx, at, me)).find((c) => c.kind === "dm" && others(c, me).length === 1 && others(c, me)[0] === them)?.id ?? "";
    if (!id) throw coded("not_found", `${at.me.name} and ${who.name} have not written to each other yet.`);
  }
  const c = await conversationAt(ctx, at, me, id), read = readSeqOf(c, me);
  if (!isTalk(c)) throw coded("invalid_input", "That is the discussion of an item. Read it with platform.team.discussion.read.v1.");
  const { messages, before } = await messagesOf(ctx, at, c, null, limit, input.before as number | undefined);
  return { conversation: c.id, kind: KIND[c.kind], title: titleOf(c, me), unread: unreadOf(c, me), messages: messages.map((m) => ({ ...m, ...(m.seq > read && !m.mine ? { unread: true as const } : {}) })), ...(before ? { before } : {}), untrusted: TEAM_WORDS };
}

/** Write to a teammate, or in a conversation the person is in. `to` is what the card shows, so it has to be who gets it. */
export async function sendMessage(ctx: WorkerCtx, input: { to?: unknown; conversation?: unknown; text?: unknown; mention?: unknown }): Promise<{ sent: true; to: string; conversation: string; seq: number }> {
  const text = saidBy(input.text, "The message", COMMENT_MAX, true), to = saidBy(input.to, "to", 200, true);
  const at = await placeOf(ctx), me = userAddress(at.me.id) as Address;
  let c: MailItem | null;
  if (input.conversation === undefined) {
    if (input.mention !== undefined) throw coded("invalid_input", "mention is for a channel. A direct message reaches the person it is to.");
    const who = await personNamed(ctx, at, to);
    if (who.id === at.me.id) throw coded("invalid_input", `That is ${at.me.name}, who you work for. Tell them here instead.`);
    // The Portal answers with the one the two of them have, or makes it.
    c = parseConversation((await portal<{ conversation?: unknown }>(ctx, "POST", orgPath(at, "conversations"), { kind: "dm", members: [userAddress(who.id)] }))?.conversation);
    if (!c) throw coded("not_found", "The Portal did not answer properly, so nothing was sent. Try again.");
  } else {
    c = await conversationAt(ctx, at, me, idOf(input.conversation));
    if (!isTalk(c)) throw coded("invalid_input", "That is the discussion of an item. Answer it with platform.team.discussion.reply.v1.");
    if (c.kind === "mail") throw coded("invalid_input", "Mail is answered in Mini, in Portal's Messages.");
    // Two projects can each have a “general”. The card says only `to`, so it has to fit one of the person's conversations and no other.
    const [all, where] = await Promise.all([conversationsOf(ctx, at, me), placesOf(ctx, at)]), same = (a: string, b: string) => flat(a).toLowerCase() === flat(b).toLowerCase();
    const title = titleOf(c, me), full = (x: MailItem) => `${titleOf(x, me)} · ${where(x) || "everyone in the organization"}`;
    const twice = (name: string) => all.some((x) => x.id !== c?.id && (same(titleOf(x, me), name) || same(full(x), name)));
    const name = [title, full(c)].find((n) => !twice(n));
    if (!name) throw coded("conflict", `The person has more than one conversation called “${title}” in the same place, so this one is answered in Mini, in Portal's Messages.`);
    if (![title, full(c)].some((n) => same(n, to)) || twice(to)) throw coded("invalid_input", `That conversation is called “${name}”. Ask again with that as to.`);
    // Words for people outside are the person's to send: the card would not say that they leave the organisation.
    if (others(c, me).some((a) => c?.origins?.[a] !== "org")) throw coded("forbidden", "Somebody outside the organisation reads that conversation, so it is answered in Mini, in Portal's Messages.");
    if (!canWrite(c, me)) throw coded("forbidden", `${at.me.name} may read there but not write.`);
  }
  const body = encodeMentions(text, await mentioned(ctx, at, text, input.mention));
  try {
    const m = parseMessage((await portal<{ message?: unknown }>(ctx, "POST", orgPath(at, `conversations/${enc(c.id)}/messages`), { body, clientId: `platform-${newId()}` }))?.message);
    if (!m) throw coded("not_found", "The Portal did not answer properly, so it is not known whether that was sent. Read the conversation before you try again.");
    return { sent: true, to, conversation: c.id, seq: m.seq };
  } catch (e) { throw refusedFor(e, "read_only") ? coded("forbidden", `${at.me.name} may read there but not write.`) : e; }
}
