// Asks Schedule, Notes and Board what they hold with a person, for the page of that person (core/together.ts shapes it).
import { mini } from "@mini/sdk";
import { ask, askNow, check, forget, type LoadOptions, onScreen, place, stopped, sweep, whyOf } from "./ask";
import { canBeFound, emailsOf, eventAsks, gather, noteQueries, NOTES_LIMIT, ownAsk, restOf, TASKS_LIMIT, type Answer, type EventsAsk, type Gathered } from "./core/together";
import type { Contact } from "./types";

const EVENTS = "schedule.events.list.v1", SEARCH = "notes.search.v1", TASKS = "teamboard.tasks.list.v1";
/** The events only the person can see that name this contact. The person's yes to it: read while this page is open, no copy, no AI. */
const OWN = "schedule.with.person.v1";
const ALL = [EVENTS, SEARCH, TASKS];
/** More answers for one stretch of days than this are not asked for. */
const RESTS = 3;

/** Board answers a name or address that is on nobody of this board with an error: that is no task, not a failure. */
const nobody = (e: unknown): Answer | undefined =>
  /nobody called|More than one person matches/i.test(String((e as { message?: unknown } | null)?.message ?? "")) ? { ok: true, value: { tasks: [] } } : undefined;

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

/** Forgets every answer, refused ones too: "Try again". */
export const forgetTogether = (): void => forget(ALL);

/**
 * What Mini holds with a person in this workspace. An app that is missing, refuses or fails is named in `missing` and never
 * takes the others with it. Rejects only with an AbortError: the caller stopped it, or the workspace changed on the way.
 */
export async function loadTogether(contact: Contact, { signal, fresh }: LoadOptions = {}): Promise<Gathered> {
  check(signal);
  await onScreen(signal);
  check(signal);
  const now = Date.now(), from = place();
  sweep(ALL, fresh);
  if (!canBeFound(contact)) return { rows: [], missing: [], more: 0, hidden: 0, partial: false };
  // A personal board has nobody on it but the person, so there is no one to look up by address.
  const shared = !!mini.context?.account && !mini.context.workspace?.startsWith("local:");
  const [events, own, notes, tasks] = await Promise.all([
    firstThenRest(eventAsks(now), signal, (a) => stretch(a, signal)),
    // Asked each time and never put with the answers kept for a minute (ask.ts). A Schedule without it is as before: it says how many it left out.
    askNow(OWN, { ...ownAsk(contact, now) }).catch((e: unknown): Answer => ({ ok: false, why: whyOf(e) })),
    firstThenRest(noteQueries(contact), signal, async (query) => [await ask(SEARCH, { query, limit: NOTES_LIMIT })]),
    firstThenRest([{ limit: TASKS_LIMIT }, ...(shared ? emailsOf(contact).map((assignee) => ({ assignee, limit: TASKS_LIMIT })) : [])], signal, async (input) => [await ask(TASKS, input, nobody)]),
  ]);
  check(signal);
  if (place() !== from) throw stopped();
  const [board = { ok: false, why: "failed" } satisfies Answer, ...assigned] = tasks;
  return gather(contact, { events, own, notes, tasks: board, assigned }, Date.now());
}
