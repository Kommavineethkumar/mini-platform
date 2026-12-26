// Telling the team about the person's own live walkthrough, and what teammates have open now. What travels and what is believed is in
// core/walkthroughCall.ts, the walkthrough itself in walkthroughRoom.ts and ui/Walkthrough.tsx.
import { computed, signal } from "@preact/signals";
import { CALL_AGAIN_MS, callId, callTitle, stillCalling, walkKey, type WalkCall } from "./core/walkthroughCall";
import { askMini, TEAM_CLOSED, teamHere, teamPagesStatus, teamWalks, teamWhy } from "./teamPages";
import { walkItem } from "./ui/walkthroughState";
import type { WalkthroughInvite } from "./walkthroughRoom";

const clock = signal(Date.now());
/** The walkthroughs that can be joined now. `watchCalls` keeps the time. */
export const walksNow = computed(() => teamWalks.value.filter((c) => stillCalling(c, Math.max(clock.value, 0))));
/** While something shows `walksNow`: a presenter who is gone without a word goes from the screen too. */
export function watchCalls(): () => void {
  clock.value = Date.now();
  const t = setInterval(() => { clock.value = Date.now(); }, 30_000);
  return () => clearInterval(t);
}

/** The room the person's own walkthrough is open to the team from, or null. */
export const calledRoom = signal<string | null>(null);
let beat: ReturnType<typeof setInterval> | undefined;

const say = (at: NonNullable<ReturnType<typeof teamHere>>, room: string, title: string) => {
  const by = { id: at.self?.id ?? "", name: at.self?.name ?? "" };
  const call: WalkCall = { v: 1, room, title: callTitle(title), at: Date.now(), by };
  return at.room.update(callId(by.id), call);
};

/** Whether this walkthrough can be told of here: the team's room is open, may be written, and is of the same workspace or project. */
export const canCall = (scopeKey: string): boolean => teamPagesStatus.value === "ready" && teamHere()?.room.scope.key === scopeKey;

/** Open the walkthrough to the whole team. Answers why it did not happen, or null. */
export async function callTeam(invite: WalkthroughInvite, title: string): Promise<string | null> {
  const at = teamHere();
  if (!at?.self || at.self.id !== invite.presenter) return TEAM_CLOSED;
  calledRoom.value = invite.room;
  try { await say(at, invite.room, title); } catch (e) {
    if (calledRoom.peek() === invite.room) calledRoom.value = null;
    return teamWhy(e, "The team was not told.");
  }
  // Closed again, or over, while it was on its way.
  if (calledRoom.peek() !== invite.room) { void at.room.remove(callId(at.self.id)).catch(() => {}); return null; }
  clearInterval(beat);
  beat = setInterval(() => {
    const now = teamHere();
    // One that did not go is said again a minute later.
    if (now?.self?.id === invite.presenter && now.room === at.room) void say(now, invite.room, title).catch(() => {});
  }, CALL_AGAIN_MS);
  return null;
}

/** Close it to the team again: who is in stays in, nobody new comes by themselves. */
export function hangUp(): void {
  clearInterval(beat);
  beat = undefined;
  if (calledRoom.peek() === null) return;
  calledRoom.value = null;
  const at = teamHere();
  if (at?.self) void at.room.remove(callId(at.self.id)).catch(() => { /* it is not believed for long */ });
}

/** Name the walkthrough to Mini and ask who to tell. The one picked gets a notice with a link that joins. */
export async function inviteTeammate(invite: WalkthroughInvite, title: string): Promise<void> {
  const key = walkKey(invite);
  if (!key) return;
  walkItem.value = { key, title: `Walkthrough: ${callTitle(title)}` };
  await askMini("handOver", () => walkItem.peek()?.key === key);
}
/** The walkthrough is over: nobody is told of it any more. */
export function forgetCall(): void { hangUp(); walkItem.value = null; }
