// A comment of a review is dealt with, or open again (Labs: the Reader's `labsReviewMarks`; docs/design/review-tasks.md, "Finishing
// a comment"): what is kept in the project's shared room, how it is read, and what the panel lists. Pure: no DOM, no host, no SDK.
//
//   done:<review>:<comment>   { v: 1, state: "resolved", name, replies }   beside the tasks' entries; an older Reader never looks it up
// `replies` is how many answers whoever resolved it had seen. An answer after that opens the comment again, and nobody has to write it.
import { shownName } from "../live/people";
import type { Note } from "../review";
import type { Entry, Person } from "./model";

export type Show = "open" | "all" | "untasked";
export interface Resolved { by: Person; at: number }
/** What stands beside a comment: dealt with, or open again because `reply` answered it afterwards. */
export type State = { is: "resolved"; by: Person; at: number } | { is: "again"; reply: string };

export const doneId = (review: string, comment: string): string => `done:${review}:${comment}`;

/** What an entry says of its comment now; null when that is nothing: the comment is open. */
export function readState(e: Entry | undefined, note: Pick<Note, "replies">, names?: ReadonlyMap<string, string>): State | null {
  const v = e?.value && typeof e.value === "object" && !Array.isArray(e.value) ? (e.value as Record<string, unknown>) : null;
  if (!e?.by || v?.v !== 1 || v.state !== "resolved" || typeof v.replies !== "number" || !Number.isSafeInteger(v.replies) || v.replies < 0) return null;
  // The count says what they had seen; the Portal's own times catch one that says too much.
  const seen = v.replies, after = note.replies.find((r, i) => i >= seen || r.createdAt > e.at);
  if (after) return { is: "again", reply: shownName(after.author?.name) };
  return { is: "resolved", by: { id: e.by, name: shownName(names?.get(e.by) ?? v.name) }, at: e.at };
}

/** "10:42" today, "Dec 20" before that. */
export function whenWords(at: number, now: number): string {
  const d = new Date(at), today = new Date(now);
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(d.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) });
}
export const resolvedWords = (r: Resolved, me: string, now: number): string => `Resolved by ${r.by.id === me ? "you" : r.by.name}, ${whenWords(r.at, now)}`;
export const openWords = (n: number): string => (n ? `${n} open` : "No open comments.");
export const stillOpen = (n: number): string => (n === 1 ? "1 comment is still open." : `${n} comments are still open.`);

/** The comments the panel lists, and those it folds into one line at the end. `kept`: resolved, and in use here right now. */
export function sortOut<T extends Pick<Note, "id">>(notes: readonly T[], show: Show, is: { resolved(id: string): boolean; tasked(id: string): boolean; kept(id: string): boolean }): { listed: T[]; folded: T[] } {
  if (show === "all") return { listed: [...notes], folded: [] };
  const stays = (n: T) => !is.resolved(n.id) || is.kept(n.id);
  if (show === "untasked") return { listed: notes.filter((n) => stays(n) && (!is.tasked(n.id) || is.kept(n.id))), folded: [] };
  return { listed: notes.filter(stays), folded: notes.filter((n) => !stays(n)) };
}

// ---------------------------------------------------------------------------------------------------------- writing

export interface DoneRoom {
  readonly status: string;
  get(id: string): Entry | undefined;
  update(id: string, value: unknown, o: { ifSeq: number }): Promise<Entry>;
  remove(id: string, o?: { ifSeq: number }): Promise<void>;
  /** One try, now: nothing is kept to be sent later. An older Mini has none. */
  writeNow?(op: { op: "del"; id: string; ifSeq: number }, current: () => boolean): Promise<number>;
}
/** `first`: a teammate did the same a moment before, and nothing was written. */
export type Settled = { is: "done"; first?: Person } | { is: "refused"; why: string };

const away = (reopen: boolean) => `You are offline. You can ${reopen ? "reopen" : "resolve"} this comment when you are back online.`;
const no = (why: string): Settled => ({ is: "refused", why });

/** Resolve or reopen one comment, only on top of what this person was looking at: two people at once cannot cross. */
export async function settle(o: { room: DoneRoom; id: string; note: Pick<Note, "replies">; name: string; resolve: boolean; names?: ReadonlyMap<string, string> }): Promise<Settled> {
  const { room, id, resolve } = o, before = room.get(id);
  if (room.status !== "live") return no(away(!resolve));
  const now = () => readState(room.get(id), o.note, o.names);
  if ((now()?.is === "resolved") === resolve) return { is: "done" };
  try {
    if (resolve) {
      const kept = await room.update(id, { v: 1, state: "resolved", name: shownName(o.name), replies: o.note.replies.length }, { ifSeq: before?.seq ?? 0 });
      // Kept on this device only. It would go out later, over what somebody else may say meanwhile, and so would taking it back.
      if (kept?.pending) { await room.remove(id, { ifSeq: before?.seq ?? 0 }).catch(() => {}); return no(away(false)); }
    } else if (before && room.writeNow) await room.writeNow({ op: "del", id, ifSeq: before.seq }, () => room.status !== "closed");
    else {
      await room.remove(id, { ifSeq: before?.seq ?? 0 });
      if (room.status !== "live") return no("You are offline. This comment is reopened when you are back online.");
    }
  } catch (e) {
    const code = String((e as { collabCode?: unknown } | null)?.collabCode ?? "");
    if (code === "collab_conflict") {
      const at = now();
      if (at?.is === "resolved") return resolve ? { is: "done", first: at.by } : no("A teammate resolved this comment again a moment ago.");
      return resolve ? no("A teammate changed this comment a moment ago. Look again.") : { is: "done" };
    }
    if (code === "collab_offline") return no(away(!resolve));
    if (code === "collab_forbidden") return no("You can look at these comments, but not resolve them.");
    if (code === "collab_too_large" || code === "collab_full") return no("This project keeps as many of these as it can hold, so the comment could not be resolved.");
    return no(room.status === "live" ? "That did not go through. Try again." : away(!resolve));
  }
  return { is: "done" };
}

// ---------------------------------------------------------------------------------------------------------- the board

/** Which of these tasks are done, by the board's own Done column: the one its review rule names, else its last. Null when it is no board. */
export function doneOnBoard(raw: unknown): ReadonlySet<string> | null {
  const rec = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
  const answer = rec(raw), board = rec(answer?.board), columns = Array.isArray(board?.columns) ? board.columns.map((c) => rec(c)?.id).filter((id): id is string => typeof id === "string" && !!id) : [];
  if (!columns.length || !Array.isArray(answer?.tasks)) return null;
  const rule = rec(board?.reviewWorkflow)?.doneColumn, done = columns.find((id) => id === rule) ?? columns.at(-1);
  const ids = new Set<string>();
  for (const t of answer.tasks) { const task = rec(t); if (typeof task?.id === "string" && task.column === done) ids.add(task.id); }
  return ids;
}
