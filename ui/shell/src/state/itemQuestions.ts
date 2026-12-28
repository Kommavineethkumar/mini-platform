// Questions with answers to pick, the shell's side (docs/design/collaboration-framework.md, "A question with answers"): the core room
// `picks` of the discussion on screen, kept live for as long as the sheet is up, and what a person does with a question: ask it, pick,
// close it. Loaded with the sheet. The rules are itemQuestionLogic.ts; the message itself goes the way of any comment (itemThread.ts).
import { signal } from "@preact/signals";
import type { Person } from "@mini/sdk/conversations";
import type { CollabScope, Message, MiniEvent } from "@mini/types";
import { HostError, explain } from "../api/client";
import { parseCoreDoc, readCoreRoom, roomClosed, writeCoreRoom, type CoreOp } from "./coreRooms";
import { eventIn } from "./itemDiscussions";
import { afterRead, missedOps, patchEntries, startedOver } from "./itemDiscussionsLogic";
import { LOOKS_GOOD, QUESTION_SUBJECT, askId, askValue, askedElsewhere, decidedLine, endedOf, goneOps, isEndedAsk, isLook, lateOps, lookQuestion, openQuestionWords, parsePickSlot, parseQuestion, pickId, pickValue, questionBody, tallyOf, tidyOps, waiting, winnerOf, type Question, type Slot } from "./itemQuestionLogic";
import { itemMoment } from "./sharedItems";
import { lastLook, lookOf, type Look } from "./itemLook";
import { lookUp, newClientId, sendWords, type Said, type Thread } from "./itemThread";
import { wireBody, withLinks, type PickedLink } from "./itemThreadLogic";
import { CORE } from "./layout";
import { selfWindowId } from "./runtimeBus";
import { eventTaps } from "./store";
import { changesTo } from "./teamActivity";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

// ---------------------------------------------------------------- the room, live

export interface Picks { scope: CollabScope; head: number; status: "loading" | "ready" | "failed"; entries: ReadonlyMap<string, Slot> }
export const picks = signal<Picks | null>(null);

function put(scope: CollabScope, change: Partial<Picks>): void {
  const cur = picks.peek();
  if (cur?.scope.key === scope.key) picks.value = { ...cur, ...change };
}

const reads = new Map<string, Promise<void>>();
export function loadPicks(scope: CollabScope): Promise<void> {
  const under = reads.get(scope.key);
  if (under) return under;
  const read = (async () => {
    const have = picks.peek(), since = have?.status === "ready" ? have.head : 0;
    const lost = () => { const now = picks.peek(); return now?.scope.key === scope.key && startedOver(since, now); };
    let again = false;
    try {
      const doc = await readCoreRoom(scope, "picks", since), cur = picks.peek();
      again = lost();
      if (again) return;
      if (doc && cur?.scope.key === scope.key) put(scope, { status: "ready", ...afterRead(cur, since, doc, parsePickSlot) });
    } catch (e) {
      again = lost();
      if (again) return;
      // Out of reach: what is known stays. No longer this person's to see: nothing.
      put(scope, { status: "failed", ...(roomClosed(e) ? { head: 0, entries: new Map() } : {}) });
    } finally { reads.delete(scope.key); if (again) await loadPicks(scope); }
  })();
  reads.set(scope.key, read);
  return read;
}
/** Something changed that a read under way may have missed: read once more after it. */
const readAgain = (scope: CollabScope): Promise<void> => reads.get(scope.key)?.then(() => loadPicks(scope)) ?? loadPicks(scope);

function onEvent(ev: MiniEvent): void {
  const r = picks.peek();
  if (!r) return;
  if (ev.type === "portal.resync" || ev.type === "events.lagged") {
    if (ev.type === "events.lagged" || !ev.account || ev.account === r.scope.account) void readAgain(r.scope);
    return;
  }
  if (ev.type !== "portal.collab.ops" || !isObj(ev.target) || ev.target.id !== `${CORE}/picks` || !eventIn(ev, r.scope)) return;
  const ops = isObj(ev.data) && Array.isArray(ev.data.ops) ? ev.data.ops : null, doc = parseCoreDoc(ev.data);
  if (!ops || r.status !== "ready" || missedOps(r.head, doc, ops.length)) { void readAgain(r.scope); return; }
  put(r.scope, { head: Math.max(r.head, doc.head), entries: patchEntries(r.entries, doc, parsePickSlot) });
}

/** While a discussion of this place is on screen. Returns the undo. */
export function followPicks(scope: CollabScope): () => void {
  if (picks.peek()?.scope.key !== scope.key) picks.value = { scope, head: 0, status: "loading", entries: new Map() };
  eventTaps.add(onEvent);
  void loadPicks(scope);
  return () => { eventTaps.delete(onEvent); picks.value = null; making.value = new Map(); };
}

// ---------------------------------------------------------------- what is open

export interface Asked { m: Message; q: Question }
/** The messages on screen, and older ones that were found by themselves. */
const foundMessages = (t: Thread): Message[] => [...Object.values(t.looked).filter((m): m is Message => !!m && m !== "unread"), ...t.messages];

/** The open questions of the discussion on screen that wait for this person, newest first; older ones too, once they were found. */
export function waitingFor(t: Thread, now: number): { m: Message; q: Question }[] {
  const r = picks.value;
  if (r?.status !== "ready" || !t.canWrite || r.scope.key !== t.item.scope.key) return [];
  return waiting(foundMessages(t), r.entries.values(), t.item.scope.self?.id, now);
}
/** This person's own questions here that closed by themselves and that they have not been to see, newest first. */
export function endedFor(t: Thread, now: number): ReturnType<typeof endedOf> {
  const r = picks.value;
  return r?.status === "ready" && t.canWrite && r.scope.key === t.item.scope.key ? endedOf(foundMessages(t), r.entries.values(), t.item.scope.self?.id, now) : [];
}
/** When the next question of this discussion closes by itself. */
export const nextEnd = (t: Thread, now: number): number | undefined =>
  [...(picks.value?.entries.values() ?? [])].flatMap((s) => (s.kind === "ask" && s.conversation === t.conversation && !s.closed && s.until && s.until > now ? [s.until] : [])).sort((a, b) => a - b)[0];
/** They have been to see it: it counts as closed by hand, and is not brought up again. If that does not get in, it is, for a week. */
export function sawEnd(t: Thread, m: Message, q: Question): void {
  const s = picks.peek()?.entries.get(askId(m.id));
  if (s && isEndedAsk(s, t.item.scope.self?.id, Date.now())) void closeQuestion(t, m, q);
}
/** Open questions further back than the messages on screen that nobody has looked for yet. */
export function toLookFor(t: Thread, now: number): { id: string; seq: number }[] {
  const r = picks.value;
  return r?.status === "ready" && t.conversation && r.scope.key === t.item.scope.key ? askedElsewhere(t.conversation, r.entries.values(), (id) => Object.hasOwn(t.looked, id) || t.messages.some((m) => m.id === id), now, t.item.scope.self?.id) : [];
}
/** What the list says of the open questions of each discussion. Nothing until they are known. */
export const questionsIn = (scope: CollabScope, now: number): ReadonlyMap<string, string> => {
  const r = picks.value;
  return r?.status === "ready" && r.scope.key === scope.key ? openQuestionWords(r.entries.values(), now, scope.self?.id) : new Map();
};
/** Find them. What belongs to a question the discussion does not have goes, by someone who may write. */
export async function findAsked(t: Thread, list: readonly { id: string; seq: number }[]): Promise<void> {
  const gone = await lookUp(t.ref, list), slots = [...(picks.peek()?.entries.values() ?? [])];
  if (t.canWrite) await write(t.item.scope, list.filter((l) => gone.includes(l.id)).flatMap((l) => goneOps(l, slots))).catch(() => {});
}

/** The line a question gets among the decisions once it is closed: the question and the answer most people picked. Undefined for anything else. */
export function answeredLine(m: Message, nameOf: (address: string) => string): string | undefined {
  const q = parseQuestion(m), t = q && tallyOf(m, q, picks.peek()?.entries.values() ?? [], Date.now()), win = t && !t.open ? winnerOf(t) : null;
  return q && win !== null ? decidedLine(m, q, win, nameOf) : undefined;
}

// ---------------------------------------------------------------- writing

const session = `picks-${selfWindowId()}`.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 100);
/** The Portal takes this many changes in one request. */
const OPS = 50;

/** Write, and hold what the Portal took. The head stays: a change between ours and the last one read has still to arrive. */
async function write(scope: CollabScope, ops: readonly CoreOp[]): Promise<number> {
  let done = 0;
  for (let from = 0; from < ops.length; from += OPS) {
    const part = ops.slice(from, from + OPS), r = await writeCoreRoom(scope, "picks", session, part), cur = picks.peek();
    if (!r?.applied.length) continue;
    done += r.applied.length;
    if (cur?.scope.key !== scope.key) continue;
    const entries = new Map(cur.entries);
    for (const { i, seq } of r.applied) {
      const op = part[i];
      if (!op || (entries.get(op.id)?.seq ?? 0) >= seq) continue;
      if (op.op === "del") entries.delete(op.id);
      else entries.set(op.id, parsePickSlot({ id: op.id, value: op.value, seq, by: scope.self?.id ?? "", at: Date.now() }));
    }
    put(scope, { entries });
  }
  return done;
}

const NO_ANSWER = "Mini cannot reach your team right now. Try again when you are connected.";
function whyNot(e: unknown): string {
  if (!(e instanceof HostError)) return NO_ANSWER;
  if (e.status === 403) return "You can read this discussion but not write in it.";
  if (e.status === 413) return "This place cannot hold more answers. Close some older questions first.";
  return e.code === "upstream_error" ? NO_ANSWER : explain(e);
}

/** What this person pressed and the Portal has not answered yet, by question. */
export const making = signal<ReadonlyMap<string, readonly number[]>>(new Map());
const setMaking = (id: string, to: readonly number[] | null): void => { const next = new Map(making.peek()); if (to) next.set(id, to); else next.delete(id); making.value = next; };
const sending = new Map<string, Promise<string | null>>();
/** What still has to be sent, by question. Apart from `making`, which goes with the sheet: the last press counts after it was closed too. */
const wanted = new Map<string, readonly number[]>();

/** Pick these answers in place of what was picked before; none takes it back. Quick presses end as the last one. Null when done, else why not. */
export function pick(t: Thread, m: Message, to: readonly number[]): Promise<string | null> {
  const scope = t.item.scope, me = scope.self?.id;
  if (!me) return Promise.resolve(NO_ANSWER);
  setMaking(m.id, to); wanted.set(m.id, to);
  const under = sending.get(m.id);
  if (under) return under;
  const run = (async () => {
    try {
      for (;;) {
        const want = wanted.get(m.id);
        if (!want) return null;
        if (!(await write(scope, [{ op: "set", id: pickId(m.id, me), value: pickValue(m, want) }]))) return NO_ANSWER;
        if (wanted.get(m.id) === want) { said(t, m, want); return null; }
      }
    } catch (e) { return whyNot(e); } finally { sending.delete(m.id); wanted.delete(m.id); setMaking(m.id, null); }
  })();
  sending.set(m.id, run);
  return run;
}

/** A look was answered: a team's rules may go on from it. */
function said(t: Thread, m: Message, to: readonly number[]): void {
  const q = parseQuestion(m);
  if (q && isLook(m, q)) itemMoment(t.item, to.length ? { m: q.answers[to[0]] === LOOKS_GOOD ? "good" : "changes" } : null);
}

/** Close a question this person asked, as it stands on the Portal now. Null when done, else why not. */
export async function closeQuestion(t: Thread, m: Message, q: Question): Promise<string | null> {
  const scope = t.item.scope;
  try {
    await readAgain(scope);
    const r = picks.peek();
    if (r?.status !== "ready" || r.scope.key !== scope.key) return NO_ANSWER;
    // First, so that nothing that does not count is left when it is closed. It is no reason not to close.
    await write(scope, tidyOps(r.entries.values(), Date.now(), { m, q })).catch(() => {});
    const { people, until } = tallyOf(m, q, picks.peek()?.entries.values() ?? [], Date.now());
    return (await write(scope, [{ op: "set", id: askId(m.id), value: askValue(m, { people }, until) }])) ? null : NO_ANSWER;
  } catch (e) { return whyNot(e); }
}
/** Closed by mistake: open again, with what people had picked, until the time it had. */
export async function reopenQuestion(t: Thread, m: Message, until?: number): Promise<string | null> {
  try { return (await write(t.item.scope, [{ op: "set", id: askId(m.id), value: askValue(m, undefined, until && until > Date.now() ? until : undefined) }])) ? null : NO_ANSWER; } catch (e) { return whyNot(e); }
}
/** Another end for a question of one's own, or none. One that is over is open again, with the answers that counted. */
export async function moveEnd(t: Thread, m: Message, q: Question, until?: number): Promise<string | null> {
  const scope = t.item.scope;
  try {
    await readAgain(scope);
    const r = picks.peek();
    if (r?.status !== "ready" || r.scope.key !== scope.key) return NO_ANSWER;
    return (await write(scope, [...lateOps(m, q, r.entries.values(), Date.now()), { op: "set", id: askId(m.id), value: askValue(m, undefined, until) }])) ? null : NO_ANSWER;
  } catch (e) { return whyNot(e); }
}

// ---------------------------------------------------------------- asking, and the words kept for as long as the window lives

export interface AskDraft { text: string; people: Person[]; items?: PickedLink[]; answers: string[]; several: boolean; /** Which of `closeChoices` it closes at; none: when they close it. */ closes?: string; /** The send that failed: the same words go again as the same message. */ sent?: { body: string; clientId: string } }
const drafts = new Map<string, AskDraft>();
export const askDraft = (ref: string): AskDraft | undefined => drafts.get(ref);
export function keepAsk(ref: string, d: AskDraft | null): void { if (d && (d.text || d.answers.some(Boolean))) drafts.set(ref, d); else drafts.delete(ref); }

/** Send a question to the discussion. The words stay in the draft when it did not go. */
export async function ask(t: Thread, d: AskDraft, q: Question, until?: number): Promise<Said> {
  const body = questionBody({ ...q, text: wireBody(withLinks(q.text, d.items), d.people) }), clientId = d.sent?.body === body ? d.sent.clientId : newClientId();
  drafts.set(t.ref, { ...d, sent: { body, clientId } });
  return (await sendQuestion(t, d.people, body, clientId, () => drafts.delete(t.ref), until)).said;
}

async function sendQuestion(t: Thread, people: readonly Person[], body: string, clientId: string, gone: () => void, until?: number): Promise<{ said: Said; made?: Message }> {
  let made: Message | undefined;
  const said = await sendWords(t, people, body, clientId, (m) => { made = m; gone(); }, QUESTION_SUBJECT);
  if (made && parseQuestion(made)) {
    const m = made, slots = picks.peek()?.entries.values() ?? [];
    // Where the question is, so that it is found when many comments have come after it. Without it, it still stands in the discussion.
    const told = write(t.item.scope, [{ op: "set", id: askId(m.id), value: askValue(m, undefined, until) }, ...tidyOps(slots, Date.now())]).catch(() => 0);
    // The time is in that entry alone, so one that did not get in is said.
    if (until && said.ok && !(await told)) return { said: { ...said, warning: said.warning ?? "Asked, but it does not close by itself: Mini could not save the time. Close it when you have your answers." }, made };
  }
  return { said, made };
}

// ---------------------------------------------------------------- asking people to look at the item

const lookSends = new Map<string, { body: string; clientId: string }>();
/** Ask these people whether the item looks good. `instead`: one asked before, which this one takes the place of, so it is closed. `any`: one yes is enough. */
export async function askForLook(t: Thread, people: readonly Person[], note: string, instead?: Asked, any = false): Promise<Said> {
  const body = questionBody(lookQuestion(people.map((p) => p.address.slice(5)), note, any)), sent = lookSends.get(t.ref);
  // The same people and words again are the same message: a retry never tells them twice.
  const clientId = sent?.body === body ? sent.clientId : newClientId();
  lookSends.set(t.ref, { body, clientId });
  const { said, made } = await sendQuestion(t, people, body, clientId, () => lookSends.delete(t.ref));
  if (made && instead && tallyOf(instead.m, instead.q, picks.peek()?.entries.values() ?? [], Date.now()).open) void closeQuestion(t, instead.m, instead.q);
  return said;
}

/** The look asked for last in the discussion on screen, and how it stands. Null when there is none, or it cannot be told. */
export function lookOn(t: Thread, now: number): (Asked & { look: Look }) | null {
  const r = picks.value;
  if (r?.scope.key !== t.item.scope.key || !(r.status === "ready" || r.entries.size)) return null;
  const last = lastLook(foundMessages(t));
  if (!last) return null;
  const look = lookOf(last.m, last.q, r.entries.values(), changesTo(t.item), now);
  return look && { ...last, look };
}

/** What this person came to answer: the look that waits for them, else the one asked for last. Null until it is known. */
export function lookToAnswer(t: Thread, now: number): Message | null {
  return waitingFor(t, now).find((w) => isLook(w.m, w.q))?.m ?? (toLookFor(t, now).length ? null : lookOn(t, now)?.m ?? null);
}

/** For tests: what this window holds. */
export function resetQuestionsForTests(): void { picks.value = null; making.value = new Map(); reads.clear(); sending.clear(); wanted.clear(); drafts.clear(); lookSends.clear(); }
