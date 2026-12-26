// What was said of a goal in check-ins. Somebody can use a goal of the place in Check-ins and say there, with a check-in, where it is
// and how sure they are of it. That is people's word beside the finished work, so it is shown next to how far a goal is and changes
// nothing about it. Check-ins answers with what this device last saw of the project (its action `checkin.goals.list.v1`).
import { signal } from "@preact/signals";
import type { CollabScope } from "@mini/types";
import * as MINI from "@mini/types/appIds";
import { api } from "../api/client";
import { goalLine } from "./goals";
import { activeTeamScope } from "./itemDiscussions";
import { appById, openView } from "./store";

const LIST = "checkin.goals.list.v1", WORDS = 90;
type Words = ReadonlyMap<string, string>;
const read = signal<{ scope: string; words: Words } | null>(null);

const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
/** By the goal's id, "55% of 100%, likely. Last talked about today", or empty for one that is used there and not talked about yet. */
export function wordsIn(output: unknown): Words {
  const goals = (output as { goals?: unknown } | null)?.goals, out = new Map<string, string>();
  for (const g of Array.isArray(goals) ? goals as Record<string, unknown>[] : []) {
    const to = g?.linkedTo as { app?: unknown; goal?: unknown } | undefined;
    if (to?.app !== "home" || typeof to.goal !== "string") continue;
    out.set(to.goal, typeof g.sure !== "string" ? "" : `${goalLine(g.now, WORDS)}, ${lower(goalLine(g.sure, 20))}. ${goalLine(g.lastSaid, WORDS)}`);
  }
  return out;
}
/** Check-ins is here and shows this project's goals. It has no page of its own for a workspace without a project. */
export function canUse(scope: CollabScope): boolean {
  const there = appById.value.get(MINI.checkin);
  return scope.kind === "project" && scope.key === activeTeamScope.value?.key && !!there?.enabled && !!there.manifest.actions?.some((a) => a.id === LIST);
}
/** Hands one goal over to Check-ins, on a press: its id, its words and its day, and nothing of its work. Used there already, it opens. */
export const handToCheckins = (g: { id: string; title: string; day?: string }): boolean =>
  openView({ appId: MINI.checkin, params: { goalFromHome: { id: g.id, title: g.title, ...(g.day ? { day: g.day } : {}) }, at: Date.now() } }) !== null;
/** Asked when goals show, for the place in front alone: an action answers for that one. */
export async function lookGoalWords(scope: CollabScope): Promise<void> {
  if (!canUse(scope)) return;
  try {
    const r = await api.invoke({ action: LIST, input: {} });
    if (r.status === "ok" && scope.key === activeTeamScope.peek()?.key) read.value = { scope: scope.key, words: wordsIn(r.output) };
  } catch { /* the goals say how far the work is without it */ }
}
export const goalWordsOf = (scope: CollabScope, goal: string): string | undefined => (read.value?.scope === scope.key ? read.value.words.get(goal) : undefined);
export function resetGoalWordsForTests(): void { read.value = null; }
