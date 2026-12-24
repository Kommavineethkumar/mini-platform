// AGT-25: the "Done in the worktree" card. When a worktree thread's run finishes and its folder holds changes (commits
// since the base, or edits not yet committed), the thread ends with a card that names the branch and the changed files
// and offers what the Changes pane already offers: review the changes, Create PR, Remove worktree. It reads with the
// same host.git calls as the Changes pane and writes only through the same controller methods, on the person's click.
// host.git has no merge, so "Merge into the base branch" is not offered: a PR brings the work in, and removing the
// worktree with its branch discards it.
import { tidyPath } from "@mini/kit/src/nativePath";
import { Button, Checkbox, Icon } from "@mini/kit";
import type { GitDiff, GitStatus } from "@mini/types";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Conversation, Run, WorktreeInfo } from "../core/types";
import { shortPath } from "../core/worktree";
import { gitError, prPrefill } from "./changes";
import type { Controller } from "./controller";

/** Files listed by name before the rest are counted. */
export const DONE_FILES_SHOWN = 8;

export interface WorktreeDone {
  /** Every path that differs from the base or is not committed, in the order git listed them, each once. */
  files: string[];
  /** Paths with changes not yet committed (staged, unstaged or new). */
  uncommitted: number;
  /** The repository path host.git reported (the worktree folder). */
  repo: string;
}

/** What the card shows from one status and one diff against the base (absent when the worktree has no base). */
export function worktreeDone(status: Pick<GitStatus, "repo" | "files">, diff?: Pick<GitDiff, "files"> | null): WorktreeDone {
  const seen = new Set<string>();
  const files: string[] = [];
  const add = (p: string) => { if (p && !seen.has(p)) { seen.add(p); files.push(p); } };
  for (const f of diff?.files ?? []) add(f.path);
  for (const f of status.files) add(f.path);
  return { files, uncommitted: status.files.length, repo: status.repo };
}

/** The card shows once the thread's last run has finished, while nothing runs on it, in a chat that has a worktree. */
export function showsWorktreeDone(conv: Pick<Conversation, "worktree"> | undefined, run: Pick<Run, "status"> | undefined, running: boolean): boolean {
  return !!conv?.worktree && !!run && run.status === "done" && !running;
}

type Ctl = Pick<Controller, "gitChanges" | "gitCreatePR" | "removeWorktree"> & { toggleInspector?: Controller["toggleInspector"] };

export interface WorktreeDoneCardProps {
  c: Ctl;
  conv: Pick<Conversation, "id" | "title" | "worktree" | "goal">;
  run: Pick<Run, "id" | "status" | "segments">;
  running: boolean;
}

export function WorktreeDoneCard(props: WorktreeDoneCardProps) {
  const wt = props.conv.worktree;
  if (!wt) return null;
  const identity = JSON.stringify([props.conv.id, props.run.id, props.run.status, wt.repo, wt.path, wt.branch, wt.base, wt.baseCommit, wt.createdAt]);
  return <WorktreeDoneReview key={identity} {...props} wt={wt} />;
}

function WorktreeDoneReview({ c, conv, run, running, wt }: WorktreeDoneCardProps & { wt: WorktreeInfo }) {
  const base = wt.baseCommit ?? wt.base;
  const [done, setDone] = useState<WorktreeDone | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [confirmedEmptyAfterRetry, setConfirmedEmptyAfterRetry] = useState(false);
  const [checking, setChecking] = useState(false);
  const reading = useRef(false);
  const [note, setNote] = useState("");
  const [prUrl, setPrUrl] = useState("");
  const [busy, setBusy] = useState(false);
  type Removal = { token: symbol; deleteBranch: boolean };
  const [removing, showRemoving] = useState<Removal | null>(null);
  const activeRemoval = useRef<Removal | null>(null);
  const setRemoving = (review: Removal | null) => {
    activeRemoval.current = review;
    showRemoving(review);
  };
  const acting = useRef(false);
  const mounted = useRef(true);
  useLayoutEffect(() => () => { mounted.current = false; activeRemoval.current = null; }, []);

  // Commits since the base and edits not committed: a diff against the base (when there is one) and the status.
  const load = async (retry = false) => {
    if (!mounted.current || reading.current) return;
    reading.current = true;
    setChecking(true);
    try {
      const r = await c.gitChanges(base ? "base" : "unstaged", { repo: wt.path, base });
      if (!mounted.current) return;
      const result = worktreeDone(r.status, base ? r.diff : null);
      setDone(result);
      setConfirmedEmptyAfterRetry(retry && !result.files.length);
      setReadFailed(false);
    } catch {
      if (!mounted.current) return;
      setDone(null);
      setConfirmedEmptyAfterRetry(false);
      setReadFailed(true);
    } finally {
      reading.current = false;
      if (mounted.current) setChecking(false);
    }
  };
  // The parent keys this review to the exact chat, run and worktree.
  useEffect(() => { void load(); }, []);

  if (readFailed || confirmedEmptyAfterRetry) return (
    <section class="ag-wt-done" aria-label="Worktree changes">
      <div class="muted" role="status">{checking ? "Checking worktree changes…" : readFailed ? "Could not read the worktree changes." : "No file changes reported in this worktree."}</div>
      {readFailed && <div class="ag-wt-done-acts">
        <Button size="sm" disabled={checking} onClick={() => void load(true)}>{checking ? "Checking changes…" : "Retry changes"}</Button>
      </div>}
    </section>
  );
  if (!done?.files.length) return null;

  const act = async (fn: () => Promise<unknown>) => {
    if (!mounted.current || acting.current || running) return;
    acting.current = true;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      if (mounted.current) setNote(gitError(e));
    } finally {
      acting.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const createPr = () => void act(async () => {
    const summary = run.segments.filter((s) => s.type === "text").map((s) => ("text" in s ? s.text : "")).join("\n");
    const evidence = conv.goal?.successCriteria.flatMap((x) => (x.evidence ? [`${x.text}: ${x.evidence}`] : [])) ?? [];
    const url = await c.gitCreatePR(done.repo, prPrefill(conv.title || "Changes", summary, evidence));
    if (!mounted.current) return;
    setPrUrl(url);
    window.open(url, "_blank", "noopener,noreferrer");
  });
  const remove = (review: Removal) => {
    const current = activeRemoval.current;
    if (!current || review.token !== current.token) return;
    void act(async () => {
      setRemoving(null);
      const ok = await c.removeWorktree(conv.id, { deleteBranch: current.deleteBranch, force: true });
      if (!ok && mounted.current) await load();
    });
  };

  const n = done.files.length;
  const label = `Done in the worktree · ${n} file${n === 1 ? "" : "s"} changed`;
  const committed = done.uncommitted === 0;
  return (
    <section class="ag-wt-done" aria-label={label}>
      <div class="ag-wt-done-head">
        <Icon name="branch" size={14} color="var(--agent)" />
        <b>{label}</b>
      </div>
      <div class="ag-wt-done-where">
        On the branch <b class="ag-wt-done-branch">{wt.branch}</b>
        {wt.base ? <> from <b>{wt.base}</b></> : null}, in <span title={tidyPath(wt.path)}>{shortPath(wt.path)}</span>.
      </div>
      <ul class="ag-wt-done-files" aria-label="Changed files">
        {done.files.slice(0, DONE_FILES_SHOWN).map((f) => <li key={f} title={f}>{f}</li>)}
        {n > DONE_FILES_SHOWN && <li class="muted">+{n - DONE_FILES_SHOWN} more</li>}
      </ul>
      {!committed && (
        <div class="muted">
          {done.uncommitted} file{done.uncommitted === 1 ? " is" : "s are"} not committed yet. Commit {done.uncommitted === 1 ? "it" : "them"} in Changes before you create a PR.
        </div>
      )}
      <div class="muted">A PR brings the work into {wt.base ?? "the base branch"}. Removing the worktree with its branch discards it.</div>
      {!removing ? (
        <div class="ag-wt-done-acts">
          {c.toggleInspector && <Button size="sm" kind={committed ? undefined : "primary"} onClick={() => c.toggleInspector?.(true, "files")}>Review changes</Button>}
          <Button size="sm" kind={committed ? "primary" : undefined} disabled={busy || running || !committed}
            title={committed ? `Push ${wt.branch} and open the pull request form` : "Commit the changes first"} onClick={createPr}>Create PR</Button>
          <Button size="sm" kind="ghost" disabled={busy || running} onClick={() => setRemoving({ token: Symbol(), deleteBranch: false })}>Remove worktree…</Button>
        </div>
      ) : (
        <div class="ag-changes-confirm" role="alertdialog" aria-label="Remove the worktree">
          <span>Remove the folder {shortPath(wt.path)}? The chat stays. Uncommitted changes there are lost.</span>
          <Checkbox checked={removing.deleteBranch} onChange={(on) => { if (activeRemoval.current?.token === removing.token) setRemoving({ ...removing, deleteBranch: on }); }} label={`Also delete the branch ${wt.branch}`} />
          <Button size="sm" onClick={() => { if (activeRemoval.current?.token === removing.token) setRemoving(null); }}>Cancel</Button>
          <Button size="sm" kind="danger" disabled={busy || running} onClick={() => remove(removing)}>Remove</Button>
        </div>
      )}
      {prUrl && <a href={prUrl} target="_blank" rel="noopener noreferrer">Open pull request form</a>}
      <div role="status" class={note ? "muted" : "visually-hidden"}>{note}</div>
    </section>
  );
}
