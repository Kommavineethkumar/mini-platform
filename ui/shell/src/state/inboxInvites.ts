// "Are you coming?" in the inbox: the events a teammate put this person on, in the Schedule of a workspace or project, that they have
// not answered yet. An invitation is only an entry in Schedule, so nobody is told of it who does not open Schedule: whoever comes in
// now and then would miss it. It is the same with "Ask which time suits", which offers times for an event to be. The inbox lists them with the polls (inboxEveryone.ts), which says which places count and when they are
// read; what waits, by Schedule's own rules, is inboxInvitesLogic.ts.
import { computed, signal } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import * as MINI from "@mini/types/appIds";
import type { CoreEntry, CoreOp } from "@mini/types/coreRoom";
import type { Answer } from "../../../../apps/schedule/src/replies";
import { readTeamRoom, roomClosed, writeTeamRoom } from "./coreRooms";
import { whyNotKept } from "./firstStepsStore";
import type { Invite, TimeAsk } from "./inboxInvitesLogic";
import { starterAppHere } from "./starters";
import { selfWindowId } from "./runtimeBus";

export type { Invite, TimeAsk } from "./inboxInvitesLogic";

const ROOM = "schedule", REPLIES = "schedule-replies", WHICH = "schedule-which-time";
/** The rooms of Schedule that say who is asked, when, and who answered, as an event of the Portal names them. */
export const INVITE_ROOMS: ReadonlySet<unknown> = new Set([ROOM, REPLIES, WHICH].map((r) => `${MINI.schedule}/${r}`));

interface Read { events: readonly CoreEntry[]; replies: readonly CoreEntry[]; which: readonly CoreEntry[] }
const read = signal<ReadonlyMap<string, Read>>(new Map());
const logic = signal<typeof import("./inboxInvitesLogic") | null>(null);
const put = (key: string, to: Read | null): void => { const next = new Map(read.peek()); if (to) next.set(key, to); else next.delete(key); read.value = next; };

export const invitesHere = computed(() => starterAppHere(MINI.schedule));

/** Reads a place's Schedule. One that is not this person's to see is forgotten; out of reach, what is known stays. */
export async function readInvites(scope: CollabScope): Promise<Read | null> {
  if (!invitesHere.peek()) return null;
  try {
    const [events, which] = await Promise.all([readTeamRoom(scope, MINI.schedule, ROOM), readTeamRoom(scope, MINI.schedule, WHICH)]);
    const to = { events, which, replies: events.length ? await readTeamRoom(scope, MINI.schedule, REPLIES) : [] };
    if (events.length || which.length) logic.value ??= await import("./inboxInvitesLogic");
    put(scope.key, to);
    return to;
  } catch (e) { if (roomClosed(e)) put(scope.key, null); return null; }
}

/** What waits for this person in a place, as last read. */
export function invitesOf(scope: CollabScope, t: number): Invite[] {
  const at = read.value.get(scope.key), self = scope.self;
  return at && self && logic.value && invitesHere.value ? logic.value.invitesIn(at.events, at.replies, { id: self.id, name: self.name }, t, at.which) : [];
}
/** The questions about a time that wait for this person in a place, as last read. */
export function timesOf(scope: CollabScope, t: number): TimeAsk[] {
  const at = read.value.get(scope.key), self = scope.self;
  return at && self && logic.value && invitesHere.value ? logic.value.timesIn(at.which, at.events, { id: self.id, name: self.name }, t) : [];
}

const session = `invites-${selfWindowId()}`.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 100);
const TRIES = 3;
const GONE = "This event was changed or taken out.";
const OVER = "This question is over: a time was chosen, or it was withdrawn.";
const AWAY = "Mini cannot reach your team right now. Try again when you are connected.";

type Logic = typeof import("./inboxInvitesLogic");
type Answered = { why?: string; gone?: boolean; back?: () => Promise<string | null> };
/** Writes an answer in Schedule itself. `back` takes it back as it was before; `why` says what stopped it, `gone` that there is nothing left to answer. */
async function answer(scope: CollabScope, room: string, over: string, opsOf: (at: Read, rules: Logic, me: { id: string; name: string }) => { ops: CoreOp[]; back: CoreOp[] } | null): Promise<Answered> {
  const me = scope.self && { id: scope.self.id, name: scope.self.name };
  const write = async (ops: CoreOp[]) => (await writeTeamRoom(scope, MINI.schedule, room, session, ops))?.rejected.length === 0;
  try {
    for (let n = 0; me && n < TRIES; n++) {
      const now = await readInvites(scope), rules = logic.peek();
      if (!now || !rules) return { why: AWAY };
      const w = opsOf(now, rules, me);
      if (!w) return { why: over, gone: true };
      // Answered in another window at the same moment: read again, and this answer, which came last, counts.
      if (!(await write(w.ops))) continue;
      await readInvites(scope);
      return { back: async () => { try { await write(w.back); await readInvites(scope); return null; } catch (e) { return whyNotKept(e, scope).message; } } };
    }
    return { why: "Your answer changed somewhere else at the same time. Try again." };
  } catch (e) { return { why: whyNotKept(e, scope).message }; }
}
/** Answers an invitation. */
export const answerInvite = (scope: CollabScope, i: Invite, said: Answer): Promise<Answered> => answer(scope, REPLIES, GONE, (at, rules, me) => rules.answerOps(at.events, at.replies, i, said, me));
/** Answers which of the offered times work; none picked says that none does. */
export const answerTimes = (scope: CollabScope, q: TimeAsk, picked: readonly number[]): Promise<Answered> => answer(scope, WHICH, OVER, (at, rules, me) => rules.timesOps(at.which, at.events, q, picked, me, Date.now()));

/** For tests: forget everything this window holds. */
export function resetInvitesForTests(): void { read.value = new Map(); }
