// The commits that name a Board task (../commit/trailer.ts), as the Editor's list and the Board show them. git's own log is asked,
// each time, so nothing is kept. Shared by the view and the worker. Best effort: without git there is no answer.
import type { GitCommit, GitCommitInfo } from "@mini/types";
import { sameTitle, searchFor, tasksIn } from "../commit/trailer";

export interface TaskCommit { short: string; sha: string; subject: string; at: number }
export interface GitLog { log(o: { search: string; limit: number }): Promise<GitCommit[]>; commitInfo(o: { rev: string }): Promise<GitCommitInfo> }
export const MAX_COMMITS = 5;
/** Looked at line by line at most: a commit may only speak of the task, or name another one that begins like it. */
const MOST = 12;

/** Newest first, at most five; undefined when git can't be asked. */
export async function commitsOf(git: GitLog, title: string): Promise<TaskCommit[] | undefined> {
  try {
    const found = await git.log({ search: searchFor(title), limit: MOST }), out: TaskCommit[] = [];
    if (!Array.isArray(found)) return undefined;
    for (let i = 0; i < found.length && out.length < MAX_COMMITS; i += MAX_COMMITS) {
      const some = await Promise.all(found.slice(i, i + MAX_COMMITS).map(async (c): Promise<TaskCommit[]> => {
        const { body } = await git.commitInfo({ rev: c.sha });
        return tasksIn(body).some((t) => sameTitle(t, title)) ? [{ short: c.short, sha: c.sha, subject: c.subject.trim() || "No message", at: c.at }] : [];
      }));
      out.push(...some.flat());
    }
    return out.slice(0, MAX_COMMITS);
  } catch { return undefined; }
}

/** There may be more than are listed. */
export const commitsWords = (n: number): string => (n >= MAX_COMMITS ? `the last ${n} commits` : `${n} ${n === 1 ? "commit" : "commits"}`);
