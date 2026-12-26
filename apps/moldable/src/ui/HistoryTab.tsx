import { useEffect, useMemo, useState } from "preact/hooks";
import { Empty, ErrorNote, Spinner } from "@mini/kit";
import { parseGitLog, type GitCommit } from "../core/code";
import type { ViewSpec } from "../core/views";
import type { SurfaceProps, Workspace } from "../services";
import { ViewHost } from "./ViewHost";

type State = { status: "loading" } | { status: "error"; message: string } | { status: "ok"; commits: GitCommit[] };

/** `git log` for the open file, or for the whole workspace when no file is open. Loads while the tab is showing. */
export function HistoryTab({ ws, path, active, inspect }: { ws: Workspace; path?: string; active: boolean; inspect: SurfaceProps["inspect"] }) {
  const [state, setState] = useState<State>();

  useEffect(() => {
    if (!active) return;
    let live = true;
    setState({ status: "loading" });
    ws.git(["log", "--pretty=format:%H%x1f%an%x1f%at%x1f%s", "-n", "200", ...(path ? ["--", path] : [])]).then((r) => {
      if (!live) return;
      setState(r.code === 0 ? { status: "ok", commits: parseGitLog(r.stdout) } : { status: "error", message: r.stderr.trim() || `git exited with ${r.code}` });
    }, (e: unknown) => { if (live) setState({ status: "error", message: e instanceof Error ? e.message : String(e) }); });
    return () => { live = false; };
  }, [active, path]);

  const spec = useMemo<ViewSpec | undefined>(() => state?.status === "ok" ? {
    kind: "table", columns: ["Commit", "Author", "Date", "Subject"],
    rows: state.commits.map((c) => ({ cells: [c.hash.slice(0, 7), c.author, new Date(c.at).toLocaleDateString(), c.subject], value: c })),
  } : undefined, [state]);

  if (!state || state.status === "loading") return <p class="sf-muted"><Spinner /> Reading history…</p>;
  if (state.status === "error") return <ErrorNote error={state.message} />;
  return (
    <div class="sf-history">
      <p class="sf-muted">{path ? `Changes to ${path}` : "Changes in the whole workspace"}{state.commits.length >= 200 ? " (latest 200)." : `: ${state.commits.length} ${state.commits.length === 1 ? "commit" : "commits"}.`}</p>
      {spec && state.commits.length ? <ViewHost spec={spec} onInspect={inspect} /> : <Empty icon="history" title="No commits yet" />}
    </div>
  );
}
