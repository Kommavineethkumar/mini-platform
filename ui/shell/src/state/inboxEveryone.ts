// What teammates asked everybody in a workspace or project and this person has not answered yet: polls (pollsStore.ts) and look backs
// (lookBackStore.ts). The inbox lists them for every place of the team it shows (frame/InboxEveryone.tsx), and the bell counts them. A
// row goes when it is answered or written, when it closes, or when the person takes it out; Home keeps showing it. Beside these stand the
// events a teammate put this person on in Schedule, and the times they are asked about there (inboxInvites.ts), answered here the same way.
//
// The place in front is followed by askedRoom.ts. The others are read when the inbox opens, and again when something is asked there.
import { computed, effect, signal, untracked } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import * as MINI from "@mini/types/appIds";
import type { CoreEntry } from "@mini/types/coreRoom";
import { looksOf, type Looked } from "@mini/types/lookBacks";
import { pollsOf, type Counted } from "@mini/types/teamPolls";
import { RULE_VIA } from "@mini/types/teamRules";
import type { Answer } from "../../../../apps/schedule/src/replies";
import { askedRoom, entriesNow, nameIn, needNames } from "./askedRoom";
import { audienceContext, lockedNow } from "./audience";
import { scopeFor } from "./collabScope";
import { readCoreRoom, roomClosed } from "./coreRooms";
import { inboxOpen, inboxTeam } from "./inbox";
import { INVITE_ROOMS, answerInvite, answerTimes, invitesHere, invitesOf, readInvites, resetInvitesForTests, timesOf, type Invite, type TimeAsk } from "./inboxInvites";
import { activeTeamScope, eventIn } from "./itemDiscussions";
import { CORE } from "./layout";
import { openLooks, waitsForWords } from "./lookBackStore";
import { answerPoll, openPolls, waitsForMe } from "./pollsStore";
import { seenEnds } from "./seenEnds";
import { now } from "./sidebar";
import { connection, contexts, eventTaps, openView, switchContext, toast } from "./store";

type What = { kind: "poll"; poll: Counted } | { kind: "look"; look: Looked } | { kind: "invite"; invite: Invite } | { kind: "times"; times: TimeAsk };
export type EveryoneAsk = What & { key: string; scope: CollabScope; /** Who asks, by the name the place has for them. */ by: string; /** A team rule asks: nobody chose to, so whoever set it off is asked too. */ rule: boolean; via?: string | undefined; asked: number; until?: number | undefined };

// ------------------------------------------------------------------ what every place holds

type Entries = ReadonlyMap<string, CoreEntry>;
const rooms = signal<ReadonlyMap<string, Entries>>(new Map());
function keep(key: string, entries: Entries | null): void {
  const next = new Map(rooms.peek());
  if (entries) next.set(key, entries); else next.delete(key);
  rooms.value = next;
  if ([...sent.peek()].some((k) => k.startsWith(`everyone ${key} `))) sent.value = new Set([...sent.peek()].filter((k) => !k.startsWith(`everyone ${key} `)));
}

/** Every place of the team the inbox shows in which this person may answer. */
const places = computed<CollabScope[]>(() => {
  const tree = contexts.value, team = inboxTeam.value;
  const org = team && tree?.accounts.find((a) => a.id === team.account)?.orgs.find((o) => o.id === team.org);
  if (!tree || !team || !org) return [];
  const at = (workspace: string, project?: string) => scopeFor({ ...tree, active: { account: team.account, org: org.id, workspace, ...(project ? { project } : {}) } }, "team");
  return org.workspaces.flatMap((w) => [at(w.id), ...(w.projects ?? []).map((p) => at(w.id, p.id))]).filter((s): s is CollabScope => !!s?.self && s.kind !== "personal" && s.capabilities.canWrite);
});
const isFront = (scope: CollabScope): boolean => scope.key === activeTeamScope.peek()?.key;

/** One read of a place at a time; asked again meanwhile, it is read once more after it. */
const reading = new Map<string, { again: boolean }>();
async function readPlace(scope: CollabScope): Promise<void> {
  const under = reading.get(scope.key);
  if (under) { under.again = true; return; }
  const run = { again: false };
  reading.set(scope.key, run);
  try {
    do {
      run.again = false;
      try {
        const doc = await readCoreRoom(scope, "asked");
        if (doc) keep(scope.key, new Map(doc.entries.map((e) => [e.id, e])));
      } catch (e) { if (roomClosed(e)) keep(scope.key, null); /* out of reach: what is known stays */ }
    } while (run.again);
  } finally { reading.delete(scope.key); }
}
/** Places read at one time. */
const AT_ONCE = 4;
export async function refreshEveryone(): Promise<void> {
  // The polls of the place in front are followed already (askedRoom.ts); its Schedule is not.
  const left = places.peek().flatMap((s) => [...(isFront(s) ? [] : [() => readPlace(s)]), () => readInvites(s)]);
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let go = left.shift(); go; go = left.shift()) await go(); }));
}

// ------------------------------------------------------------------ what waits for this person

/** What was taken out of the inbox without an answer, on this computer. Opened again, or asked anew, it is another one. */
const skipped = seenEnds("mini.inbox.skipped.v1");
const markOf = (a: EveryoneAsk): string => JSON.stringify([a.key, a.scope.self?.id, a.kind === "poll" ? a.poll.poll.seq : a.kind === "look" ? a.look.look.seq : a.kind === "times" ? a.times.id : a.invite.start]);

/** The answers being sent, what stopped one, and what was answered from here while its place has not been read again. */
const sending = signal<ReadonlyMap<string, readonly number[]>>(new Map()), stopped = signal<ReadonlyMap<string, string>>(new Map()), sent = signal<ReadonlySet<string>>(new Set());
const having = <T>(at: { peek: () => ReadonlyMap<string, T> }, key: string, to: T | undefined): Map<string, T> => { const next = new Map(at.peek()); if (to === undefined) next.delete(key); else next.set(key, to); return next; };
/** How far an answer to a poll got: the answers under way, or why it was not taken. */
export const askState = (key: string): { sending?: readonly number[] | undefined; stopped?: string | undefined } => ({ sending: sending.value.get(key), stopped: stopped.value.get(key) });

function asksIn(scope: CollabScope, entries: Entries, t: number): EveryoneAsk[] {
  const me = scope.self?.id, all = [...entries.values()];
  const row = (x: { key: string; by: string; byName: string; asked: number; until?: number; via?: string }) => ({ key: `everyone ${scope.key} ${x.key}`, scope, by: nameIn(scope, x.by, x.byName), rule: x.via === RULE_VIA, via: x.via, asked: x.asked, until: x.until });
  return [
    ...pollsOf(all, t).open.map((poll): EveryoneAsk => ({ kind: "poll", poll, ...row(poll.poll) })).filter((a) => a.kind === "poll" && (waitsForMe(a.poll, scope) || sending.value.has(a.key))),
    ...looksOf(all, t).open.filter((l) => waitsForWords(l, scope)).map((look): EveryoneAsk => ({ kind: "look", look, ...row(look.look) })),
  ].filter((a) => (a.rule || byOf(a) !== me) && !sent.value.has(a.key) && !skipped.has(markOf(a)));
}
/** Who asks, by the id the Portal has for them. */
const byOf = (a: EveryoneAsk): string => (a.kind === "poll" ? a.poll.poll.by : a.kind === "look" ? a.look.look.by : a.kind === "times" ? a.times.asker.id : a.invite.host.id);
/** The events that wait for this person, the soonest first. */
const invitesAt = (scope: CollabScope, t: number): EveryoneAsk[] => invitesOf(scope, t).map((invite): EveryoneAsk => ({
  kind: "invite", invite, key: `invite ${scope.key} ${invite.eventId} ${invite.day}`, scope, by: nameIn(scope, invite.host.id, invite.host.name), rule: false, asked: invite.start, until: invite.start,
})).filter((a) => !skipped.has(markOf(a)));
/** The times this person is asked about, the soonest first. */
const timesAt = (scope: CollabScope, t: number): EveryoneAsk[] => timesOf(scope, t).map((times): EveryoneAsk => ({
  kind: "times", times, key: `times ${scope.key} ${times.id}`, scope, by: nameIn(scope, times.asker.id, times.asker.name), rule: false, asked: times.times[0]?.start ?? t, until: times.times[0]?.start,
})).filter((a) => !skipped.has(markOf(a)));
/** Events and times to answer, the soonest first, and then what was asked of everybody, the newest first. Nothing while Mini is locked or shown to others: the words are a teammate's. */
export const everyoneAsks = computed<EveryoneAsk[]>(() => {
  void now.value;
  const front = askedRoom.value, t = Date.now();
  if (lockedNow.value || audienceContext.value.presenting) return [];
  const invites = places.value.flatMap((scope) => [...invitesAt(scope, t), ...timesAt(scope, t)]).sort((a, b) => a.asked - b.asked || (a.key < b.key ? -1 : 1));
  return [...invites, ...places.value.flatMap((scope) => asksIn(scope, front?.scope.key === scope.key && (front.status === "ready" || front.entries.size) ? front.entries : rooms.value.get(scope.key) ?? new Map(), t))
    .sort((a, b) => b.asked - a.asked || (a.key < b.key ? -1 : 1))];
});
export const skipAsk = (a: EveryoneAsk): void => skipped.add([markOf(a)]);
/** It is in the inbox again. */
export const unskipAsk = (a: EveryoneAsk): void => skipped.drop(markOf(a));

// ------------------------------------------------------------------ answering, and opening

const list = new Intl.ListFormat("en", { style: "long", type: "conjunction" });
/** Answers a poll where it is listed. True once the Portal has it; else `askState` says why not. */
export async function answerAsk(a: EveryoneAsk, picked: readonly number[]): Promise<boolean> {
  if (a.kind !== "poll" || !picked.length || sending.peek().has(a.key)) return false;
  const { scope, key } = a, { poll } = a.poll;
  stopped.value = having(stopped, key, undefined);
  sending.value = having(sending, key, picked);
  const why = await answerPoll(scope, poll, picked), entries = await entriesNow(scope);
  if (entries && !isFront(scope)) keep(scope.key, entries);
  // Taken, but the place cannot be read again just now.
  if (!why && !entries) sent.value = new Set(sent.peek()).add(key);
  sending.value = having(sending, key, undefined);
  // Not taken, because it closed or went meanwhile: there is nothing left to answer.
  if (why && entries && !pollsOf(entries.values(), Date.now()).open.some((c) => c.poll.key === poll.key)) { toast(why, { icon: "warn", private: true }); return true; }
  if (why) { stopped.value = having(stopped, key, `Not sent. ${why}`); return false; }
  const undo = async () => {
    const no = await answerPoll(scope, poll, [], picked);
    if (no) { toast(`Not taken back. ${no}`, { icon: "warn" }); return; }
    sent.value = new Set([...sent.peek()].filter((k) => k !== key));
    if (!isFront(scope)) await readPlace(scope);
  };
  toast(`You picked ${list.format(picked.flatMap((n) => poll.question.answers[n] ?? []))}.`, { icon: "check", private: true, action: "Undo", undo: true, onAction: () => void undo() });
  return true;
}

/** As Schedule names them, in the order they are offered. */
export const ANSWERS: readonly Answer[] = ["yes", "maybe", "no"];
const SAID: Record<Answer, string> = { yes: "You said you are coming.", maybe: "You said maybe.", no: "You said you can’t come." };
/** Answers an event where it is listed, the way Schedule itself does. True once there is nothing left to answer; else `askState` says why not. */
export const answerComing = async (a: EveryoneAsk, answer: Answer): Promise<boolean> => a.kind === "invite" && inSchedule(a, [ANSWERS.indexOf(answer)], SAID[answer], () => answerInvite(a.scope, a.invite, answer));
/** Says which of the offered times work, by when they start. None picked: none of them does. */
export const answerWhich = async (a: EveryoneAsk, picked: readonly number[]): Promise<boolean> => a.kind === "times"
  && inSchedule(a, picked, picked.length ? `You said ${list.format(a.times.times.flatMap((x) => (picked.includes(x.start) ? [x.label] : [])))} ${picked.length === 1 ? "works" : "work"}.` : "You said none of the times works.", () => answerTimes(a.scope, a.times, picked));
async function inSchedule(a: EveryoneAsk, what: readonly number[], said: string, answer: () => ReturnType<typeof answerInvite>): Promise<boolean> {
  if (sending.peek().has(a.key)) return false;
  const { key } = a;
  stopped.value = having(stopped, key, undefined);
  sending.value = having(sending, key, what);
  const { why, gone, back } = await answer();
  sending.value = having(sending, key, undefined);
  if (gone && why) { toast(why, { icon: "warn", private: true }); return true; }
  if (why || !back) { stopped.value = having(stopped, key, `Not sent. ${why ?? ""}`.trim()); return false; }
  toast(said, { icon: "check", private: true, action: "Undo", undo: true, onAction: () => void back().then((no) => { if (no) toast(`Not taken back. ${no}`, { icon: "warn" }); }) });
  return true;
}

/** Opens the event or the offered times in Schedule, the poll with what others picked, or the look back to write in. One of another place opens there. */
export async function openAsk(a: EveryoneAsk): Promise<void> {
  const { scope } = a;
  inboxOpen.value = false;
  if (!isFront(scope)) await switchContext({ ...(scope.account ? { account: scope.account } : {}), ...(scope.orgId ? { org: scope.orgId } : {}), workspace: scope.workspaceId, ...(scope.projectId ? { project: scope.projectId } : {}) });
  const at = activeTeamScope.peek();
  if (at?.key !== scope.key) return;
  if (a.kind === "times") openView({ appId: MINI.schedule, viewId: "main", params: { whichTime: a.times.id } });
  else if (a.kind === "invite") openView({ appId: MINI.schedule, viewId: "main", params: { eventId: a.invite.eventId, day: a.invite.day } });
  else if (a.kind === "poll") openPolls(at, { at: a.poll.poll.key }); else openLooks(at, { at: a.look.look.id, write: true });
}

// ------------------------------------------------------------------ staying up to date

function onEvent(ev: MiniEvent): void {
  if (ev.type === "portal.resync" || ev.type === "events.lagged") { if (inboxOpen.peek()) void refreshEveryone(); return; }
  if (ev.type !== "portal.collab.ops") return;
  const room = (ev.target as { id?: unknown } | undefined)?.id, invite = INVITE_ROOMS.has(room);
  if (!invite && room !== `${CORE}/asked`) return;
  const at = places.peek().find((s) => eventIn(ev, s));
  if (at && invite) readSoon(at);
  else if (at && !isFront(at)) void readPlace(at);
}
/** A Schedule somebody is working in changes many times in a row: it is read once it is quiet for a moment. */
const soon = new Map<string, ReturnType<typeof setTimeout>>();
const SOON = 1500;
function readSoon(scope: CollabScope): void {
  clearTimeout(soon.get(scope.key));
  soon.set(scope.key, setTimeout(() => { soon.delete(scope.key); void readInvites(scope); }, SOON));
}
let wired = false;
/** Safe to call again. */
export function wireEveryone(): void {
  if (wired) return;
  wired = true;
  eventTaps.add(onEvent);
  // The place that was in front is known, and stays so when another one comes there.
  effect(() => { const r = askedRoom.value; if (r?.status === "ready") untracked(() => keep(r.scope.key, r.entries)); });
  // The Schedule of the place in front, so that the bell counts what waits there before the inbox is opened.
  effect(() => {
    const key = activeTeamScope.value?.key, at = places.value.find((s) => s.key === key);
    if (at && invitesHere.value && connection.value === "online") untracked(() => void readInvites(at));
  });
  effect(() => { if (inboxOpen.value && places.value.length) untracked(() => void refreshEveryone()); });
  effect(() => { const all = everyoneAsks.value; untracked(() => { for (const a of all) needNames(a.scope, [byOf(a)]); }); });
}

/** For tests: forget everything this window holds. */
export function resetEveryoneForTests(): void { rooms.value = new Map(); reading.clear(); sending.value = new Map(); stopped.value = new Map(); sent.value = new Set(); skipped.again(); for (const t of soon.values()) clearTimeout(t); soon.clear(); resetInvitesForTests(); }
