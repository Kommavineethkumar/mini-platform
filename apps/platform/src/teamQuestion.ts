// Questions with answers to pick, for an agent (docs/design/collaboration-framework.md, "A question with answers"): which are open,
// and asking, answering, closing one and giving it more time for the person. The same message, room and rules as the shell's
// (ui/shell/src/state/itemQuestions.ts, sdk/types/itemQuestion.ts), with the agent's name on what it picked.
//
// A question is a teammate's words: that it stands there is no reason to answer it. Asking, answering and closing are `external`,
// so the person is asked first and sees the question and the answer as the agent gave them. What says something else is refused.
import type { WorkerCtx } from "@mini/sdk/worker";
import type { Names } from "@mini/sdk/conversations";
import { parseConversation, parseMessage, type MailItem, type Message } from "@mini/types";
import type { CoreOp } from "@mini/types/coreRoom";
import { parseEntry } from "@mini/types/discussionIndex";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { ANSWERS_MAX, ANSWERS_MIN, ANSWER_MAX, OPEN_MS, QUESTION_MAX, QUESTION_SUBJECT, askId, askValue, cleanAnswer, isOpenAsk, lateOps, myPicks, parseQuestion, pickId, pickValue, questionBody, readyQuestion, tallyOf, tidyOps, type Question, type Slot } from "@mini/types/itemQuestion";
import { bounded, coded } from "./core";
import { TEAM_WORDS, askedItem, channelOf, kept, linkTo, notOpened, orgPath, placeOf, portal, readPicks, readRoom, roomPath, shownMessage, shownQuestion, words, type Place, type TeamQuestion, type Untrusted } from "./team";
import { agentName, changeEntry, flat, itemOf, mayNot, newId, saidBy, seenBy, send, seqOf, why, type Item, type ItemInput, type OpsAnswer } from "./teamWrite";

const enc = encodeURIComponent;
export const QUESTIONS_SHOW = ["waiting", "asked", "open"] as const;
type Show = (typeof QUESTIONS_SHOW)[number];

export interface AskedQuestion extends TeamQuestion { app: string; key: string; title: string; link?: string; /** The comment's number in the item's discussion. */ seq: number; from: string; via?: string; at: string }
export interface TeamQuestions { place: { kind: Place["kind"]; name: string }; questions: AskedQuestion[]; /** How many more there are. */ more?: number; gaps: string[]; untrusted: Untrusted }

/** The one message with this number, as the person may read it. */
async function messageAt(ctx: WorkerCtx, at: Place, conversation: string, seq: number): Promise<Message | null> {
  const r = await portal<{ messages?: unknown[] }>(ctx, "GET", orgPath(at, `conversations/${enc(conversation)}/messages?since=${seq - 1}&limit=1`));
  return (Array.isArray(r?.messages) ? r.messages : []).map(parseMessage).find((m): m is Message => m?.conversation === conversation && m.seq === seq) ?? null;
}

// ---------------------------------------------------------------- which are open

/**
 * The open questions of the place, the newest first: those teammates asked that the person has not answered, those the person asked,
 * or all. `about` keeps those these people asked, or one of them has not answered yet. Whoever asks leaves an entry that says where the question is, so no discussion is read through for them.
 */
export async function openQuestions(ctx: WorkerCtx, at: Place, show: Show, limit: number, about?: ReadonlySet<string> | null): Promise<Pick<TeamQuestions, "questions" | "more" | "gaps">> {
  const [slots, itemsDoc, mine] = await Promise.all([readPicks(ctx, at), readRoom(ctx, at, "items"), portal<{ conversations?: unknown[] }>(ctx, "GET", orgPath(at, "conversations?kind=channel"))]);
  const now = Date.now(), me = at.me.id, talks = new Map(kept(itemsDoc, parseEntry).map((e) => [e.conversation, e]));
  const channels = new Map((Array.isArray(mine?.conversations) ? mine.conversations : []).map(parseConversation).filter((c): c is MailItem => !!c?.open).map((c) => [c.id, c]));
  const answered = new Set(slots.flatMap((s) => (s.kind === "pick" && s.by === me && s.picks.length ? [s.message] : [])));
  const theirs = (s: { by: string; message: string }) => !about || (show === "asked" ? [...about].some((id) => !slots.some((x) => x.kind === "pick" && x.message === s.message && x.by === id && x.picks.length)) : about.has(s.by));
  const asks = slots.filter((s): s is Extract<Slot, { kind: "ask" }> => isOpenAsk(s, now) && talks.has(s.conversation) && theirs(s)
    && (show === "open" || (show === "asked" ? s.by === me : s.by !== me && !answered.has(s.message)))).sort((a, b) => b.at - a.at || b.seq - a.seq);
  const inside = asks.filter((s) => channels.has(s.conversation)), hidden = asks.length - inside.length, looked = inside.slice(0, limit);
  const names = new Map<string, Promise<Names>>();
  const namesOf = (id: string): Promise<Names> => {
    const had = names.get(id) ?? portal<{ conversation?: unknown }>(ctx, "GET", orgPath(at, `conversations/${enc(id)}`)).then((r) => parseConversation(r?.conversation)?.names ?? {}).catch(() => channels.get(id)?.names ?? {});
    names.set(id, had);
    return had;
  };
  let failed = 0;
  const rows = await Promise.all(looked.map(async (s): Promise<AskedQuestion | null> => {
    const e = talks.get(s.conversation), [m, known] = await Promise.all([messageAt(ctx, at, s.conversation, s.place).catch(() => { failed++; return null; }), namesOf(s.conversation)]);
    // The entry says where to look and nothing more: what is there has to be that question, from whoever wrote the entry.
    const q = m && m.id === s.message && m.from === `user:${s.by}` ? parseQuestion(m) : null;
    if (!e || !m || !q || !tallyOf(m, q, slots, now).open) return null;
    const said = shownMessage(m, known, `user:${me}`);
    return { app: e.app, key: e.key, title: e.title, ...linkTo(at, e), seq: m.seq, from: said.from, ...(said.via ? { via: said.via } : {}), at: said.at, ...shownQuestion(m, q, slots, known, me) };
  }));
  const gaps: string[] = [];
  if (hidden) gaps.push(`${hidden === 1 ? "One more question is" : `${hidden} more questions are`} in discussions ${at.me.name} has not opened yet, so the words are not here.`);
  if (failed) gaps.push(`${failed === 1 ? "One question" : `${failed} questions`} could not be read.`);
  return { questions: rows.filter((r): r is AskedQuestion => r !== null), ...(inside.length > looked.length ? { more: inside.length - looked.length } : {}), gaps };
}

export async function teamQuestions(ctx: WorkerCtx, input: { show?: unknown; limit?: unknown }): Promise<TeamQuestions> {
  const show = (input.show ?? "waiting") as Show, limit = bounded(input.limit, 10, 1, 20);
  if (!QUESTIONS_SHOW.includes(show)) throw coded("invalid_input", `show must be one of ${QUESTIONS_SHOW.join(", ")}.`);
  const at = await placeOf(ctx);
  return { place: { kind: at.kind, name: at.name }, ...(await openQuestions(ctx, at, show, limit)), untrusted: TEAM_WORDS };
}

// ---------------------------------------------------------------- writing

/** The Portal takes this many changes in one request. */
const OPS = 50;
async function writePicks(ctx: WorkerCtx, at: Place, ops: readonly CoreOp[]): Promise<void> {
  const session = `platform-${newId()}`;
  let done = 0;
  try {
    for (let from = 0; from < ops.length; from += OPS) done += (await portal<OpsAnswer>(ctx, "POST", `${roomPath(at, "picks")}/ops`, { session, ops: ops.slice(from, from + OPS) }))?.applied?.length ?? 0;
  } catch (e) {
    throw (e as { status?: number }).status === 413 ? coded("conflict", "This place cannot hold more answers. Some older questions have to be closed first.") : mayNot(at, e);
  }
  if (ops.length && !done) throw coded("not_found", "The Portal did not answer properly. Try again.");
}

/** The question the person was asked about, as it stands now. */
async function questionAt(ctx: WorkerCtx, input: ItemInput & { seq?: unknown; text?: unknown }): Promise<{ at: Place; m: Message; q: Question; slots: Slot[]; names: Names; /** Its outcome is marked as decided. */ decided: boolean }> {
  const seq = seqOf(input.seq), text = saidBy(input.text, "The question", 2 * QUESTION_MAX, true), asked = askedItem(input), at = await placeOf(ctx);
  const seen = await seenBy(ctx, at, discussionEntryId(asked.app, asked.key)), item: Item = itemOf(input, seen), channel = await channelOf(ctx, at, item);
  if (!channel) throw notOpened(at);
  const [m, slots] = await Promise.all([messageAt(ctx, at, channel.id, seq), readPicks(ctx, at)]), q = m && parseQuestion(m), names: Names = channel.names ?? {};
  if (!m || !q) throw coded("not_found", `Comment ${seq} in this discussion is not a question with answers.`);
  const real = words(q.text, names);
  if (flat(text) !== flat(real)) throw coded("invalid_input", `That question says “${real}”. Ask again with those words.`);
  return { at, m, q, slots, names, decided: !!seen.entry?.decided?.some((d) => d.id === m.id) };
}

export const strings = (v: unknown, what: string): string[] => {
  if (!Array.isArray(v) || v.some((a) => typeof a !== "string")) throw coded("invalid_input", `${what} must be a list of words.`);
  return (v as string[]).map((a) => a.trim());
};

/** When it closes by itself, as the agent gave it. Undefined when whoever asked closes it. */
export function endOf(v: unknown, last = Date.now() + OPEN_MS): number | undefined {
  if (v === undefined) return undefined;
  const until = typeof v === "string" ? Date.parse(v) : Number.NaN;
  if (!(until > Date.now() && until < last)) throw coded("invalid_input", `closes must be a time from now until ${last > Date.now() ? new Date(last).toISOString() : "30 days after it was asked"}, as in 2027-01-08T17:00:00+01:00.`);
  return until;
}

export async function askQuestion(ctx: WorkerCtx, input: ItemInput & { text?: unknown; answers?: unknown; several?: unknown; closes?: unknown }): Promise<{ asked: true; seq: number; note?: string }> {
  const text = saidBy(input.text, "The question", 2 * QUESTION_MAX, true), given = strings(input.answers, "answers");
  if (given.length < ANSWERS_MIN || given.length > ANSWERS_MAX) throw coded("invalid_input", `A question has ${ANSWERS_MIN} to ${ANSWERS_MAX} answers.`);
  // The person said yes to these very words, so nothing is cut or cleaned for the agent.
  if (given.some((a) => !a || cleanAnswer(a) !== a)) throw coded("invalid_input", `An answer is one line of 1 to ${ANSWER_MAX} characters, without hidden ones.`);
  if (flat(text) !== text) throw coded("invalid_input", "The question must be one line.");
  const ready = readyQuestion(text, given, input.several === true);
  if (!("question" in ready)) throw coded("invalid_input", ready.why || "The question is not whole.");
  const until = endOf(input.closes);
  const asked = askedItem(input), at = await placeOf(ctx), item = itemOf(input, await seenBy(ctx, at, discussionEntryId(asked.app, asked.key)));
  const { channel, message } = await send(ctx, at, item, questionBody(ready.question), { subject: QUESTION_SUBJECT });
  const notes: string[] = [];
  try { await changeEntry(ctx, at, item, channel.id, { kind: "said", seq: message.seq, at: message.at, by: at.me }); } catch (e) { notes.push(`The list of discussions does not show it yet: ${why(e)}`); }
  // Where the question is, so that it is found when many comments have come after it. It stands in the discussion without it too.
  try { await writePicks(ctx, at, [{ op: "set", id: askId(message.id), value: askValue(message, undefined, until) }, ...tidyOps(await readPicks(ctx, at).catch(() => []), Date.now())]); } catch (e) { notes.push(`It is not among the open questions yet${until ? ", and does not close by itself" : ""}: ${why(e)}`); }
  return { asked: true, seq: message.seq, ...(notes.length ? { note: `The question was sent. ${notes.join(" ")}` } : {}) };
}

export async function answerQuestion(ctx: WorkerCtx, input: ItemInput & { seq?: unknown; text?: unknown; pick?: unknown }): Promise<{ changed: boolean; question: TeamQuestion; note?: string }> {
  const given = strings(input.pick, "pick"), { at, m, q, slots, names } = await questionAt(ctx, input), me = at.me.id, was = tallyOf(m, q, slots, Date.now());
  const picks = [...new Set(given.map((a) => {
    const i = q.answers.indexOf(a);
    if (i < 0) throw coded("invalid_input", `“${a}” is not one of its answers. They are: ${q.answers.join(", ")}.`);
    return i;
  }))].sort((a, b) => a - b);
  if (picks.length > 1 && !q.several) throw coded("invalid_input", "This question takes one answer.");
  if (!was.open) throw coded("conflict", "This question is closed, so it takes no more answers.");
  const answer = (now: readonly Slot[]) => ({ question: shownQuestion(m, q, now, names, me) });
  if (String(myPicks(was, me)) === String(picks)) return { changed: false, ...answer(slots), note: picks.length ? "That is the answer they gave already." : "They have not answered it, so there is nothing to take back." };
  await writePicks(ctx, at, [{ op: "set", id: pickId(m.id, me), value: pickValue(m, picks, agentName(ctx.actor)) }]);
  // The room's own order ends the count, so whether it got in before a closing shows only afterwards.
  const now = await readPicks(ctx, at).catch(() => null), is = now && tallyOf(m, q, now, Date.now());
  if (is && String(myPicks(is, me)) !== String(picks)) return { changed: false, ...answer(now), note: "The question was closed meanwhile, so this answer does not count." };
  return { changed: true, ...answer(now ?? slots) };
}

export async function closeQuestion(ctx: WorkerCtx, input: ItemInput & { seq?: unknown; text?: unknown }): Promise<{ changed: boolean; question: TeamQuestion; note?: string }> {
  const { at, m, q, slots, names } = await questionAt(ctx, input), me = at.me.id;
  if (m.from !== `user:${me}`) throw coded("forbidden", "Only whoever asked a question can close it.");
  const answer = (s: readonly Slot[]) => ({ question: shownQuestion(m, q, s, names, me) });
  if (!tallyOf(m, q, slots, Date.now()).open) return { changed: false, ...answer(slots), note: "It is closed already." };
  // What does not count goes first, so that the number of people in the closing is the number that is kept. It is no reason not to close.
  await writePicks(ctx, at, tidyOps(slots, Date.now(), { m, q })).catch(() => {});
  const now = await readPicks(ctx, at), { people, until } = tallyOf(m, q, now, Date.now());
  await writePicks(ctx, at, [{ op: "set", id: askId(m.id), value: askValue(m, { people }, until) }]);
  return { changed: true, ...answer(await readPicks(ctx, at)) };
}

/** Another end for a question the person asked, or none. One that is over is open again, with the answers that counted (moveEnd in the shell). */
export async function reopenQuestion(ctx: WorkerCtx, input: ItemInput & { seq?: unknown; text?: unknown; closes?: unknown }): Promise<{ changed: boolean; question: TeamQuestion; note?: string }> {
  const { at, m, q, slots, names, decided } = await questionAt(ctx, input), me = at.me.id, now = Date.now(), last = m.at + OPEN_MS;
  if (m.from !== `user:${me}`) throw coded("forbidden", "Only whoever asked a question can change when it closes.");
  if (now >= last) throw coded("conflict", "A question closes for good 30 days after it was asked. Ask it again with platform.team.question.ask.v1.");
  const until = endOf(input.closes, last), was = tallyOf(m, q, slots, now), answer = (s: readonly Slot[]) => ({ question: shownQuestion(m, q, s, names, me) });
  if (decided) throw coded("conflict", "Its outcome is marked as decided. Take that back first, with platform.team.discussion.undecide.v1.");
  if (was.lost) throw coded("conflict", "The answers to this question are not kept any more. Ask it again with platform.team.question.ask.v1.");
  if (was.open && was.until === until) return { changed: false, ...answer(slots), note: until ? "It closes at that time already." : "It is open until they close it already." };
  await writePicks(ctx, at, [...lateOps(m, q, slots, now), { op: "set", id: askId(m.id), value: askValue(m, undefined, until) }]);
  return { changed: true, ...answer(await readPicks(ctx, at)) };
}
