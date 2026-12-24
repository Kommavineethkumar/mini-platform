// Asks Schedule, Notes and Board what they hold with a person, for the page of that person (core/together.ts shapes it). Read
// by the person's own view through the read-only actions the manifest names, only while the view is on screen, and kept in this
// frame's memory for a minute at most: nothing is written anywhere.
import { mini } from "@mini/sdk";
import { canBeFound, emailsOf, eventAsks, gather, noteQueries, NOTES_LIMIT, restOf, TASKS_LIMIT, type Answer, type EventsAsk, type Gathered, type Why } from "./core/together";
import type { Contact } from "./types";

const EVENTS = "schedule.events.list.v1", SEARCH = "notes.search.v1", TASKS = "teamboard.tasks.list.v1";
export const KEEP_MS = 60_000;
/** More answers for one stretch of days than this are not asked for. */
const RESTS = 3;

interface Kept { at: number; answer: Promise<Answer>; refused?: boolean }
const kept = new Map<string, Kept>();

const place = (): string => { const c = mini.context; return JSON.stringify([c?.account, c?.org, c?.workspace, c?.project]); };
const stopped = (): DOMException => new DOMException("This page has moved on.", "AbortError");
const check = (signal: AbortSignal | undefined): void => { if (signal?.aborted) throw stopped(); };

const REFUSED = new Set(["forbidden", "denied_by_rule", "request_denied", "request_expired", "capability_not_granted", "capability_not_declared"]);
function whyOf(e: unknown): Why {
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown };
  if (code === "not_found" && /installed/i.test(String(message))) return "absent";
  return REFUSED.has(String(code)) ? "refused" : "failed";
}
/** Board answers a name or address that is on nobody of this board with an error: that is no task, not a failure. */
const nobody = (e: unknown): boolean => /nobody called|More than one person matches/i.test(String((e as { message?: unknown } | null)?.message ?? ""));

/** One action, once a minute for the same question. A question that waits for the person's word in Requests is not waited for. */
function ask(action: string, input: Record<string, unknown>): Promise<Answer> {
  const key = `${place()} ${action} ${JSON.stringify(input)}`, had = kept.get(key);
  if (had) return had.answer;
  const entry: Kept = { at: Date.now(), answer: Promise.resolve().then(() => mini.invoke(action, input)).then((r): Answer => {
    if (r.status === "ok") return { ok: true, value: r.output };
    if (r.status === "denied") throw r.error;
    return { ok: false, why: "refused" };
  }).catch((e: unknown): Answer => (action === TASKS && nobody(e) ? { ok: true, value: { tasks: [] } } : { ok: false, why: whyOf(e) })) };
  kept.set(key, entry);
  void entry.answer.then((a) => {
    if (a.ok) return;
    // Refused is kept, so that a rule that asks does not ask again each time the page is shown. Anything else may be tried again.
    if (a.why === "refused") entry.refused = true;
    else if (kept.get(key) === entry) kept.delete(key);
  });
  return entry.answer;
}

/** Resolves once the view is on screen. */
function onScreen(signal: AbortSignal | undefined): Promise<void> {
  if (mini.visible) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let off = (): void => {};
    const end = (then: () => void) => { off(); signal?.removeEventListener("abort", stop); then(); };
    const stop = () => end(() => reject(stopped()));
    signal?.addEventListener("abort", stop);
    let now = false;
    off = mini.onActive((on) => { if (on) { now = true; end(resolve); } });
    if (now) off();
  });
}

/** The first question alone, then the others side by side: an app that is not here, or not allowed, is asked once and not five times. */
async function firstThenRest<T>(asks: readonly T[], signal: AbortSignal | undefined, one: (a: T) => Promise<Answer[]>): Promise<Answer[]> {
  const [first, ...rest] = asks;
  if (first === undefined) return [];
  const head = await one(first);
  if (!head[0]?.ok) return head;
  check(signal);
  return [...head, ...(await Promise.all(rest.map(one))).flat()];
}

async function stretch(asked: EventsAsk, signal: AbortSignal | undefined): Promise<Answer[]> {
  const answers: Answer[] = [];
  for (let next: EventsAsk | null = asked, n = 0; next; n++) {
    const a = await ask(EVENTS, { ...next });
    const rest: EventsAsk | null = a.ok ? restOf(next, a.value) : null;
    // What is still left after the last answer is said to be missing, not passed over.
    const cut = a.ok && !rest && (a.value as { truncated?: unknown } | null)?.truncated === true;
    answers.push(cut || (rest && n >= RESTS) ? { ok: true, value: { ...(a.ok ? (a.value as object) : {}), incomplete: true } } : a);
    check(signal);
    next = n < RESTS ? rest : null;
  }
  return answers;
}

export interface LoadOptions {
  /** Stops it: the promise rejects with an AbortError and nothing more is asked. */
  signal?: AbortSignal;
  /** Ask again, for a view that is shown once more. What was refused a moment ago is not. */
  fresh?: boolean;
}

/** Forgets every answer, refused ones too: "Try again". */
export const forgetTogether = (): void => kept.clear();

/**
 * What Mini holds with a person in this workspace. An app that is missing, refuses or fails is named in `missing` and never
 * takes the others with it. Rejects only with an AbortError: the caller stopped it, or the workspace changed on the way.
 */
export async function loadTogether(contact: Contact, { signal, fresh }: LoadOptions = {}): Promise<Gathered> {
  check(signal);
  await onScreen(signal);
  check(signal);
  const now = Date.now(), from = place();
  for (const [key, k] of kept) if (now - k.at > KEEP_MS || (fresh && !k.refused)) kept.delete(key);
  if (!canBeFound(contact)) return { rows: [], missing: [], more: 0, hidden: 0, partial: false };
  // A personal board has nobody on it but the person, so there is no one to look up by address.
  const shared = !!mini.context?.account && !mini.context.workspace?.startsWith("local:");
  const [events, notes, tasks] = await Promise.all([
    firstThenRest(eventAsks(now), signal, (a) => stretch(a, signal)),
    firstThenRest(noteQueries(contact), signal, async (query) => [await ask(SEARCH, { query, limit: NOTES_LIMIT })]),
    firstThenRest([{ limit: TASKS_LIMIT }, ...(shared ? emailsOf(contact).map((assignee) => ({ assignee, limit: TASKS_LIMIT })) : [])], signal, async (input) => [await ask(TASKS, input)]),
  ]);
  check(signal);
  if (place() !== from) throw stopped();
  const [board = { ok: false, why: "failed" } satisfies Answer, ...assigned] = tasks;
  return gather(contact, { events, notes, tasks: board, assigned }, Date.now());
}
