// The things that change what teammates see: share a chat, update its copy, stop sharing it, and clear up after them. Each says
// in plain words when it could not finish, and leaves nothing half done on the list.
import { clearRoom, type CopyRoom, LEFT, LOOK_ONLY, OFFLINE, type OpenRoom, sendCopy, ShareProblem } from "./copy";
import type { Device, Mine } from "./device";
import { rowsNow } from "./look";
import { chatRows, checkChat, CHATS_ROOM, cleanLine, cleanText, copyRoom, encodeCopy, isOver, MAX_COPY_BYTES, newToken, type Person, piecesFor, type Row, sha256, type SharedChat, type SharedTurn, type StandItem } from "./shared";
import { redactSecrets } from "../memory/safety";
import { ANSWER_CHARS, type Ask, ASK_CHARS, asksOf, checkAsk, CHOICE_CHARS, type End, END_CHARS, MAX_PICKS, MAX_USED, OPEN_EACH, type Reply, staleAsks } from "./asks";
import { answerMark, type Check, checkCheck, CHECKS_EACH, checksIn, checksOf, correction, staleChecks, WRONG_CHARS } from "./checks";
import { checkGuide, GUIDE_CHARS, GUIDE_ID, type Guide, guideOf } from "./guide";
import { checkNext, type Next, staleNext } from "./next";
import { checkDoing, type Doing, type DoingState, staleDoing } from "./now";
import { checkPart, type Part, partId, partsIn, staleParts } from "./parts";
import { checkPrompt, mayRemove, MAX_PROMPTS, PROMPT_CHARS, PROMPT_NAME_CHARS, promptsOf, type TeamPrompt } from "./prompts";
import { checkTop, MAX_TOP, staleTop, type Top, topOf } from "./top";
import { answerId, checkTip, staleTips, type Tip, TIP_CHARS, tipsOf, type Used, WAITING_EACH } from "./tips";
import { checkWant, staleWants, type Want, wantId } from "./wants";
import { checkWatch, staleWatches, type Watch, watchesIn, watchId } from "./watch";

/** The list's room: the parts of it used here. */
export interface ListRoom extends CopyRoom {
  /** One change at its exact revision, refused rather than kept for later when it cannot go out now. */
  writeNow?(op: { op: "set"; id: string; value: unknown; ifSeq: number } | { op: "del"; id: string; ifSeq: number }, current: () => boolean): Promise<number>;
}
export interface Desk { open: OpenRoom; list: ListRoom; device: Device; scopeKey: string; me: Person; signal: AbortSignal; now?: () => number }
/** What the person agreed to on screen. `mine` stays on this device. */
export interface Parcel { title: string; note: string; /** When it stops being shared by itself. */ until?: number; turns: SharedTurn[]; stands?: StandItem[]; mine: Mine }

/** A copy that was started and never listed is cleared away after this long. */
const ABANDONED_MS = 10 * 60 * 1000;
const CHANGED = "Someone changed this a moment ago. Look at it again, then try once more.";
const UNSURE = "The connection dropped, so Mini can't tell if this went through. Check the list once you're connected.";
const GONE = "This chat is no longer shared.";
const HOLDS_KEY = "This looks like it holds a password or key. Take it out, then try again.";
export const TOO_LONG = "This is too long to share. Untick some messages first.";

const codeOf = (e: unknown) => { const { collabCode, code } = (e ?? {}) as { collabCode?: unknown; code?: unknown }; return collabCode ?? code; };
/** Mini said no, so nothing changed. After any other failure the change may have arrived all the same. */
const refused = (e: unknown) => e instanceof ShareProblem || ["collab_conflict", "collab_forbidden", "collab_too_large", "collab_invalid"].includes(String(codeOf(e)));
/** The words for a failure of a shared room. Its own message is written for developers. */
export function shareWords(e: unknown): string {
  if (e instanceof ShareProblem) return e.message;
  const code = codeOf(e);
  if (code === "collab_too_large") return "There is no room for more shared chats here. Stop sharing one first, then try again.";
  if (code === "collab_conflict") return CHANGED;
  if (code === "collab_forbidden") return LOOK_ONLY;
  if (code === "collab_offline" || code === "network_error" || code === "timeout") return OFFLINE;
  return "Something went wrong, so nothing changed. Try again.";
}

/** One change to a room, now or not at all. */
async function change(desk: Desk, op: Parameters<NonNullable<ListRoom["writeNow"]>>[0], room = desk.list): Promise<void> {
  if (!room.writeNow) throw new ShareProblem("This version of Mini can't change what is shared. Update Mini and try again.");
  try { await room.writeNow(op, () => !desk.signal.aborted); }
  catch (e) { throw refused(e) ? e : new ShareProblem(UNSURE); }
}
const must = (desk: Desk, room = desk.list) => {
  if (desk.signal.aborted || room.scope.key !== desk.scopeKey) throw new ShareProblem(LEFT);
  if (room.readOnly) throw new ShareProblem(LOOK_ONLY);
  if (room.status !== "live") throw new ShareProblem(OFFLINE);
};
/** Add one entry, now or not at all. `only`: any teammate could add this one, and the first has it. */
async function add(room: ListRoom, id: string, value: unknown, only?: "new"): Promise<void> {
  let stored = false;
  await room.batch([{ op: "set", id, value, ...(only ? { ifSeq: 0 } : {}) }], { onApplied: () => { stored = true; } });
  if (stored) return;
  // It only waits on this device. The person is told it did not work, so it must not go out by itself later.
  // Where a teammate may have added it meanwhile, only an entry that nobody has is taken back: anything else there is theirs.
  await room.batch([{ op: "del", id, ...(only ? { ifSeq: 0 } : {}) }]).catch(() => {});
  throw new ShareProblem(only ? UNSURE : OFFLINE);
}
const nowOf = (desk: Desk) => (desk.now ?? Date.now)();
const loosen = (desk: Desk, room: string, drop?: true) => desk.device.change("loose", (all) => { all[room] = { at: nowOf(desk), ...(drop ? { drop } : {}) }; });
const settled = (desk: Desk, rooms: string[]) => desk.device.change("loose", (all) => { for (const room of rooms) delete all[room]; });

/** Clear rooms no one can reach any more. One that could not be cleared stays on the note and is tried again later. */
async function clear(desk: Desk, rooms: string[]): Promise<void> {
  for (const room of rooms) {
    try {
      if (!await clearRoom(desk.open, room, desk.scopeKey)) continue;
      await desk.device.forget(room);
      await settled(desk, [room]);
    } catch { /* `sweep` tries again. */ }
  }
}
async function abandon(desk: Desk, copy: string) {
  const room = copyRoom(copy);
  // What waited on this device must not go out later, after the person was told it did not work.
  await desk.device.forget(room).catch(() => {});
  await loosen(desk, room, true).catch(() => {});
  // After a workspace change the list is closed, and this waits for the next visit.
  if (desk.list.status !== "closed") void clear(desk, [room]);
}
/** Send the words to a room of their own. The note comes first, so a copy whose app was closed half way is still cleared later. */
async function send(desk: Desk, bytes: Uint8Array): Promise<string> {
  const copy = newToken();
  await loosen(desk, copyRoom(copy));
  try { await sendCopy(desk.open, copyRoom(copy), desk.scopeKey, bytes, desk.signal); }
  catch (e) { await abandon(desk, copy); throw e; }
  return copy;
}
async function pack(parcel: Parcel) {
  const bytes = encodeCopy(parcel);
  // Its messages went through the same check, with what it found replaced.
  if (redactSecrets(`${parcel.title}\n${parcel.note}`).count) throw new ShareProblem("The name or note looks like it holds a password or key. Take it out, then try again.");
  if (!parcel.turns.length) throw new ShareProblem("Tick at least one message to share.");
  if (bytes.length > MAX_COPY_BYTES) throw new ShareProblem(TOO_LONG);
  return { bytes, facts: { turns: parcel.turns.length, size: bytes.length, pieces: piecesFor(bytes.length), sha256: await sha256(bytes) } };
}
/** What the person chose to show of the chat stays as they chose it when its copy is updated. */
const note = (all: Record<string, Mine>, id: string, mine: Mine) => { all[id] = { ...mine, ...(all[id]?.tells ? { tells: true } : {}) }; };
/** It is shared from here on. What the device could not note is not worth calling it a failure. */
async function noted(desk: Desk, id: string, mine: Mine, copy: string) {
  await desk.device.change("mine", (all) => note(all, id, mine)).catch(() => {});
  await settled(desk, [copyRoom(copy)]).catch(() => {});
  await desk.device.forget(copyRoom(copy)).catch(() => {});
}

/** One chat is shared once: this person may have shared it in another window since the dialog here opened. */
async function notYet(desk: Desk, chat: string): Promise<void> {
  const mine = await desk.device.read("mine").catch(() => ({}) as Record<string, Mine>);
  if (chatRows(desk.list.entries() as Row[], nowOf(desk)).some((r) => r.by.id === desk.me.id && mine[r.id]?.chat === chat)) throw new ShareProblem("You shared this chat already, in another window. Close this and open it again to update what is shared.");
}
export async function shareChat(desk: Desk, parcel: Parcel): Promise<SharedChat> {
  must(desk);
  await notYet(desk, parcel.mine.chat);
  const { bytes, facts } = await pack(parcel), copy = await send(desk, bytes);
  const id = newToken(), at = nowOf(desk);
  const value: SharedChat = { v: 1, id, title: parcel.title, ...(parcel.note ? { note: parcel.note } : {}), by: { id: desk.me.id, name: desk.me.name }, at, updatedAt: at, ...(parcel.until ? { until: parcel.until } : {}), version: 1, ...facts, copy };
  try {
    await notYet(desk, parcel.mine.chat);
    must(desk);
    if (checkChat(id, value) !== null) throw new ShareProblem("This chat can't be shared.");
    await add(desk.list, id, value);
  } catch (e) { await abandon(desk, copy); throw e; }
  await noted(desk, id, parcel.mine, copy);
  return value;
}

/** The new version is there in full before the list points at it, and the old one goes after. Undefined when nothing differed. */
export async function updateChat(desk: Desk, id: string, parcel: Parcel): Promise<SharedChat | undefined> {
  must(desk);
  const row = desk.list.get(id);
  if (!row || checkChat(id, row.value) !== null) throw new ShareProblem(GONE);
  const old = row.value as SharedChat;
  if (old.by.id !== desk.me.id) throw new ShareProblem("Only the person who shared this can update it.");
  const { bytes, facts } = await pack(parcel);
  const same = facts.sha256 === old.sha256;
  if (same && parcel.title === old.title && parcel.note === (old.note ?? "") && parcel.until === old.until) {
    await desk.device.change("mine", (all) => note(all, id, parcel.mine)).catch(() => {});
    return undefined;
  }
  const copy = same ? old.copy : await send(desk, bytes);
  const { note: _note, until: _until, ...rest } = old;
  const value: SharedChat = { ...rest, title: parcel.title, ...(parcel.note ? { note: parcel.note } : {}), ...(parcel.until ? { until: parcel.until } : {}), ...facts, copy, version: old.version + 1, updatedAt: Math.max(old.updatedAt, nowOf(desk)) };
  try {
    must(desk);
    if (checkChat(id, value) !== null) throw new ShareProblem("This chat can't be shared.");
    const latest = desk.list.get(id);
    if (!latest) throw new ShareProblem(GONE);
    if (latest.seq !== row.seq) throw new ShareProblem(CHANGED);
    // Whichever of the two copies the list does not point at in the end is cleared away.
    if (!same) await loosen(desk, copyRoom(old.copy), true).catch(() => {});
    await change(desk, { op: "set", id, value, ifSeq: row.seq ?? 0 });
  } catch (e) {
    if (!same && !(e instanceof ShareProblem && e.message === UNSURE)) await abandon(desk, copy);
    throw e;
  }
  await noted(desk, id, parcel.mine, copy);
  if (!same) void clear(desk, [copyRoom(old.copy)]);
  return value;
}

/** Off the list first, so no one opens a copy that is half gone. Then its words. */
export async function stopSharing(desk: Desk, chat: SharedChat): Promise<void> {
  must(desk);
  const row = desk.list.get(chat.id);
  const room = copyRoom(row && checkChat(chat.id, row.value) === null ? (row.value as SharedChat).copy : chat.copy);
  await loosen(desk, room, true).catch(() => {});
  if (row) await change(desk, { op: "del", id: chat.id, ifSeq: row.seq ?? 0 });
  await desk.device.change("mine", (all) => { delete all[chat.id]; }).catch(() => {});
  void clear(desk, [room]);
}

/** Take down the person's own chats whose time is over. No one sees them by then. One that can't go now goes the next time. `gone` hears of each that went. */
export async function endShares(desk: Desk, gone?: (id: string) => void): Promise<void> {
  if (desk.signal.aborted || desk.list.status !== "live" || desk.list.readOnly) return;
  for (const row of desk.list.entries()) {
    const chat = row.value as SharedChat;
    if (row.by === desk.me.id && checkChat(row.id, chat) === null && chat.by.id === desk.me.id && isOver(chat, nowOf(desk))) await stopSharing(desk, chat).then(() => gone?.(chat.id)).catch(() => {});
  }
}

/**
 * The list as the team has it now, asked for again before anything is cleared because of it. The one on screen, opened while the link
 * was down, says that it is live before it was read again, and looks empty until then.
 */
const listRead = (desk: Desk) => rowsNow(desk.open, CHATS_ROOM, checkChat, desk.scopeKey, desk.signal);
/** Clear what `stale` finds in a room, by the list on screen and by the list as it is. What can't be cleared now is tried on the next visit. */
async function tidy(desk: Desk, room: ListRoom, stale: (rows: readonly Row[], chats: readonly SharedChat[]) => string[]): Promise<void> {
  const off = () => desk.signal.aborted || room.readOnly || room.status !== "live" || desk.list.status !== "live";
  const by = (list: readonly Row[]) => stale(room.entries() as Row[], chatRows(list, nowOf(desk)));
  if (off() || !by(desk.list.entries() as Row[]).length) return;
  const read = await listRead(desk);
  if (!read || off()) return;
  // One that was shared since that was read is on screen.
  const here = new Set(by(desk.list.entries() as Row[]));
  await hush(room, by(read).filter((id) => here.has(id))).catch(() => {});
}

/** Clear what earlier visits left: copies nothing on the list points at, and notes on chats that are no longer shared. */
export async function sweep(desk: Desk): Promise<void> {
  if (desk.signal.aborted || desk.list.status !== "live") return;
  if (!Object.keys(await desk.device.read("mine")).length && !Object.keys(await desk.device.read("loose")).length) return;
  const read = await listRead(desk);
  if (!read || desk.signal.aborted) return;
  const rows = [...read, ...desk.list.entries()], ids = new Set(rows.map((r) => r.id));
  await desk.device.change("mine", (all) => { for (const id of Object.keys(all)) if (!ids.has(id)) delete all[id]; });
  if (desk.list.readOnly) return;
  const listed = new Set(rows.flatMap((row) => { const copy = (row.value as { copy?: unknown } | null)?.copy; return typeof copy === "string" ? [copyRoom(copy)] : []; }));
  const all = await desk.device.read("loose"), now = nowOf(desk);
  const kept = Object.keys(all).filter((room) => listed.has(room));
  if (kept.length) await settled(desk, kept);
  await clear(desk, Object.entries(all).filter(([room, note]) => !listed.has(room) && (note.drop || now - note.at > ABANDONED_MS)).map(([room]) => room).slice(0, 20));
}

// ------------------------------------------------------------------ messages teammates suggest

const TAKEN_BACK = "This suggestion is no longer there.";
const listed = (desk: Desk, id: string): SharedChat => {
  const row = desk.list.get(id);
  if (!row || checkChat(id, row.value) !== null || isOver(row.value as SharedChat, nowOf(desk))) throw new ShareProblem(GONE);
  return row.value as SharedChat;
};
const waitingTip = (room: ListRoom, id: string) => {
  const row = room.get(id);
  if (!row || checkTip(id, row.value) !== null) throw new ShareProblem(TAKEN_BACK);
  return row;
};

/** Suggest a message for a teammate's shared chat. Its owner decides; nothing here reaches their agent. */
export async function suggest(desk: Desk, room: ListRoom, chatId: string, words: string): Promise<Tip> {
  must(desk);
  must(desk, room);
  const text = cleanText(words);
  if (!text) throw new ShareProblem("Write a message first.");
  if (text.length > TIP_CHARS) throw new ShareProblem("This is too long. Shorten it and try again.");
  if (redactSecrets(text).count) throw new ShareProblem(HOLDS_KEY);
  if (listed(desk, chatId).by.id === desk.me.id) throw new ShareProblem("This is your own chat, so you can write in it yourself.");
  const now = tipsOf(room.entries() as Row[], chatRows(desk.list.entries() as Row[], nowOf(desk))).get(chatId);
  if ((now?.waiting ?? []).filter((t) => t.by.id === desk.me.id).length >= WAITING_EACH) throw new ShareProblem(`You have ${WAITING_EACH} suggestions waiting here. Take one back to add another.`);
  const id = `t${newToken()}`, value: Tip = { v: 1, id, chat: chatId, by: { id: desk.me.id, name: desk.me.name }, at: nowOf(desk), text };
  try { await add(room, id, value); }
  catch (e) { throw codeOf(e) === "collab_too_large" ? new ShareProblem("There is no room for more suggestions here right now.") : e; }
  return value;
}

/** The owner used it: whoever suggested it can see that. */
export async function markUsed(desk: Desk, room: ListRoom, tip: Tip): Promise<void> {
  must(desk);
  must(desk, room);
  if (listed(desk, tip.chat).by.id !== desk.me.id) throw new ShareProblem("Only the person who shared this chat can use a suggestion.");
  waitingTip(room, tip.id);
  const id = answerId(tip.id), value: Used = { v: 1, id, by: { id: desk.me.id, name: desk.me.name }, at: nowOf(desk), used: true };
  await add(room, id, value);
}

/** Its writer takes it back, or the chat's owner leaves it. */
export async function dropTip(desk: Desk, room: ListRoom, tip: Tip): Promise<void> {
  must(desk, room);
  if (tip.by.id !== desk.me.id && listed(desk, tip.chat).by.id !== desk.me.id) throw new ShareProblem("Only the person who suggested this, or the chat's owner, can remove it.");
  await change(desk, { op: "del", id: tip.id, ifSeq: waitingTip(room, tip.id).seq ?? 0 }, room);
}

/** Take away what was suggested for a chat that is no longer shared. Its words have no one to read them now. */
export async function clearTips(room: ListRoom, chatId: string): Promise<void> {
  const ids = room.entries().filter((r) => (r.value as { chat?: unknown } | null)?.chat === chatId).flatMap((r) => [r.id, ...(room.get(answerId(r.id)) ? [answerId(r.id)] : [])]);
  for (let i = 0; i < ids.length; i += 50) await room.batch(ids.slice(i, i + 50).map((id) => ({ op: "del" as const, id }))).catch(() => {});
}

/** Clear suggestions for a chat that is no longer shared, and old used ones. What can't be cleared now is tried on the next visit. */
export async function sweepTips(desk: Desk, room: ListRoom): Promise<void> {
  await tidy(desk, room, (rows, chats) => staleTips(rows, chats, desk.me.id, nowOf(desk)));
}

// ------------------------------------------------------------------ whether a shared chat is being worked on

/** Say how the person's own shared chats are doing. Said now or not at all: later it would no longer be true. */
export async function say(room: ListRoom, me: Person, chatId: string, is: DoingState, at = Date.now()): Promise<void> {
  if (room.readOnly || room.status !== "live") throw new ShareProblem(OFFLINE);
  const value: Doing = { v: 1, id: chatId, by: { id: me.id, name: me.name }, at, is };
  if (checkDoing(chatId, value) !== null) throw new ShareProblem("This can't be shown.");
  await add(room, chatId, value);
}

/** Show teammates when the person's agent is working on this chat, or stop showing it and take away what was said. */
export async function tell(desk: Desk, room: ListRoom, chatId: string, on: boolean): Promise<void> {
  must(desk);
  must(desk, room);
  if (listed(desk, chatId).by.id !== desk.me.id) throw new ShareProblem("Only the person who shared this chat can change this.");
  let known = false;
  await desk.device.change("mine", (all) => {
    const mine = all[chatId];
    if (!mine) return;
    known = true;
    if (on) mine.tells = true; else delete mine.tells;
  });
  if (!known) throw new ShareProblem("This chat was shared from another device. Change this there.");
  if (!on) await hush(room, [chatId]);
}
/** Take away what was said of these chats, as it stands here: without a connection this waits, and what a teammate says meanwhile is theirs. */
export async function hush(room: ListRoom, ids: readonly string[]): Promise<void> {
  const there = ids.flatMap((id) => room.get(id) ?? []).slice(0, 50);
  if (there.length) await room.batch(there.map(({ id, seq, pending }) => ({ op: "del" as const, id, ...(seq && !pending ? { ifSeq: seq } : {}) })));
}
/** Clear what this person's devices said of chats that are no longer shared. */
export async function sweepDoing(desk: Desk, room: ListRoom): Promise<void> {
  await tidy(desk, room, (rows, chats) => staleDoing(rows, chats, desk.me.id, nowOf(desk)));
}

// ------------------------------------------------------------------ which shared chat another one goes on from

/** Say that the person's own shared chat goes on from `after`, or, with none, take that back. */
export async function follow(desk: Desk, room: ListRoom, chatId: string, after: string | undefined): Promise<void> {
  must(desk);
  must(desk, room);
  if (listed(desk, chatId).by.id !== desk.me.id) throw new ShareProblem("Only the person who shared this chat can change this.");
  const said = room.get(chatId)?.value as Next | undefined;
  if (after === undefined) return unfollow(room, [chatId]);
  if (said?.after === after && checkNext(chatId, said) === null) return;
  listed(desk, after);
  const value: Next = { v: 1, id: chatId, after, by: { id: desk.me.id, name: desk.me.name }, at: nowOf(desk) };
  await add(room, chatId, value);
}
/** Take away what these chats said they go on from. */
export async function unfollow(room: ListRoom, ids: readonly string[]): Promise<void> {
  const there = ids.filter((id) => room.get(id)).slice(0, 50);
  if (there.length) await room.batch(there.map((id) => ({ op: "del" as const, id })));
}
/** Clear what this person's devices said of chats that are no longer there. */
export async function sweepNext(desk: Desk, room: ListRoom): Promise<void> {
  await tidy(desk, room, (rows, chats) => staleNext(rows, chats, desk.me.id));
}

// ------------------------------------------------------------------ who does which part

const FIRST = "Someone took this a moment ago.";
const partAt = (room: ListRoom, id: string) => { const row = room.get(id); return row && checkPart(id, row.value) === null ? row : undefined; };

/** Take one line of a teammate's checklist on. The first to say so has it. */
export async function takePart(desk: Desk, room: ListRoom, chatId: string, text: string): Promise<void> {
  must(desk);
  must(desk, room);
  if (listed(desk, chatId).by.id === desk.me.id) throw new ShareProblem("This is your own chat, so its parts are yours already.");
  const id = partId(chatId, text);
  if (partAt(room, id)) throw new ShareProblem(FIRST);
  const value: Part = { v: 1, id, by: { id: desk.me.id, name: desk.me.name }, at: nowOf(desk), is: "on" };
  try { await add(room, id, value, "new"); }
  catch (e) { throw codeOf(e) === "collab_conflict" ? new ShareProblem(FIRST) : codeOf(e) === "collab_too_large" ? new ShareProblem("There is no room for more here right now.") : e; }
}

/** Whoever has it gives it back, or the chat's owner clears it, so that someone else can take it. One said to be done is theirs to do again. */
export async function givePart(desk: Desk, room: ListRoom, part: Part): Promise<void> {
  must(desk);
  must(desk, room);
  if (part.by.id !== desk.me.id && listed(desk, part.id.slice(0, part.id.indexOf("-"))).by.id !== desk.me.id) throw new ShareProblem("Only the person who took this, or the chat's owner, can change this.");
  const row = partAt(room, part.id);
  // Somebody else took it since this was on the screen: it is theirs.
  if (!row || row.by !== part.by.id) return;
  const again = part.is === "done" && part.by.id === desk.me.id;
  await change(desk, again ? { op: "set", id: part.id, value: { ...part, at: nowOf(desk), is: "on" }, ifSeq: row.seq ?? 0 } : { op: "del", id: part.id, ifSeq: row.seq ?? 0 }, room);
}

/** Say that a part is done, and what came of it, to the chat's owner: a suggestion they can put in their own message box. */
export async function finishPart(desk: Desk, room: ListRoom, tips: ListRoom, part: Part, text: string, note: string): Promise<void> {
  must(desk);
  must(desk, room);
  const row = partAt(room, part.id);
  if (!row || row.by !== desk.me.id) throw new ShareProblem("You no longer have this part.");
  if ((row.value as Part).is === "done") throw new ShareProblem("You said already that this is done.");
  const tip = await suggest(desk, tips, part.id.slice(0, part.id.indexOf("-")), `“${text}” is done.${note.trim() ? `\n\n${note.trim()}` : ""}`);
  const value: Part = { v: 1, id: part.id, by: { id: desk.me.id, name: desk.me.name }, at: nowOf(desk), is: "done" };
  try { await change(desk, { op: "set", id: part.id, value, ifSeq: row.seq ?? 0 }, room); }
  catch (e) { await dropTip(desk, tips, tip).catch(() => {}); throw e; }
}
export async function clearParts(room: ListRoom, chatId: string): Promise<void> {
  const ids = partsIn(room.entries(), chatId);
  for (let i = 0; i < ids.length; i += 50) await room.batch(ids.slice(i, i + 50).map((id) => ({ op: "del" as const, id }))).catch(() => {});
}
export async function sweepParts(desk: Desk, room: ListRoom): Promise<void> {
  await tidy(desk, room, (rows, chats) => staleParts(rows, chats, desk.me.id));
}

// ------------------------------------------------------------------ asking someone to take a part on

/** Ask a teammate to take a line of the person's own shared chat on. Whoever was asked before, or can't, makes way. */
export async function askMate(desk: Desk, room: ListRoom, chatId: string, text: string, to: Person): Promise<void> {
  must(desk);
  must(desk, room);
  if (listed(desk, chatId).by.id !== desk.me.id) throw new ShareProblem("Only the person who shared this chat can ask someone.");
  if (to.id === desk.me.id) throw new ShareProblem("Pick a teammate to ask.");
  const id = wantId(chatId, text), row = room.get(id), value: Want = { v: 1, id, by: { id: desk.me.id, name: desk.me.name }, at: nowOf(desk), is: "asked", to };
  await (row ? change(desk, { op: "set", id, value, ifSeq: row.seq ?? 0 }, room) : add(room, id, value, "new"));
}
/** The one who is asked says that they can't, in their own name. */
export async function cantDo(desk: Desk, room: ListRoom, want: Want): Promise<void> {
  must(desk);
  must(desk, room);
  const row = room.get(want.id), now = row && checkWant(want.id, row.value) === null ? row.value as Want : undefined;
  if (!row || now?.is !== "asked" || now.to.id !== desk.me.id || row.by !== want.by.id) throw new ShareProblem("You are no longer asked to do this.");
  await change(desk, { op: "set", id: want.id, value: { v: 1, id: want.id, by: { id: desk.me.id, name: desk.me.name }, at: nowOf(desk), is: "no" } satisfies Want, ifSeq: row.seq ?? 0 }, room);
}
/** The chat's owner asks nobody any more, or has seen who can't. */
export async function dropWant(desk: Desk, room: ListRoom, want: Want): Promise<void> {
  must(desk);
  must(desk, room);
  if (listed(desk, want.id.slice(0, want.id.indexOf("-"))).by.id !== desk.me.id) throw new ShareProblem("Only the person who shared this chat can change this.");
  const row = room.get(want.id);
  // Something else was said since this was on the screen: that is still to be seen.
  if (row && row.by === want.by.id) await change(desk, { op: "del", id: want.id, ifSeq: row.seq ?? 0 }, room);
}
export async function sweepWants(desk: Desk, room: ListRoom): Promise<void> {
  await tidy(desk, room, (rows, chats) => staleWants(rows, chats, desk.me.id));
}

// ------------------------------------------------------------------ what teammates say about an answer

/** A suggestion of this person's own that no longer holds. It goes when it can, so what it came from doesn't wait for it. */
const letGo = (tips: ListRoom, tip: Tip) => tips.batch([{ op: "del", id: tip.id }]).catch(() => {});
/**
 * Say that an answer in a shared chat is right, or what is wrong with it. A correction also reaches the chat's owner as a suggestion for
 * their message box, while there is room for one more from this person: that suggestion, if it made one. A person's newer word takes the
 * place of their earlier one.
 */
export async function checkAnswer(desk: Desk, room: ListRoom, tips: ListRoom, chatId: string, answer: string, wrong?: string): Promise<Tip | undefined> {
  must(desk);
  must(desk, room);
  const chat = listed(desk, chatId), text = wrong === undefined ? undefined : cleanText(wrong), on = answerMark(answer), me = desk.me.id;
  if (text === "") throw new ShareProblem("Write what isn't right first.");
  if (text && text.length > WRONG_CHARS) throw new ShareProblem("This is too long. Shorten it and try again.");
  if (text && redactSecrets(text).count) throw new ShareProblem(HOLDS_KEY);
  const now = chatRows(desk.list.entries() as Row[], nowOf(desk)), mine = [...(checksOf(room.entries() as Row[], now).get(chatId)?.values() ?? [])].flat().filter((c) => c.by.id === me);
  const before = mine.find((c) => c.on === on);
  if (!before && mine.length >= CHECKS_EACH) throw new ShareProblem(`You have checked ${CHECKS_EACH} answers here. Take one back to check another.`);
  const waiting = (tipsOf(tips.entries() as Row[], now).get(chatId)?.waiting ?? []).filter((t) => t.by.id === me).length;
  const tip = text && chat.by.id !== me && waiting < WAITING_EACH ? await suggest(desk, tips, chatId, correction(answer, text)) : undefined;
  const id = `c${newToken()}`, by = { id: me, name: desk.me.name }, at = nowOf(desk);
  const value: Check = text ? { v: 1, id, chat: chatId, on, by, at, is: "wrong", text, ...(tip ? { tip: tip.id } : {}) } : { v: 1, id, chat: chatId, on, by, at, is: "right" };
  try { await add(room, id, value); }
  catch (e) {
    if (tip) await letGo(tips, tip);
    throw codeOf(e) === "collab_too_large" ? new ShareProblem("There is no room for more here right now.") : e;
  }
  // An earlier correction that still waits would say the old words beside the new ones. The new word counts whether or not it goes.
  if (before) await uncheckAnswer(desk, room, tips, before).catch(() => {});
  return tip;
}
/** Take back what this person said about an answer, and the suggestion that came of it unless the owner used it already. */
export async function uncheckAnswer(desk: Desk, room: ListRoom, tips: ListRoom, check: Check): Promise<void> {
  must(desk);
  must(desk, room);
  if (check.by.id !== desk.me.id) throw new ShareProblem("Only the person who said this can take it back.");
  const row = room.get(check.id);
  if (row) await change(desk, { op: "del", id: check.id, ifSeq: row.seq ?? 0 }, room);
  const tip = check.tip === undefined ? undefined : tipsOf(tips.entries() as Row[], chatRows(desk.list.entries() as Row[], nowOf(desk))).get(check.chat)?.waiting.find((t) => t.id === check.tip && t.by.id === desk.me.id);
  if (tip) await letGo(tips, tip);
}
export async function clearChecks(room: ListRoom, chatId: string): Promise<void> {
  const ids = checksIn(room.entries(), chatId);
  for (let i = 0; i < ids.length; i += 50) await room.batch(ids.slice(i, i + 50).map((id) => ({ op: "del" as const, id }))).catch(() => {});
}
export async function sweepChecks(desk: Desk, room: ListRoom): Promise<void> {
  await tidy(desk, room, (rows, chats) => staleChecks(rows, chats, desk.me.id));
}

// ------------------------------------------------------------------ what a team keeps at the top

/** Put a shared chat at the top of everyone's list. Whoever can write may, and one that is there already stays as it is. */
export async function keepTop(desk: Desk, room: ListRoom, chatId: string): Promise<void> {
  must(desk);
  must(desk, room);
  listed(desk, chatId);
  const top = topOf(room.entries() as Row[], chatRows(desk.list.entries() as Row[], nowOf(desk)));
  if (top.has(chatId)) return;
  if (top.size >= MAX_TOP) throw new ShareProblem(`${MAX_TOP} chats are at the top already. Take one of them off first.`);
  const value: Top = { v: 1, id: chatId, by: { id: desk.me.id, name: desk.me.name }, at: nowOf(desk) };
  const held = room.get(chatId);
  // One that nobody could have written with Mini gives way.
  if (held) return change(desk, { op: "set", id: chatId, value, ifSeq: held.seq ?? 0 }, room);
  try { await add(room, chatId, value, "new"); }
  catch (e) { if (codeOf(e) !== "collab_conflict" || checkTop(chatId, room.get(chatId)?.value) !== null) throw e; } // A teammate just did the same.
}
/** Take it off the top again, whoever put it there. The chat stays shared. */
export async function dropTop(desk: Desk, room: ListRoom, chatId: string): Promise<void> {
  must(desk);
  must(desk, room);
  const row = room.get(chatId);
  if (row) await change(desk, { op: "del", id: chatId, ifSeq: row.seq ?? 0 }, room);
}
/** Clear what this person kept at the top that is no longer shared. */
export async function sweepTop(desk: Desk, room: ListRoom): Promise<void> {
  await tidy(desk, room, (rows, chats) => staleTop(rows, chats, desk.me.id));
}

// ------------------------------------------------------------------ who hears of an update

/** Follow a teammate's chat, or stop that. Doing the same twice changes nothing. */
export async function watchChat(desk: Desk, room: ListRoom, chatId: string, on: boolean): Promise<void> {
  must(desk);
  must(desk, room);
  const id = watchId(chatId, desk.me.id), row = room.get(id), there = !!row && checkWatch(id, row.value) === null && row.by === desk.me.id;
  if (!on) { if (there) await change(desk, { op: "del", id, ifSeq: row.seq ?? 0 }, room); return; }
  if (listed(desk, chatId).by.id === desk.me.id) throw new ShareProblem("This is your own chat, so you know when it is updated.");
  if (there) return;
  const value: Watch = { v: 1, id, by: { id: desk.me.id, name: desk.me.name }, at: nowOf(desk) };
  // One that someone else wrote in this person's place gives way.
  if (row) return change(desk, { op: "set", id, value, ifSeq: row.seq ?? 0 }, room);
  await add(room, id, value, "new");
}
export const clearWatches = (room: ListRoom, chatId: string): Promise<void> => hush(room, watchesIn(room.entries(), chatId)).catch(() => {});
export async function sweepWatches(desk: Desk, room: ListRoom): Promise<void> {
  await tidy(desk, room, (rows, chats) => staleWatches(rows, chats, desk.me.id));
}

// ------------------------------------------------------------------ prompts a team shares

const promptWords = (name: string, text: string) => {
  const words = { name: cleanLine(name, PROMPT_NAME_CHARS), text: cleanText(text) };
  if (!words.text) throw new ShareProblem("Write the prompt first.");
  if (!words.name) throw new ShareProblem("Give the prompt a name first.");
  if (words.text.length > PROMPT_CHARS) throw new ShareProblem("This is too long to share. Shorten it and try again.");
  if (redactSecrets(words.text).count || redactSecrets(words.name).count) throw new ShareProblem("This looks like it holds a password or key. Take it out, then share it.");
  return words;
};
const ready = (room: ListRoom) => {
  if (room.readOnly) throw new ShareProblem(LOOK_ONLY);
  if (room.status !== "live") throw new ShareProblem(OFFLINE);
};
const promptAt = (room: ListRoom, id: string) => {
  const row = room.get(id);
  if (!row || checkPrompt(id, row.value) !== null) throw new ShareProblem("This prompt is no longer there.");
  return row;
};
/** One change to a room that needs nothing else of the desk. */
const changeNow = (room: ListRoom, signal: AbortSignal, op: Parameters<NonNullable<ListRoom["writeNow"]>>[0]) => change({ signal } as Desk, op, room);
const PROMPTS_FULL = "There is no room for more prompts here. Remove one first, then try again.";
const fits = (e: unknown) => codeOf(e) === "collab_too_large" ? new ShareProblem(PROMPTS_FULL) : e;

/** Share a prompt with the team, or change one of the person's own. */
export async function keepPrompt(room: ListRoom, me: Person, words: { name: string; text: string }, signal: AbortSignal, id?: string, at = Date.now()): Promise<TeamPrompt> {
  ready(room);
  const { name, text } = promptWords(words.name, words.text), by = { id: me.id, name: me.name };
  const same = promptsOf(room.entries() as Row[]).find((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase());
  if (same) throw new ShareProblem(`There is already a prompt called “${same.name}” here. Choose another name.`);
  if (id === undefined) {
    if (room.entries().length >= MAX_PROMPTS) throw new ShareProblem(PROMPTS_FULL);
    const value: TeamPrompt = { v: 1, id: newToken(), by, at, name, text };
    await add(room, value.id, value).catch((e) => { throw fits(e); });
    return value;
  }
  const row = promptAt(room, id);
  if ((row.value as TeamPrompt).by.id !== me.id) throw new ShareProblem("Only the person who shared this can change it.");
  const value: TeamPrompt = { v: 1, id, by, at, name, text };
  await changeNow(room, signal, { op: "set", id, value, ifSeq: row.seq ?? 0 }).catch((e) => { throw fits(e); });
  return value;
}

export async function removePrompt(room: ListRoom, me: Person, role: string | undefined, id: string, signal: AbortSignal): Promise<void> {
  ready(room);
  const row = promptAt(room, id);
  if (!mayRemove(row.value as TeamPrompt, me.id, role)) throw new ShareProblem("Only the person who shared this can remove it.");
  await changeNow(room, signal, { op: "del", id, ifSeq: row.seq ?? 0 });
}

// ------------------------------------------------------------------ guidelines a team writes

/** Write the team's guidelines, or change them. `over` is the revision the person had in front of them: 0 when there were none. */
export async function keepGuide(room: ListRoom, me: Person, words: string, over: number, signal: AbortSignal, at = Date.now()): Promise<Guide> {
  ready(room);
  const text = cleanText(words);
  if (!text) throw new ShareProblem("Write the guidelines first.");
  if (text.length > GUIDE_CHARS) throw new ShareProblem("This is too long to share. Shorten it and try again.");
  if (redactSecrets(text).count) throw new ShareProblem(HOLDS_KEY);
  const value: Guide = { v: 1, by: { id: me.id, name: me.name }, at, text };
  if (checkGuide(GUIDE_ID, value) !== null) throw new ShareProblem("These guidelines can't be shared.");
  // One that can't be read here still stands in the room, so it is replaced and never added beside.
  const row = room.get(GUIDE_ID);
  if ((guideOf(room.entries() as Row[])?.seq ?? 0) !== over) throw new ShareProblem(CHANGED);
  if (row) await changeNow(room, signal, { op: "set", id: GUIDE_ID, value, ifSeq: row.seq ?? 0 });
  else await add(room, GUIDE_ID, value, "new");
  return value;
}

/** Take the team's guidelines away for everyone. Whoever turned them on keeps following their own copy until they turn it off. */
export async function removeGuide(room: ListRoom, over: number, signal: AbortSignal): Promise<void> {
  ready(room);
  const now = guideOf(room.entries() as Row[]);
  if (!now) return;
  if (now.seq !== over) throw new ShareProblem(CHANGED);
  await changeNow(room, signal, { op: "del", id: GUIDE_ID, ifSeq: over });
}

// ------------------------------------------------------------------ questions to the team

const ASK_GONE = "This question is no longer there.";
const askAt = (room: ListRoom, id: string) => {
  const row = room.get(id);
  if (!row || !id.startsWith("q") || checkAsk(id, row.value) !== null) throw new ShareProblem(ASK_GONE);
  return { row, ask: row.value as Ask };
};
const roomy = (e: unknown) => codeOf(e) === "collab_too_large" ? new ShareProblem("There is no room for more here right now. Close a question first, then try again.") : e;

/** Put a question to the team. Its choices go as they are; the words are what the person left in the box. */
export async function askTeam(room: ListRoom, me: Person, q: { text: string; choices?: readonly string[]; many?: boolean }, at = Date.now()): Promise<Ask> {
  ready(room);
  const text = cleanText(q.text), choices = (q.choices ?? []).slice(0, MAX_PICKS).map((c) => cleanLine(c, CHOICE_CHARS));
  if (!text) throw new ShareProblem("Write the question first.");
  if (text.length > ASK_CHARS) throw new ShareProblem("This is too long. Shorten it and try again.");
  if (redactSecrets([text, ...choices].join("\n")).count) throw new ShareProblem(HOLDS_KEY);
  if (asksOf(room.entries() as Row[], at).filter((a) => a.by.id === me.id && a.closed === undefined).length >= OPEN_EACH) throw new ShareProblem(`You have ${OPEN_EACH} questions waiting. Close one to ask another.`);
  const value: Ask = { v: 1, id: `q${newToken()}`, by: { id: me.id, name: me.name }, at, text, ...(choices.length ? { choices, ...(q.many ? { many: true as const } : {}) } : {}) };
  if (checkAsk(value.id, value) !== null) throw new ShareProblem("This question can't be shared.");
  await add(room, value.id, value).catch((e) => { throw roomy(e); });
  return value;
}

/** Answer a teammate's question, or change the answer given before: then false. The asker decides what to tell their agent. */
export async function answerAsk(room: ListRoom, me: Person, askId: string, a: { picks?: readonly number[]; text?: string }, signal: AbortSignal, at = Date.now()): Promise<boolean> {
  ready(room);
  const { ask } = askAt(room, askId), text = cleanText(a.text ?? ""), picks = [...(a.picks ?? [])];
  if (ask.by.id === me.id) throw new ShareProblem("This is your own question.");
  if (ask.closed !== undefined) throw new ShareProblem(`${ask.by.name} has closed this question.`);
  if (!text && !picks.length) throw new ShareProblem(ask.choices ? "Pick a choice or write an answer." : "Write an answer first.");
  if (text.length > ANSWER_CHARS) throw new ShareProblem("This is too long. Shorten it and try again.");
  if (redactSecrets(text).count) throw new ShareProblem(HOLDS_KEY);
  const before = asksOf(room.entries() as Row[], at).find((x) => x.id === askId)?.replies.find((r) => r.by.id === me.id), row = before && room.get(before.id);
  const id = before?.id ?? `r${newToken()}`, value: Reply = { v: 1, id, ask: askId, by: { id: me.id, name: me.name }, at, ...(picks.length ? { picks } : {}), ...(text ? { text } : {}) };
  if (checkAsk(id, value) !== null) throw new ShareProblem("This answer can't be sent.");
  await (row ? changeNow(room, signal, { op: "set", id, value, ifSeq: row.seq ?? 0 }) : add(room, id, value)).catch((e) => { throw roomy(e); });
  return !before;
}

/** The asker has what they needed. It stays for a day, closed, for those who answered. */
export async function closeAsk(room: ListRoom, me: Person, id: string, signal: AbortSignal, at = Date.now()): Promise<void> {
  ready(room);
  const { row, ask } = askAt(room, id);
  if (ask.by.id !== me.id) throw new ShareProblem("Only the person who asked can close this.");
  if (ask.closed === undefined) await changeNow(room, signal, { op: "set", id, value: { ...ask, closed: Math.max(at, ask.at) }, ifSeq: row.seq ?? 0 });
}

/** The asker tells those who answered how it ended, or changes what they said: then false. Only their own press does this. */
export async function endAsk(room: ListRoom, me: Person, askId: string, e: { used?: readonly string[]; text?: string }, signal: AbortSignal, at = Date.now()): Promise<boolean> {
  ready(room);
  const { ask } = askAt(room, askId), text = cleanText(e.text ?? ""), now = asksOf(room.entries() as Row[], at).find((x) => x.id === askId);
  if (ask.by.id !== me.id) throw new ShareProblem("Only the person who asked can say how this ended.");
  if (!now) throw new ShareProblem(ASK_GONE);
  if (ask.closed === undefined) throw new ShareProblem("Close this question first.");
  if (!e.used && !text) throw new ShareProblem("Pick what you went with, or write it.");
  if (text.length > END_CHARS) throw new ShareProblem("This is too long. Shorten it and try again.");
  if (redactSecrets(text).count) throw new ShareProblem(HOLDS_KEY);
  const used = e.used && now.replies.map((r) => r.id).filter((id) => e.used?.includes(id)).slice(0, MAX_USED);
  // An answer taken back since is no "none of them".
  if (used && !used.length && e.used?.length) throw new ShareProblem("That answer is no longer there.");
  const before = now.end, row = before && room.get(before.id);
  const id = before?.id ?? `e${newToken()}`, value: End = { v: 1, id, ask: askId, by: { id: me.id, name: me.name }, at, ...(used ? { used } : {}), ...(text ? { text } : {}) };
  if (checkAsk(id, value) !== null) throw new ShareProblem("This can't be sent.");
  await (row ? changeNow(room, signal, { op: "set", id, value, ifSeq: row.seq ?? 0 }) : add(room, id, value)).catch((x) => { throw roomy(x); });
  return !before;
}

/** Take a question off the list with everything said to it. */
export async function removeAsk(room: ListRoom, me: Person, role: string | undefined, id: string, signal: AbortSignal): Promise<void> {
  ready(room);
  const { row, ask } = askAt(room, id);
  if (!mayRemove(ask, me.id, role)) throw new ShareProblem("Only the person who asked can remove this.");
  await changeNow(room, signal, { op: "del", id, ifSeq: row.seq ?? 0 });
  await dropAll(room, room.entries().filter((r) => (r.value as { ask?: unknown } | null)?.ask === id).map((r) => r.id));
}
const dropAll = async (room: ListRoom, ids: readonly string[]) => {
  for (let i = 0; i < ids.length; i += 50) await room.batch(ids.slice(i, i + 50).map((id) => ({ op: "del" as const, id }))).catch(() => {});
};
export async function sweepAsks(room: ListRoom, me: Person, now = Date.now()): Promise<void> {
  if (!room.readOnly && room.status === "live") await dropAll(room, staleAsks(room.entries() as Row[], me.id, now).slice(0, 100));
}
