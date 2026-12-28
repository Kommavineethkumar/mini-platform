// Handing work over, the part that is always there (handWork.ts has the rules): which dialog is up, and what a teammate handed to this
// person in the place in front. It is read when Home comes up and kept live. What reads and moves the work is handWorkDo.ts, loaded
// with the dialog.
import { computed, signal } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import { startersIn, writeCoreRoom } from "./coreRooms";
import { whyNotKept } from "./firstStepsStore";
import { overTo, type Over, type Row, type Who } from "./handWork";
import { activeTeamScope, eventIn, openDiscussion } from "./itemDiscussions";
import { CORE } from "./layout";
import { openApp } from "./launcher";
import { openTaskItem } from "./sharedItems";
import { randomWord } from "./starterValues";
import { appById, connection, toast } from "./store";
import { openAsk } from "./whoToAskStore";

const session = `over-${randomWord(12)}`;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

// ------------------------------------------------------------------ the dialog

/** Which place the dialog is for, and whose work it opens on when that is somebody who left; null when it is closed. */
export const handSheet = signal<{ scope: CollabScope; from?: string } | null>(null);
/** Only somebody who may change the place can give its work to somebody else. */
export const canHand = computed(() => { const s = activeTeamScope.value; return !!s?.self && s.capabilities.canWrite; });
export function openHand(scope = activeTeamScope.peek(), from?: string): void { if (scope?.self && scope.capabilities.canWrite) handSheet.value = { scope, ...(from ? { from } : {}) }; }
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
    const overs = overTo(await startersIn(scope), scope.self.id);
    if (mine === turn) { read.value = { place, scope, overs }; askedAt = Date.now(); }
  } catch { /* asked again the next time Home comes up */ }
}
/** Somebody handed something over, or took it back, while Home is up. */
export function handedCame(ev: MiniEvent): void {
  const scope = activeTeamScope.peek();
  if (!scope || ev.type !== "portal.collab.ops" || !isObj(ev.target) || ev.target.id !== `${CORE}/starters` || !eventIn(ev, scope)) return;
  void lookHanded(true);
  // What somebody left behind may be what was just given away.
  if (workLeft.peek()) void lookLeft(true);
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
  if (r.kind === "task") return openTaskItem(r.id) !== null;
  if (r.kind === "record") {
    const app = appById.peek().get(r.app);
    if (!app?.enabled) { toast("This app is not in your Mini yet. Ask whoever gave you the records to share it with you.", { icon: "warn" }); return false; }
    openApp(app);
  } else if (r.kind === "talk") openDiscussion({ appId: r.talk.app, key: r.talk.key, title: r.talk.title, scope, ...(r.talk.view ? { viewId: r.talk.view } : {}) });
  else openAsk(scope, r.title);
  return true;
}

// ------------------------------------------------------------------ what people who left still have

export interface Left extends Who { n: number }
const LATER = "mini.workleft.v1", LATER_MAX = 40;
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
/** Whom this person said "Not now" to, by place, the latest last. On this computer. */
let notNow: Record<string, string[]> = {};
function laterBook(): Record<string, string[]> {
  try {
    const v: unknown = JSON.parse(ls?.getItem(LATER) ?? "null");
    if (isObj(v)) return Object.fromEntries(Object.entries(v).flatMap(([k, ids]) => (Array.isArray(ids) ? [[k, ids.filter((x): x is string => typeof x === "string")] as const] : [])));
  } catch { /* what this window holds */ }
  return notNow;
}
const left = signal<{ place: string; scope: CollabScope; who: Left[] } | null>(null);
/** Who left the place in front with work still theirs, for those who look after it. */
export const workLeft = computed(() => { const l = left.value; return l?.who.length && l.place === placeOf(activeTeamScope.value) ? l : null; });
const leftAsked = new Map<string, number>();
/** People leave seldom, and this reads the whole place. */
const LEFT_AGAIN_MS = 6 * 36e5;
export async function lookLeft(again = false): Promise<void> {
  const scope = activeTeamScope.peek(), place = placeOf(scope);
  if (!scope || !place || !scope.capabilities.canWrite || connection.peek() !== "online" || (!again && Date.now() - (leftAsked.get(place) ?? 0) < LEFT_AGAIN_MS)) return;
  leftAsked.set(place, Date.now());
  try {
    const who = await (await import("./handWorkDo")).readLeft(scope), later = new Set(laterBook()[place]);
    left.value = { place, scope, who: who.filter((g) => !later.has(g.id)) };
  } catch { leftAsked.delete(place); }
}
/** Not now: nobody is named here again until somebody else leaves. */
export function leaveIt(): void {
  const l = left.peek();
  if (!l) return;
  const { [l.place]: before = [], ...rest } = laterBook();
  notNow = Object.fromEntries([...Object.entries(rest), [l.place, [...new Set([...before, ...l.who.map((g) => g.id)])].slice(-LATER_MAX)] as const].slice(-LATER_MAX));
  try { ls?.setItem(LATER, JSON.stringify(notNow)); } catch { /* kept for this window */ }
  left.value = null;
}

/** For tests: forget everything this window holds. */
export function resetHandForTests(): void { handSheet.value = null; read.value = null; left.value = null; leftAsked.clear(); notNow = {}; askedAt = 0; turn++; }
