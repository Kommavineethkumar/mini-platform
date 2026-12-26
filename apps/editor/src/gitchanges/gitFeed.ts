// Changes since your last commit (`labsGitChanges`) beside Review and commit (`labsCommit`): what the two share when both are on.
// Git is then asked in one place (../commit/job.ts), and the changed files are one list (../commit/ChangesView.tsx). Pure.
import type { GitDiff, GitStatus } from "@mini/types";
import type { Change } from "../commit/changes";
import type { GitSaid } from "../commit/job";
import type { Looked } from "./looked";
import { type ChangedFile, NO_COMMIT, type Why, whyNot } from "./files";

/** What is known of the folder; `why`: why there is nothing, or nothing newer. */
export interface Look { status?: GitStatus; diff?: GitDiff; why?: Why }

/** What the commit side was told by git, as the review reads it. */
export function lookOf({ status, diff, error }: GitSaid): Look {
  const why = error === undefined ? undefined : whyNot(error);
  if (why && (why.kind !== "failed" || !status)) return { why };
  if (!status) return {};
  if (!status.head) return { why: NO_COMMIT };
  return { status, ...(diff ? { diff } : {}), ...(why ? { why } : {}) };
}

/** `files` in the order of the list on screen, so that the review walks down it. */
export function inListOrder(files: readonly ChangedFile[], list: readonly Change[]): ChangedFile[] {
  const at = new Map(list.map((c, i) => [c.path, i])), last = list.length;
  return [...files].sort((a, b) => (at.get(a.path) ?? last) - (at.get(b.path) ?? last));
}

/** The files another app asked to see (`show.changes`) in front; `first` is how many those are. */
export function askedFirst(list: readonly Change[], asked: ReadonlySet<string> | undefined): { list: readonly Change[]; first: number } {
  const first = asked?.size ? list.filter((c) => asked.has(c.path)) : [];
  return first.length ? { list: [...first, ...list.filter((c) => !asked?.has(c.path))], first: first.length } : { list, first: 0 };
}

/** The files another app asked to see that read as they did at the last commit. */
export const sameWords = (same: number, some: boolean): string => (some
  ? `${same === 1 ? "1 file" : `${same} files`} you came to see ${same === 1 ? "is" : "are"} the same as in your last commit.`
  : `${same === 1 ? "The file you came to see is" : "The files you came to see are"} the same as in your last commit.`);

/**
 * What was looked at, over the ticks for the commit. Looking at a file ticks nothing and unticks nothing: `offer` is there when
 * the ticks are on other files too, for the person to press.
 */
export function lookedLine(free: readonly Change[], looked: ReadonlyMap<string, Looked>, on: (c: Change) => boolean): { done: Change[]; words: string; offer: boolean } | null {
  const done = free.filter((c) => looked.get(c.path) === "looked"), n = done.length;
  if (!n) return null;
  if (n === free.length) return { done, words: "All looked at", offer: false };
  const same = free.every((c) => on(c) === (looked.get(c.path) === "looked"));
  return { done, words: `${n.toLocaleString("en-US")} of ${free.length.toLocaleString("en-US")} looked at${same ? `, and only ${n === 1 ? "that one is" : "those are"} ticked` : ""}`, offer: !same };
}
