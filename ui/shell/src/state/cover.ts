// Somebody covers for a teammate who is away (docs/design/project-starters.md, "While you are away"): the rules. Pure. Who covers is
// part of what the person who is away says of themselves (@mini/types/teamStatus), so it shows and ends with their status. What the one
// who covers wants them to know is an entry `back-<them>~<who covered>` of the workspace's core room `starters`. The reads, the
// writes and what Home shows are coverStore.ts, the dialog frame/AwayDialog.tsx, the cards frame/CoverCard.tsx.
import type { CoreEntry } from "@mini/types/coreRoom";
import { cleanLines } from "@mini/types/teamStatus";

export { NOTE_MAX, cleanLines, coverValue, parseCover, type Cover } from "@mini/types/teamStatus";

/** What the one who covered writes down for them. */
export const BACK_MAX = 2000;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const line = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, max).join("").trim() : "");
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// ------------------------------------------------------------------ what cannot wait

export interface DueTask { id: string; title: string; due: string; /** The project it is in; null for the workspace's own. */ project: { id: string; name: string } | null }
/**
 * The open tasks in a workspace and its projects that are due before somebody is back, the earliest first. `back`: the first day they are
 * here again ("2026-12-28"). `raw`: what the Portal says is with them in the organisation.
 */
export function dueBefore(raw: unknown, workspace: string, back: string): DueTask[] {
  const all = isObj(raw) && Array.isArray(raw.tasks) ? raw.tasks.filter(isObj) : [];
  return all.flatMap((t): DueTask[] => {
    const scope = isObj(t.scope) ? t.scope : {}, ws = isObj(scope.workspace) ? scope.workspace.id : null, p = isObj(scope.project) ? scope.project : null, title = line(t.title, 160);
    if (t.done === true || ws !== workspace || typeof t.id !== "string" || !title || typeof t.due !== "string" || !DAY.test(t.due) || t.due >= back) return [];
    return [{ id: t.id, title, due: t.due, project: p && typeof p.id === "string" ? { id: p.id, name: line(p.name, 80) } : null }];
  }).sort((a, b) => a.due.localeCompare(b.due) || a.title.localeCompare(b.title));
}
/** "2 tasks are due before you are back". */
export const dueWords = (n: number): string => (n === 1 ? "1 task of yours is due before you are back" : `${n} tasks of yours are due before you are back`);

// ------------------------------------------------------------------ for when they are back

/** What somebody who covered wrote down for the person who was away. */
export interface Back { id: string; seq: number; to: string; by: { id: string; name: string }; at: number; words: string }
export const backId = (to: string, by: string): string => `back-${to}~${by}`;
export function parseBack(e: CoreEntry): Back | null {
  const m = /^back-([^~]+)~([^~]+)$/.exec(e.id), v = e.value;
  // The Portal says who wrote it: one whose id names somebody else is nobody's word.
  if (!m || m[2] !== e.by || m[1] === e.by || !isObj(v) || v.v !== 1) return null;
  const words = cleanLines(v.words, BACK_MAX);
  return words ? { id: e.id, seq: e.seq, to: m[1], by: { id: e.by, name: line(v.byName, 60) || "A teammate" }, at: e.at, words } : null;
}
export const backValue = (words: string, byName: string): Record<string, unknown> => ({ v: 1, byName, words: cleanLines(words, BACK_MAX) });
