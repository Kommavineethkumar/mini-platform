// Polls and look backs of the place the person is in, for an agent (docs/design/collaboration-framework.md, "A poll for everyone" and
// "A look back"): reading both, and asking a poll, answering one and writing a note in a look back for the person. The same room and
// the same rules as the shell's (sdk/types/teamPolls.ts, lookBacks.ts), with the agent's name on what it wrote.
//
// Writing is `external`: the person is asked first and sees the words as the agent gave them, so what says something else is refused.
// Closing a poll or a look back, and what comes of either, is a person's to say, so there is no action for it.
import type { WorkerCtx } from "@mini/sdk/worker";
import type { CoreEntry, CoreOp } from "@mini/types/coreRoom";
import { ANSWERS_MAX, ANSWERS_MIN, ANSWER_MAX, QUESTION_MAX, cleanAnswer, myPicks, readyQuestion } from "@mini/types/itemQuestion";
import { NOTES_MAX, NOTE_MAX, PARTS, looksOf, noteKey, noteValue, type Looked, type Part } from "@mini/types/lookBacks";
import { goalLine, workOf } from "@mini/types/teamGoals";
import { POLLS_MAX, pollKey, pollPickId, pollPickValue, pollValue, pollsOf, tidyPolls, type Counted } from "@mini/types/teamPolls";
import { bounded, coded } from "./core";
import { BOARD, TEAM_WORDS, linkTo, membersOf, placeOf, portal, readRoom, roomPath, type Place, type TeamQuestion, type Untrusted } from "./team";
import { endOf, strings } from "./teamQuestion";
import { agentName, flat, mayNot, newId, saidBy, type OpsAnswer } from "./teamWrite";

type NameOf = (id: string, said?: string) => string;
/** Names by user id. The list of members can fail, or miss somebody who left: then it is what they called themselves (`said`), if they did. */
async function namesHere(ctx: WorkerCtx, at: Place): Promise<NameOf> {
  const list = await membersOf(ctx, `${at.kind}s/${encodeURIComponent(at.id)}`).catch(() => []), by = new Map(list.map((m) => [m.id, m.name]));
  return (id, said = "A teammate") => (id === at.me.id ? "You" : by.get(id) ?? said);
}
const iso = (t: number): string => new Date(t).toISOString();
const entriesOf = async (ctx: WorkerCtx, at: Place): Promise<CoreEntry[]> => (await readRoom(ctx, at, "asked")).entries;

/** The room's answer to these changes: which of them were kept. */
async function write(ctx: WorkerCtx, at: Place, ops: readonly CoreOp[]): Promise<Set<number>> {
  try {
    return new Set(((await portal<OpsAnswer>(ctx, "POST", `${roomPath(at, "asked")}/ops`, { session: `platform-${newId()}`, ops }))?.applied ?? []).map((a) => a.i));
  } catch (e) { throw (e as { status?: number }).status === 413 ? coded("conflict", "This place cannot hold more. Some older polls or look backs have to go first.") : mayNot(at, e); }
}

export interface LookStep { title: string; /** Finished on the board. Absent when the board could not say. */ done?: boolean; link?: string }
/** How a task made of a poll or a look back stands is the board's word. Without it the tasks are still there to read. */
async function steps(ctx: WorkerCtx, at: Place, any: boolean): Promise<(x: { task: string; title: string }) => LookStep> {
  const work = any ? await portal(ctx, "GET", `${at.kind}s/${encodeURIComponent(at.id)}/board`).then((b) => workOf(b, null), () => null) : null;
  return (x) => { const t = work?.tasks.get(x.task); return { title: t?.title ?? x.title, ...(t ? { done: t.done, ...linkTo(at, { app: BOARD, key: `task:${x.task}` }) } : {}) }; };
}

// ---------------------------------------------------------------- polls

export interface AskedPoll extends TeamQuestion { poll: string; from: string; via?: string; at: string; /** The person has picked an answer. */ answered?: true; /** When it closed. */ closed?: string; /** Tasks made of what came out. */ tasks?: LookStep[] }
export interface TeamPolls { place: { kind: Place["kind"]; name: string }; open: AskedPoll[]; closed: AskedPoll[]; more?: number; untrusted: Untrusted }

function shown(c: Counted, nameOf: NameOf, me: string): AskedPoll {
  const { poll: p, tally: t } = c, who = (id: string) => `${nameOf(id)}${t.via[id] ? ` via ${t.via[id]}` : ""}`;
  return {
    poll: p.key, from: nameOf(p.by, p.byName), ...(p.via ? { via: p.via } : {}), at: iso(p.asked), text: p.question.text,
    answers: p.question.answers.map((a, i) => ({ text: a, ...(t.lost ? {} : { by: t.picked[i].map(who) }) })), ...(p.question.several ? { several: true as const } : {}),
    open: t.open, ...(t.until ? { closes: iso(t.until) } : {}), ...(t.lost ? {} : { people: t.people }), ...(myPicks(t, me).length ? { answered: true as const } : {}), ...(c.ended ? { closed: iso(c.ended) } : {}),
  };
}

export async function teamPolls(ctx: WorkerCtx, input: { limit?: unknown }): Promise<TeamPolls> {
  const limit = bounded(input.limit, 5, 1, 20), at = await placeOf(ctx), [entries, nameOf] = await Promise.all([entriesOf(ctx, at), namesHere(ctx, at)]), { open, over } = pollsOf(entries, Date.now());
  const last = over.slice(0, limit), step = await steps(ctx, at, last.some((c) => c.made));
  return {
    place: { kind: at.kind, name: at.name }, open: open.map((c) => shown(c, nameOf, at.me.id)), closed: last.map((c) => ({ ...shown(c, nameOf, at.me.id), ...(c.made ? { tasks: c.made.map(step) } : {}) })),
    ...(over.length > limit ? { more: over.length - limit } : {}), untrusted: TEAM_WORDS,
  };
}

export async function askPoll(ctx: WorkerCtx, input: { text?: unknown; answers?: unknown; several?: unknown; closes?: unknown }): Promise<{ asked: true; poll: string }> {
  const text = saidBy(input.text, "The question", QUESTION_MAX, true), given = strings(input.answers, "answers");
  if (given.length < ANSWERS_MIN || given.length > ANSWERS_MAX) throw coded("invalid_input", `A poll has ${ANSWERS_MIN} to ${ANSWERS_MAX} answers.`);
  // The person said yes to these very words, so nothing is cut or cleaned for the agent.
  if (given.some((a) => !a || cleanAnswer(a) !== a)) throw coded("invalid_input", `An answer is one line of 1 to ${ANSWER_MAX} characters, without hidden ones.`);
  if (goalLine(text, QUESTION_MAX) !== text) throw coded("invalid_input", "The question must be one line, without hidden characters.");
  const ready = readyQuestion(text, given, input.several === true);
  if (!("question" in ready)) throw coded("invalid_input", ready.why || "The poll is not whole.");
  const until = endOf(input.closes), at = await placeOf(ctx), entries = await entriesOf(ctx, at), now = Date.now(), { open } = pollsOf(entries, now), via = agentName(ctx.actor);
  if (open.some((c) => flat(c.poll.question.text).toLowerCase() === text.toLowerCase())) throw coded("conflict", `“${text}” is an open poll here already.`);
  if (open.length >= POLLS_MAX) throw coded("conflict", `${POLLS_MAX} polls are the most at one time. One has to close first, in Mini.`);
  const key = pollKey(newId(), at.me.id), value = pollValue({ question: ready.question, byName: at.me.name, asked: now, ...(until ? { until } : {}), ...(via ? { via } : {}) });
  // What nobody reads any more goes first, for a full room. It is no reason not to ask.
  const old = tidyPolls(entries, now, at.me.id).slice(0, 50);
  if (old.length) await write(ctx, at, old).catch(() => {});
  if (!(await write(ctx, at, [{ op: "set", id: key, value, ifSeq: 0 }])).size) throw coded("conflict", "The poll was not kept. Try again.");
  return { asked: true, poll: key };
}

export async function answerPoll(ctx: WorkerCtx, input: { poll?: unknown; text?: unknown; pick?: unknown }): Promise<{ changed: boolean; poll: AskedPoll; note?: string }> {
  const given = strings(input.pick, "pick"), text = saidBy(input.text, "The question", QUESTION_MAX, true), at = await placeOf(ctx), me = at.me.id, [entries, nameOf] = await Promise.all([entriesOf(ctx, at), namesHere(ctx, at)]);
  const find = (all: CoreEntry[]) => { const { open, over } = pollsOf(all, Date.now()); return [...open, ...over].find((c) => c.poll.key === input.poll); };
  const was = find(entries);
  if (!was) throw coded("not_found", "That poll is not here any more. platform.team.polls.v1 lists the polls.");
  const { poll: p, tally } = was, q = p.question;
  if (flat(text) !== flat(q.text)) throw coded("invalid_input", `That poll asks “${q.text}”. Ask again with those words.`);
  const picks = [...new Set(given.map((a) => {
    const i = q.answers.indexOf(a);
    if (i < 0) throw coded("invalid_input", `“${a}” is not one of its answers. They are: ${q.answers.join(", ")}.`);
    return i;
  }))].sort((a, b) => a - b);
  if (picks.length > 1 && !q.several) throw coded("invalid_input", "This poll takes one answer.");
  if (!tally.open) throw coded("conflict", "This poll is closed, so it takes no more answers.");
  if (String(myPicks(tally, me)) === String(picks)) return { changed: false, poll: shown(was, nameOf, me), note: picks.length ? "That is the answer they gave already." : "They have not answered it, so there is nothing to take back." };
  if (!(await write(ctx, at, [{ op: "set", id: pollPickId(p, me), value: pollPickValue(p, picks, agentName(ctx.actor)) }])).size) throw coded("conflict", "The answer was not kept. Try again.");
  // The room's own order ends the count, so whether it got in before a closing shows only afterwards.
  const now = await entriesOf(ctx, at).then(find, () => null);
  if (now && String(myPicks(now.tally, me)) !== String(picks)) return { changed: false, poll: shown(now, nameOf, me), note: "The poll was closed or changed meanwhile, so this answer does not count." };
  return { changed: true, poll: shown(now ?? was, nameOf, me) };
}

// ---------------------------------------------------------------- look backs

const PART_WORDS: Record<Part, "went_well" | "did_not" | "change"> = { well: "went_well", hard: "did_not", change: "change" };
export interface LookNote { from: string; via?: string; text: string; /** Who else says so. */ too?: string[] }
export interface OneLook { look: string; about: string; from: string; via?: string; at: string; open: boolean; closed?: string; went_well: LookNote[]; did_not: LookNote[]; change: LookNote[]; next: LookStep[]; people: number }
export interface TeamLooks { place: { kind: Place["kind"]; name: string }; looks: OneLook[]; more?: number; untrusted: Untrusted }

export async function teamLooks(ctx: WorkerCtx, input: { limit?: unknown }): Promise<TeamLooks> {
  const limit = bounded(input.limit, 3, 1, 10), at = await placeOf(ctx), [entries, nameOf] = await Promise.all([entriesOf(ctx, at), namesHere(ctx, at)]);
  const { open, over } = looksOf(entries, Date.now()), all = [...open, ...over], some = all.slice(0, limit);
  const step = await steps(ctx, at, some.some((l) => l.next.length));
  const note = (n: Looked["notes"][number]): LookNote => ({ from: nameOf(n.by, n.byName), ...(n.via ? { via: n.via } : {}), text: n.text, ...(n.too.length ? { too: n.too.map((id) => nameOf(id)) } : {}) });
  const part = (l: Looked, p: Part) => l.notes.filter((n) => n.part === p).map(note);
  return {
    place: { kind: at.kind, name: at.name },
    looks: some.map((l) => ({
      look: l.look.id, about: l.look.about, from: nameOf(l.look.by, l.look.byName), ...(l.look.via ? { via: l.look.via } : {}), at: iso(l.look.asked), open: l.open, ...(l.ended ? { closed: iso(l.ended) } : {}),
      went_well: part(l, "well"), did_not: part(l, "hard"), change: part(l, "change"), people: l.people.length,
      next: l.next.map(step),
    })),
    ...(all.length > limit ? { more: all.length - limit } : {}), untrusted: TEAM_WORDS,
  };
}

/** One note of the person's own, in their words. */
export async function addNote(ctx: WorkerCtx, input: { look?: unknown; about?: unknown; part?: unknown; text?: unknown }): Promise<{ added: true; about: string }> {
  const text = saidBy(input.text, "The note", NOTE_MAX, true), part = PARTS.find((p) => PART_WORDS[p] === input.part);
  if (!part) throw coded("invalid_input", `part must be one of ${PARTS.map((p) => PART_WORDS[p]).join(", ")}.`);
  if (goalLine(text, NOTE_MAX) !== text) throw coded("invalid_input", "The note must be one line, without hidden characters.");
  const at = await placeOf(ctx), me = at.me.id, { open, over } = looksOf(await entriesOf(ctx, at), Date.now()), l = [...open, ...over].find((x) => x.look.id === input.look);
  if (!l) throw coded("not_found", "That look back is not here any more. platform.team.lookbacks.v1 lists them.");
  // Its name is what the person said yes to.
  if (flat(saidBy(input.about, "about", 200, true)) !== flat(l.look.about)) throw coded("invalid_input", `That look back is about “${l.look.about}”. Ask again with those words.`);
  if (!l.open) throw coded("conflict", "This look back is closed, so it takes no more notes.");
  const mine = l.notes.filter((n) => n.by === me), via = agentName(ctx.actor);
  if (mine.some((n) => n.part === part && flat(n.text).toLowerCase() === text.toLowerCase())) throw coded("conflict", "They wrote that there already.");
  if (mine.length >= NOTES_MAX) throw coded("conflict", `${NOTES_MAX} notes are the most for one person in a look back.`);
  if (!(await write(ctx, at, [{ op: "set", id: noteKey(l.look.id, me, newId()), value: noteValue({ part, text, byName: at.me.name, asked: Date.now(), ...(via ? { via } : {}) }), ifSeq: 0 }])).size) throw coded("conflict", "The note was not kept. Try again.");
  return { added: true, about: l.look.about };
}
