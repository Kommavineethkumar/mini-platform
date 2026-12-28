// Somebody covers for a teammate who is away (cover.ts has the rules): the dialog's state, what it reads and says, and what Home shows
// the two of them. It is about a workspace and all its projects, as a status is.
import { computed, effect, signal, untracked } from "@preact/signals";
import type { CollabScope, Context, MiniEvent } from "@mini/types";
import { api } from "../api/client";
import type { Days } from "./awayDays";
import { startersIn, writeCoreRoom } from "./coreRooms";
import { BACK_MAX, backId, backValue, cleanLines, dueBefore, parseBack, type Back, type Cover, type DueTask } from "./cover";
import { mayTake } from "./firstDay";
import { peopleOf } from "./firstDayStore";
import { NotKept, whyNotKept } from "./firstStepsStore";
import { bare } from "./inboxLogic";
import { eventIn } from "./itemDiscussions";
import { CORE } from "./layout";
import { openTaskItem } from "./sharedItems";
import { randomWord } from "./starterValues";
import { connection, contexts, goHome, toast } from "./store";
import { canSay, clearStatus, coveringFor, myStatus, sayStatus, statusScope, type Away } from "./teamStatus";
import { untilWords, type End } from "./teamStatusLogic";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

// ------------------------------------------------------------------ going away

/** `days`: what they said already in Schedule, to begin with. */
export const awaySheet = signal<{ scope: CollabScope; days?: Days } | null>(null);
export const canGoAway = canSay;
export function openAway(days?: Days): void { const scope = statusScope.peek(); if (scope && canSay.peek()) awaySheet.value = { scope, ...(days ? { days } : {}) }; }
export const closeAway = (): void => { awaySheet.value = null; };

/** What is with somebody in the workspace and has to be done before `back`, wherever in it. */
async function readDue(scope: CollabScope, who: string, back: string): Promise<DueTask[]> {
  return dueBefore(await api.portal<unknown>(scope.account ?? "", "GET", `orgs/${encodeURIComponent(bare(scope.orgId ?? ""))}/tasks?assignee=${encodeURIComponent(`user:${who}`)}`), bare(scope.workspaceId ?? ""), back);
}
export const readMyDue = (scope: CollabScope, back: string): Promise<DueTask[]> => readDue(scope, scope.self?.id ?? "", back);
/** Who can cover: people here who may change things. */
export async function readCoverers(scope: CollabScope): Promise<{ id: string; name: string }[]> {
  const me = scope.self?.id ?? "";
  return (await peopleOf(scope, me)).filter((m) => m.userId !== me && mayTake(m) && !!m.name.trim()).map((m) => ({ id: m.userId, name: m.name.trim() })).sort((a, b) => a.name.localeCompare(b.name));
}
/** Say it to the workspace. Null when it went through, else why not. */
export async function goAway(scope: CollabScope, words: string, end: End, cover: Cover | null): Promise<string | null> {
  if (statusScope.peek()?.key !== scope.key) return "Another workspace is in front now. Close this and open it again there.";
  return sayStatus(words, end, cover);
}
/** Back, also when it is earlier than was said. */
export async function amBack(): Promise<boolean> {
  const why = await clearStatus();
  toast(why ? `You are still shown as away. ${why}` : "Your team sees that you are back", { icon: why ? "warn" : "check" });
  return !why;
}

// ------------------------------------------------------------------ on Home

const placeOf = (s: CollabScope | null): string | null => (s?.self && s.account ? JSON.stringify([s.account, s.self.id, s.key]) : null);
const read = signal<{ place: string; scope: CollabScope; /** Written for this person. */ backs: Back[]; /** Written by them, by whom it is for. */ mine: ReadonlyMap<string, Back>; due: ReadonlyMap<string, DueTask[]> } | null>(null);
const here = computed(() => { const r = read.value; return r && r.place === placeOf(statusScope.value) ? r : null; });
/** This person's own absence, while somebody covers it. */
export const awayNow = computed(() => { const s = myStatus.value; return s?.cover ? { ...s, cover: s.cover } : null; });
/** What was written for this person while they were away, the newest first, until they say "Got it". */
export const backs = computed(() => { const h = here.value; return h?.backs.length ? { scope: h.scope, backs: h.backs } : null; });
export interface Covering extends Away { due: DueTask[]; said: Back | null }
/** Whom this person covers for, and what cannot wait. */
export const covering = computed<Covering[]>(() => { const h = here.value; return coveringFor.value.map((a) => ({ ...a, due: h?.due.get(a.id) ?? [], said: h?.mine.get(a.id) ?? null })); });

/** What this person keeps for somebody now, also when they do not cover for them any more. */
export const saidFor = (id: string): Back | null => here.peek()?.mine.get(id) ?? null;

let askedAt = 0, turn = 0, askedFor = "";
const AGAIN_MS = 10 * 60_000;
/** Read it when Home comes up. `again`: something changed. */
export async function lookCover(again = false): Promise<void> {
  const scope = statusScope.peek(), place = placeOf(scope), who = coveringFor.peek().filter((a) => a.status.day), what = who.map((a) => `${a.id}@${a.status.day}`).join();
  if (!scope?.self || !place || connection.peek() !== "online" || (!again && read.peek()?.place === place && askedFor === what && Date.now() - askedAt < AGAIN_MS)) return;
  const mine = ++turn, me = scope.self.id;
  askedFor = what;
  try {
    const [room, ...due] = await Promise.all([startersIn(scope), ...who.map((a) => readDue(scope, a.id, a.status.day ?? "").catch(() => read.peek()?.due.get(a.id) ?? []))]);
    if (mine !== turn) return;
    const all = room.flatMap((e) => parseBack(e) ?? []);
    read.value = { place, scope, backs: all.filter((b) => b.to === me).sort((a, b) => b.at - a.at), mine: new Map(all.filter((b) => b.by.id === me).map((b) => [b.to, b])), due: new Map(who.map((a, i) => [a.id, due[i]])) };
    askedAt = Date.now();
  } catch { /* asked again the next time Home comes up */ }
}
/** Somebody wrote something down, or a task changed, while Home is up. */
export function coverCame(ev: MiniEvent): void {
  const scope = statusScope.peek(), e = ev as unknown as Record<string, unknown>;
  if (!scope) return;
  if (ev.type === "portal.collab.ops") { if (isObj(ev.target) && ev.target.id === `${CORE}/starters` && eventIn(ev, scope)) void lookCover(true); return; }
  if (ev.type === "portal.event" && e.account === scope.account && typeof e.action === "string" && e.action.startsWith("task.") && coveringFor.peek().length) lookSoon();
}
/** A board that is being tidied sends many of these at once. */
let soon: ReturnType<typeof setTimeout> | undefined;
const lookSoon = (): void => { soon ??= setTimeout(() => { soon = undefined; void lookCover(true); }, 1500); };
/** Bring up a task, in the project it is in. True when it opened. */
export function openDue(t: DueTask): boolean {
  const at = contexts.peek()?.active;
  if (!at) return false;
  const context: Context = { ...(at.account ? { account: at.account } : {}), ...(at.org ? { org: at.org } : {}), workspace: at.workspace, ...(t.project ? { project: t.project.id } : {}) };
  return openTaskItem(t.id, context) !== null;
}

const session = `cover-${randomWord(12)}`;
/** Keep what somebody should know when they are back; no words takes it away. `was`: the note these words were written over, which a newer one is not. Throws the reason in words. */
export async function keepBack(to: string, words: string, was: Back | null): Promise<void> {
  const scope = statusScope.peek(), me = scope?.self;
  if (!scope || !me) throw new NotKept("Mini does not know who you are here. Sign in again, then try once more.");
  const id = backId(to, me.id), clean = cleanLines(words, BACK_MAX);
  try {
    const r = await writeCoreRoom(scope, "starters", session, [clean ? { op: "set", id, value: backValue(clean, me.name || "A teammate"), ifSeq: was?.seq ?? 0 } : { op: "del", id, ifSeq: was?.seq ?? 0 }]);
    if (!r?.applied.length) throw new NotKept("It was changed in another window a moment ago. Your words are still here, so you can try again.");
  } catch (e) { throw whyNotKept(e, scope); } finally { await lookCover(true); }
}
/** The lines a note got since it stood as `was` that are not among `words`: an agent adds to it while the person writes. */
export const addedSince = (was: Back | null, now: Back | null, words: string): string => {
  const known = new Set([...(was?.words ?? "").split("\n"), ...cleanLines(words, Number.MAX_SAFE_INTEGER).split("\n")]);
  return (now?.words ?? "").split("\n").filter((l) => l && !known.has(l)).join("\n");
};
/** They have read it: it goes, everywhere they are signed in. True when it went. */
export async function gotBack(scope: CollabScope, b: Back): Promise<boolean> {
  try {
    const r = await writeCoreRoom(scope, "starters", session, [{ op: "del", id: b.id, ifSeq: b.seq }]);
    await lookCover(true);
    // More was written since this was read: that is shown first.
    return !!r?.applied.length;
  } catch (e) { toast(whyNotKept(e, scope).message, { icon: "warn" }); return false; }
}

// ------------------------------------------------------------------ being asked

const KEY = "mini.cover.heard.v1", KEPT = 40;
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
let held: string[] = [];
function heard(): string[] { try { const v: unknown = JSON.parse(ls?.getItem(KEY) ?? "[]"); if (Array.isArray(v)) return v.filter((i): i is string => typeof i === "string"); } catch { /* what this window holds */ } return held; }
/** The one who covers is told once for each absence, wherever they are in Mini; Home has the rest. */
export function wireCover(): () => void {
  return effect(() => {
    const now = coveringFor.value, place = placeOf(statusScope.value);
    if (!place || !now.length) return;
    untracked(() => {
      const known = heard(), fresh = now.map((a) => ({ a, key: JSON.stringify([place, a.id, a.status.day ?? ""]) })).filter((f) => !known.includes(f.key));
      if (!fresh.length) return;
      held = [...known, ...fresh.map((f) => f.key)].slice(-KEPT);
      try { ls?.setItem(KEY, JSON.stringify(held)); } catch { /* kept for this window */ }
      for (const { a } of fresh) toast(coverTitle(a, Date.now()), { icon: "users", action: "Show", onAction: () => { goHome(); }, ttl: 10_000 });
      void lookCover(true);
    });
  });
}
/** "You cover for Asha until Monday". */
export const coverTitle = (a: Away, now: number): string => ["You cover for", a.name, untilWords({ ...a.status, text: "" }, now)].filter(Boolean).join(" ");

/** For tests: forget everything this window holds. */
export function resetCoverForTests(): void { awaySheet.value = null; read.value = null; held = []; askedAt = 0; askedFor = ""; turn++; clearTimeout(soon); soon = undefined; }
