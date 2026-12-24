// Review and commit (Labs, `labsCommit`): "Describe this branch for a pull request". The commits the branch has and the main branch
// does not, and what they changed together, into the Agent's box: a title and a description to read there and copy. Filled in,
// never sent, by the same rules as a commit message (messageAsk.ts). Pure.
import type { GitBranch, GitCommit, GitDiffFile } from "@mini/types";
import { MAX_ASK_CHARS } from "../ask";
import { holdsSecrets, mayHoldSecret } from "../comments/policy";
import { type ChangedFile, reviewAsk } from "../gitchanges/model";
import { maySecret } from "../gitchanges/secrets";
import { withoutSecretLines } from "./messageAsk";
import { commitsWord } from "./model";

/** The most commits looked at, and how many are read in full for what stands under their first line. */
export const MOST_COMMITS = 50, MOST_BODIES = 10;

/** The main branch, as the server has it when that is known here; null on it, or when there is none by its usual names. */
export function mainOf(branches: readonly Pick<GitBranch, "name" | "remote">[], here: string | null): string | null {
  if (!here || here === "main" || here === "master") return null;
  return ["origin/main", "origin/master"].find((n) => branches.some((b) => b.remote && b.name === n)) ?? ["main", "master"].find((n) => branches.some((b) => !b.remote && b.name === n)) ?? null;
}

/** Where the branch last met the main one, for the commits only it has (newest first): the newest parent that is not one of them. */
export function metAt(commits: readonly Pick<GitCommit, "sha" | "parents">[]): string | null {
  const own = new Set(commits.map((c) => c.sha));
  for (const c of commits) { const p = c.parents.filter((x) => !own.has(x)).at(-1); if (p) return p; }
  return null;
}

const secret = (path: string): boolean => maySecret(path) || holdsSecrets(path);
export const branchChanges = (files: readonly GitDiffFile[]): ChangedFile[] => files.map((f) => ({
  path: f.path, ...(f.oldPath && f.oldPath !== f.path ? { from: f.oldPath } : {}), kind: "changed", ...(f.binary ? { noLines: true } : {}), secret: secret(f.path) || (!!f.oldPath && secret(f.oldPath)),
}));

export interface Described { subject: string; body?: string }
export function describeAsk({ branch, commits, patch, files }: { branch: string; /** Newest first. */ commits: readonly Described[]; patch: string; files: readonly ChangedFile[] }) {
  const said = [...commits].reverse().map((c) => [`- ${c.subject}`, ...(c.body?.trim() ? c.body.trim().split("\n").map((l) => (l ? `  ${l}` : "")) : [])].filter((l) => !mayHoldSecret(l)).join("\n"));
  const question = `Write a title and a description for a pull request from ${commits.length === 1 ? "this commit" : `these ${commitsWord(commits.length)}`} on the branch ${branch}. Put the title on the first line, then what changed and why in a few short lines. Say how it was tested only if the commits say so.`;
  const review = reviewAsk(withoutSecretLines(patch), files, question);
  return {
    intent: "ask.agent" as const,
    data: {
      prompt: review?.data.prompt ?? question, chat: "new",
      attachments: [{ kind: "text", title: "Commits, the oldest first", text: said.join("\n").slice(0, MAX_ASK_CHARS) }, ...(review ? [{ ...review.data.attachments[0], title: "What they changed together" }] : [])],
    },
  };
}
