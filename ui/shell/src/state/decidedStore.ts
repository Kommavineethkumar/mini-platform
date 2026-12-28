// What a workspace or project decided in its meetings and its polls (apps/schedule/src/decidedHere.ts has the rules), for the list of
// decisions (frame/ItemDiscussion.tsx) and Mini's search (teamFind.ts). Read when one of those is opened, never at the start: it is
// Schedule's own rooms and the polls', which this window holds only while Home or a poll shows them. An "Only me" event is in none of them.
import { signal } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import type { DecidedThing } from "../../../../apps/schedule/src/decidedHere";
import { entriesNow } from "./askedRoom";
import { readTeamRoom, roomClosed } from "./coreRooms";
import { activeTeamScope } from "./itemDiscussions";
import type { DecidedRow } from "./itemDiscussionsLogic";
import { openPolls } from "./pollsStore";
import { appById, openView, toast } from "./store";
import { CORE } from "./layout";
import { blockedWords } from "./teamShelf";

export interface DecidedRead { scope: string; status: "loading" | "ready" | /** Some of it did not answer; `things` is what did, or what was known before. */ "failed"; things: readonly DecidedThing[]; at: number }
const read = signal<DecidedRead | null>(null);
/** Whose place it is as well: another account may be in the same one. */
const keyOf = (s: CollabScope): string => JSON.stringify([s.account, s.self?.id, s.key]);
export const decidedIn = (scope: CollabScope): DecidedRead | null => (read.value?.scope === keyOf(scope) ? read.value : null);

const decidedNow = (scope: CollabScope): DecidedRead | null => { const r = read.peek(); return r?.scope === keyOf(scope) ? r : null; };

let under: { key: string; done: Promise<void> } | null = null;
/** Reads it again, unless what is here is newer than `fresh` ms. One read of a place at a time. */
export function loadDecided(scope: CollabScope, fresh = 0): Promise<void> {
  const key = keyOf(scope), had = decidedNow(scope);
  if (under?.key === key) return under.done;
  if (had?.status === "ready" && Date.now() - had.at < fresh) return Promise.resolve();
  read.value = { scope: key, status: "loading", things: had?.things ?? [], at: had?.at ?? 0 };
  const done = look(scope, key, had?.things ?? []).finally(() => { if (under?.done === done) under = null; });
  under = { key, done };
  return done;
}
async function look(scope: CollabScope, key: string, before: readonly DecidedThing[]): Promise<void> {
  let failed = false, things = before;
  try {
    const { SCHEDULE_APP, SCHEDULE_ROOM, TALK_ROOM, decidedHere } = await import("../../../../apps/schedule/src/decidedHere");
    // A room that is not there, or not this person's to read, holds nothing for them.
    const theirs = (room: string) => readTeamRoom(scope, SCHEDULE_APP, room).catch((e: unknown) => { if (!roomClosed(e)) failed = true; return []; });
    const [events, talk, asked] = await Promise.all([theirs(SCHEDULE_ROOM), theirs(TALK_ROOM), entriesNow(scope)]);
    if (!asked) failed = true;
    const now = decidedHere({ meetings: { events, talk }, ...(asked ? { asked: asked.values() } : {}) }, Date.now());
    // What did not answer now is as it was known before, beside what did.
    const ids = new Set(now.map((d) => d.id));
    things = failed ? [...now, ...before.filter((d) => !ids.has(d.id))].sort((a, b) => b.at - a.at) : now;
  } catch { failed = true; }
  if (read.peek()?.scope === key) read.value = { scope: key, status: failed ? "failed" : "ready", things, at: Date.now() };
}

/** Where one was decided: a time of a meeting, or a poll. */
const placeId = (d: DecidedThing): string => `decided:${d.from}:${d.opens.by === "view" ? JSON.stringify(d.opens.params) : d.opens.key}`;
export interface DecidedPlace extends DecidedRow { thing: DecidedThing }
/** As rows of the list of decisions: one for each meeting time and poll, the newest decision first. */
export function decidedPlaces(things: readonly DecidedThing[]): DecidedPlace[] {
  const rows = new Map<string, DecidedPlace>();
  for (const d of things) {
    const id = placeId(d), had = rows.get(id), one = { id: d.id, text: d.text, at: d.at, by: d.who ?? { id: "", name: "A teammate" } };
    if (had) had.decided.push(one);
    else rows.set(id, { id, app: d.opens.by === "poll" ? CORE : d.opens.app, title: d.about || d.text, decided: [one], thing: d });
  }
  return [...rows.values()];
}

/** Opens the meeting or the poll one was decided in, or says why it cannot. */
export function openDecided(d: DecidedThing, scope: CollabScope): boolean {
  if (d.opens.by === "poll") { openPolls(scope, { at: d.opens.key }); return true; }
  if (d.opens.by !== "view") return false;
  const why = blockedWords(appById.peek().get(d.opens.app));
  if (!why && openView({ appId: d.opens.app, viewId: d.opens.view, params: d.opens.params })) return true;
  toast(`${d.about} cannot be opened. ${why ?? "Its app did not open it."}`, { icon: "warn" });
  return false;
}
/** The same by its id, for a row of the search. The floating launcher has read it and this window may not have, so it is looked for once more. */
export function openDecidedById(id: string): boolean {
  const scope = activeTeamScope.peek(), here = () => (scope ? decidedNow(scope)?.things.find((x) => x.id === id) : undefined), d = here();
  const gone = (): false => { toast("Mini cannot find that decision any more.", { icon: "warn" }); return false; };
  if (scope && d) return openDecided(d, scope);
  if (!scope) return gone();
  void loadDecided(scope).then(() => { const now = here(); if (activeTeamScope.peek()?.key === scope.key) now ? openDecided(now, scope) : gone(); });
  return true;
}
export function resetDecidedForTests(): void { read.value = null; under = null; }
