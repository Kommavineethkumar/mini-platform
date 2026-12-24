// Waiting for a teammate's answer, for an agent that asked for the person: in a message, on an item, in a question with answers to
// pick, or on a task. It looks at the Portal every few seconds for less than a minute, answers as soon as there is something, and
// otherwise says so, with what to pass to go on. Waiting tells nobody and marks nothing as read.
import type { WorkerCtx } from "@mini/sdk/worker";
import type { Names } from "@mini/sdk/conversations";
import { readComment } from "@mini/briefs/handover";
import { parseMessage, type MailItem, type Message } from "@mini/types";
import { parseQuestion, tallyOf, type Question } from "@mini/types/itemQuestion";
import type { Actor } from "@mini/types/discussionIndex";
import { bounded, coded } from "./core";
import { conversationById } from "./teamMessages";
import { TEAM_WORDS, askedItem, channelOf, notOpened, orgPath, personNamed, placeOf, portal, readPicks, shownMessage, shownQuestion, words, type Place, type TeamMessage, type TeamQuestion, type Untrusted } from "./team";

export interface TeamAnswer {
  answered: boolean; /** What came after the number that was given, oldest first. */ messages: TeamMessage[];
  /** How the question stands, when the wait was for one. */
  question?: TeamQuestion;
  /** The task was finished meanwhile. */
  done?: true;
  /** Pass these to wait for what comes next. */
  after: number; people?: number; untrusted: Untrusted;
}
export interface WaitInput { conversation?: unknown; app?: unknown; key?: unknown; task?: unknown; after?: unknown; people?: unknown; from?: unknown; seconds?: unknown }

const enc = encodeURIComponent;
/** Coding agents give up on a tool after a minute, so a wait ends before that and is asked for again. */
export const WAIT_MAX = 50;
const FIRST_MS = 1500, MOST_MS = 5000, PAGE = 50;
/** A Portal that is out of reach for a moment does not end a wait. One that refuses does. */
const FAILS = 3;

type Look = () => Promise<TeamAnswer>;
const none = (after: number): TeamAnswer => ({ answered: false, messages: [], after, untrusted: TEAM_WORDS });

/** What came in a conversation after `after`: a teammate's words, or the person's own when they wrote them in Mini themselves. */
function inConversation(ctx: WorkerCtx, at: Place, c: MailItem, start: number, people: number, from: Actor | null): Look {
  let names: Names = c.names ?? {};
  const me = `user:${at.me.id}` as const;
  let after = start, asked: { m: Message; q: Question } | null | undefined;
  const page = async (since: number, limit: number): Promise<Message[]> => {
    const r = await portal<{ messages?: unknown[] }>(ctx, "GET", orgPath(at, `conversations/${enc(c.id)}/messages?since=${since}&limit=${limit}`));
    return (Array.isArray(r?.messages) ? r.messages : []).map(parseMessage).filter((m): m is Message => m?.conversation === c.id && m.seq > since).sort((a, b) => a.seq - b.seq);
  };
  const counts = (m: Message) => !m.removed && !m.from.startsWith("system:") && (from ? m.from === `user:${from.id}` : m.from !== me || !m.via);
  // Somebody may join only to answer: their name is not among those read when the wait began.
  const know = async (who: readonly string[]) => {
    if (who.some((id) => !(`user:${id}` in names))) names = (await conversationById(ctx, at, c.id).catch(() => null))?.names ?? names;
  };
  return async () => {
    if (asked === undefined) {
      const m = (await page(start - 1, 1)).find((x) => x.seq === start), q = m && parseQuestion(m);
      asked = m && q ? { m, q } : null;
    }
    const [came, slots] = await Promise.all([page(after, PAGE), asked ? readPicks(ctx, at) : null]);
    const said = came.filter(counts);
    // What does not count is not looked at again.
    after = came.at(-1)?.seq ?? after;
    await know(said.flatMap((m) => (m.from.startsWith("user:") ? [m.from.slice(5)] : [])));
    const out = { ...none(after), messages: said.map((m) => shownMessage(m, names, me)) };
    if (!asked || !slots) return { ...out, answered: said.length > 0 };
    const { m, q } = asked, t = tallyOf(m, q, slots, Date.now());
    const picked = t.picked.flat().filter((id, i, all) => id !== at.me.id && all.indexOf(id) === i), theirs = from ? picked.includes(from.id) : picked.length > people;
    await know(t.picked.flat());
    return { ...out, answered: said.length > 0 || theirs || !t.open, question: shownQuestion(m, q, slots, names, at.me.id), people: picked.length };
  };
}

/** A teammate's words on a task since `after` (a time, as platform.team.task.ask.v1 gives it), or that it is done. */
function onTask(ctx: WorkerCtx, at: Place, task: string, start: number, from: Actor | null): Look {
  return async () => {
    const r = await portal<{ comments?: unknown[]; standing?: { done?: unknown } | null }>(ctx, "GET", `tasks/${enc(task)}`), done = r?.standing?.done === true;
    const said = (Array.isArray(r?.comments) ? r.comments : []).flatMap((v) => { const c = readComment(v); return c && c.createdAt > start && !c.from && (from ? c.author.id === from.id : c.author.id !== at.me.id) ? [c] : []; }).sort((a, b) => a.createdAt - b.createdAt);
    const names: Names = { [`user:${at.me.id}`]: at.me.name };
    return {
      ...none(said.at(-1)?.createdAt ?? start), answered: done || said.length > 0, ...(done ? { done: true as const } : {}),
      // A task's comments name people as `@{id}`, a message's as `@{user:id}`.
      messages: said.map((c, i) => ({ seq: i + 1, from: c.author.name, at: new Date(c.createdAt).toISOString(), text: words(c.body.replace(/@\{([^}:]+)\}/g, "@{user:$1}"), names) })),
    };
  };
}

export async function waitForAnswer(ctx: WorkerCtx, input: WaitInput): Promise<TeamAnswer> {
  const seconds = bounded(input.seconds, 45, 1, WAIT_MAX), people = bounded(input.people, 0, 0, 10_000), until = Date.now() + seconds * 1000;
  const after = input.after, ways = [input.conversation, input.task, input.app ?? input.key].filter((v) => v !== undefined).length;
  if (ways !== 1) throw coded("invalid_input", "Say where the answer comes: conversation, task, or app and key.");
  if (!Number.isSafeInteger(after) || (after as number) < 0) throw coded("invalid_input", "after must be the number that came back when it was asked: seq, or after for a task.");
  const at = await placeOf(ctx), from = input.from === undefined ? null : await personNamed(ctx, at, input.from);
  if (from?.id === at.me.id) throw coded("invalid_input", `That is ${at.me.name}, who you work for. Ask them here instead.`);
  let look: Look;
  if (input.task !== undefined) {
    if (typeof input.task !== "string" || !/^[A-Za-z0-9_.-]{1,128}$/.test(input.task)) throw coded("invalid_input", "task must be the task's id.");
    look = onTask(ctx, at, input.task, after as number, from);
  } else {
    const c = input.conversation === undefined ? await channelOf(ctx, at, askedItem({ app: input.app, key: input.key })) : await conversationById(ctx, at, input.conversation);
    if (!c) throw notOpened(at);
    look = inConversation(ctx, at, c, after as number, people, from);
  }
  let last = none(after as number), fails = 0;
  for (let pause = FIRST_MS; ; pause = Math.min(pause + 500, MOST_MS)) {
    try {
      last = await look(); fails = 0;
      if (last.answered) return last;
    } catch (e) {
      const status = (e as { status?: number }).status;
      if ((status !== undefined && status < 500 && status !== 429) || ++fails >= FAILS) throw e;
    }
    if (Date.now() + pause > until) return last;
    await new Promise((done) => setTimeout(done, pause));
  }
}
