// The person's own Messages for an agent: who wrote to them, what was said in one conversation, and writing to a teammate or a
// channel for them. What is said beside an item is its discussion (team.ts) and left out here. Reads move no read mark, so what the
// person has not read stays unread. Writing asks the person first, in every mode, and the message carries the agent's name; so does
// correcting what an agent wrote for them, and taking a message of theirs back.
import type { WorkerCtx } from "@mini/sdk/worker";
import { HANDOVER_SUBJECT, byRecent, canWrite, conversationTitle, encodeMentions, others, previewText, readSeqOf, unreadOf, whoText, type Names } from "@mini/sdk/conversations";
import { parseAddress, parseConversation, parseMessage, userAddress, type Address, type MailItem, type Message } from "@mini/types";
import { discussionEntryId, parseDiscussionTitle } from "@mini/types/itemDiscussion";
import { QUESTION_SUBJECT } from "@mini/types/itemQuestion";
import { bounded, coded } from "./core";
import { TEAM_WORDS, askedItem, channelOf, isObj, messagesOf, named, notOpened, orgPath, personNamed, placeOf, portal, refusedFor, whereabouts, words, type Place, type TeamMessage, type Untrusted } from "./team";
import { COMMENT_MAX, flat, itemOf, mentioned, messageAt, newId, saidBy, saysStill, seenBy, seqOf } from "./teamWrite";

export interface ConversationRow {
  conversation: string; kind: "direct" | "channel" | "mail"; title: string; /** The workspace or project of a channel. */ where?: string;
  /** How many the person has not read. */
  unread: number; lastAt: string; last?: { from: string; text: string };
}
export interface TeamMessages {
  conversations?: ConversationRow[]; more?: number;
  /** One conversation, when it was asked for. */
  conversation?: string; kind?: ConversationRow["kind"]; title?: string; unread?: number; messages?: (TeamMessage & { unread?: true })[]; before?: number;
  /** What the people in it keep at the top, the newest first. */
  pinned?: { seq: number; from: string; text: string; by?: string }[];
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

/** What is pinned in a conversation. Nothing, when the Portal has no pins or does not say: the messages are read all the same. */
async function pinnedIn(ctx: WorkerCtx, at: Place, c: MailItem, me: Address): Promise<NonNullable<TeamMessages["pinned"]>> {
  const names: Names = c.names ?? {}, r = await portal<{ pins?: unknown[] }>(ctx, "GET", orgPath(at, `conversations/${enc(c.id)}/pins`)).catch(() => null);
  return (Array.isArray(r?.pins) ? r.pins : []).flatMap((p) => {
    const from = isObj(p) ? parseAddress(p.from) : null;
    if (!isObj(p) || !from || typeof p.text !== "string" || !Number.isSafeInteger(p.seq)) return [];
    const by = parseAddress(`user:${String(p.by)}`);
    return [{ seq: p.seq as number, from: whoText(from, names, me), text: `${words(p.text, names)}${p.cut === true ? "…" : ""}`, ...(by ? { by: whoText(by, names, me) } : {}) }];
  });
}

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
      const full = await conversationAt(ctx, at, me, c.id).catch(() => c), names: Names = full.names ?? {}, last = (await messagesOf(ctx, at, full, null, 1, undefined, true).catch(() => null))?.messages.at(-1);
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
  const [{ messages, before }, pinned] = await Promise.all([messagesOf(ctx, at, c, null, limit, input.before as number | undefined), input.before === undefined ? pinnedIn(ctx, at, c, me) : []]);
  return { conversation: c.id, kind: KIND[c.kind], title: titleOf(c, me), unread: unreadOf(c, me), messages: messages.map((m) => ({ ...m, ...(m.seq > read && !m.mine ? { unread: true as const } : {}) })), ...(before ? { before } : {}), ...(pinned.length ? { pinned } : {}), untrusted: TEAM_WORDS };
}

/** `to` has to be what the conversation is called for the person: the card shows it, and nothing else says where the words are. */
async function calledSo(ctx: WorkerCtx, at: Place, c: MailItem, me: Address, to: string): Promise<void> {
  // Two projects can each have a “general”. The card says only `to`, so it has to fit one of the person's conversations and no other.
  const [all, where] = await Promise.all([conversationsOf(ctx, at, me), placesOf(ctx, at)]), same = (a: string, b: string) => flat(a).toLowerCase() === flat(b).toLowerCase();
  const title = titleOf(c, me), full = (x: MailItem) => `${titleOf(x, me)} · ${where(x) || "everyone in the organisation"}`;
  const twice = (name: string) => all.some((x) => x.id !== c.id && (same(titleOf(x, me), name) || same(full(x), name)));
  const name = [title, full(c)].find((n) => !twice(n));
  if (!name) throw coded("conflict", `The person has more than one conversation called “${title}” in the same place, so this one is answered in Mini, in Portal's Messages.`);
  if (![title, full(c)].some((n) => same(n, to)) || twice(to)) throw coded("invalid_input", `That conversation is called “${name}”. Ask again with that as to.`);
}

/** Write to a teammate, or in a conversation the person is in. `to` is what the card shows, so it has to be who gets it. */
export async function sendMessage(ctx: WorkerCtx, input: { to?: unknown; conversation?: unknown; text?: unknown; mention?: unknown; replyTo?: unknown; answering?: unknown }): Promise<{ sent: true; to: string; conversation: string; seq: number }> {
  const text = saidBy(input.text, "The message", COMMENT_MAX, true), to = saidBy(input.to, "to", 200, true);
  const at = await placeOf(ctx), me = userAddress(at.me.id) as Address;
  const one = input.replyTo === undefined ? null : seqOf(input.replyTo);
  if ((one === null) !== (input.answering === undefined) || (one !== null && input.conversation === undefined)) throw coded("invalid_input", "To answer one message, give conversation, replyTo (its number) and answering (its words) together.");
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
    await calledSo(ctx, at, c, me, to);
    // Words for people outside are the person's to send: the card would not say that they leave the organisation.
    if (others(c, me).some((a) => c?.origins?.[a] !== "org")) throw coded("forbidden", "Somebody outside the organisation reads that conversation, so it is answered in Mini, in Portal's Messages.");
    if (!canWrite(c, me)) throw coded("forbidden", `${at.me.name} may read there but not write.`);
  }
  const answered = one === null ? null : await messageAt(ctx, at, c, one);
  if (answered?.removed) throw coded("not_found", "That message was taken back, so there is nothing to answer.");
  if (answered) saysStill(answered, c, input.answering, "answering");
  const body = encodeMentions(text, await mentioned(ctx, at, text, input.mention));
  try {
    const m = parseMessage((await portal<{ message?: unknown }>(ctx, "POST", orgPath(at, `conversations/${enc(c.id)}/messages`), { body, clientId: `platform-${newId()}`, ...(answered ? { replyTo: answered.id } : {}) }))?.message);
    if (!m) throw coded("not_found", "The Portal did not answer properly, so it is not known whether that was sent. Read the conversation before you try again.");
    return { sent: true, to, conversation: c.id, seq: m.seq };
  } catch (e) { throw refusedFor(e, "read_only") ? coded("forbidden", `${at.me.name} may read there but not write.`) : e; }
}

interface OneMessage { to?: unknown; conversation?: unknown; /** In place of `conversation`: the item it is beside. */ app?: unknown; key?: unknown; seq?: unknown; was?: unknown }
/** The discussion of an item, for a comment in it. `to` is the item's title: the card shows it. */
async function besideItem(ctx: WorkerCtx, at: Place, input: OneMessage, to: string, seq: number): Promise<MailItem> {
  const asked = askedItem(input), seen = await seenBy(ctx, at, discussionEntryId(asked.app, asked.key)), item = itemOf({ ...asked, title: to }, seen);
  const c = await channelOf(ctx, at, item);
  if (!c) throw seen.entry ? notOpened(at) : coded("not_found", "Nobody has written about this item yet.");
  // What was agreed is kept beside the item in the words it had. Other words under it would make it say what nobody agreed to.
  if (seen.entry?.decided?.some((d) => d.seq === seq)) throw coded("conflict", "The team marked this comment as decided. Take the decision off first, with platform.team.discussion.undecide.v1.");
  return c;
}
/** The message the person was asked about: their own, saying what the card said it says. */
async function ownMessage(ctx: WorkerCtx, input: OneMessage): Promise<{ at: Place; c: MailItem; m: Message; path: string }> {
  const to = saidBy(input.to, "to", 200, true), seq = seqOf(input.seq), at = await placeOf(ctx), me = userAddress(at.me.id) as Address;
  if ((input.conversation === undefined) === (input.app === undefined)) throw coded("invalid_input", "Give conversation for a message in Messages, or app and key for a comment beside an item.");
  const c = input.app === undefined ? await conversationAt(ctx, at, me, idOf(input.conversation)) : await besideItem(ctx, at, input, to, seq);
  if (input.app === undefined) {
    if (!isTalk(c)) throw coded("invalid_input", "That is the discussion of an item. Give the item's app and key in place of conversation.");
    await calledSo(ctx, at, c, me, to);
  }
  const m = await messageAt(ctx, at, c, seq);
  if (m.from !== me) throw coded("forbidden", `Only the person who wrote a message can change it, and ${at.me.name} did not write that one.`);
  if (m.subject === HANDOVER_SUBJECT) throw coded("conflict", "That is the note of a hand-over, and it stays as it was given. Write a comment to add to it.");
  if (m.subject === QUESTION_SUBJECT) throw coded("conflict", "That is a question, and people may have picked an answer to what it says. Close it with platform.team.question.close.v1, and ask again.");
  if (!m.removed) saysStill(m, c, input.was, "was");
  return { at, c, m, path: orgPath(at, `conversations/${enc(c.id)}/messages/${enc(m.id)}`) };
}
/** A Portal from before messages could be changed does not know the way there. The message itself was just read, so it is there. */
const cannotChange = (e: unknown): unknown => ([404, 405].includes((e as { status?: number } | null)?.status ?? 0) ? coded("conflict", "This Portal cannot change a message that was sent yet. Write another one to correct it.") : e);

/** Give a message an agent wrote for the person other words. One they wrote themselves stays theirs to change: nothing on it would say that the new words are an agent's. */
export async function correctMessage(ctx: WorkerCtx, input: OneMessage & { text?: unknown; mention?: unknown }): Promise<{ changed: boolean; seq: number }> {
  const text = saidBy(input.text, "The message", COMMENT_MAX, true), { at, c, m, path } = await ownMessage(ctx, input);
  if (m.removed) throw coded("not_found", "That message was taken back.");
  if (!m.via) throw coded("forbidden", `${at.me.name} wrote that message themselves, so they change it in Mini. You can take it back for them, or write another one.`);
  const names: Names = c.names ?? {};
  // Whoever it named before and still names stays told, without being listed again.
  const still = m.mentions.map((address) => ({ address, name: whoText(address, names) })).filter((p) => text.includes(`@${p.name}`));
  const body = encodeMentions(text, [...await mentioned(ctx, at, text, input.mention), ...still]);
  if (body === m.body) return { changed: false, seq: m.seq };
  try { await portal(ctx, "PATCH", path, { body }); } catch (e) { throw cannotChange(e); }
  return { changed: true, seq: m.seq };
}

/** Take a message of the person's back, whoever wrote it for them. Its words are gone for everyone, and a line says so in its place. */
export async function takeBackMessage(ctx: WorkerCtx, input: OneMessage): Promise<{ changed: boolean; seq: number }> {
  const { m, path } = await ownMessage(ctx, input);
  if (m.removed) return { changed: false, seq: m.seq };
  try { await portal(ctx, "DELETE", path); } catch (e) { throw cannotChange(e); }
  return { changed: true, seq: m.seq };
}
