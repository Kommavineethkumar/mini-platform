// The recap of a week in a workspace or project (weekRecap.ts has the rules): reading what Mini can offer for it, keeping one, and what
// Home shows until this person has read it. The recaps come with the goals (goalsStore.ts), so Home asks for them once.
import { computed, signal } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import type { CoreOp } from "@mini/types/coreRoom";
import { api } from "../api/client";
import { readCoreRoom, readTeamRoom, roomClosed, writeCoreRoom } from "./coreRooms";
import { NotKept, whyNotKept } from "./firstStepsStore";
import { goalsOf, workOf } from "./goals";
import { goalsRead, lookGoals } from "./goalsStore";
import { activeTeamScope, indexOf, loadIndex } from "./itemDiscussions";
import { now } from "./sidebar";
import { TALK_ROOM } from "../../../../apps/schedule/src/talk";
import { STARTER_APPS } from "./starterApps";
import { randomWord } from "./starterValues";
import { placePath } from "./starters";
import { toast } from "./store";
import { latestRecap, linesFor, oldRecaps, recapId, recapValue, recapsOf, saysNothing, type Lines, type Recap, type RecapWords } from "./weekRecap";

const session = `week-${randomWord(12)}`;

export interface WeekRead { recaps: Recap[]; /** What Mini offers for a week. */ offer: (week: string) => Lines; /** What did not answer, in words. */ missing: string[] }
const MEETINGS = "what meetings decided";
/** Throws when the board does not answer: then the place itself is out of reach. */
export async function readWeek(scope: CollabScope, at = Date.now()): Promise<WeekRead> {
  const get = (p: string) => api.portal<unknown>(scope.account ?? "", "GET", `${placePath(scope)}/${p}`), missing: string[] = [];
  const theirs = (name: string) => readTeamRoom(scope, STARTER_APPS.event.id, name).catch((e: unknown) => { if (!roomClosed(e) && !missing.includes(MEETINGS)) missing.push(MEETINGS); return []; });
  const [room, board, milestones, , events, talk, asked] = await Promise.all([readCoreRoom(scope, "goals"), get("board"), get("milestones").catch(() => { missing.push("the milestones"); return null; }), loadIndex(scope), theirs("schedule"), theirs(TALK_ROOM), readCoreRoom(scope, "asked").catch(() => { missing.push("what polls came to"); return null; })]);
  const entries = room?.entries ?? [], index = indexOf(scope);
  if (index?.status !== "ready") missing.push("what was decided in comments");
  const offered = { board, milestones, work: workOf(board, milestones), goals: goalsOf(entries, at), items: index ? [...index.entries.values()] : [], events, talk, asked: asked?.entries };
  return { recaps: recapsOf(entries), offer: (week) => linesFor(offered, week, at), missing };
}

// ------------------------------------------------------------------ the dialog

/** Whose week the dialog shows, and the one it opens at; null when it is closed. */
export const weekSheet = signal<{ scope: CollabScope; week?: string } | null>(null);
export function openWeek(scope = activeTeamScope.peek(), week?: string): void { if (scope?.self) weekSheet.value = { scope, ...(week ? { week } : {}) }; }
export const closeWeek = (): void => { weekSheet.value = null; };

export interface KeptRecap { week: string; seq: number; was: unknown }
async function write(scope: CollabScope, week: string, op: CoreOp, was: unknown): Promise<KeptRecap> {
  try {
    const mine = (await writeCoreRoom(scope, "goals", session, [op]))?.applied.find((a) => a.i === 0);
    if (!mine) throw new NotKept(was ? "A teammate changed this recap while you had it open. It is here now beside yours: look it over, then save again." : "A teammate shared a recap of this week a moment ago. It is here now beside yours: look it over, then save again.");
    const seq = op.op === "set" ? mine.seq : 0;
    // Whoever wrote it has read it.
    if (seq) read(placeKey(scope), week, seq);
    void lookGoals(true);
    // Taken out, it counts as not there: Portal puts it back over 0.
    return { week, seq, was };
  } catch (e) { throw whyNotKept(e, scope); }
}
/** Share the recap of a week, or put other words in `was`. Throws `NotKept` with the reason. */
export async function shareRecap(scope: CollabScope, week: string, r: RecapWords, was: Recap | null): Promise<KeptRecap> {
  if (saysNothing(r)) throw new NotKept("Choose a line, or say something in your own words.");
  try {
    const old = was ? [] : oldRecaps((await readCoreRoom(scope, "goals"))?.entries ?? [], Date.now());
    if (old.length) await writeCoreRoom(scope, "goals", session, old.map((x) => ({ op: "del", id: recapId(x.week), ifSeq: x.seq })));
  } catch (e) { throw whyNotKept(e, scope); }
  return write(scope, week, { op: "set", id: recapId(week), value: recapValue(r, scope.self?.name || "A teammate"), ifSeq: was?.seq ?? 0 }, was?.value ?? null);
}
export const dropRecap = (scope: CollabScope, r: Recap): Promise<KeptRecap> => write(scope, r.week, { op: "del", id: recapId(r.week), ifSeq: r.seq }, r.value);
/** Put it back as it was, unless somebody has changed it since. */
export async function undoRecap(scope: CollabScope, kept: KeptRecap): Promise<void> {
  try {
    const id = recapId(kept.week), r = await writeCoreRoom(scope, "goals", session, [kept.was ? { op: "set", id, value: kept.was, ifSeq: kept.seq } : { op: "del", id, ifSeq: kept.seq }]);
    const seq = r?.applied[0]?.seq;
    if (kept.was && seq) read(placeKey(scope), kept.week, seq);
    toast(!r?.applied.length ? "Somebody has changed this recap since, so it stays as it is" : kept.was ? "The recap is as it was" : "The recap is taken back");
    void lookGoals(true);
  } catch (e) { toast(whyNotKept(e, scope).message, { icon: "warn" }); }
}

// ------------------------------------------------------------------ on Home

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const placeKey = (s: CollabScope): string => JSON.stringify([s.account, s.self?.id, s.key]);
/** The last recap this person has read, by place, as "<week> <seq>"; the latest place last. On this computer. */
type Book = Record<string, string>;
const KEY = "mini.weekrecap.v1", KEPT = 40;
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
const readBook = (): Book | null => { try { const v: unknown = JSON.parse(ls?.getItem(KEY) ?? "null"); return isObj(v) ? Object.fromEntries(Object.entries(v).filter((x): x is [string, string] => typeof x[1] === "string")) : null; } catch { return null; } };
const book = signal<Book>(readBook() ?? {});
function read(place: string, week: string, seq: number): void {
  const { [place]: _was, ...rest } = readBook() ?? book.peek();
  book.value = Object.fromEntries([...Object.entries(rest), [place, `${week} ${seq}`] as const].slice(-KEPT));
  try { ls?.setItem(KEY, JSON.stringify(book.value)); } catch { /* kept for this window */ }
}
/** The recap that is news in the place in front, until this person says "Got it". One that is changed is news again. */
export const newRecap = computed<{ scope: CollabScope; recap: Recap } | null>(() => {
  const scope = activeTeamScope.value, got = goalsRead.value;
  if (!scope?.self || !got || got.place !== placeKey(scope)) return null;
  const recap = latestRecap(got.recaps, now.value);
  return recap && book.value[got.place] !== `${recap.week} ${recap.seq}` ? { scope, recap } : null;
});
export const gotRecap = (): void => { const it = newRecap.peek(); if (it) read(placeKey(it.scope), it.recap.week, it.recap.seq); };

/** For tests: forget everything this window holds. */
export function resetWeekForTests(): void { weekSheet.value = null; book.value = readBook() ?? {}; }
