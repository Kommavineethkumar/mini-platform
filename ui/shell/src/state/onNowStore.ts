// What the people of the workspace in front are on now (onNow.ts has the rules): what is read for it, and when. It only reads, and only
// what this person can open anyway: the Portal leaves out every board they cannot. Nobody is told who looked.
//
// It is the workspace's, also from a project in it, as "Meet your team" is. Nothing is read until something shows it; then it follows.
import { computed, signal } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import { api } from "../api/client";
import { bringItem, canBring } from "./bringItem";
import { loadBundledApps } from "./bundledApps";
import { bare } from "./inboxLogic";
import { activeTeamScope } from "./itemDiscussions";
import { onNow, tasksIn, type Change, type TeamTask, type Work } from "./onNow";
import { connection, contexts, eventTaps } from "./store";
import { liveChangesIn, loadActivity } from "./teamActivity";
import { statusScope } from "./teamStatus";

/** The Portal's biggest page, the newest tasks first. */
const PAGE = 500;
const AGAIN_MS = 5 * 60_000, SETTLE_MS = 1500;
const placeOf = (s: CollabScope | null): string | null => (s?.self && s.account && s.orgId && s.workspaceId ? JSON.stringify([s.account, s.self.id, s.key]) : null);
const read = signal<{ place: string; tasks: TeamTask[]; at: number } | null>(null);
let asked: { place: string; at: number } | null = null, turn = 0, later: ReturnType<typeof setTimeout> | undefined;

/** Read it, unless that was done a moment ago. A read that fails says nothing about anybody, and is tried again the next time. */
export async function lookOnNow(again = false): Promise<void> {
  const scope = statusScope.peek(), place = placeOf(scope);
  if (!scope || !place || connection.peek() !== "online" || (!again && asked?.place === place && Date.now() - asked.at < AGAIN_MS)) return;
  const mine = ++turn;
  asked = { place, at: Date.now() };
  eventTaps.add(onEvent);
  void loadActivity(scope); void loadBundledApps();
  const front = activeTeamScope.peek();
  if (front && front.key !== scope.key) void loadActivity(front);
  try {
    const raw = await api.portal<unknown>(scope.account as string, "GET", `orgs/${encodeURIComponent(bare(scope.orgId ?? ""))}/tasks?limit=${PAGE}`);
    if (mine === turn) read.value = { place, tasks: tasksIn(raw, bare(scope.workspaceId ?? "")), at: Date.now() };
  } catch { if (mine === turn) asked = null; }
}
/** Work moved on a board: a few moves in a row are read once. */
function onEvent(ev: MiniEvent): void {
  const e = ev as unknown as Record<string, unknown>;
  if (ev.type !== "portal.event" || typeof e.action !== "string" || !e.action.startsWith("task.") || e.account !== statusScope.peek()?.account || read.peek()?.place !== placeOf(statusScope.peek())) return;
  clearTimeout(later);
  later = setTimeout(() => { void lookOnNow(true); }, SETTLE_MS);
}

/** The day "2026-12-28", in a few letters. */
export const dayWords = (key: string): string => { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }); };
const projectOf = (s: CollabScope | null): string | null => (s?.kind === "project" ? bare(s.projectId ?? "") || null : null);
const changesOf = (s: CollabScope): Change[] => liveChangesIn(s).map((entry) => ({ entry, project: projectOf(s) }));
const tasksHere = computed<TeamTask[]>(() => { const r = read.value; return r && r.place === placeOf(statusScope.value) ? r.tasks : []; });

/** By person, in the workspace and all its projects. Empty until it was read. */
export const teamOnNow = computed<ReadonlyMap<string, Work[]>>(() => {
  const scope = statusScope.value, front = activeTeamScope.value, project = projectOf(front);
  return scope ? onNow(tasksHere.value, [...changesOf(scope), ...(front && project ? changesOf(front) : [])], canBring, Date.now(), dayWords, project) : new Map();
});
/** The same for the place in front alone: in a project, only what is in the project. */
export const placeOnNow = computed<ReadonlyMap<string, Work[]>>(() => {
  const front = activeTeamScope.value, project = projectOf(front);
  return front && project ? onNow(tasksHere.value.filter((t) => t.project?.id === project), changesOf(front), canBring, Date.now(), dayWords, project) : teamOnNow.value;
});

/** Open one of them, in the project it is in. False when it could not be. */
export function openWork(w: Work): boolean {
  const at = contexts.peek()?.active;
  if (!at) return false;
  if (w.project === projectOf(activeTeamScope.peek())) return bringItem(w.app, w.itemKey, w.view);
  return bringItem(w.app, w.itemKey, w.view, { ...(at.account ? { account: at.account } : {}), ...(at.org ? { org: at.org } : {}), workspace: at.workspace, ...(w.project ? { project: w.project } : {}) });
}

/** For tests: forget everything this window holds. */
export function resetOnNowForTests(): void { read.value = null; asked = null; turn++; clearTimeout(later); eventTaps.delete(onEvent); }
