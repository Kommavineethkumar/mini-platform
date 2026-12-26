// Kicking off a project: what is read and written (kickOff.ts has the rules). What it is for and by when are the project's own in the
// Portal, where its page and the welcome show them. The first meeting is an ordinary event in its Schedule. One entry in the core room
// `starters` says that it happened, for everybody's Home. All of it or none: what was done before a part that fails is taken back.
import { newerValues } from "@mini/types/newerValues";
import { computed, signal } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import { api } from "../api/client";
import { lookAbout } from "./aboutStore";
import { readTeamRoom, startersIn, writeCoreRoom } from "./coreRooms";
import { NotDone, dropEvent, peopleOf, putEvent, readTimes } from "./firstDayStore";
import { NotKept, whyNotKept } from "./firstStepsStore";
import { activeTeamScope, eventIn } from "./itemDiscussions";
import { KICK_ID, aboutProject, cleanAim, isBare, isNews, kickIn, kickValue, type About, type Kick } from "./kickOff";
import { CORE } from "./layout";
import type { Member } from "./newHere";
import { STARTER_APPS } from "./starterApps";
import { randomWord } from "./starterValues";
import { placePath, starterAppHere, starterOffer } from "./starters";
import { connection, toast } from "./store";
import { mayWrap } from "./wrapUpStore";

const session = `kick-${randomWord(12)}`;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const about = async (scope: CollabScope): Promise<About> => {
  const p = aboutProject(await api.portal<unknown>(scope.account ?? "", "GET", placePath(scope)));
  if (!p) throw new Error("The Portal did not say what the project is.");
  return p;
};
const entries = startersIn;
const seqOf = (all: Awaited<ReturnType<typeof entries>>): number => all.find((e) => e.id === KICK_ID)?.seq ?? 0;
const FASTER = "A teammate kicked it off a moment ago. Look at it again.";

// ------------------------------------------------------------------ the dialog

export const kickSheet = signal<CollabScope | null>(null);
/** Only those who look after a project may say what it is for: the Portal asks for that. */
export const canKick = computed(() => mayWrap(activeTeamScope.value));
export function openKick(scope = activeTeamScope.peek()): void { if (mayWrap(scope)) kickSheet.value = scope; }
export const closeKick = (): void => { kickSheet.value = null; };

export interface KickRead { about: About; kick: Kick | null; /** What stood in its place, 0 for nothing. */ seq: number; /** The others in it. */ people: Member[]; times: Awaited<ReturnType<typeof readTimes>> | null }
export async function readKick(scope: CollabScope): Promise<KickRead> {
  const me = scope.self?.id ?? "", meets = starterAppHere(STARTER_APPS.event.id);
  // The usual hours people wrote are read with it, so the times do not change under the pointer.
  const [p, all, people, times] = await Promise.all([about(scope), entries(scope), peopleOf(scope, me), meets ? readTimes(scope) : null, lookAbout()]);
  return { about: p, kick: kickIn(all), seq: seqOf(all), people: people.filter((m) => m.userId !== me && m.name.trim()).sort((a, b) => a.name.localeCompare(b.name)), times };
}

type Facts = { aim: string; due: string | null };
const SINCE = "A teammate changed what this project is for, or its date, while this was open. Look at it again.";
/** Only what differs, and what it was (`base`): the Portal refuses it when a teammate has changed that since. An older one saves it. */
const patch = (scope: CollabScope, was: Facts, next: Facts) => {
  const only = (f: Facts) => ({ ...(was.aim !== next.aim ? { description: f.aim } : {}), ...(was.due !== next.due ? { targetDate: f.due } : {}) });
  return api.portal<unknown>(scope.account ?? "", "PATCH", placePath(scope), { ...only(next), base: only(was) }).catch((e: unknown) => { throw newerValues(e) ? new NotKept(SINCE) : e; });
};
const differ = (a: Facts, b: Facts): boolean => a.aim !== b.aim || a.due !== b.due;

export interface Kicked { was: Facts; next: Facts; event: { id: string; seq: number } | null; seq: number; old: unknown }
/** Take back what was said of the project, where it is still these words. A teammate who was faster may have said theirs in between: those are put there then, not what was before both. */
async function sayBack(scope: CollabScope, seq: number, was: Facts, said: Facts): Promise<void> {
  const [now, all] = await Promise.all([about(scope), entries(scope)]), k = kickIn(all), theirs = k && k.seq !== seq ? k : null;
  const to: Facts = {
    // A long description is cut in what is kept of a kick-off: one that they left alone is put back whole.
    aim: now.aim !== said.aim ? now.aim : theirs && theirs.aim !== cleanAim(was.aim) ? theirs.aim : was.aim,
    due: now.due !== said.due ? now.due : theirs ? theirs.due : was.due,
  };
  if (differ(now, to)) await patch(scope, now, to);
}
/** `read`: what the person was looking at. Throws `NotKept` with the reason, and then nothing is left of it. */
export async function kickOff(scope: CollabScope, read: KickRead, next: Facts, event: unknown | null): Promise<Kicked> {
  const was: Facts = { aim: read.about.aim, due: read.about.due }, done: Partial<Kicked> = {};
  try {
    if (differ(await about(scope), was)) throw new NotKept(SINCE);
    // Somebody kicked it off since: what they said, and the meeting they made, are not taken over by one who has not seen it.
    const old = (await entries(scope)).find((e) => e.id === KICK_ID);
    if ((old?.seq ?? 0) !== read.seq) throw new NotKept(FASTER);
    if (differ(was, next)) { await patch(scope, was, next); done.was = was; }
    if (event) done.event = await putEvent(scope, event);
    const r = await writeCoreRoom(scope, "starters", session, [{ op: "set", id: KICK_ID, value: kickValue({ byName: scope.self?.name || "A teammate", ...next, event: done.event?.id ?? null }), ifSeq: read.seq }]);
    const mine = r?.applied[0];
    if (!mine) throw new NotKept(FASTER);
    void lookKick(true);
    return { was, next, event: done.event ?? null, seq: mine.seq, old: old?.value ?? null };
  } catch (e) {
    const why = e instanceof NotKept || e instanceof NotDone ? new NotKept(e.message) : whyNotKept(e, scope);
    let left = false;
    if (done.event) await dropEvent(scope, done.event).catch(() => { left = true; });
    if (done.was) await sayBack(scope, read.seq, done.was, next).catch(() => { left = true; });
    throw left ? new NotKept(`${why.message} Part of it was done and could not be taken back. Look at the project in Portal and at Schedule.`) : why;
  }
}

/** Take it back, except what somebody has changed since. */
export async function undoKick(scope: CollabScope, k: Kicked): Promise<void> {
  const stays: string[] = [];
  try {
    const r = await writeCoreRoom(scope, "starters", session, [k.old ? { op: "set", id: KICK_ID, value: k.old, ifSeq: k.seq } : { op: "del", id: KICK_ID, ifSeq: k.seq }]);
    if (!r?.applied.length) { toast("A teammate kicked it off again since, so it stays"); return; }
    if (differ(k.was, k.next)) { if (differ(await about(scope), k.next)) stays.push("what the project is for"); else await patch(scope, k.next, k.was).catch((e: unknown) => { if (e instanceof NotKept) stays.push("what the project is for"); else throw e; }); }
    if (k.event && !(await dropEvent(scope, k.event))) stays.push("the meeting in Schedule");
    toast(stays.length ? `Taken back, except ${stays.join(" and ")}: someone has changed it since` : "Taken back", stays.length ? { ttl: 10_000 } : {});
  } catch { toast("Mini cannot reach your team right now, so not all of it was taken back. Try again when you are connected.", { icon: "warn" }); }
  void lookKick(true);
}

// ------------------------------------------------------------------ what Home says

const placeOf = (s: CollabScope | null): string | null => (s?.kind === "project" && s.self && s.account ? JSON.stringify([s.account, s.self.id, s.key]) : null);
interface Meets { id: string; title: string; start: number; end: number }
const read = signal<{ place: string; scope: CollabScope; kick: Kick | null; meets: Meets | null; /** Nobody has said what it is for, and this person could. */ bare: boolean } | null>(null);
/** Read or put off, by project, the latest last. On this computer. `seen`: when the one was said that they have read. */
type Book = Record<string, { seen?: number; later?: true }>;
const KEY = "mini.kickoff.v1", KEPT = 40;
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
const readBook = (): Book | null => {
  try { const v: unknown = JSON.parse(ls?.getItem(KEY) ?? "null"); return isObj(v) ? Object.fromEntries(Object.entries(v).flatMap(([k, x]) => (isObj(x) ? [[k, { ...(typeof x.seen === "number" ? { seen: x.seen } : {}), ...(x.later === true ? { later: true as const } : {}) }]] : []))) : null; }
  catch { return null; }
};
const book = signal<Book>(readBook() ?? {});
function put(place: string, v: Book[string]): void {
  const { [place]: was, ...rest } = readBook() ?? book.peek();
  book.value = Object.fromEntries([...Object.entries(rest), [place, { ...was, ...v }] as const].slice(-KEPT));
  try { ls?.setItem(KEY, JSON.stringify(book.value)); } catch { /* kept for this window */ }
}
const here = computed(() => { const r = read.value; return r && r.place === placeOf(activeTeamScope.value) ? r : null; });
/** Somebody kicked off the project in front, until "Got it" or two weeks. */
export const kicked = computed(() => { const r = here.value, k = r?.kick; return r && k && isNews(k, r.scope.self?.id ?? "", Date.now()) && book.value[r.place]?.seen !== k.at ? { ...r, kick: k } : null; });
/** It is new, others are in it, and nothing says what it is for. Not before its first items: a set may bring them. */
export const mayStart = computed(() => { const r = here.value; return r?.bare && !r.kick && !book.value[r.place]?.later && !starterOffer.value ? r : null; });
export const gotKick = (): void => { const r = kicked.peek(); if (r) put(r.place, { seen: r.kick.at }); };
export const notKick = (): void => { const r = mayStart.peek(); if (r) put(r.place, { later: true }); };

/** The meeting as Schedule has it now, so a moved one is right. */
async function meeting(scope: CollabScope, id: string | null): Promise<Meets | null> {
  if (!id || !starterAppHere(STARTER_APPS.event.id)) return null;
  const v = (await readTeamRoom(scope, STARTER_APPS.event.id, "schedule")).find((e) => e.id === id)?.value;
  return isObj(v) && typeof v.start === "number" && typeof v.end === "number" ? { id, title: typeof v.title === "string" ? v.title : "", start: v.start, end: v.end } : null;
}

let askedAt = 0, turn = 0;
const AGAIN_MS = 10 * 60_000;
/** Read it when Home comes up. `again`: something changed. */
export async function lookKick(again = false): Promise<void> {
  const scope = activeTeamScope.peek(), place = placeOf(scope);
  if (!scope || !place || connection.peek() !== "online" || (!again && read.peek()?.place === place && Date.now() - askedAt < AGAIN_MS)) return;
  const mine = ++turn, me = scope.self?.id ?? "";
  try {
    const kick = kickIn(await entries(scope));
    const [meets, empty] = await Promise.all([
      kick && isNews(kick, me, Date.now()) ? meeting(scope, kick.event).catch(() => null) : null,
      !kick && mayWrap(scope) && !book.peek()[place]?.later && isBare(await about(scope), Date.now()) ? peopleOf(scope, me).then((l) => l.some((m) => m.userId !== me)) : false,
    ]);
    if (mine !== turn) return;
    read.value = { place, scope, kick, meets, bare: empty }; askedAt = Date.now();
  } catch { /* asked again the next time Home comes up */ }
}
/** Somebody kicked it off, or moved the meeting, while Home is up. */
export function kickCame(ev: MiniEvent): void {
  const scope = activeTeamScope.peek(), r = here.peek();
  if (scope?.kind !== "project" || ev.type !== "portal.collab.ops" || !isObj(ev.target) || !eventIn(ev, scope)) return;
  if (ev.target.id === `${CORE}/starters` || (r?.kick?.event && ev.target.id === `${STARTER_APPS.event.id}/schedule`)) void lookKick(true);
}

/** For tests: forget everything this window holds. */
export function resetKickForTests(): void { kickSheet.value = null; read.value = null; book.value = readBook() ?? {}; askedAt = 0; turn++; }
