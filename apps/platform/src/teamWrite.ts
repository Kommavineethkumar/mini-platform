// What an agent does where teammates see it: answer in an item's discussion, keep an item on the team shelf or take it off, and
// hand one over. The same writes as the shell's (ui/shell/src/state/itemThread.ts, teamShelf.ts), with the agent's name on each.
//
// Every one of these asks the person first, in every mode: they are `external`. The approval card shows the item's title, who it
// goes to and the words as the agent gave them, so what is done has to be exactly that: a title that is not the item's is refused.
import type { WorkerCtx } from "@mini/sdk/worker";
import { HANDOVER_SUBJECT, encodeMentions, handoverBody, viaWords, type Person } from "@mini/sdk/conversations";
import { parseConversation, parseMessage, userAddress, type Address, type MailItem, type Message } from "@mini/types";
import type { CoreOp } from "@mini/types/coreRoom";
import { ID, applyChange, entryValue, parseEntry, viaName, type Actor, type DiscussionChange, type DiscussionEntry } from "@mini/types/discussionIndex";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { parseSharedItem } from "@mini/types/sharedItem";
import { SHELF_MAX, SHELF_NOTE_MAX, cleanNote, firstPos, parseShelfEntry, shelfOrder, shelfValue, type ShelfEntry } from "@mini/types/teamShelf";
import { coded } from "./core";
import { askedItem, joinChannel, orgPath, placeOf, portal, readRoom, refusedFor, roomPath, type Asked, type Place } from "./team";

export type ItemInput = { app?: unknown; key?: unknown; title?: unknown; view?: unknown };
interface Item extends Asked { id: string; title: string; view?: string }

const enc = encodeURIComponent;
const newId = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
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
async function seenBy(ctx: WorkerCtx, at: Place, id: string): Promise<Seen> {
  const [talks, shelf] = await Promise.all([readRoom(ctx, at, "items"), readRoom(ctx, at, "shelf")]);
  const raw = talks.entries.find((e) => e.id === id);
  return { entry: raw ? parseEntry(raw) : null, shelf: shelf.entries.map(parseShelfEntry).filter((e): e is ShelfEntry => e !== null) };
}

/** The item as the person was asked about it. One the team knows already goes by the title the team knows. */
function itemOf(input: ItemInput, seen: Seen): Item {
  const asked = askedItem(input), id = discussionEntryId(asked.app, asked.key), title = parseSharedItem({ key: asked.key, title: input.title })?.title;
  if (!title) throw coded("invalid_input", "title must be the item's title: it is what the person and the team see.");
  const kept = seen.shelf.find((e) => e.id === id), known = [seen.entry?.title, kept?.title].filter((t): t is string => !!t);
  if (known.length && !known.includes(title)) throw coded("invalid_input", `This item is called “${known[0]}” here. Ask again with that title.`);
  const view = seen.entry?.view ?? kept?.view ?? (typeof input.view === "string" && ID.test(input.view) ? input.view : undefined);
  return { ...asked, id, title, ...(view ? { view } : {}) };
}

const busy = (what: string) => coded("conflict", `Someone else was changing ${what} at the same time. Try again.`);
interface OpsAnswer { applied?: { i: number; seq: number }[]; rejected?: { i: number; code: string }[] }
const write = (ctx: WorkerCtx, at: Place, room: "items" | "shelf", op: CoreOp): Promise<OpsAnswer> =>
  portal(ctx, "POST", `${roomPath(at, room)}/ops`, { session: `platform-${newId()}`, ops: [op] });

/** Put changes on top of whatever the newest entry says, only as the one that was read (`ifSeq`). `still` stops them when that entry is no longer what they were meant for. */
async function changeEntry(ctx: WorkerCtx, at: Place, item: Item, conversation: string, changes: DiscussionChange | DiscussionChange[], still?: (e: DiscussionEntry | null) => void): Promise<void> {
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

// ---------------------------------------------------------------- people

interface Found { id: string; name: string; email?: string }
/** The one teammate a name or an email address means. Two with one name are told apart by address, never guessed. */
export async function personNamed(ctx: WorkerCtx, at: Place, who: unknown): Promise<Actor> {
  const asked = typeof who === "string" ? who.trim() : "";
  if (!asked || asked.length > 200) throw coded("invalid_input", "Say who: a teammate's name or email address.");
  const r = await portal<{ people?: unknown[] }>(ctx, "GET", orgPath(at, `people?limit=50&q=${enc(asked)}`));
  const people = (Array.isArray(r?.people) ? r.people : []).flatMap((p): Found[] => {
    const v = p as { userId?: unknown; name?: unknown; email?: unknown } | null;
    return typeof v?.userId === "string" && userAddress(v.userId) ? [{ id: v.userId, name: typeof v.name === "string" && v.name ? v.name : String(v.email ?? v.userId), ...(typeof v.email === "string" ? { email: v.email } : {}) }] : [];
  });
  const same = (a: string | undefined) => a?.toLowerCase() === asked.toLowerCase();
  const found = people.filter((p) => same(p.email)).length ? people.filter((p) => same(p.email)) : people.filter((p) => same(p.name));
  if (found.length > 1) throw coded("invalid_input", `${found.length} people here are called ${asked}: ${found.map((p) => p.email ?? p.id).join(", ")}. Ask again with an email address.`);
  if (!found.length) throw coded("not_found", `Nobody here is called ${asked}.${people.length ? ` Did you mean ${people.slice(0, 5).map((p) => p.name).join(", ")}?` : ""}`);
  return { id: found[0].id, name: found[0].name };
}

/** Words an agent gives, for teammates to read. A mention it types by address would not show on the card as a name. */
function saidBy(v: unknown, what: string, max: number, need: boolean): string {
  const t = typeof v === "string" ? v.trim() : "";
  if (!t && need) throw coded("invalid_input", `${what} is empty.`);
  if (t.length > max) throw coded("invalid_input", `${what} is too long: at most ${max} characters.`);
  if (t.includes("@{")) throw coded("invalid_input", `${what} names someone by address. Write @ and their name, and list the name in mention.`);
  return t;
}

// ---------------------------------------------------------------- the discussion

async function send(ctx: WorkerCtx, at: Place, item: Item, body: string, subject?: string): Promise<{ channel: MailItem; message: Message }> {
  try {
    // Joining makes the channel when this is the first word about the item, as writing in Mini does.
    const channel = await joinChannel(ctx, at, item);
    const r = await portal<{ message?: unknown }>(ctx, "POST", orgPath(at, `conversations/${enc(channel.id)}/messages`), { body, clientId: `platform-${newId()}`, ...(subject ? { subject } : {}) });
    const message = parseMessage(r?.message);
    if (!message) throw coded("not_found", "The Portal did not answer properly, so it is not known whether that was sent. Read the discussion before you try again.");
    return { channel, message };
  } catch (e) {
    throw refusedFor(e, "read_only") ? coded("forbidden", `${at.me.name} may look here but not write.`) : e;
  }
}
const why = (e: unknown): string => (e instanceof Error ? e.message : "Try again.");

export async function reply(ctx: WorkerCtx, input: ItemInput & { text?: unknown; mention?: unknown }): Promise<{ sent: true; seq: number; notReached?: string[]; note?: string }> {
  const text = saidBy(input.text, "The comment", COMMENT_MAX, true);
  const names = Array.isArray(input.mention) ? input.mention : [];
  if (names.length > 10) throw coded("invalid_input", "mention takes at most 10 people.");
  const at = await placeOf(ctx), item = itemOf(input, await seenBy(ctx, at, discussionEntryId(askedItem(input).app, askedItem(input).key)));
  const picked: Person[] = [];
  for (const n of names) {
    const p = await personNamed(ctx, at, n), as = String(n).trim();
    // The words on the card are the words that are sent: a mention only turns the @name that is there into a notice to them.
    if (!text.toLowerCase().includes(`@${as.toLowerCase()}`)) throw coded("invalid_input", `The comment does not say @${as}. Write it where you mean them.`);
    picked.push({ address: `user:${p.id}` as Address, name: text.slice(text.toLowerCase().indexOf(`@${as.toLowerCase()}`) + 1).slice(0, as.length) });
  }
  const { channel, message } = await send(ctx, at, item, encodeMentions(text, picked));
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
  const { channel, message } = await send(ctx, at, item, handoverBody(to.id, note), HANDOVER_SUBJECT);
  const told = !(await notReached(ctx, at, channel.id, [{ address: `user:${to.id}` as Address, name: to.name }])).length;
  const words = told ? [] : [`${to.name} cannot open this ${at.kind}, so they were not told.`];
  try { await changeEntry(ctx, at, item, channel.id, { kind: "hand", seq: message.seq, at: message.at, by: at.me, to, ...(via ? { via } : {}) }); } catch (e) {
    words.push(`${told ? `${to.name} was told, but the` : "The"} item does not show as with them: ${why(e)}`);
  }
  return { to: to.name, told, ...(words.length ? { note: words.join(" ") } : {}) };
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
  const change: DiscussionChange = end === "resolve" ? { kind: "resolve", at: Date.now(), by: at.me, ...(via ? { via } : {}) } : { kind: "done" };
  try {
    await changeEntry(ctx, at, item, said?.channel.id ?? seen.entry.conversation, [...(said ? [{ kind: "said" as const, seq: said.message.seq, at: said.message.at, by: at.me }] : []), change], still);
  } catch (e) {
    const f = (e as { status?: number } | null)?.status === 403 ? coded("forbidden", `${at.me.name} may look here but not change it.`) : e;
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
