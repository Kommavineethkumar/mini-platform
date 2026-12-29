// "Go through them": everything unread in the inbox, one at a time (frame/InboxWalk.tsx). The order and the words are in
// inboxWalkLogic.ts. What is done to a card goes the same way as in its row (inbox.ts, inboxAnswer.ts, inboxSnoozes.ts); here it can be
// taken back for as long as the cards are open, so the Portal is told that something is read when they close, or when the page goes.
import { batch, computed, effect, signal, untracked } from "@preact/signals";
import { announce } from "./announce";
import { lockedNow, presenting, shieldFromGlance } from "./audience";
import { screenShared } from "./glanceSafeStore";
import { flushReads, holdRead, inboxHeard, inboxItems, inboxOpen, inboxTeam, openInboxItem, refreshInbox } from "./inbox";
import { answerAt, closeAnswer } from "./inboxAnswer";
import { everyoneAsks, openAsk, refreshEveryone, skipAsk, unskipAsk, type EveryoneAsk } from "./inboxEveryone";
import { group, sameWork, view, workKey, type InboxView } from "./inboxLogic";
import { untilWords, type Until } from "./inboxSnoozeLogic";
import { snoozeWork } from "./inboxSnoozes";
import { NEW_WALK, again, asking, dealt, follow, leftOf, step, takenBack, type Did, type Stop, type Unread, type Walk } from "./inboxWalkLogic";
import { noteWords } from "./itemDiscussions";
import { contexts, toast } from "./store";

/** From this many unread rows on, the inbox offers to go through them. */
export const WALK_FROM = 3;

export const walkOpen = signal(false);
export const walk = signal<Walk>(NEW_WALK);
/** What somebody wrote is large on this screen, so it waits for a press while others may be looking. */
export const walkShown = signal(false);
export const walkCovered = computed(() => !walkShown.value && (presenting.value || shieldFromGlance.value || screenShared.value));

/** A row being answered keeps the words it answers. */
const rowWords = { ...noteWords, answer: (key: string) => { const a = answerAt(key); return a.phase === "done" ? "done" as const : a.open ? "open" as const : undefined; } };

const unread = computed<Unread[]>(() => {
  if (!inboxTeam.value) return [];
  const heard = inboxHeard.value, groups = group(contexts.value, heard, Date.now(), noteWords), fresh = new Set(heard.filter((i) => i.note.readAt === null).map((i) => i.key));
  const rows = (id: string): Unread[] => (groups.find((g) => g.id === id)?.items ?? []).map((v) => ({ work: v.id, keys: v.keys.filter((k) => fresh.has(k)) }));
  return [...rows("yours"), ...everyoneAsks.value.map((a) => ({ work: a.key, keys: [a.key] })), ...rows("new")];
});
/** How many there are to go through now. */
export const walkable = computed(() => unread.value.length);

/** What a card shows: a row of the inbox, or what was asked of everybody. Null when it is gone altogether. */
export type Card = { row: InboxView; ask?: undefined } | { ask: EveryoneAsk; row?: undefined };
const asks = new Map<string, EveryoneAsk>();
export function cardOf(s: Stop): Card | null {
  const ask = everyoneAsks.value.find((a) => a.key === s.work) ?? asks.get(s.work);
  if (ask) return { ask };
  // As it is listed, else as it was: a snoozed one is off the list. What came later has a card of its own.
  const later = new Set(walk.value.stops.filter((x) => x.work === s.work && x.id !== s.id).flatMap((x) => x.keys));
  const from = [inboxHeard.value, inboxItems.value].map((l) => l.filter((i) => workKey(i) === s.work && !later.has(i.key))).find((l) => l.length);
  return from ? { row: view(contexts.value, [...from].sort((a, b) => b.note.createdAt - a.note.createdAt), Date.now(), rowWords) } : null;
}
export const frontStop = computed<Stop | undefined>(() => (walk.value.over ? undefined : walk.value.stops[walk.value.at]));
/** Whether the card in front is still unread: it may be read elsewhere meanwhile. */
export const frontUnread = computed(() => { const s = frontStop.value; return !!s && unread.value.some((u) => u.keys.some((k) => s.keys.includes(k))); });

// ------------------------------------------------------------------ opening and closing

let stop: (() => void) | undefined;
export function openWalk(): void {
  inboxOpen.value = false;
  if (walkOpen.peek()) return;
  asks.clear();
  undos.clear();
  batch(() => { walk.value = NEW_WALK; undoable.value = []; walkShown.value = false; walkOpen.value = true; });
  const team = inboxTeam.peek();
  const off = effect(() => {
    const now = unread.value, t = inboxTeam.value;
    for (const a of everyoneAsks.value) asks.set(a.key, a);
    untracked(() => {
      // Another team, or a locked screen: these cards are not for here.
      if (t?.account !== team?.account || t?.org !== team?.org) { closeWalk(); return; }
      walk.value = follow(walk.peek(), now);
    });
  });
  const locked = effect(() => { if (lockedNow.value) untracked(closeWalk); });
  stop = () => { off(); locked(); };
  if (!walkOpen.peek()) { stop(); return; }
  void refreshInbox();
  void refreshEveryone();
}
export function closeWalk(): void {
  if (!walkOpen.peek()) return;
  const front = frontKey();
  if (front && answerAt(front).open) closeAnswer(front);
  walkOpen.value = false;
  stop?.();
  stop = undefined;
  flushReads();
}
/** The notification the card in front words, and is answered by. */
const frontKey = (): string | undefined => untracked(() => { const s = frontStop.value; return s && cardOf(s)?.row?.item.key; });

// ------------------------------------------------------------------ moving

/** The way the last card went, so it leaves toward where it goes. */
export type Way = "done" | "later" | "on" | "back";
export const walkWay = signal<Way>("on");

function to(next: Walk, way: Way): void {
  const front = frontKey();
  if (front && next !== walk.peek() && answerAt(front).open && answerAt(front).phase === "idle") closeAnswer(front);
  batch(() => { walkWay.value = way; walk.value = next; });
}
export const skip = (by: 1 | -1): void => to(step(walk.peek(), by), by > 0 ? "on" : "back");
export const goAgain = (): void => to(again(follow(walk.peek(), unread.peek())), "on");
export const leftNow = computed(() => leftOf(walk.value).length);

// ------------------------------------------------------------------ what is done to a card, and taking it back

const undos = new Map<string, () => Promise<boolean>>();
/** The cards that can be taken back, the last one done at the end. */
export const undoable = signal<readonly string[]>([]);
function did(s: Stop, what: Did, way: Way, undo?: () => Promise<boolean>): void {
  if (undo) { undos.set(s.id, undo); undoable.value = [...undoable.peek().filter((x) => x !== s.id), s.id]; }
  to(dealt(walk.peek(), s.id, what), way);
}
const titleOf = (c: Card | null): string => c?.row?.title ?? (c?.ask ? (c.ask.kind === "poll" ? c.ask.poll.poll.question.text : c.ask.kind === "look" ? c.ask.look.look.about : c.ask.kind === "times" ? c.ask.times.title : c.ask.invite.title) : "It");

/** Done with it: read, or for what was asked of everybody, out of the inbox. */
export function markDone(): void {
  const s = frontStop.peek(), c = s && untracked(() => cardOf(s));
  if (!s || s.did) return;
  if (c?.ask) {
    const { ask } = c;
    skipAsk(ask);
    did(s, "out", "done", () => { unskipAsk(ask); return Promise.resolve(true); });
  } else {
    // Read elsewhere meanwhile: there is nothing to do here, and nothing to count.
    if (!frontUnread.peek() || !c?.row) { skip(1); return; }
    const ids = new Set(s.keys), h = holdRead(c.row.item.key, undefined, (n) => [...ids].some((k) => k.endsWith(`\u0000${n.id}`)));
    did(s, "read", "done", h.undo);
  }
  announce(c?.ask ? "Taken out of the inbox." : "Marked read.");
}

/** Back at its time. The card goes at once, and is there again when it could not be kept. */
export async function snoozeFront(u: Pick<Until, "until">): Promise<void> {
  const s = frontStop.peek(), row = s && untracked(() => cardOf(s)?.row);
  if (!s || s.did || !row) return;
  const kept = snoozeWork([sameWork(inboxItems.peek(), row.item.key)], u.until);
  did(s, "snoozed", "later", async () => { const undo = await kept; return !!undo && undo(); });
  announce(`Snoozed ${untilWords(u.until, Date.now())}.`);
  if (!await kept) forget(s.id);
}
function forget(id: string): void {
  undos.delete(id);
  undoable.value = undoable.peek().filter((x) => x !== id);
  if (walkOpen.peek()) to(takenBack(walk.peek(), id), "back");
}

/** Asked before an answer is sent from the card in front; what it returns runs once it went. */
export function answering(): () => void {
  const s = frontStop.peek();
  if (!s) return () => {};
  walk.value = asking(walk.peek(), s.id);
  return () => { if (walkOpen.peek()) did(s, "answered", "done"); };
}

/** Take back what was done to a card, the last one when none is named. False when there is nothing to take back. */
export async function undoWalk(id = undoable.peek().at(-1)): Promise<boolean> {
  const undo = id === undefined ? undefined : undos.get(id);
  if (id === undefined || !undo) { announce("Nothing to undo."); return false; }
  const s = walk.peek().stops.find((x) => x.id === id), title = s ? untracked(() => titleOf(cardOf(s))) : "It";
  undos.delete(id);
  undoable.value = undoable.peek().filter((x) => x !== id);
  // The card first, so that the row that is unread again is this one and not news.
  const before = walk.peek();
  to(takenBack(before, id), "back");
  if (await undo()) { announce(`${title} is back.`); return true; }
  if (s?.did) walk.value = { ...walk.peek(), stops: walk.peek().stops.map((x) => (x.id === id ? { ...x, did: s.did } : x)) };
  if (s?.did === "read") toast("It is marked read for good already, so this can't be undone.", { icon: "info" });
  return false;
}

/** Open what the card is about: the cards close, and the row is read as it is when it is opened from the inbox. */
export function openFront(how: { conversation?: boolean } = {}): void {
  const s = frontStop.peek(), c = s && untracked(() => cardOf(s));
  if (!c) return;
  closeWalk();
  if (c.ask) void openAsk(c.ask); else openInboxItem(c.row.item.key, how);
}
