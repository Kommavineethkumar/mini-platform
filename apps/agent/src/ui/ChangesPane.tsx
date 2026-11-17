// The Changes pane: what changed in the chat's repository (its worktree, else the workspace folder), from git, in one
// place with the diff of each file: unstaged, staged or against the branch's base; stage, unstage, discard and commit.
import { Button, Checkbox, Icon, IconButton, Pill } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { GitDiff, GitStatus } from "@mini/types";
import { shortPath } from "../core/worktree";
import { changeFiles, changeTotals, gitError, scopeCounts, suggestCommitMessage, type ChangeFile, type ChangeScope } from "./changes";
import { openInEditor } from "./common";
import type { Controller, UiState } from "./controller";
import { DiffView } from "./DiffView";

const LETTER_KIND: Record<string, "ok" | "danger" | "agent" | "neutral" | "warn"> = { A: "ok", "?": "ok", D: "danger", U: "warn", R: "agent", M: "neutral", C: "agent", T: "neutral" };
const LETTER_WORD: Record<string, string> = { A: "added", "?": "new, not tracked", D: "deleted", U: "conflict", R: "renamed", M: "modified", C: "copied", T: "type changed" };

function FileRow({ f, scope, open, busy, onToggle, onStage, onDiscard, onOpen }: {
  f: ChangeFile; scope: ChangeScope; open: boolean; busy: boolean;
  onToggle(): void; onStage(stage: boolean): void; onDiscard(): void; onOpen(): void;
}) {
  return (
    <li class={`ag-change${open ? " open" : ""}`}>
      <div class="ag-change-row">
        <button type="button" class="ag-change-name" aria-expanded={open} onClick={onToggle} title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}>
          <Icon name={open ? "down" : "right"} size={10} />
          <span class={`ag-change-letter k-${LETTER_KIND[f.letter] ?? "neutral"}`} role="img" aria-label={LETTER_WORD[f.letter] ?? f.state}>{f.letter}</span>
          <span class="p">{f.path}</span>
        </button>
        {!f.binary && (f.additions > 0 || f.deletions > 0) && <span class="ag-change-stat"><span class="add">+{f.additions}</span> <span class="del">−{f.deletions}</span></span>}
        {f.binary && <span class="muted ag-change-stat">binary</span>}
        <span class="ag-change-acts">
          <IconButton icon="doc" size={12} label={`Open ${f.path} in Editor`} onClick={onOpen} />
          {scope === "unstaged" && <IconButton icon="trash" size={12} label={`Discard changes to ${f.path}`} disabled={busy} onClick={onDiscard} />}
          {scope === "unstaged" && <IconButton icon="plus" size={12} label={`Stage ${f.path}`} disabled={busy} onClick={() => onStage(true)} />}
          {scope === "staged" && <IconButton icon="minus" size={12} label={`Unstage ${f.path}`} disabled={busy} onClick={() => onStage(false)} />}
        </span>
      </div>
      {open && (f.patch
        ? <DiffView diff={{ path: f.path, unified: f.patch, additions: f.additions, deletions: f.deletions }} defaultExpanded collapsedLines={400} />
        : <div class="muted ag-change-none">{f.binary ? "A binary file: no text diff." : "No diff to show (the output was too long, or the file is empty)."}</div>)}
    </li>
  );
}

export function ChangesPane({ c, s }: { c: Controller; s: UiState }) {
  const identity = JSON.stringify([s.conv?.id, s.conv?.projectWorkspace, s.conv?.projectId, c.gitRepo().repo, s.conv?.worktree?.baseCommit, s.conv?.worktree?.base]);
  return <CheckoutChanges key={identity} c={c} s={s} />;
}

function CheckoutChanges({ c, s }: { c: Controller; s: UiState }) {
  const conv = s.conv;
  const wt = conv?.worktree;
  const [scope, setScope] = useState<ChangeScope>("unstaged");
  const [data, setData] = useState<{ status: GitStatus; diff: GitDiff } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState("");
  const [commitAll, setCommitAll] = useState(false);
  const [discard, setDiscard] = useState<ChangeFile | null>(null);
  const [removing, setRemoving] = useState<{ deleteBranch: boolean } | null>(null);
  const [note, setNote] = useState("");
  const running = !!(conv && s.sessions[conv.id]?.running);
  const lastStatus = conv?.lastRunId ? s.runs[conv.lastRunId]?.status : undefined;

  const target = { ...c.gitRepo(conv), base: wt?.baseCommit ?? wt?.base };
  const generation = useRef(0);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; generation.current++; }, []);
  const load = async () => {
    const request = ++generation.current;
    setBusy(true);
    try {
      const result = await c.gitChanges(scope, target);
      if (request !== generation.current) return;
      setData(result); setError("");
    } catch (e) { if (request !== generation.current) return; setError(gitError(e)); setData(null); }
    setBusy(false);
  };
  // Again when the scope or the chat changes, and when a run in it ends (it may have changed files).
  useEffect(() => { setData(null); setDiscard(null); setRemoving(null); void load(); return () => { generation.current++; }; }, [scope, conv?.id, wt?.path, running, lastStatus]);
  useEffect(() => { setScope("unstaged"); setOpen(new Set()); setMessage(""); setNote(""); }, [conv?.id]);

  const files = useMemo(() => (data ? changeFiles(scope, data.status, data.diff) : []), [data, scope]);
  const totals = changeTotals(files);
  const counts = scopeCounts(data?.status);
  const st = data?.status;
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    const request = generation.current;
    setBusy(true);
    try {
      await fn();
      if (request !== generation.current) return;
      if (done) setNote(done);
    } catch (e) { if (request !== generation.current) return; setNote(gitError(e)); }
    setBusy(false);
    await load();
  };
  const commit = () => act(async () => {
    const r = await c.gitCommit(message || suggestCommitMessage(files, ""), { all: commitAll }, { repo: st!.repo });
    if (!mounted.current) return;
    setMessage("");
    setNote(`Committed ${r.short}: ${r.subject}`);
  });
  const toggle = (p: string) => setOpen((o) => { const n = new Set(o); if (n.has(p)) n.delete(p); else n.add(p); return n; });
  const canCommit = (scope === "staged" && files.length > 0) || (commitAll && (counts.unstaged > 0 || counts.staged > 0));

  return (
    <div class="ag-changes" aria-label="Changes in the repository">
      <div class="ag-changes-head">
        <Icon name="branch" size={13} />
        <span class="ag-changes-where" title={wt?.path ?? st?.repo}>
          <b>{st?.branch ?? wt?.branch ?? "—"}</b>
          <span class="muted">{wt ? ` · worktree ${shortPath(wt.path)}` : st?.repo ? ` · ${shortPath(st.repo)}` : ""}</span>
        </span>
        {st && (st.ahead > 0 || st.behind > 0) && <span class="muted" title={`Compared with ${st.upstream}`}>{st.ahead ? `↑${st.ahead}` : ""}{st.behind ? ` ↓${st.behind}` : ""}</span>}
        <span style={{ flex: 1 }} />
        <IconButton icon="term" size={13} label="Open a terminal here" onClick={() => c.openTerminalHere()} />
        <IconButton icon="refresh" size={13} label="Refresh changes" disabled={busy} onClick={() => void load()} />
      </div>
      <div class="ag-filter-bar ag-changes-scope" role="group" aria-label="What to compare">
        <button type="button" aria-pressed={scope === "unstaged"} onClick={() => setScope("unstaged")}>Unstaged{counts.unstaged ? ` ${counts.unstaged}` : ""}</button>
        <button type="button" aria-pressed={scope === "staged"} onClick={() => setScope("staged")}>Staged{counts.staged ? ` ${counts.staged}` : ""}</button>
        {wt?.base && <button type="button" aria-pressed={scope === "base"} onClick={() => setScope("base")} title={`Everything this branch changed since ${wt.base}`}>vs {wt.base}</button>}
      </div>
      {counts.conflicted > 0 && <div class="ag-changes-warn" role="alert"><Icon name="warn" size={12} />{counts.conflicted} file{counts.conflicted === 1 ? " has" : "s have"} merge conflicts.</div>}
      {error ? <div class="muted" role="alert">{error}</div> : !data ? <div class="muted" role="status">Reading the repository…</div> : (
        <>
          <div class="ag-changes-sum" role="status">
            {files.length ? <><b>{totals.files} file{totals.files === 1 ? "" : "s"}</b> <span class="add">+{totals.additions}</span> <span class="del">−{totals.deletions}</span></> : <span class="muted">{scope === "staged" ? "Nothing staged." : scope === "base" ? "No changes against the base." : "No changes. The work tree is clean."}</span>}
            <span style={{ flex: 1 }} />
            {scope === "unstaged" && files.length > 0 && <Button size="sm" kind="ghost" disabled={busy || running} onClick={() => void act(() => c.gitStage([], true, { repo: st!.repo }))}>Stage all</Button>}
            {scope === "staged" && files.length > 0 && <Button size="sm" kind="ghost" disabled={busy || running} onClick={() => void act(() => c.gitStage([], false, { repo: st!.repo }))}>Unstage all</Button>}
            {files.length > 1 && <Button size="sm" kind="ghost" onClick={() => setOpen(open.size ? new Set() : new Set(files.map((f) => f.path)))}>{open.size ? "Collapse" : "Expand all"}</Button>}
          </div>
          {data.diff.truncated && <div class="muted ag-change-none">The diff is long; some of it is not shown. Open the files to see all of it.</div>}
          <ul class="ag-change-list" aria-label="Changed files">
            {files.map((f) => (
              <FileRow key={f.path} f={f} scope={scope} open={open.has(f.path)} busy={busy || running}
                onToggle={() => toggle(f.path)}
                onStage={(on) => void act(() => c.gitStage([f.path], on, { repo: st!.repo }))}
                onDiscard={() => setDiscard(f)}
                onOpen={() => openInEditor(c, `${(wt?.path ?? st?.repo ?? "").replace(/\/+$/, "")}/${f.path}`)} />
            ))}
          </ul>
          {discard && (
            <div class="ag-changes-confirm" role="alertdialog" aria-label={`Discard changes to ${discard.path}`}>
              <span>{discard.state === "untracked" ? `Delete the new file ${discard.path}?` : `Throw away the changes to ${discard.path}?`} This cannot be undone.</span>
              <span style={{ flex: 1 }} />
              <Button size="sm" onClick={() => setDiscard(null)}>Cancel</Button>
              <Button size="sm" kind="danger" onClick={() => { const f = discard; setDiscard(null); void act(() => c.gitDiscard([f.path], f.state === "untracked", { repo: st!.repo }), `Discarded ${f.path}.`); }}>Discard</Button>
            </div>
          )}
          {scope !== "base" && (counts.staged > 0 || counts.unstaged > 0) && (
            <form class="ag-commit" onSubmit={(e) => { e.preventDefault(); if (canCommit) void commit(); }}>
              <textarea class="inp" rows={2} aria-label="Commit message" placeholder={suggestCommitMessage(scope === "staged" ? files : [], conv?.titleSet ? conv.title : "") || "Commit message"}
                value={message} onInput={(e) => setMessage(e.currentTarget.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (canCommit) void commit(); } }} />
              <div class="ag-commit-acts">
                <Checkbox checked={commitAll} onChange={setCommitAll} label="Include unstaged changes" />
                <span style={{ flex: 1 }} />
                <Button size="sm" kind="primary" type="submit" disabled={busy || running || !canCommit}>{commitAll ? "Commit all" : `Commit ${counts.staged || ""} staged`}</Button>
              </div>
              {running && <div class="muted">Wait for the run to finish before committing.</div>}
            </form>
          )}
        </>
      )}
      {note && <div class="muted" role="status">{note}</div>}
      {wt && (
        <div class="ag-worktree-box">
          <div><Pill kind="neutral" icon="branch">Worktree</Pill> <span class="muted" style={{ overflowWrap: "anywhere" }}>{wt.path}</span></div>
          {!removing ? (
            <Button size="sm" kind="ghost" disabled={running} onClick={() => setRemoving({ deleteBranch: false })}>Remove worktree…</Button>
          ) : (
            <div class="ag-changes-confirm" role="alertdialog" aria-label="Remove the worktree">
              <span>Remove the folder {shortPath(wt.path)}? The chat stays. Uncommitted changes there are lost.</span>
              <Checkbox checked={removing.deleteBranch} onChange={(on) => setRemoving({ deleteBranch: on })} label={`Also delete the branch ${wt.branch}`} />
              <Button size="sm" onClick={() => setRemoving(null)}>Cancel</Button>
              <Button size="sm" kind="danger" onClick={() => { const o = removing; setRemoving(null); void c.removeWorktree(conv!.id, { deleteBranch: o.deleteBranch, force: true }); }}>Remove</Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
