// Ask the session (Trail, Labs: Creative `labsTrail`; docs/design/trail.md "Ask the session"). The person building an app in
// Builder can put one question to the review session started from it ("Should sign-up come before the tour?") without leaving
// Builder: `work.feedback.creative`, call `ask` (@mini/sdk workFeedback.ts 1.3). Creative adds the question to the newest
// review session from that app as one card written by no person:
//
//     Should sign-up come before the tour?
//     Question from Builder
//
// - Where it goes: a review session has a "Questions" lane ("Anything that is not clear yet."), so the question sits there, at
//   its end, where people already look for open questions and where an answer added below it reads as one. A session of a kind
//   without such a lane gets it in its first lane, where every new card starts (`questionLane`).
// - The card names the app, never a person (`fromApp: { app: "builder", at, ask: true }`; model.ts refuses `ask` with any
//   value but true, any other key, and a card with both a writer and an app).
// - Answers: people answer by adding cards the normal way. A card counts as an answer when it sits right under the question in
//   its lane (written after it, and before the next question from Builder in that lane), or is stacked on it (Card stacks,
//   Labs). A card stacked on an answer answers the same question. An answer given on the question card itself (answers.ts) answers
//   it too. They come home to Builder with `answers: <the question's
//   id>` (feedbackLink.ts). The question itself is never a note, and votes on it, like every vote, never leave.
// - At most 3 open questions from Builder in one session; a question with no answer yet is open. A fourth is refused.
// - A view-only session, or one whose live session has ended, is not changed: the answer is "not done".
// - The person who has the session open here sees "Builder asked: …" with Undo (one step, undo.tsx) until someone takes the
//   question up; everyone sees the card fade in once (Session.tsx, the `told` fade; reduced motion or a hidden frame: it simply
//   appears).
//
// Pure but for `askRoom` and `askSession`, which are handed the rooms.
import { feedbackNoteId, type MiniCollab, type WorkQuestion } from "@mini/sdk";
import { CARD_APP_NAME, LANES, oneLine, roomOf, validItem, type Card, type Entry, type Item, type Kind, type Lane } from "./model";
import { IN_STEP_APP, isTellRoom, newestSessionFrom, sayTold, sessionEnded, takenUp, type InStepPane, type TellRoom } from "./sessionInStep";
import { lanesIn } from "./laneItems";
import { roomSettled } from "./trail";
import { readLinkedBook } from "./reviewFollows";

/** At most this many questions from Builder may wait for an answer in one session. */
export const OPEN_QUESTIONS_MAX = 3;
/** How far a chain of stacked cards is followed to find its top: farther than any real stack goes (as stacks.ts). */
const MAX_DEPTH = 64;

/** The opaque id Builder gets for a question card: a hash of the session and the card, never the card's entry id. */
export const questionId = (session: string, card: string): string => feedbackNoteId("creative-ask", session, card);

/** Whether a card is a question an app put to the session. */
export const isQuestion = (c: Pick<Card, "fromApp">): boolean => c.fromApp?.ask === true;

/** Where a question goes in a session of this kind, or one with these lanes: its "Questions" lane when it has one, else its first lane. */
export function questionLane(kind: Kind, lanes: readonly Lane[] = LANES[kind]): string {
  return (lanes.find((l) => l.id === "question") ?? lanes[0])?.id ?? "";
}

/** What the person with the session open is told: "Builder asked: Should sign-up come before the tour?". */
export const askedText = (question: string): string => `${CARD_APP_NAME[IN_STEP_APP]} asked: ${oneLine(question, 80)}`;

/**
 * Which question each answer is for, by entry id (answer → question card). An answer on the question's own card is for it. A card answers a question when it is stacked
 * on it (or on a card that answers it), else when it sits right under it in its lane: written after the question and before the
 * next question from Builder in that lane. App cards never answer. Pure: the same entries always give the same answers.
 */
export function answersOf(entries: Iterable<{ id: string; value: unknown }>): Map<string, string> {
  const cards = new Map<string, Card>();
  const links = new Map<string, { onto: string; at: number }>();
  const onCard: [string, string][] = [];
  for (const e of entries) {
    if (validItem(e.id, e.value) !== null) continue;
    const v = e.value as Item;
    if (v.t === "card") cards.set(e.id, v);
    else if (v.t === "answer") onCard.push([e.id, v.card]);
    else if (v.t === "stack") {
      const was = links.get(v.card);
      if (!was || was.at < v.at || (was.at === v.at && was.onto < v.onto)) links.set(v.card, { onto: v.onto, at: v.at });
    }
  }
  const out = new Map<string, string>();
  const questions = [...cards].filter(([, c]) => isQuestion(c)).sort(([a, x], [b, y]) => x.at - y.at || (a < b ? -1 : a > b ? 1 : 0));
  if (!questions.length) return out;
  // A link counts only between two cards that are both there, in the same lane (as stacksOf in stacks.ts).
  const topOf = (id: string): string | null => {
    const lane = cards.get(id)?.lane;
    let at = id;
    const seen = new Set([id]);
    for (let i = 0; i < MAX_DEPTH; i++) {
      const next = links.get(at)?.onto;
      if (next === undefined || cards.get(next)?.lane !== lane) return at;
      if (seen.has(next)) return null;
      seen.add(next);
      at = next;
    }
    return null;
  };
  const below = (id: string, c: Card): string | undefined => {
    let found: string | undefined;
    for (const [q, qc] of questions) {
      if (qc.lane !== c.lane) continue;
      if (qc.at < c.at || (qc.at === c.at && q < id)) found = q;
      else break;
    }
    return found;
  };
  for (const [id, c] of cards) {
    if (c.fromApp) continue;
    const top = topOf(id);
    if (top === null) continue;
    const topCard = cards.get(top);
    if (!topCard) continue;
    const q = top !== id && isQuestion(topCard) ? top : topCard.fromApp ? undefined : below(top, topCard);
    if (q) out.set(id, q);
  }
  for (const [id, q] of onCard) if (questions.some(([asked]) => asked === q)) out.set(id, q);
  return out;
}

/** How many questions from Builder in these entries wait for their first answer. */
export function openQuestions(entries: Iterable<{ id: string; value: unknown }>): number {
  const list = [...entries];
  const answered = new Set(answersOf(list).values());
  let open = 0;
  for (const e of list) {
    if (validItem(e.id, e.value) !== null || (e.value as Item).t !== "card") continue;
    if (isQuestion(e.value as Card) && !answered.has(e.id)) open++;
  }
  return open;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Put `question` into `room` as a card from Builder. The question's opaque id when it went in; null for a view-only, closed or
 * ended session, too many open questions, a refused write, or once `until` has passed. `heard`: the person has this session open
 * here, so they are told and offered Undo.
 */
export async function askRoom(
  room: TellRoom, session: string, question: string, kind: Kind, until: number, clock: () => number, heard: boolean, newId: () => string = () => crypto.randomUUID(),
): Promise<string | null> {
  if (room.readOnly || room.status === "loading" || room.status === "closed" || room.status === "access-removed" || sessionEnded(room)) return null;
  if (openQuestions(room.entries()) >= OPEN_QUESTIONS_MAX) return null;
  if (clock() > until) return null;
  const at = clock();
  const id = newId();
  const card: Card = { t: "card", text: question, lane: questionLane(kind, lanesIn(room.entries() as Iterable<Entry<Item>>, kind)), at, fromApp: { app: IN_STEP_APP, at, ask: true } };
  let seq: number | undefined;
  try {
    await room.batch([{ op: "set", id, value: card, ifSeq: 0 }], { onApplied: (_i, s) => { seq = s; } });
  } catch { return null; }
  // Offered back only once the room confirmed it: Undo must take back exactly what was written.
  if (heard && seq !== undefined) {
    const undo = async (): Promise<boolean> => {
      // Only the very card Builder wrote, unread by anyone: no vote, reaction, stack, edit or answer since.
      const now = room.get(id);
      if (!now || now.pending || now.seq !== seq || !same(now.value, card)) return false;
      if (takenUp(room.entries(), id) || [...answersOf(room.entries()).values()].includes(id)) return false;
      if (room.readOnly || room.status === "closed" || room.status === "access-removed") return false;
      await room.batch([{ op: "del", id, ifSeq: seq ?? 0 }]);
      return true;
    };
    sayTold({ session, room, said: askedText(question), undo });
  }
  return questionId(session, id);
}

/**
 * Put `q.question` to the newest review session started from `q.project` (`work.feedback.creative`, call `ask`). The question's
 * opaque id when it went in; null when there is no such session here, it is view only or ended, it has 3 open questions, the
 * write was refused, or `until` passed. A session not open here is opened with presence off, so nobody is shown in it, and
 * closed after.
 */
export async function askSession(q: WorkQuestion, until: number, pane: InStepPane, clock: () => number = Date.now): Promise<string | null> {
  const { collab, kv } = pane;
  if (!collab || !kv) return null;
  const session = newestSessionFrom(await readLinkedBook(kv), q.project, pane.listed);
  const info = session ? pane.listed(session) : undefined;
  if (!session || !info) return null;
  const open = pane.openRoom?.(session);
  if (isTellRoom(open)) return askRoom(open, session, q.question, info.kind, until, clock, true);
  let room: Awaited<ReturnType<MiniCollab["room"]>> | null = null;
  try {
    room = await collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
    await roomSettled(room as never);
    return await askRoom(room as unknown as TellRoom, session, q.question, info.kind, until, clock, false);
  } catch {
    return null;
  } finally {
    room?.close();
  }
}
