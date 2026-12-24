// What in the inbox can be answered, for "From your team" on the paired phone (state/phoneTeam.ts): a mention, a task given to the
// person, what a teammate asks for on a task, a question with answers to pick. The rows and their words are the inbox's own (state/inboxLogic.ts), so what is muted or
// snoozed stays off the phone too, and an answer goes the same way as one written in the row (state/inboxAnswer.ts).
import { computed } from "@preact/signals";
import { isAppNotification } from "@mini/types";
import { parseDiscussionTitle } from "@mini/types/itemDiscussion";
import { TEAM_WORDS_MAX, type TeamEntry, type TeamWire } from "../../../../apps/remote/src/teamcard";
import { inboxHeard, markInboxRead } from "./inbox";
import { answerAt, answers, askedIn, pickAnswer, picksIn, readTarget, sendWords, takeIt, teamOf } from "./inboxAnswer";
import { answersFor, handedOver } from "./inboxAnswerLogic";
import { group, waitsOnMe, type InboxView } from "./inboxLogic";
import { noteWords } from "./itemDiscussions";
import { contexts } from "./store";

export interface Said { view: InboxView; reply: boolean; take: boolean; /** Words, a question too, so it may be marked read; what was given waits for its answer. */ read: boolean; /** The item it hands over, `<app>|<key>`, for a hand-over in an item's discussion. */ item?: string }

/** Unread, answerable where it is, what waits on the person first. */
export const inboxWaiting = computed<readonly Said[]>(() => group(contexts.value, inboxHeard.value, Date.now(), noteWords).filter((g) => g.id !== "earlier").flatMap((g) => g.items).flatMap((view): Said[] => {
  const n = view.item.note, me = noteWords.me?.(view.item.account);
  if (isAppNotification(n) || answerAt(view.item.key).phase === "done") return [];
  const can = answersFor(n, me), about = n.kind === "message" && handedOver(n, me) ? parseDiscussionTitle(n.title) : null;
  return can.reply || can.take ? [{ view, reply: can.reply, take: can.take, read: !waitsOnMe(n, me), ...(about ? { item: `${about.appId}|${about.key}` } : {}) }] : [];
}));

/** One of them as the phone gets it. */
export function saidEntry({ view, reply, take, read }: Said): Omit<TeamEntry, "id"> {
  const { target, notice, over } = answers.value.get(view.item.key) ?? {}, reads = target?.reads ?? notice;
  // A question is asked in its own words, and its answers are buttons there too.
  const at = picksIn(view.item), words = at ? askedIn(view.item) : view.said;
  return {
    kind: "said", who: view.who, did: view.what, title: view.title, app: view.where, at: view.item.note.createdAt,
    ...(at && !over ? { pick: { answers: at.q.answers, ...(at.q.several ? { several: true as const } : {}), sees: teamOf(at.scope.label) } } : {}), ...(at && over ? { over } : {}),
    ...(words ? { words: Array.from(words).slice(0, TEAM_WORDS_MAX).join("") } : {}),
    ...(reply ? { reply: true as const } : {}), ...(take ? { take: true as const } : {}), ...(read ? { read: true as const } : {}),
    ...(reads ? { reads } : {}), ...(target?.closed ? { closed: target.closed } : {}),
  };
}

/** What a press on one does. Null when there is nothing to say of it. */
export async function answerInbox({ view, reply, take, read }: Said, w: TeamWire): Promise<{ ok: boolean; say: string } | null> {
  const key = view.item.key, went = (ok: boolean, say: string) => ({ ok, say: ok ? say : answerAt(key).notice || "That did not go through. Try again." });
  switch (w.press) {
    case "look": if (reply) await readTarget(key); return null;
    case "answer": return reply && w.text ? went(await sendWords(key, w.text), `${view.who} has your reply.`) : null;
    case "pick": {
      const q = picksIn(view.item)?.q, picks = w.picks ?? [];
      if (!q || !picks.length || (picks.length > 1 && !q.several) || picks.some((i) => i >= q.answers.length)) return null;
      const ok = await pickAnswer(key, picks), over = answerAt(key).over;
      return over ? { ok: false, say: "This question is closed." } : went(ok, `${view.who} sees your answer.`);
    }
    case "take": return take ? went(await takeIt(key), `${view.who} is told that you have this.`) : null;
    case "later": if (!read) return null; await Promise.all(view.keys.map((k) => markInboxRead(k))); return { ok: true, say: "Marked read." };
    default: return null;
  }
}
