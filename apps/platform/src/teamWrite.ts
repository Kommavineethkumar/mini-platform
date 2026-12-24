// What an agent does where teammates see it: answer in an item's discussion, mark what was decided, keep an item on the team shelf or take it off, and
// hand one over. The same writes as the shell's (ui/shell/src/state/itemThread.ts, teamShelf.ts), with the agent's name on each.
//
// Every one of these asks the person first, in every mode: they are `external`. The approval card shows the item's title, who it
// goes to and the words as the agent gave them, so what is done has to be exactly that: a title that is not the item's is refused.
import type { WorkerCtx } from "@mini/sdk/worker";
import { HANDOVER_SUBJECT, NO_WORDS, encodeMentions, handoverBody, noteLine, viaWords, type Person } from "@mini/sdk/conversations";
import { parseConversation, parseMessage, type Address, type MailItem, type Message } from "@mini/types";
import type { CoreOp } from "@mini/types/coreRoom";
import { DECISIONS_MAX, ID, applyChange, decisionsFull, entryValue, parseEntry, viaName, type Actor, type Decision, type DiscussionChange, type DiscussionEntry } from "@mini/types/discussionIndex";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { SHARED_TITLE_MAX, parseSharedItem } from "@mini/types/sharedItem";
import { SHELF_MAX, SHELF_NOTE_MAX, cleanNote, firstPos, parseShelfEntry, shelfOrder, shelfValue, type ShelfEntry } from "@mini/types/teamShelf";
import { coded } from "./core";
import { askedItem, channelOf, joinChannel, notOpened, orgPath, personNamed, placeOf, portal, readRoom, refusedFor, roomPath, words, type Asked, type Place } from "./team";

export type ItemInput = { app?: unknown; key?: unknown; title?: unknown; view?: unknown };
export interface Item extends Asked { id: string; title: string; view?: string }

const enc = encodeURIComponent;
export const newId = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
const TRIES = 4;
/** Half of what a message may hold: a comment the person has to read before they say yes to it stays short. */
export const COMMENT_MAX = 2000;

/** The name teammates see beside what an agent did for the person. None when the person runs the action themselves. */
export function agentName(actor: WorkerCtx["actor"]): string | undefined {
  if (actor.kind === "external") return viaName(actor.name || actor.agentId) ?? "An agent";
  if (actor.kind === "agent") return "Mini agent";
  return actor.kind === "app" ? viaWords(actor.appId) ?? "An app" : undefined;
}

// ---------------------------------------------------------------- the item

interface Seen { entry: DiscussionEntry | null; shelf: ShelfEntry[] }
export async function seenBy(ctx: WorkerCtx, at: Place, id: string): Promise<Seen> {
  const [talks, shelf] = await Promise.all([readRoom(ctx, at, "items"), readRoom(ctx, at, "shelf")]);
  const raw = talks.entries.find((e) => e.id === id);
  return { entry: raw ? parseEntry(raw) : null, shelf: shelf.entries.map(parseShelfEntry).filter((e): e is ShelfEntry => e !== null) };
}

/** The item as the person was asked about it. One the team knows already goes by the title the team knows. */
export function itemOf(input: ItemInput, seen: Seen): Item {
  const asked = askedItem(input), id = discussionEntryId(asked.app, asked.key), title = parseSharedItem({ key: asked.key, title: input.title })?.title;
  if (!title) throw coded("invalid_input", "title must be the item's title: it is what the person and the team see.");
  const kept = seen.shelf.find((e) => e.id === id), known = [seen.entry?.title, kept?.title].filter((t): t is string => !!t);
  if (known.length && !known.includes(title)) throw coded("invalid_input", `This item is called “${known[0]}” here. Ask again with that title.`);
  const view = seen.entry?.view ?? kept?.view ?? (typeof input.view === "string" && ID.test(input.view) ? input.view : undefined);
  return { ...asked, id, title, ...(view ? { view } : {}) };
}

const busy = (what: string) => coded("conflict", `Someone else was changing ${what} at the same time. Try again.`);
export interface OpsAnswer { applied?: { i: number; seq: number }[]; rejected?: { i: number; code: string }[] }
const write = (ctx: WorkerCtx, at: Place, room: "items" | "shelf", op: CoreOp): Promise<OpsAnswer> =>
  portal(ctx, "POST", `${roomPath(at, room)}/ops`, { session: `platform-${newId()}`, ops: [op] });

/** Put changes on top of whatever the newest entry says, only as the one that was read (`ifSeq`). `still` stops them when that entry is no longer what they were meant for. */
export async function changeEntry(ctx: WorkerCtx, at: Place, item: Item, conversation: string, changes: DiscussionChange | DiscussionChange[], still?: (e: DiscussionEntry | null) => void): Promise<void> {
  for (let i = 0; i < TRIES; i++) {
    const raw = (await readRoom(ctx, at, "items")).entries.find((e) => e.id === item.id);
    const now = raw ? parseEntry(raw) : null, base = { app: item.app, ...(item.view ? { view: item.view } : {}), key: item.key, title: item.title, conversation };
    still?.(now);
    const next = [changes].flat().reduce<DiscussionEntry | null>((e, c) => applyChange(e, base, c), now) as DiscussionEntry;
    const r = await write(ctx, at, "items", { op: "set", id: item.id, value: entryValue(next), ifSeq: raw?.seq ?? 0 });
    if (r.applied?.length) return;
    if (r.rejected?.[0]?.code !== "conflict") break;
  }
  throw busy("this");
}

// ---------------------------------------------------------------- words

/** Words an agent gives, for teammates to read. A mention it types by address would not show on the card as a name. */
export function saidBy(v: unknown, what: string, max: number, need: boolean): string {
  const t = typeof v === "string" ? v.trim() : "";
  if (!t && need) throw coded("invalid_input", `${what} is empty.`);
  if (t.length > max) throw coded("invalid_input", `${what} is too long: at most ${max} characters.`);
  if (t.includes("@{")) throw coded("invalid_input", `${what} names someone by address. Write @ and their name, and list the name in mention.`);
  return t;
}

// ---------------------------------------------------------------- the discussion

/** One message of a conversation by its number, as it stands now. */
export async function messageAt(ctx: WorkerCtx, at: Place, c: MailItem, seq: number): Promise<Message> {
  const r = await portal<{ messages?: unknown[] }>(ctx, "GET", orgPath(at, `conversations/${enc(c.id)}/messages?since=${seq - 1}&limit=1`));
  const m = (Array.isArray(r?.messages) ? r.messages : []).map(parseMessage).find((x) => x?.conversation === c.id && x.seq === seq);
  if (!m) throw coded("not_found", `There is no message ${seq} in this conversation.`);
  return m;
}
/** The words the card shows of a message have to be what it says now. */
export function saysStill(m: Message, c: MailItem, said: unknown, field: string): void {
  if (flat(String(said ?? "")) !== flat(words(m.body, c.names ?? {}))) throw coded("invalid_input", `That is not what the message says now. Read it again, and give ${field} exactly as it stands there.`);
}

export async function send(ctx: WorkerCtx, at: Place, item: Item, body: string, more: { subject?: string; replyTo?: string } = {}): Promise<{ channel: MailItem; message: Message }> {
  try {
    // Joining makes the channel when this is the first word about the item, as writing in Mini does.
    const channel = await joinChannel(ctx, at, item);
    const r = await portal<{ message?: unknown }>(ctx, "POST", orgPath(at, `conversations/${enc(channel.id)}/messages`), { body, clientId: `platform-${newId()}`, ...more });
    const message = parseMessage(r?.message);
    if (!message) throw coded("not_found", "The Portal did not answer properly, so it is not known whether that was sent. Read the discussion before you try again.");
    return { channel, message };
  } catch (e) {
    throw refusedFor(e, "read_only") ? coded("forbidden", `${at.me.name} may look here but not write.`) : e;
  }
}
export const why = (e: unknown): string => (e instanceof Error ? e.message : "Try again.");

/** The people a text names as `@Name`. The words on the card are the words that are sent: a mention only turns the @name that is there into a notice to them. */
export async function mentioned(ctx: WorkerCtx, at: Place, text: string, mention: unknown, what = "message"): Promise<Person[]> {
  const names = Array.isArray(mention) ? mention : [];
  if (names.length > 10) throw coded("invalid_input", "mention takes at most 10 people.");
  const picked: Person[] = [];
  for (const n of names) {
    const p = await personNamed(ctx, at, n), as = String(n).trim(), i = text.toLowerCase().indexOf(`@${as.toLowerCase()}`);
    if (i < 0) throw coded("invalid_input", `The ${what} does not say @${as}. Write it where you mean them.`);
    picked.push({ address: `user:${p.id}` as Address, name: text.slice(i + 1).slice(0, as.length) });
  }
  return picked;
}

/** The comment that is answered, as the person was shown it. */
async function commentAt(ctx: WorkerCtx, at: Place, item: Item, known: boolean, seq: number, said: unknown): Promise<Message> {
  const c = await channelOf(ctx, at, item);
  if (!c) throw known ? notOpened(at) : coded("not_found", "Nobody has written about this item yet, so there is no comment to answer.");
  const m = await messageAt(ctx, at, c, seq);
  if (m.removed) throw coded("not_found", "That comment was taken back, so there is nothing to answer.");
  saysStill(m, c, said, "answering");
  return m;
}

export async function reply(ctx: WorkerCtx, input: ItemInput & { text?: unknown; mention?: unknown; replyTo?: unknown; answering?: unknown }): Promise<{ sent: true; seq: number; notReached?: string[]; note?: string }> {
  const text = saidBy(input.text, "The comment", COMMENT_MAX, true), one = input.replyTo === undefined ? null : seqOf(input.replyTo);
  if ((one === null) !== (input.answering === undefined)) throw coded("invalid_input", "To answer one comment, give replyTo (its number) and answering (its words) together.");
  const at = await placeOf(ctx), seen = await seenBy(ctx, at, discussionEntryId(askedItem(input).app, askedItem(input).key)), item = itemOf(input, seen);
  const [picked, answered] = await Promise.all([mentioned(ctx, at, text, input.mention, "comment"), one === null ? null : commentAt(ctx, at, item, !!seen.entry, one, input.answering)]);
  const { channel, message } = await send(ctx, at, item, encodeMentions(text, picked), answered ? { replyTo: answered.id } : {});
  const missed = picked.length ? await notReached(ctx, at, channel.id, picked) : [];
  const done = { sent: true as const, seq: message.seq, ...(missed.length ? { notReached: missed } : {}) };
  try { await changeEntry(ctx, at, item, channel.id, { kind: "said", seq: message.seq, at: message.at, by: at.me }); return done; } catch (e) {
    return { ...done, note: `The comment was sent. The list of discussions does not show it yet: ${why(e)}` };
  }
}

/** Who of these is not in the discussion after they were mentioned: the Portal brings in whoever may see the place. */
async function notReached(ctx: WorkerCtx, at: Place, conversation: string, people: readonly Person[]): Promise<string[]> {
  try {
    const c = parseConversation((await portal<{ conversation?: unknown }>(ctx, "GET", orgPath(at, `conversations/${enc(conversation)}`)))?.conversation);
    return c ? people.filter((p) => !c.members.includes(p.address)).map((p) => p.name) : [];
  } catch { return []; }
}

export async function handOver(ctx: WorkerCtx, input: ItemInput & { to?: unknown; note?: unknown }): Promise<{ to: string; told: boolean; note?: string }> {
  const note = saidBy(input.note, "The note", COMMENT_MAX, false);
  const asked = askedItem(input), at = await placeOf(ctx), item = itemOf(input, await seenBy(ctx, at, discussionEntryId(asked.app, asked.key)));
  const to = await personNamed(ctx, at, input.to), via = agentName(ctx.actor);
  if (to.id === at.me.id) throw coded("invalid_input", `That is ${at.me.name}, who you work for. Hand it to a teammate.`);
  const { channel, message } = await send(ctx, at, item, handoverBody(to.id, note), { subject: HANDOVER_SUBJECT });
  const told = !(await notReached(ctx, at, channel.id, [{ address: `user:${to.id}` as Address, name: to.name }])).length;
  const words = told ? [] : [`${to.name} cannot open this ${at.kind}, so they were not told.`];
  try { await changeEntry(ctx, at, item, channel.id, { kind: "hand", seq: message.seq, at: message.at, by: at.me, to, ...(via ? { via } : {}) }); } catch (e) {
    words.push(`${told ? `${to.name} was told, but the` : "The"} item does not show as with them: ${why(e)}`);
  }
  return { to: to.name, told, ...(words.length ? { note: words.join(" ") } : {}) };
}

export const mayNot = (at: Place, e: unknown): unknown => ((e as { status?: number } | null)?.status === 403 ? coded("forbidden", `${at.me.name} may look here but not change it.`) : e);

// ---------------------------------------------------------------- decided

export const flat = (s: string): string => s.replace(/\s+/g, " ").trim();
/** Whether what the person was asked about is what stands there: all of it, or the start of a long one, as long as the line that is kept. */
function sameWords(given: string, real: string): boolean {
  const g = flat(given).replace(/…$/, "").trimEnd(), r = flat(real);
  return !!g && (flat(given) === r || (r.startsWith(g) && [...g].length >= SHARED_TITLE_MAX - 10));
}
export const seqOf = (v: unknown): number => {
  if (!Number.isSafeInteger(v) || (v as number) < 1) throw coded("invalid_input", "seq must be the comment's number, as platform.team.discussion.read.v1 gives it.");
  return v as number;
};
const room = (e: DiscussionEntry | null, id: string, instead?: string): void => {
  if (decisionsFull(e, id, instead)) throw coded("conflict", `This item holds ${DECISIONS_MAX} decisions already. Take one off first, or name the one it takes the place of in was.`);
};
/** The decision a new one takes the place of, by the words the person sees on the card. None when none was named. */
function replaced(e: DiscussionEntry | null, was: unknown): Decision | undefined {
  if (was === undefined) return undefined;
  const line = saidBy(was, "The earlier decision", COMMENT_MAX, true), all = e?.decided ?? [], old = all.find((d) => flat(d.text) === flat(line));
  if (!old) throw coded("not_found", all.length ? `No decision about this item says that. What stands: ${all.map((d) => `“${d.text}”`).join(", ")}.` : "Nothing is decided about this item, so there is nothing to replace.");
  return old;
}

/**
 * Mark a comment as decided, which everyone in the place sees at the top of the item's discussion. Without `seq` the words are a new
 * comment, sent and marked in one go: what was agreed somewhere else. The words are on the card, so a comment that says something
 * else is refused. With `was`, it takes the place of the decision that says so, which stays in view as what it was before.
 */
export async function decide(ctx: WorkerCtx, input: ItemInput & { text?: unknown; seq?: unknown; was?: unknown }): Promise<{ changed: boolean; seq?: number; note?: string }> {
  const text = saidBy(input.text, "The decision", COMMENT_MAX, true), seq = input.seq === undefined ? null : seqOf(input.seq);
  const asked = askedItem(input), at = await placeOf(ctx), seen = await seenBy(ctx, at, discussionEntryId(asked.app, asked.key)), item = itemOf(input, seen), via = agentName(ctx.actor);
  const old = replaced(seen.entry, input.was), instead = old ? { instead: old.id } : {};
  const marked = (m: Message, line: string): DiscussionChange => ({ kind: "decide", decision: { id: m.id, seq: m.seq, text: line || NO_WORDS, by: at.me, at: Date.now(), ...(via ? { via } : {}) }, ...instead });
  if (seq === null) {
    room(seen.entry, "", old?.id);
    const { channel, message } = await send(ctx, at, item, text);
    try {
      await changeEntry(ctx, at, item, channel.id, [{ kind: "said", seq: message.seq, at: message.at, by: at.me }, marked(message, noteLine(message.body, {}))], (e) => room(e, message.id, old?.id));
      return { changed: true, seq: message.seq };
    } catch (e) { return { changed: false, seq: message.seq, note: `The comment was sent, but it is not marked as decided: ${why(mayNot(at, e))}` }; }
  }
  const channel = await channelOf(ctx, at, item);
  if (!channel) throw notOpened(at);
  const page = async (query: string): Promise<Message[]> => {
    const r = await portal<{ messages?: unknown[] }>(ctx, "GET", orgPath(at, `conversations/${enc(channel.id)}/messages?${query}`));
    return (Array.isArray(r?.messages) ? r.messages : []).map(parseMessage).filter((m): m is Message => m?.conversation === channel.id);
  };
  const names = channel.names ?? {}, message = (await page(`since=${seq - 1}&limit=1`)).find((m) => m.seq === seq);
  if (!message) throw coded("not_found", `There is no comment ${seq} in this discussion.`);
  if (!sameWords(text, words(message.body, names))) throw coded("invalid_input", "That is not what the comment says. Read the discussion again, and give text as the comment has it.");
  const was = seen.entry?.decided?.find((d) => d.id === message.id);
  if (was) return { changed: false, seq, note: `It is marked as decided already, by ${was.by.id === at.me.id ? at.me.name : was.by.name}.` };
  room(seen.entry, message.id, old?.id);
  // The list does not have the item when whoever wrote last lost their connection right after: it is told of the newest message too.
  const last = seen.entry ? undefined : (await page("limit=1")).at(-1), by = last && actorOf(last.from, names);
  try {
    await changeEntry(ctx, at, item, channel.id, [...(last && by ? [{ kind: "heal" as const, seq: last.seq, at: last.at, by }] : []), marked(message, noteLine(message.body, names))], (e) => room(e, message.id, old?.id));
  } catch (e) { throw mayNot(at, e); }
  return { changed: true, seq };
}
const actorOf = (a: Message["from"], names: NonNullable<MailItem["names"]>): Actor | null => (a.startsWith("user:") && ID.test(a.slice(5)) ? { id: a.slice(5), name: names[a as Address] ?? "A teammate" } : null);

/** Take a decision off an item. The comment stays. `text` is the line the team sees, so the person says yes to that one. */
export async function undecide(ctx: WorkerCtx, input: ItemInput & { text?: unknown; seq?: unknown }): Promise<{ changed: boolean; note?: string }> {
  const text = saidBy(input.text, "The decision", COMMENT_MAX, true), seq = seqOf(input.seq);
  const asked = askedItem(input), at = await placeOf(ctx), seen = await seenBy(ctx, at, discussionEntryId(asked.app, asked.key)), item = itemOf(input, seen);
  const was = seen.entry?.decided?.find((d) => d.seq === seq);
  if (!seen.entry || !was) return { changed: false, note: "That comment is not marked as decided." };
  if (flat(text) !== flat(was.text)) throw coded("invalid_input", `That decision says “${was.text}”. Ask again with those words.`);
  try { await changeEntry(ctx, at, item, seen.entry.conversation, { kind: "undecide", id: was.id }); } catch (e) { throw mayNot(at, e); }
  return { changed: true };
}

// ---------------------------------------------------------------- finished

/** Why there is nothing to do, in words, or null when there is. Throws for a hand-over between two other people: only they end it. */
function already(e: DiscussionEntry, end: "done" | "resolve", me: Actor): string | null {
  if (end === "resolve") return e.resolved ? `It is resolved already, by ${e.resolved.by.id === me.id ? me.name : e.resolved.by.name}.` : null;
  if (!e.with) return "It is not with anyone.";
  if (e.with.to.id !== me.id && e.with.by.id !== me.id) throw coded("forbidden", `It is with ${e.with.to.name}, from ${e.with.by.name}. Only they can mark that done.`);
  return null;
}

/** Say that an item is finished: what was handed over is done, or its discussion is resolved. Two actions, since the card names an action and not what is in its fields. A note goes in the discussion first. */
export async function finish(ctx: WorkerCtx, end: "done" | "resolve", input: ItemInput & { note?: unknown }): Promise<{ changed: boolean; note?: string }> {
  const note = saidBy(input.note, "The note", COMMENT_MAX, false);
  const asked = askedItem(input), at = await placeOf(ctx), seen = await seenBy(ctx, at, discussionEntryId(asked.app, asked.key)), item = itemOf(input, seen);
  if (!seen.entry) throw coded("not_found", "Nobody has written about this item or handed it over here, so there is nothing to finish.");
  const held = seen.entry.with, not = already(seen.entry, end, at.me);
  if (not) return { changed: false, note: not };
  // What was looked at is what is ended: a hand-over made meanwhile is another one, and stays.
  const still = (e: DiscussionEntry | null): void => {
    if (end === "done" && (e?.with?.at !== held?.at || e?.with?.to.id !== held?.to.id)) throw coded("conflict", "It was handed over again meanwhile. Look at it again first.");
  };
  const said = note ? await send(ctx, at, item, note) : null, via = agentName(ctx.actor);
  const change: DiscussionChange = { kind: end, at: Date.now(), by: at.me, ...(via ? { via } : {}) };
  try {
    await changeEntry(ctx, at, item, said?.channel.id ?? seen.entry.conversation, [...(said ? [{ kind: "said" as const, seq: said.message.seq, at: said.message.at, by: at.me }] : []), change], still);
  } catch (e) {
    const f = mayNot(at, e);
    if (!said) throw f;
    return { changed: false, note: `The note was sent, but the item stands as it did: ${why(f)}` };
  }
  return { changed: true };
}

// ---------------------------------------------------------------- the shelf

const shelfRefusal = (e: unknown): unknown => {
  const f = e as { status?: number } | null;
  if (f?.status === 403) return coded("forbidden", "The person may look at this shelf but not change it.");
  return f?.status === 413 ? coded("conflict", "The team shelf is full. Something has to come off first.") : e;
};

export async function keepOnShelf(ctx: WorkerCtx, input: ItemInput & { note?: unknown }): Promise<{ kept: boolean; note?: string }> {
  const line = saidBy(input.note, "The line", SHELF_NOTE_MAX, false), note = cleanNote(line), asked = askedItem(input), at = await placeOf(ctx), id = discussionEntryId(asked.app, asked.key), via = agentName(ctx.actor);
  for (let i = 0; i < TRIES; i++) {
    const seen = await seenBy(ctx, at, id), item = itemOf(input, seen), there = seen.shelf.find((e) => e.id === id);
    if (there) return { kept: false, note: `It is on the team shelf already, kept by ${there.by.id === at.me.id ? at.me.name : there.by.name}.` };
    if (seen.shelf.length >= SHELF_MAX) throw coded("conflict", `The team shelf holds ${SHELF_MAX} things. Something has to come off first.`);
    const entry: ShelfEntry = { ...item, by: at.me, ...(via ? { via } : {}), at: Date.now(), pos: firstPos(shelfOrder(seen.shelf)), seq: 0, ...(note ? { note } : {}) };
    try {
      const r = await write(ctx, at, "shelf", { op: "set", id, value: shelfValue(entry), ifSeq: 0 });
      if (r.applied?.length) return { kept: true };
      if (r.rejected?.[0]?.code !== "conflict") break;
    } catch (e) { throw shelfRefusal(e); }
  }
  throw busy("the shelf");
}

export async function takeOffShelf(ctx: WorkerCtx, input: ItemInput): Promise<{ removed: boolean }> {
  const asked = askedItem(input), at = await placeOf(ctx), id = discussionEntryId(asked.app, asked.key);
  for (let i = 0; i < TRIES; i++) {
    const seen = await seenBy(ctx, at, id), there = seen.shelf.find((e) => e.id === id);
    itemOf(input, seen);
    if (!there) return { removed: false };
    try {
      const r = await write(ctx, at, "shelf", { op: "del", id, ifSeq: there.seq });
      if (r.applied?.length) return { removed: true };
      if (r.rejected?.[0]?.code !== "conflict") break;
    } catch (e) { throw shelfRefusal(e); }
  }
  throw busy("the shelf");
}
