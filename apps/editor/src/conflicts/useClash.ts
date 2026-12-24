// The files git says are in conflict, from whichever part of the Editor reads git, and the branch by name. Nothing is asked for this.
import { useEffect, useMemo, useState } from "preact/hooks";
import type { RepoLook } from "../branches/repo";
import { useRepoState } from "../branches/useRepoLook";
import type { CommitView } from "../commit/useCommit";
import { marksOf, type TreeMarks } from "../commit/model";
import type { GitChanges } from "../gitchanges/useGitChanges";

/** `marks`: for the file list, where Review and commit has none to give. */
export function useClash(git: Pick<GitChanges, "files" | "branch">, commits: Pick<CommitView, "on" | "host" | "marks">, look: RepoLook): { files: readonly string[]; branch: string | null; marks: TreeMarks | undefined } {
  const { on, host, marks } = commits, [branch, setBranch] = useState<string | null>(null);
  useEffect(() => {
    if (!on) { setBranch(null); return; }
    const look = () => setBranch(host.state().branch);
    look();
    return host.subscribe(look);
  }, [on, host]);
  const { conflicts: more, branch: named } = useRepoState(look);
  const seen = useMemo(() => [...new Set([...(marks ? [...marks.files].flatMap(([path, word]) => (word === "conflict" ? [path] : [])) : []), ...git.files.flatMap((f) => (f.kind === "conflict" ? [f.path] : [])), ...more])].sort(), [marks, git.files, more]);
  const key = seen.join("\n");
  // The file list is drawn again only when these moved.
  return useMemo(() => ({ files: seen, branch: git.branch ?? branch ?? named, marks: seen.length ? marksOf(seen.map((path) => ({ path, paths: [path], kind: "conflict", untracked: false, staged: "no" }))) : undefined }), [key, git.branch, branch, named]);
}
