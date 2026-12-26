// What in the inbox can be answered, for "From your team" on the paired phone (state/phoneTeam.ts): a mention, a task given to the
// person, what a teammate asks for on a task, a question with answers to pick. The rows and their words are the inbox's own (state/inboxLogic.ts), so what is muted or
// snoozed stays off the phone too, and an answer goes the same way as one written in the row (state/inboxAnswer.ts).
import { computed } from "@preact/signals";
import { isAppNotification } from "@mini/types";
import { parseDiscussionTitle } from "@mini/types/itemDiscussion";
import { TEAM_WORDS_MAX, type TeamEntry, type TeamWire } from "../../../../apps/remote/src/teamcard";
import { inboxHeard, markInboxRead } from "./inbox";
import { answerAt, answers, askedIn, giveBack, nod, pickAnswer, picksIn, readTarget, saysGood, sendWords, takeIt, teamOf } from "./inboxAnswer";
import { answersFor, handedOver, type Answers } from "./inboxAnswerLogic";
import { group, waitsOnMe, type InboxView } from "./inboxLogic";
import { noteWords } from "./itemDiscussions";
import { contexts } from "./store";
import { rolesIn } from "./teamWrites";

export interface Said { view: InboxView; can: Answers; /** Words, a question too, so it may be marked read; what was given waits for its answer. */ read: boolean; /** The item it hands over, `<app>|<key>`, for a hand-over in an item's discussion. */ item?: string }

const saidOf = (view: InboxView): Said[] => {
  const n = view.item.note, me = noteWords.me?.(view.item.account);
  if (isAppNotification(n) || rolesIn(view.item.account, view.item.org)?.role === "guest" || answerAt(view.item.key).phase === "done") return [];
  const can = answersFor(n, me), about = n.kind === "message" && handedOver(n, me) ? parseDiscussionTitle(n.title) : null;
  return can.reply || can.take ? [{ view, can, read: !waitsOnMe(n, me), ...(about ? { item: `${about.appId}|${about.key}` } : {}) }] : [];
};
/** Unread, answerable where it is, what waits on the person first. */
export const inboxWaiting = computed<readonly Said[]>(() => group(contexts.value, inboxHeard.value, Date.now(), noteWords).filter((g) => g.id !== "earlier").flatMap((g) => g.items).flatMap(saidOf));
/** The words with this key, while they are in a row that waits: more was said there since, and the row is about that now. */
export function saidBefore(key: string): Said | undefined {
  const item = inboxWaiting.peek().some((s) => s.view.keys.includes(key)) && inboxHeard.peek().find((i) => i.key === key);
  return item ? group(contexts.peek(), [item], Date.now(), noteWords).flatMap((g) => g.items).flatMap(saidOf)[0] : undefined;
}

/** One of them as the phone gets it. */
export function saidEntry({ view, can, read }: Said): Omit<TeamEntry, "id"> {
  const { target, notice, over } = answers.value.get(view.item.key) ?? {}, reads = target?.reads ?? notice;
  // A question is asked in its own words, and its answers are buttons there too.
  const at = picksIn(view.item), words = at ? askedIn(view.item) : view.said;
  return {
    kind: "said", who: view.who, did: view.what, title: view.title, app: view.where, at: view.item.note.createdAt,
    ...(at && !over ? { pick: { answers: at.q.answers, ...(at.q.several ? { several: true as const } : {}), sees: teamOf(at.scope.label) } } : {}), ...(at && over ? { over } : {}),
    ...(words ? { words: Array.from(words).slice(0, TEAM_WORDS_MAX).join("") } : {}),
    ...(can.reply ? { reply: true as const } : {}), ...(can.take ? { take: true as const } : {}), ...(can.back ? { back: true as const } : {}),
    ...(can.good ? { good: true as const } : {}), ...(can.nod ? { nod: can.nod } : {}), ...(read ? { read: true as const } : {}),
    ...(reads ? { reads } : {}), ...(target?.closed ? { closed: target.closed } : {}),
  };
}

/** What a press on one does. Null when there is nothing to say of it. */
export async function answerInbox({ view, can, read }: Said, w: TeamWire): Promise<{ ok: boolean; say: string } | null> {
  const key = view.item.key, went = (ok: boolean, say: string) => ({ ok, say: ok ? say : answerAt(key).notice || "That did not go through. Try again." });
  switch (w.press) {
    case "look": if (can.reply) await readTarget(key); return null;
    case "answer": return can.reply && w.text ? went(await sendWords(key, w.text), `${view.who} has your reply.`) : null;
    case "pick": {
      const q = picksIn(view.item)?.q, picks = w.picks ?? [];
      if (!q || !picks.length || (picks.length > 1 && !q.several) || picks.some((i) => i >= q.answers.length)) return null;
      const ok = await pickAnswer(key, picks), over = answerAt(key).over;
      return over ? { ok: false, say: "This question is closed." } : went(ok, `${view.who} sees your answer.`);
    }
    case "take": return can.take ? went(await takeIt(key), `${view.who} is told that you have this.`) : null;
    case "good": return can.good ? went(await saysGood(key), `${view.who} is told that it looks good to you.`) : null;
    case "nod": return can.nod ? went(await nod(key), `${view.who} can see your thumbs up.`) : null;
    case "back": return can.back ? went(await giveBack(key), `${view.who} has this now.`) : null;
    case "later": if (!read) return null; await Promise.all(view.keys.map((k) => markInboxRead(k))); return { ok: true, say: "Marked read." };
    default: return null;
  }
}
