// "Join meeting" as an action (schedule.event.join.v1): which event it joins, what it does for a live session or a link, and
// how a press that arrives before the screen is ready is answered. No screen and no `mini` here: App.tsx supplies the
// pieces that need them (the join of a live session, the check that an entry is still the one that was drawn, the Browser),
// so the decisions are plain functions.
import { isJoinLink, statusOf, type Occurrence } from "./model";
import { openLinksMessage, type OpenedLinks } from "./openLinks";

export const JOIN_ACTION = "schedule.event.join.v1";
export const CHANGED = "This event changed. Review it before joining.";
const NO_CALL = "This event has no call to join.";
const NO_EVENT = "Schedule has no event like that.";
const ID_MAX = 200;

/** `joined` means Mini was asked to open the session or the link; it does not say the screen showed up. */
export type JoinAnswer = { joined: boolean; message?: string };

const no = (message: string): JoinAnswer => ({ joined: false, message });

/** A live session is shared, so an Only me event never has one; a link has to be https. */
const hasCall = (o: Occurrence): boolean => (!o.private && !!o.value.live) || isJoinLink(o.value.link);

const byStart = (a: Occurrence, b: Occurrence): number => a.value.start - b.value.start || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The occurrence to join, or one plain sentence for why there is none. Without an id it is what the Join button on the
 * screen would join: the first event that is on now or about to start and has a call. With an id it is that event's
 * occurrence that is on now, or else the soonest one about to start.
 */
export function pickJoinable(occurrences: Occurrence[], id: string | undefined, now: number): { occ: Occurrence } | { message: string } {
  const sorted = [...occurrences].sort(byStart);
  if (id === undefined) {
    const found = sorted.find((o) => statusOf(o.value, now) !== "past" && statusOf(o.value, now) !== "upcoming" && hasCall(o));
    return found ? { occ: found } : { message: "Nothing is about to start." };
  }
  const mine = sorted.filter((o) => o.eventId === id);
  if (mine.length === 0) return { message: NO_EVENT };
  const found = mine.find((o) => statusOf(o.value, now) === "live") ?? mine.find((o) => statusOf(o.value, now) === "soon");
  if (!found) return { message: mine.every((o) => statusOf(o.value, now) === "past") ? "This event is over." : "This event is not about to start yet." };
  return hasCall(found) ? { occ: found } : { message: NO_CALL };
}

export interface JoinDeps {
  /** Joins a live session, with its own review that the event is unchanged and its own guard against a second press. */
  join(o: Occurrence): Promise<JoinAnswer>;
  /** The entry on the screen is still the one this occurrence was drawn from. */
  linkIsCurrent(o: Occurrence): boolean;
  openLinks(urls: string[], name: string, current: () => boolean): Promise<OpenedLinks>;
}

/** Joins one occurrence: its live session in Mini, or else its https link in Browser. Never joins an Only me event as a session. */
export async function joinOccurrence(o: Occurrence, deps: JoinDeps): Promise<JoinAnswer> {
  if (!o.private && o.value.live) return deps.join(o);
  const link = o.value.link;
  if (!isJoinLink(link)) return no(NO_CALL);
  if (!deps.linkIsCurrent(o)) return no(CHANGED);
  const r = await deps.openLinks([link], o.value.title, () => deps.linkIsCurrent(o));
  if (r.stale) return no("Schedule changed while the link was opening. Try again.");
  const message = openLinksMessage(r);
  return { joined: r.opened > 0, ...(message ? { message } : {}) };
}

/** What App binds while an open schedule is on screen: null means it is not ready (still opening, or no schedule in scope). */
export type Joiner = (id: string | undefined) => Promise<JoinAnswer | null>;

let bound: Joiner | null = null;
export const bindJoiner = (fn: Joiner | null): void => { bound = fn; };

/** The input is an event id or nothing; anything else is answered without asking the screen. */
function idOf(input: unknown): { id: string | undefined } | null {
  if (input === undefined || input === null) return { id: undefined };
  if (typeof input !== "object" || Array.isArray(input)) return null;
  const id = (input as { id?: unknown }).id;
  if (id === undefined) return { id: undefined };
  return typeof id === "string" && id.length > 0 && id.length <= ID_MAX ? { id } : null;
}

/** How a wait for the open screen ended: its answer, the screen still not ready, or a failure (never the error itself). */
export type Waited<A> = { answer: A } | { notReady: true } | { failed: true };

/**
 * Asks the open screen until it answers, for up to `waitMs` (an action that arrives right after Mini opens Schedule can come
 * first). `ask` returns null while the screen is not ready. Never throws: a failure is `{ failed: true }`.
 */
export async function waitForScreen<A>(ask: () => Promise<A | null>, waitMs = 4000, pollMs = 50): Promise<Waited<A>> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      const answer = await ask();
      if (answer) return { answer };
    } catch {
      return { failed: true };
    }
    if (Date.now() >= deadline) return { notReady: true };
    await new Promise<void>((resolve) => setTimeout(resolve, pollMs));
  }
}

/**
 * Answers a press of "Join meeting". It waits up to `waitMs` for the screen to be ready (a press right after Mini opens
 * Schedule can come first), and it never throws: a failure is one plain sentence, not the error text.
 */
export async function runJoin(input: unknown, waitMs = 4000, pollMs = 50): Promise<JoinAnswer> {
  const parsed = idOf(input);
  if (!parsed) return no(NO_EVENT);
  const waited = await waitForScreen(() => (bound ? bound(parsed.id) : Promise.resolve(null)), waitMs, pollMs);
  if ("answer" in waited) return waited.answer;
  return no("failed" in waited ? "Could not join. Try again." : "Schedule is still opening. Try again in a moment.");
}

/**
 * `runJoin` for a press from a surface that drops the answer (the sidebar and the Dashboard run the action and show nothing
 * of its output): a refusal is said once, in its own plain sentence, through `say`. A join that worked says nothing, and the
 * answer is returned unchanged either way.
 */
export async function joinAndSay(input: unknown, say: (text: string) => void, waitMs?: number): Promise<JoinAnswer> {
  const answer = await runJoin(input, waitMs);
  if (!answer.joined && answer.message) say(answer.message);
  return answer;
}
