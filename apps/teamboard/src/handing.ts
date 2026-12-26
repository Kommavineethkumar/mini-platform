// Where a task that one person gave to another stands, read from the task and its comments. The comments themselves are written
// and read in @mini/briefs/handover, as Portal does. Pure.
import { addressParts } from "@mini/types";
import { giveBackBody, handoverOf, handoverState, progressNote, takeBody, wantsBack, type Handover } from "@mini/briefs/handover";
import { assignedUserId, type Comment, type Task } from "./core";

export interface Standing {
  answer: "waiting" | "taken" | "returned";
  /** Who gave it, and who it was given to. */
  giver: string; to: string;
  /** With its lines; without one the task was only assigned. */
  handover?: Handover;
  /** Why it came back. */
  why?: string;
  /** The giver asked for it back, and the holder has not said since that they have it. */
  wantedBack?: true;
  /** The holder wrote something else about it since they were given it. */
  replied?: true;
}

const BACK = giveBackBody("").split(" @{")[0] ?? "";

/** What the two of them wrote about it since it was given. */
function talk(comments: readonly Comment[], giver: string, holder: string, since: number): Pick<Standing, "wantedBack" | "replied"> {
  const own = comments.filter((c) => !c.from && c.createdAt >= since);
  const asked = Math.max(-1, ...own.filter((c) => c.author.id === giver && wantsBack(c)).map((c) => c.createdAt));
  const theirs = own.filter((c) => c.author.id === holder);
  const took = theirs.filter((c) => c.body.startsWith(takeBody()));
  const other = theirs.some((c) => !took.includes(c) && !c.body.startsWith(BACK));
  return { ...(asked >= 0 && !took.some((c) => c.createdAt > asked) ? { wantedBack: true } : {}), ...(other ? { replied: true } : {}) };
}

/**
 * Undefined when nobody gave it to anybody: unassigned, taken by its holder, or a bot's. A hand-over counts only while the
 * task is still where it left it: once somebody assigned the task again without a note, its old lines say nothing.
 */
export function standing(task: Pick<Task, "id" | "assignee" | "assigneeLabel" | "assignedBy">, comments: readonly Comment[]): Standing | undefined {
  const holder = assignedUserId(task);
  if (!holder) return undefined;
  const from = task.assignedBy ? addressParts(task.assignedBy) : null;
  const assigner = from?.kind === "user" && from.host === null ? from.id : undefined;
  const { handover: h, answer, why } = handoverState(comments, holder);
  if (h && answer === "returned" && holder === h.by.id && (!task.assignedBy || assigner === h.to)) return { answer, giver: h.by.id, to: h.to, handover: h, ...(why ? { why } : {}) };
  const wentBack = (c: Comment) => !c.from && c.author.id === h?.to && c.createdAt >= h.at && c.body.startsWith(BACK);
  if (h && answer !== "returned" && (!task.assignedBy || assigner === h.by.id) && !comments.some(wentBack)) return { answer, giver: h.by.id, to: holder, handover: h, ...talk(comments, h.by.id, holder, h.at) };
  if (!assigner || assigner === holder) return undefined;
  // Only assigned. "I have this", or how it is going, answers this assigner, and only since the task last changed hands with a note.
  const since = Math.max(-1, ...comments.filter((c) => !c.from && (handoverOf(c) || c.body.startsWith(BACK))).map((c) => c.createdAt));
  const taken = comments.some((c) => !c.from && c.author.id === holder && c.createdAt >= since && (c.body.startsWith(takeBody(assigner)) || c.body === takeBody() || !!progressNote(c)));
  return { answer: taken ? "taken" : "waiting", giver: assigner, to: holder, ...talk(comments, assigner, holder, since) };
}
