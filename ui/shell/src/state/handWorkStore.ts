// Handing work over, the part that is always there (handWork.ts has the rules): which dialog is up, and what a teammate handed to this
// person in the place in front. It is read when Home comes up and kept live. What reads and moves the work is handWorkDo.ts, loaded
// with the dialog.
import { computed, signal } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import { readCoreRoom, writeCoreRoom } from "./coreRooms";
import { whyNotKept } from "./firstStepsStore";
import { overTo, type Over, type Row } from "./handWork";
import { activeTeamScope, eventIn, openDiscussion } from "./itemDiscussions";
import { CORE } from "./layout";
import { openShared } from "./sharedItems";
import { STARTER_APPS } from "./starterApps";
import { randomWord } from "./starterValues";
import { connection, toast } from "./store";
import { openAsk } from "./whoToAskStore";

const session = `over-${randomWord(12)}`;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

// ------------------------------------------------------------------ the dialog

/** Whose place the dialog is for; null when it is closed. */
export const handSheet = signal<CollabScope | null>(null);
/** Only somebody who may change the place can give its work to somebody else. */
export const canHand = computed(() => { const s = activeTeamScope.value; return !!s?.self && s.capabilities.canWrite; });
export function openHand(scope = activeTeamScope.peek()): void { if (scope?.self && scope.capabilities.canWrite) handSheet.value = scope; }
export const closeHand = (): void => { handSheet.value = null; };

// ------------------------------------------------------------------ what was handed to me

const placeOf = (scope: CollabScope | null): string | null => (scope?.self && scope.account ? JSON.stringify([scope.account, scope.self.id, scope.key]) : null);
const read = signal<{ place: string; scope: CollabScope; overs: Over[] } | null>(null);
/** What teammates handed to this person here, the newest first, until they say "Got it". */
export const handed = computed(() => { const r = read.value; return r?.overs.length && r.place === placeOf(activeTeamScope.value) ? { scope: r.scope, overs: r.overs } : null; });

let askedAt = 0, turn = 0;
const AGAIN_MS = 10 * 60_000;
/** Read it when Home comes up. `again`: something changed. */
export async function lookHanded(again = false): Promise<void> {
  const scope = activeTeamScope.peek(), place = placeOf(scope);
  if (!scope?.self || !place || connection.peek() !== "online" || (!again && read.peek()?.place === place && Date.now() - askedAt < AGAIN_MS)) return;
  const mine = ++turn;
  try {
    const overs = overTo((await readCoreRoom(scope, "starters"))?.entries ?? [], scope.self.id);
    if (mine === turn) { read.value = { place, scope, overs }; askedAt = Date.now(); }
  } catch { /* asked again the next time Home comes up */ }
}
/** Somebody handed something over, or took it back, while Home is up. */
export function handedCame(ev: MiniEvent): void {
  const scope = activeTeamScope.peek();
  if (scope && ev.type === "portal.collab.ops" && isObj(ev.target) && ev.target.id === `${CORE}/starters` && eventIn(ev, scope)) void lookHanded(true);
}
/** They have it: the card goes, everywhere they are signed in. True when it went. */
export async function gotOver(scope: CollabScope, o: Over): Promise<boolean> {
  try {
    const r = await writeCoreRoom(scope, "starters", session, [{ op: "del", id: o.id, ifSeq: o.seq }]);
    // More was handed over since this was read: that is shown first.
    if (!r?.applied.length) { await lookHanded(true); return false; }
    const now = read.peek();
    if (now) { turn++; read.value = { ...now, overs: now.overs.filter((x) => x.id !== o.id) }; }
    return true;
  } catch (e) { toast(whyNotKept(e, scope).message, { icon: "warn" }); return false; }
}
/** Bring up one of the things. True when it opened. */
export function openHandedRow(scope: CollabScope, r: Row): boolean {
  if (r.kind === "task") return openShared(STARTER_APPS.task.id, r.id) !== null;
  if (r.kind === "talk") openDiscussion({ appId: r.talk.app, key: r.talk.key, title: r.talk.title, scope, ...(r.talk.view ? { viewId: r.talk.view } : {}) });
  else openAsk(scope, r.title);
  return true;
}

/** For tests: forget everything this window holds. */
export function resetHandForTests(): void { handSheet.value = null; read.value = null; askedAt = 0; turn++; }
