// The reads and writes behind a review of a shared document (docRound.ts): Reader's shared room of the project, and the notes of
// the review itself. Every write reads first what it is about, so an answer is never given for a revision the person has not
// seen, and a write whose answer was lost is looked up before anybody is told that it went or did not.
import { unclear } from "@mini/briefs/answer";
import type { ReviewDetail } from "./docReview";
import { agreed, answerId, answerValue, askId, askValue, leftOver, LOOKS_ROOM, managersOf, roomOf, sameDay, standingOf, whoCanReview, whoWords, type Choice, type Entry, type Members, type Person, type Room, type Says, type Standing } from "./docRound";
import { mini, toPortalError } from "./host";
import * as api from "./portal";
import { bare } from "./util";

/** Whose Portal, which project, and who this person is there. */
export interface ReviewTeam { account: string; org: string; workspace: string; project: string; me: Person }

const enc = encodeURIComponent;
const roomPath = (t: ReviewTeam) => `/orgs/${enc(t.org)}/collab/project/${enc(t.project)}/dev.mini.reader/${LOOKS_ROOM}`;
export const readRoom = async (t: ReviewTeam): Promise<Room> => roomOf(await mini.portal.request<unknown>(t.account, "GET", roomPath(t)));
/** Never an answer from before: what is written next depends on it. */
const readReview = (id: string): Promise<ReviewDetail> => api.withFreshPortalReads(() => api.documentReview(id));

/** Why something was not sent, in words for the person. `stale`: what they were looking at has changed. */
export class NotSent extends Error { constructor(message: string, readonly stale = false) { super(message); } }
const reasonOf = (e: unknown): string => toPortalError(e).message;
export const notSentWords = (e: unknown): string => (e instanceof NotSent ? e.message : `Not sent. ${reasonOf(e)}`);
const LOST = "Mini cannot tell whether this arrived. Check your connection, then send it again. It will not arrive twice.";

const mine = (room: Room, id: string, me: string): Entry | undefined => room.entries.find((e) => e.id === id && e.by === me);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Writes this person's own entry. `make` is asked again when another window of theirs wrote in between. */
async function put(t: ReviewTeam, id: string, make: (room: Room) => unknown | Promise<unknown>): Promise<void> {
  for (let turn = 0; turn < 3; turn++) {
    const room = await readRoom(t);
    if (!room.canWrite) throw new NotSent("Not sent. You can see the answers here, but not give one.");
    const value = await make(room);
    let rejected: string | undefined;
    try {
      const r = await mini.portal.request<{ applied?: { i?: number }[]; rejected?: { code?: string }[] }>(t.account, "POST", `${roomPath(t)}/ops`,
        { ops: [{ op: "set", id, value, ifSeq: mine(room, id, t.me.id)?.seq ?? 0 }] });
      if (r?.applied?.length) return;
      rejected = r?.rejected?.[0]?.code;
    } catch (e) {
      if (!unclear(e)) throw e;
      let now: Room;
      try { now = await readRoom(t); } catch { throw new NotSent(LOST); }
      if (wrote(mine(now, id, t.me.id)?.value, value)) return;
      throw new NotSent("Not sent. Mini could not reach the Portal. What you wrote is still here.");
    }
    if (rejected !== "conflict") break;
  }
  throw new NotSent("Not sent. The Portal did not take it. Try again.");
}
/** The Portal may hand a value back with its keys in another order. */
const wrote = (a: unknown, b: unknown): boolean => {
  const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v;
  return same(sorted(a), sorted(b));
};

/** Gives this person's answer for the revision they looked at (`seen`), and nothing when a newer one is there. */
export async function sendAnswer(t: ReviewTeam, review: string, seen: number, says: Says, line = ""): Promise<void> {
  const d = await readReview(review), rev = d.revisions?.find((r) => r.revision === seen);
  if (d.review.latestRevision !== seen) throw new NotSent(`Not sent. Revision ${d.review.latestRevision} was shared while you were reading. See what changed, then answer.`, true);
  if (!rev?.sha256) throw new NotSent("Not sent. The Portal did not say which file this is. Try again.");
  const { sha256: hash } = rev;
  await put(t, answerId(t.me.id, review), (room) => {
    const st = standingOf(d, room);
    if (st.closed) throw new NotSent(`Not sent. ${st.ask?.by.name ?? "A teammate"} has finished this review.`, true);
    return answerValue(mine(room, answerId(t.me.id, review), t.me.id), t.me, { rev: seen, hash, says, line });
  });
}

/** Asks people to look, or tells them that a new revision is ready. `was` is the round this person saw: a newer one is not written over. */
export async function sendAsk(t: ReviewTeam, review: string, seen: number, people: readonly Person[], o: { changed?: string; was?: number; day?: string } = {}): Promise<void> {
  const d = await readReview(review);
  if (d.review.latestRevision !== seen) throw new NotSent(`Not sent. Revision ${d.review.latestRevision} was shared while you were writing. Check what you say about it, then send it again.`, true);
  await put(t, askId(t.me.id, review), (room) => {
    const { ask } = standingOf(d, room);
    if (ask && ask.at > (o.was ?? 0) && ask.by.id !== t.me.id) throw new NotSent(`Not sent. ${ask.by.name} has just changed who is asked. Look at it, then send yours if it is still needed.`, true);
    // Who was asked about this revision before keeps the day they were asked on.
    const st = standingOf(d, room), before = st.told && !st.closed ? st.reviewers.filter((r) => r.asked) : [];
    const kept = people.map((p) => { const was = before.find((b) => b.id === p.id); return { id: p.id, name: p.name, ...(was?.since ? { since: was.since } : {}), ...(was?.reminded ? { reminded: was.reminded } : {}) }; });
    return askValue(t.me, kept, { ...(o.day ? { day: o.day } : {}), ...(o.changed?.trim() ? { ready: { rev: seen, line: o.changed } } : ask?.ready?.rev === seen ? { ready: ask.ready } : {}) });
  });
}

/** The round this person saw, or a refusal when it is another one now. */
async function sameRound(t: ReviewTeam, d: ReviewDetail, room: Room, was: number): Promise<Standing & { ask: NonNullable<Standing["ask"]> }> {
  const st = await readStanding(t, d, room);
  if (!st.ask || st.closed) throw new NotSent(`Not sent. ${st.ask ? `${st.ask.by.id === t.me.id ? "You have" : `${st.ask.by.name} has`} finished this review already.` : "Nobody is asked any more."}`, true);
  if (st.ask.at > was && st.ask.by.id !== t.me.id) throw new NotSent(`Not sent. ${st.ask.by.name} has just changed who is asked. Look at it, then decide again.`, true);
  return { ...st, ask: st.ask };
}

/** Finishes a review: nobody is asked any more. `left` is what the person was told is not settled; anything else now, and nothing is finished. */
export async function sendFinish(t: ReviewTeam, review: string, seen: number, was: number, left: readonly string[]): Promise<void> {
  const d = await readReview(review);
  if (d.review.latestRevision !== seen) throw new NotSent(`Not finished. Revision ${d.review.latestRevision} was shared meanwhile.`, true);
  await put(t, askId(t.me.id, review), async (room) => {
    const st = await sameRound(t, d, room, was);
    if (!same(leftOver(st, t.me.id), left)) throw new NotSent(agreed(st) ? "Not finished yet. It has changed: everyone agrees now. Look at it, then finish." : "Not finished yet. Something came in meanwhile. Look at it, then decide.", true);
    return askValue(t.me, st.ask.people, { day: st.ask.day, ready: st.ask.ready, closed: seen });
  });
}

/** Puts the ask at the top of these people's Needs you again, marked as a reminder: once a day for each. Nothing else is sent. */
export async function sendReminder(t: ReviewTeam, review: string, seen: number, was: number, people: readonly Person[], now = Date.now()): Promise<void> {
  const d = await readReview(review);
  if (d.review.latestRevision !== seen) throw new NotSent(`Not sent. Revision ${d.review.latestRevision} was shared meanwhile. Tell them about that one.`, true);
  await put(t, askId(t.me.id, review), async (room) => {
    const st = await sameRound(t, d, room, was);
    const ready = st.reviewers.filter((r) => people.some((p) => p.id === r.id) && r.asked && r.seen < st.latest);
    if (ready.length < people.length) throw new NotSent(`Not sent. ${whoWords(people.filter((p) => !ready.some((r) => r.id === p.id)))} answered meanwhile.`, true);
    const again = ready.filter((r) => r.reminded && sameDay(r.reminded, now));
    if (again.length) throw new NotSent(`Not sent. ${whoWords(again)} ${again.length === 1 ? "was" : "were"} reminded today already.`, true);
    return askValue(t.me, st.ask.people.map((p) => ({ ...p, since: p.since ?? st.ask.at, ...(ready.some((r) => r.id === p.id) ? { reminded: now } : {}) })), { day: st.ask.day, ready: st.ask.ready });
  });
}

/** One reply to a note. `request` is the same for every try of the same words, so the Portal keeps it once. */
export async function sendReply(t: ReviewTeam, review: string, note: string, body: string, request: string): Promise<void> {
  const path = `/document-reviews/${enc(review)}`;
  try {
    await mini.portal.request(t.account, "POST", `${path}/comments/${enc(note)}/replies`, { body, requestId: request });
  } catch (e) {
    if (!unclear(e)) throw e;
    try { await mini.portal.request(t.account, "GET", `${path}/reply-requests/${enc(request)}`); }
    catch (gone) { throw new NotSent(unclear(gone) ? LOST : "Not sent. Mini could not reach the Portal. What you wrote is still here."); }
  } finally { api.clearPortalGetCache(t.account); }
}

/** The members of the project, its workspace and the organisation; a list this person may not read is null. */
export async function readMembers(t: ReviewTeam): Promise<Members> {
  const or = <T,>(p: Promise<T>) => p.catch(() => null);
  const [project, workspace, org] = await api.withFreshPortalReads(() => Promise.all([
    or(api.scopeMembers("project", t.project)), or(api.scopeMembers("workspace", t.workspace)), or(api.people(t.org)),
  ]));
  return { project, workspace, org };
}
export async function readChoices(t: ReviewTeam): Promise<Choice[]> {
  const m = await readMembers(t);
  if (!m.project && !m.workspace) throw new Error("Mini could not read who is in this project. Try again.");
  return whoCanReview(m, t.me.id);
}
/** Where a document stands; the members are read only when a round was begun by somebody who did not share it. */
export async function readStanding(t: ReviewTeam, d: ReviewDetail, room: Room | undefined): Promise<Standing> {
  const st = standingOf(d, room);
  return st.unsure.length ? standingOf(d, room, managersOf(await readMembers(t))) : st;
}

// ---------------------------------------------------------------- the last revision this person opened from here

const seenKey = (t: ReviewTeam, review: string) => `portal.docseen.${[t.account, bare(t.me.id), t.org, review].map(enc).join("/")}`;
/** Kept on this device for this person alone; storage that cannot be read knows nothing. */
export async function openedHere(t: ReviewTeam, review: string): Promise<number> {
  try { const n = await mini.kv.get<number>(seenKey(t, review)); return typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : 0; } catch { return 0; }
}
export function keepOpened(t: ReviewTeam, review: string, revision: number): void {
  void (async () => { try { if (await openedHere(t, review) < revision) await mini.kv.set(seenKey(t, review), revision); } catch { /* the same changes are shown once more */ } })();
}
