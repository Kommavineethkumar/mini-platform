// Review and commit (Labs, `labsCommit`): with nothing left to commit, on a branch with commits the main one does not have, one quiet
// line to have them described for a pull request (describeAsk.ts). It reads git only, and only while the Changes view shows.
import { useEffect, useState } from "preact/hooks";
import { LinkButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { GitCommit } from "@mini/types";
import { explain } from "../files";
import { reviewPaths } from "../gitchanges/model";
import { branchChanges, describeAsk, mainOf, metAt, MOST_BODIES, MOST_COMMITS } from "./describeAsk";
import type { CommitState } from "./job";

/** The commits only this branch has, the newest first; none where there is no main branch to tell them from. */
async function ownCommits(repo: string, branch: string): Promise<GitCommit[]> {
  const { branches } = await mini.git.branches({ repo, remote: true }), main = mainOf(branches, branch);
  return main ? mini.git.log({ repo, since: main, limit: MOST_COMMITS }) : [];
}

export function DescribeBranch({ s, quiet }: { s: CommitState; /** Something is ticked for a commit: that comes first. */ quiet: boolean }) {
  const { repo, branch, head } = s, looks = !quiet && !s.doing && !!branch && !!head;
  const [found, setFound] = useState<{ head: string | null; commits: GitCommit[] } | null>(null), [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!looks || !branch) return;
    let here = true;
    ownCommits(repo, branch).catch(() => []).then((commits) => { if (here) setFound({ head, commits }); });
    return () => { here = false; };
  }, [looks, repo, branch, head]);
  const commits = looks && found?.head === head ? found?.commits ?? [] : [];
  if (!commits.length || !branch) return null;

  const ask = async () => {
    setAsking(true);
    try {
      const base = metAt(commits), at = { repo, to: "HEAD" };
      const files = base ? branchChanges((await mini.git.diff({ ...at, base, stat: true })).files) : [], paths = reviewPaths(files);
      const [patch, full] = await Promise.all([
        base && paths.length ? mini.git.diff({ ...at, base, paths }).then((d) => d.patch ?? "") : "",
        Promise.all(commits.map((c, i) => (i < MOST_BODIES ? mini.git.commitInfo({ repo, rev: c.sha }).then((x) => ({ subject: c.subject, body: x.body }), () => c) : c))),
      ]);
      await mini.intents.send(describeAsk({ branch, commits: full, patch, files })); // what went wrong there, Mini has said itself
    } catch (e) { mini.ui.toastError(`Could not hand the commits to the Agent. ${explain(e)}`); }
    finally { setAsking(false); }
  };
  return <div class="gc-agent mid"><LinkButton tone="muted" icon="agent" disabled={asking} title={`Puts the ${commits.length === 1 ? "commit" : `${commits.length} commits`} only this branch has in the Agent's box, for you to read and send`} onClick={() => void ask()}>Describe this branch for a pull request</LinkButton></div>;
}
