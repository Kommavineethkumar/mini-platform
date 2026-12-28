// Polls of the workspace or project in front (docs/design/collaboration-framework.md, "A poll for everyone"): asking one, picking, closing,
// and what Home says of them. What counts is sdk/types/teamPolls.ts; the room they are in is askedRoom.ts, which look backs share.
import { computed, signal } from "@preact/signals";
import type { CollabScope, Context } from "@mini/types";
import type { CoreEntry } from "@mini/types/coreRoom";
import { cleanAnswer, myPicks, readyQuestion, winnerOf, withMine } from "@mini/types/itemQuestion";
import { POLLS_MAX, canReopen, lateWith, madeKey, madeValue, parsePoll, pollKey, pollPickId, pollPickValue, pollValue, pollsOf, tidyPolls, type Counted, type Poll, type Polls } from "@mini/types/teamPolls";
import { RULE_VIA } from "@mini/types/teamRules";
import { askedNews, askedRoom, closesWithPlace, entriesNow, justAsked, nameIn, pressedOn, withName, writeAsked, type AskedRoom } from "./askedRoom";
import { audienceContext, lockedNow } from "./audience";
import { NotKept, whyNotKept } from "./firstStepsStore";
import { resolveContext, sameContext } from "./contextSwitch";
import { activeTeamScope } from "./itemDiscussions";
import type { Actor } from "./itemDiscussionsLogic";
import { outcomeWords } from "./itemQuestionLogic";
import { makeTask } from "./itemTask";
import { seenEnds } from "./seenEnds";
import { now } from "./sidebar";
import { randomWord } from "./starterValues";
import { placeName } from "./starters";
import { activeContext, contexts, isRuntimeWindow, switchContext, toast } from "./store";

/** The answers this person pressed and the Portal has not taken yet, by poll. */
const making = signal<ReadonlyMap<string, readonly number[]>>(new Map());
const setMaking = (key: string, to: readonly number[] | null): void => { const next = new Map(making.peek()); if (to) next.set(key, to); else next.delete(key); making.value = next; };

const mineToo = (c: Counted, scope: CollabScope, pressed: ReadonlyMap<string, readonly number[]>): Counted => {
  const to = pressed.get(c.poll.key);
  return to && scope.self && c.tally.open ? { ...c, tally: withMine(c.tally, scope.self.id, to) } : c;
};
/** The polls of a place, when that is the one in front; null until they are known. */
export function pollsHere(scope: CollabScope | null): (Polls & { status: AskedRoom["status"] }) | null {
  const r = askedRoom.value, pressed = making.value;
  void now.value;
  if (!r || !scope || r.scope.key !== scope.key || (r.status !== "ready" && !r.entries.size)) return null;
  const p = pollsOf(r.entries.values(), Date.now()), known = (c: Counted): Counted => ({ ...c, poll: { ...c.poll, byName: nameIn(scope, c.poll.by, c.poll.byName) } });
  return { status: r.status, open: p.open.map((c) => mineToo(known(c), scope, pressed)), over: p.over.map(known) };
}
/** Can this person answer? Someone who may only look can read what others picked. */
export const mayAnswer = (scope: CollabScope): boolean => scope.capabilities.canWrite && !!scope.self;
export const waitsForMe = (c: Counted, scope: CollabScope): boolean => mayAnswer(scope) && c.tally.open && !myPicks(c.tally, scope.self?.id).length;

// ------------------------------------------------------------------ on Home

/** What came of a poll stays on Home this long, or until "Got it". */
const TOLD_MS = 3 * 86_400_000;
/** Polls whose end this person has seen, on this computer. A poll that was opened again and closed again is news again. */
const seen = seenEnds("mini.polls.v1");
const mark = (scope: CollabScope, c: Counted): string => JSON.stringify([scope.account, scope.self?.id, scope.key, c.poll.key, c.poll.closed ? c.poll.seq : c.tally.until ?? 0]);
export const sawPolls = (scope: CollabScope, list: readonly Counted[]): void => seen.add(list.filter((c) => !c.tally.open).map((c) => mark(scope, c)));
export interface Shown { scope: CollabScope; /** Open, those that wait for this person first. */ open: Counted[]; told: Counted[] }
export const shownPolls = computed<Shown | null>(() => {
  const scope = activeTeamScope.value, p = pollsHere(scope), t = Date.now();
  if (!scope || !p) return null;
  const open = [...p.open].sort((a, b) => Number(waitsForMe(b, scope)) - Number(waitsForMe(a, scope)));
  // One nobody answered is news only for whoever asked.
  const told = p.over.filter((c) => t - (c.ended ?? 0) < TOLD_MS && !c.tally.lost && (c.tally.people > 0 || c.poll.by === scope.self?.id) && !seen.has(mark(scope, c)));
  return open.length || told.length ? { scope, open, told } : null;
});

// ------------------------------------------------------------------ the dialog

/** Only the place in front can be shown. Another one, from a line that was up before a switch, is named. */
export function inFront(scope: CollabScope): boolean {
  if (scope.key === activeTeamScope.peek()?.key) return true;
  toast(`This is in ${placeName(scope)}. Switch to it first.`, { icon: "warn" });
  return false;
}

/** Whose polls the dialog shows: at one of them, or with the form up. Null when it is closed. */
export const pollsSheet = signal<{ scope: CollabScope; at?: string; ask?: boolean } | null>(null);
export function openPolls(scope = activeTeamScope.peek(), how: { at?: string; ask?: boolean } = {}): void { if (scope?.self && inFront(scope)) pollsSheet.value = { scope, ...how }; }
/** An app led here, as a project's page does: `settings {section: "polls", at?}`, in the place it names. An older shell opens Settings. False: not this, or no team there. */
export function openPollsFor(params: unknown, context?: Context): boolean {
  if (!params || typeof params !== "object" || (params as { section?: unknown }).section !== "polls") return false;
  const at = (params as { at?: unknown }).at, show = (): void => openPolls(undefined, typeof at === "string" && at.length <= 200 ? { at } : {});
  const to = context && resolveContext(contexts.peek(), context);
  if (context && (!to || isRuntimeWindow)) return false;
  if (to && !sameContext(to, activeContext.peek())) { void switchContext(to).then(() => { if (sameContext(to, activeContext.peek())) show(); }, () => undefined); return true; }
  if (!activeTeamScope.peek()?.self) return false;
  show();
  return true;
}
export const closePolls = (): void => { pollsSheet.value = null; };

export interface PollDraft { /** The id it gets: asking again after an answer that was lost makes no second one. */ id: string; text: string; answers: string[]; several: boolean; /** Which of `closeChoices` it closes at; "": when they close it. */ closes: string }
/** What was typed, by place, for as long as the window lives. */
const drafts = new Map<string, PollDraft>();
export const draftIn = (scope: CollabScope): PollDraft | undefined => drafts.get(scope.key);
export function keepDraftIn(scope: CollabScope, d: PollDraft | null): void { if (d && (d.text.trim() || d.answers.some((a) => a.trim()))) drafts.set(scope.key, d); else drafts.delete(scope.key); }
/** Two that nobody has to type. */
export const YES_NO = ["Yes", "No"];

// ------------------------------------------------------------------ writing

const AWAY = "Mini cannot reach your team right now. Try again when you are connected.";
const MOVED = "This poll was changed in another window. Look at it again, then try once more.";
const GONE = "This poll is not here any more.";
const OVER = "This poll is closed, so it takes no more answers.";
async function fresh(scope: CollabScope): Promise<ReadonlyMap<string, CoreEntry>> {
  const entries = await entriesNow(scope);
  if (!entries) throw new NotKept(AWAY);
  return entries;
}
const isOf = (all: Iterable<CoreEntry>, key: string, t: number): Counted | undefined => { const p = pollsOf(all, t); return [...p.open, ...p.over].find((c) => c.poll.key === key); };
/** Ask everybody here. Gives the key of the poll. Throws `NotKept` with the reason. */
export async function askPoll(scope: CollabScope, d: Pick<PollDraft, "text" | "answers" | "several"> & { id?: string }, name: string, until?: number, via?: string): Promise<string> {
  const ready = readyQuestion(d.text, d.answers.map(cleanAnswer), d.several), id = d.id ?? randomWord(12), me = scope.self?.id;
  if (!("question" in ready) || !me) throw new NotKept(("why" in ready && ready.why) || "Write a question and at least two answers.");
  try {
    const entries = await fresh(scope), t = Date.now(), key = pollKey(id, me), had = entries.get(key);
    if (!had && pollsOf(entries.values(), t).open.length >= POLLS_MAX) throw new NotKept(`${POLLS_MAX} polls are the most at one time. One has to close first.`);
    // What nobody reads any more goes first. It is no reason not to ask.
    await writeAsked(scope, tidyPolls(entries.values(), t, me)).catch(() => {});
    if (!(await writeAsked(scope, [{ op: "set", id: key, value: pollValue({ question: ready.question, byName: name, asked: t, ...(until ? { until } : {}), ...(via ? { via } : {}) }), ifSeq: had?.seq ?? 0 }])).size) throw new NotKept(AWAY);
    return key;
  } catch (e) { throw whyNotKept(e, scope); }
}

const sending = new Map<string, Promise<string | null>>(), wanted = new Map<string, readonly number[]>();
/** Another window of the person may write in the same moment. After this many times something else is wrong. */
const TRIES = 5;
/**
 * Pick these answers in place of what was picked before; none takes it back. Quick presses end as the last one, and where several can
 * be picked, what another window of the person pressed stays. `from`: what stood picked where they pressed, for a place that is not in
 * front. Null when done, else why not.
 */
export function answerPoll(scope: CollabScope, poll: Poll, to: readonly number[], from: readonly number[] = []): Promise<string | null> {
  const me = scope.self?.id;
  if (!me) return Promise.resolve(AWAY);
  setMaking(poll.key, to); wanted.set(poll.key, to);
  const under = sending.get(poll.key);
  if (under) return under;
  const id = pollPickId(poll, me), here = askedRoom.peek(), mineIn = (all: Iterable<CoreEntry>) => { const c = isOf(all, poll.key, Date.now()); return { c, picks: c ? myPicks(c.tally, me) : [] }; };
  let was: readonly number[] = here?.scope.key === scope.key ? mineIn(here.entries.values()).picks : from;
  const run = (async () => {
    try {
      for (let tries = 0; tries < TRIES;) {
        const want = wanted.get(poll.key);
        if (!want) return null;
        // An answer written over one that counted would take that one along, so a poll that has closed is left alone.
        const entries = await fresh(scope), { c, picks } = mineIn(entries.values());
        if (!c?.tally.open) return c ? OVER : GONE;
        const to = poll.question.several ? pressedOn(was, want, picks).sort((a, b) => a - b) : want;
        if (!(await writeAsked(scope, [{ op: "set", id, value: pollPickValue(poll, to), ifSeq: entries.get(id)?.seq ?? 0 }])).size) { tries++; continue; }
        was = want;
        if (wanted.get(poll.key) !== want) continue;
        // Whether it got in before a closing shows only afterwards.
        const now = await entriesNow(scope), then = now && mineIn(now.values());
        if (wanted.get(poll.key) !== want) continue;
        return then?.c && !then.c.tally.open && String(then.picks) !== String(to) ? OVER : null;
      }
      return MOVED;
    } catch (e) { return whyNotKept(e, scope).message; } finally { sending.delete(poll.key); wanted.delete(poll.key); setMaking(poll.key, null); }
  })();
  sending.set(poll.key, run);
  return run;
}

/** Write over a poll of one's own as it is on the Portal now. */
async function change(scope: CollabScope, key: string, to: (poll: Poll, entries: ReadonlyMap<string, CoreEntry>) => Promise<unknown>): Promise<void> {
  try {
    const entries = await fresh(scope), e = entries.get(key), poll = e && parsePoll(e);
    if (!poll || poll.by !== scope.self?.id) throw new NotKept(GONE);
    const value = await to(poll, entries);
    if (!(await writeAsked(scope, [value === null ? { op: "del", id: key, ifSeq: poll.seq } : { op: "set", id: key, value, ifSeq: poll.seq }])).size) throw new NotKept(MOVED);
  } catch (e) { throw whyNotKept(e, scope); }
}
export const closePoll = (scope: CollabScope, key: string): Promise<void> => change(scope, key, async (p, entries) => {
  // What does not count goes first, so that the number it closes with is the number that stays.
  await writeAsked(scope, lateWith(p, entries.values(), Date.now())).catch(() => {});
  return pollValue({ ...p, closed: { people: isOf(entries.values(), key, Date.now())?.tally.people ?? 0 } });
});
/** Open again, with the answers that counted; until the time it had, when that is still to come. */
export const reopenPoll = (scope: CollabScope, key: string): Promise<void> => change(scope, key, async (p, entries) => {
  if (!canReopen(p, Date.now())) throw new NotKept("This poll was asked more than 30 days ago. Ask it again as a new one.");
  if (pollsOf(entries.values(), Date.now()).open.length >= POLLS_MAX) throw new NotKept(`${POLLS_MAX} polls are the most at one time. One has to close first.`);
  // An answer that came too late would count now.
  const late = lateWith(p, entries.values(), Date.now());
  if ((await writeAsked(scope, late)).size < late.length) throw new NotKept(MOVED);
  return pollValue({ ...p, closed: undefined, until: p.until && p.until > Date.now() ? p.until : undefined });
});
/** Take a poll of one's own out. What people picked stays for a while, so that `undo` puts back all of it. */
export async function dropPoll(scope: CollabScope, key: string): Promise<{ undo: () => Promise<void> }> {
  let was: unknown;
  await change(scope, key, async (p) => { was = p.value; return null; });
  return { undo: async () => { try { if (!(await writeAsked(scope, [{ op: "set", id: key, value: was, ifSeq: 0 }])).size) throw new NotKept(MOVED); } catch (e) { throw whyNotKept(e, scope); } } };
}

/** What a task made of a closed poll is called to start with: the question with its answer, when one is in front. */
export function taskWords(c: Counted): string { const won = winnerOf(c.tally); return won === null ? c.poll.question.text : `${c.poll.question.text} ${c.poll.question.answers[won]}`; }
/** What stands in a task or a note made of it: the question, and what people picked, as numbers. */
export const pollSource = (c: Counted): string => `From the poll “${c.poll.question.text}”. ${outcomeWords(c.poll.question, c.tally)}`;
/** Keep with a poll that a task was made of it. False when that did not arrive. */
export async function noteMade(scope: CollabScope, poll: Pick<Poll, "id">, task: { id: string; title: string }): Promise<boolean> {
  try { return !!scope.self && !!(await writeAsked(scope, [{ op: "set", id: madeKey(poll.id, scope.self.id, randomWord(10)), value: madeValue({ task: task.id, title: task.title }) }])).size; } catch { return false; }
}
/** The task this person made of a poll is taken back: the poll offers to make one again. */
export async function unnoteMade(scope: CollabScope, poll: string, task: string): Promise<void> {
  const c = pollsOf((await entriesNow(scope))?.values() ?? [], Date.now()), it = [...c.open, ...c.over].find((x) => x.poll.key === poll);
  const mine = (it?.made ?? []).filter((m) => m.task === task && m.by === scope.self?.id);
  if (mine.length) await writeAsked(scope, mine.map((m) => ({ op: "del", id: m.key })));
}
/** Make a task of what came out, and keep that it came from here. Null when it is made, else why not. One poll gets one, whoever presses. */
export async function makeOfPoll(scope: CollabScope, c: Counted, title: string, to: Actor | null): Promise<string | null> {
  const entries = await entriesNow(scope), is = entries && isOf(entries.values(), c.poll.key, Date.now()), first = is?.made?.[0];
  if (entries && !is) return GONE;
  if (is?.tally.open) return "This poll is open again, so nothing has come out of it yet.";
  if (first) return `${first.by === scope.self?.id ? "You have" : "A teammate has"} made a task of this poll already: “${first.title}”.`;
  const made = await makeTask(scope, { title, to, notes: pollSource(c) });
  if ("why" in made) return made.why;
  if (await noteMade(scope, c.poll, { id: made.id, title })) return null;
  // It is on the board: saying "not made" would make somebody do it twice.
  toast("The task is on the board, but this poll could not note it.", { icon: "warn" });
  return null;
}

// ------------------------------------------------------------------ while Home is not in front

/** How many Homes are on screen: a new poll shows there, so the line below would only say it twice. */
export const homesUp = { n: 0 };
/** A teammate asked something just now: one quiet line, with the way there. Not while Mini is locked or shown to others. */
function tell(scope: CollabScope, entries: readonly CoreEntry[]): void {
  const held = () => activeTeamScope.peek()?.key !== scope.key || pollsSheet.peek() || homesUp.n || lockedNow.peek() || audienceContext.peek().presenting || !mayAnswer(scope);
  if (held()) return;
  for (const e of entries) {
    const p = parsePoll(e);
    if (!p || p.by === scope.self?.id || p.closed || !justAsked(p)) continue;
    withName(scope, p.by, p.byName, (name) => { if (!held()) toast(`${p.via === RULE_VIA ? "A team rule" : name} asks: ${p.question.text}`, { icon: "chat", action: "Answer", onAction: () => openPolls(scope, { at: p.key }), private: true, alsoOnPage: true }); });
  }
}
let wired = false;
export function wirePolls(): void { if (!wired) { wired = true; askedNews.add(tell); closesWithPlace(pollsSheet, closePolls); } }

/** For tests: forget everything this window holds. */
export function resetPollsForTests(): void { making.value = new Map(); sending.clear(); homesUp.n = 0; wanted.clear(); drafts.clear(); pollsSheet.value = null; seen.again(); }
