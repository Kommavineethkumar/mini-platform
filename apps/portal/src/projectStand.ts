// "How it stands" at the top of a project's Home: its health, what is done and late, and the next milestone, as one line, with at
// most one thing to do about it. Pure: sections/HowItStands.tsx draws it. A project that has nothing yet says what to do first.
import { plain } from "./kept";
import { HEALTH_KIND, HEALTH_LABEL, STATUS_KIND, STATUS_LABEL, canPostUpdate, dueText, isClosed, sortMilestones, type ProjectRow } from "./projects";
import type { Milestone } from "./types";
import { plural } from "./util";

/** A check-in older than this says little about today. */
export const QUIET_DAYS = 7;
const DAY = 86_400_000;

type Kind = "ok" | "warn" | "danger" | "progress" | "neutral";
export interface Stand {
  /** The one state, in one colour. Null while nothing is known of it. */
  state: { label: string; kind: Kind } | null;
  /** The parts of the line. `late` is the one that is said louder. */
  parts: { key: "tasks" | "late" | "milestone"; words: string }[];
  /** Where its milestone opens. */
  milestone: string | null;
  /** Nothing was planned here yet: the first thing to do, in words. */
  empty: string | null;
  /** `start`: the first task, on the board. `late`: the late tasks. `checkin`: a new check-in. */
  act: "start" | "late" | "checkin" | null;
}

/** Nobody has put anything here yet. Unknown is not empty. */
export const isEmptyProject = (row: ProjectRow, known: boolean): boolean =>
  known && !isClosed(row) && row.total === 0 && row.milestonesOpen === 0 && !row.milestonesClosed && !row.latestUpdate;

const share = (m: Pick<Milestone, "doneTasks" | "totalTasks">): string => (m.totalTasks > 0 ? `${Math.min(m.doneTasks, m.totalTasks)} of ${m.totalTasks} done` : "");

export interface StandInput {
  row: ProjectRow;
  /** The task counts are known. */
  known: boolean;
  /** Null: not known, or not kept by this Portal. */
  milestones: readonly Milestone[] | null;
  today: string; now: number;
  /** May add work here, and the person's role in the organisation. */
  mayWrite: boolean; role: string;
}

export function projectStand({ row, known, milestones, today, now, mayWrite, role }: StandInput): Stand {
  const closed = isClosed(row), next = closed ? undefined : sortMilestones((milestones ?? []).filter((m) => m.status !== "closed"))[0];
  if (isEmptyProject(row, known) && !next) {
    return { state: null, parts: [], milestone: null, act: mayWrite ? "start" : null, empty: mayWrite ? "Nothing is planned here yet. Start with the first task." : "Nothing is planned here yet." };
  }
  // With no task and nobody's word for it, "On track" would be a guess.
  const healthy = !closed && (row.healthFrom !== "tasks" || (known && row.total > 0));
  const paused = row.status === "paused" || row.status === "planned";
  const state = closed || paused ? row.status && { label: STATUS_LABEL[row.status], kind: STATUS_KIND[row.status] } : healthy ? { label: HEALTH_LABEL[row.health], kind: HEALTH_KIND[row.health] } : null;
  const parts: Stand["parts"] = [];
  if (known && row.total > 0) parts.push({ key: "tasks", words: `${row.done} of ${plural(row.total, "task")} done` });
  if (known && !closed && row.overdue > 0) parts.push({ key: "late", words: `${row.overdue} late` });
  if (next) {
    const due = next.dueDate ? dueText(next.dueDate, today).replace(/^D/, "d") : "";
    parts.push({ key: "milestone", words: `Next: ${[plain(next.title, 60) || "a milestone", share(next), due].filter(Boolean).join(", ")}` });
  }
  const quiet = !row.latestUpdate || now - row.latestUpdate.createdAt > QUIET_DAYS * DAY;
  const act = closed || paused ? null : known && row.overdue > 0 ? "late" : known && row.open > 0 && quiet && canPostUpdate(row, role) ? "checkin" : null;
  return { state, parts, milestone: next?.id ?? null, empty: null, act };
}
