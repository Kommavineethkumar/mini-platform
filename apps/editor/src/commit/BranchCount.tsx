// Review and commit (Labs, `labsCommit`), in the status bar: the branch and how many files changed. Only for a folder git
// knows, or one it could know if it were allowed to be asked.
import { formatShortcut, Icon } from "@mini/kit";
import { branchWord, countWord } from "./changes";
import { repoHere, repoName } from "../repos/here";
import { useRepoDir } from "../repos/useRepoHere";
import { type CommitView, useCommitState } from "./useCommit";

export const COMMIT_KEY = "Shift+Alt+C";

export function BranchCount({ view }: { view: CommitView }) {
  const s = useCommitState(view.host), dir = useRepoDir(), project = dir && repoName(dir, repoHere.all);
  const button = (name: string, says: string, count: string, tip: string) => (
    <button type="button" class="sb ed-branch" aria-label={says} aria-expanded={view.open} title={`${tip} (${formatShortcut(COMMIT_KEY)})`} onClick={() => (view.open ? view.leave() : view.show())}>
      <Icon name="branch" size={12} /><span class="ed-branch-n">{name}</span>{count && <span class="ed-branch-c">, {count}</span>}
    </button>
  );
  if (s.seen === "shut" && s.shut?.kind === "access") return button("git", "git is not allowed here", "not allowed", "See why");
  if (s.seen !== "repo") return null;
  const n = countWord(s.changes, s.doing, s.total), name = project ? `${project}, ${branchWord(s)}` : branchWord(s);
  const count = s.stale ? "not checked" : n;
  return button(name, `${project ? `Project ${project}, ` : ""}${s.branch ? `${project ? "branch" : "Branch"} ${s.branch}` : project ? "no branch" : "No branch"}, ${count || "nothing changed"}. Review and commit`, count, s.branch ? "Review and commit" : `At commit ${s.head?.slice(0, 7) ?? ""}, on no branch. Review and commit`);
}
