// The Changes pane: what changed in the chat's repository (its worktree, else the workspace folder), from git, in one
// place with the diff of each file: unstaged, staged or against the branch's base; stage, unstage, discard and commit.
import { Button, Checkbox, Icon, IconButton, Pill } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { GitDiff, GitStatus } from "@mini/types";
import { shortPath } from "../core/worktree";
import { commentsContext, prPrefill, type LineComment, changeFiles, changeTotals, gitError, scopeCounts, suggestCommitMessage, type ChangeFile, type ChangeScope } from "./changes";
import { openInEditor } from "./common";
import { chatKinFrom } from "./sidebar";
import type { Controller, UiState } from "./controller";
import { DiffView } from "./DiffView";

const LETTER_KIND: Record<string, "ok" | "danger" | "agent" | "neutral" | "warn"> = { A: "ok", "?": "ok", D: "danger", U: "warn", R: "agent", M: "neutral", C: "agent", T: "neutral" };
const LETTER_WORD: Record<string, string> = { A: "added", "?": "new, not tracked", D: "deleted", U: "conflict", R: "renamed", M: "modified", C: "copied", T: "type changed" };

function FileRow({ f, scope, open, busy, onToggle, onStage, onDiscard, onOpen, loadPatch, repo, onComment, onStageHunk }: {
  loadPatch(): Promise<GitDiff>; repo: string; onComment(comment: LineComment): void; onStageHunk(header: string, hash: string): void;
  f: ChangeFile; scope: ChangeScope; open: boolean; busy: boolean;
  onToggle(): void; onStage(stage: boolean): void; onDiscard(): void; onOpen(): void;
}) {
  const [patch, setPatch] = useState<GitDiff | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    let alive = true;
    void loadPatch().then((d) => { if (alive) setPatch(d); }, (e) => { if (alive) setError(gitError(e)); });
    return () => { alive = false; };
  }, [open]);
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
      {open && (patch?.patch
        ? <DiffView diff={{ path: f.path, unified: patch.patch, additions: patch.additions, deletions: patch.deletions, complete: !patch.truncated }} defaultExpanded collapsedLines={400}
            review={patch.patchHash ? {repo, patchHash: patch.patchHash} : undefined} onComment={onComment}
            hunkAction={scope === "staged" ? "Unstage hunk" : "Stage hunk"}
            onStageHunk={scope !== "base" && !busy && !patch.truncated && patch.patchHash && f.state !== "conflicted" ? (header) => onStageHunk(header, patch.patchHash!) : undefined} />
        : <div class="muted ag-change-none">{error || (!patch ? "Loading patch…" : f.binary ? "A binary file: no text diff." : "No text diff. This file may be renamed or empty.")}</div>)}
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
  const [comments, setComments] = useState<LineComment[]>([]);
  const [visible, setVisible] = useState(50);
  const [committed, setCommitted] = useState(false);
  const [prUrl, setPrUrl] = useState("");
  const commentScopes = useRef(new Map<string, ChangeScope>());
  const patches = useRef(new Map<string, Promise<GitDiff>>());
  const [scope, paintScope] = useState<ChangeScope>("unstaged");
  const currentScope = useRef<ChangeScope>("unstaged");
  const [data, setData] = useState<{ status: GitStatus; diff: GitDiff } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState("");
  const latestMessage = useRef("");
  const composing = useRef(false);
  const committing = useRef(false);
  const updateMessage = (value: string) => { latestMessage.current = value; setMessage(value); };
  const [commitAll, paintCommitAll] = useState(false);
  const latestCommitAll = useRef(false);
  const setCommitAll = (value: boolean) => { latestCommitAll.current = value; paintCommitAll(value); };
  type DiscardReview = { file: ChangeFile; repo: string; generation: number };
  const [discard, paintDiscard] = useState<DiscardReview | null>(null);
  const activeDiscard = useRef<DiscardReview | null>(null);
  const setDiscard = (review: DiscardReview | null) => {
    activeDiscard.current = review;
    paintDiscard(review);
  };
  const setScope = (next: ChangeScope) => {
    if (currentScope.current === next) return;
    currentScope.current = next;
    setDiscard(null);
    paintScope(next);
  };
  type WorktreeReview = { token: symbol; chat: string; path: string; branch: string; deleteBranch: boolean };
  const [removing, paintRemoving] = useState<WorktreeReview | null>(null);
  const activeRemoval = useRef<WorktreeReview | null>(null);
  const setRemoving = (review: WorktreeReview | null) => {
    activeRemoval.current = review;
    paintRemoving(review);
  };
  const [note, setNote] = useState("");
  const running = !!(conv && s.sessions[conv.id]?.running);
  const lastStatus = conv?.lastRunId ? s.runs[conv.lastRunId]?.status : undefined;

  const target = { ...c.gitRepo(conv), base: wt?.baseCommit ?? wt?.base };
  const generation = useRef(0);
  const mounted = useRef(true);
  useLayoutEffect(() => () => { mounted.current = false; activeDiscard.current = null; activeRemoval.current = null; generation.current++; }, []);
  const load = async () => {
    const request = ++generation.current;
    patches.current.clear();
    setBusy(true);
    try {
      const result = await c.gitChanges(scope, target);
      if (request !== generation.current) return;
      setData(result); setError("");
      const reviewed = await Promise.all(comments.map(async (comment) => {
        try { const d = await c.gitPatch(commentScopes.current.get(JSON.stringify([comment.path, comment.patchHash])) ?? scope, comment.path, {repo: comment.repo, base: target.base}); return {...comment, stale: d.patchHash !== comment.patchHash}; }
        catch { return {...comment, stale: true}; }
      }));
      if (request !== generation.current) return;
      setComments((current) => current.map((comment) => { const i = comments.indexOf(comment); return i < 0 ? comment : reviewed[i]!; }));
    } catch (e) { if (request !== generation.current) return; setError(gitError(e)); setData(null); }
    setBusy(false);
  };
  // Again when the scope or the chat changes, and when a run in it ends (it may have changed files).
  useEffect(() => { setData(null); setDiscard(null); setRemoving(null); void load(); return () => { generation.current++; }; }, [scope, conv?.id, wt?.path, running, lastStatus]);
  useEffect(() => { setScope("unstaged"); setOpen(new Set()); updateMessage(""); setNote(""); }, [conv?.id]);

  const files = useMemo(() => (data ? changeFiles(scope, data.status, data.diff) : []), [data, scope]);
  const totals = changeTotals(files);
  const counts = scopeCounts(data?.status);
  const st = data?.status;
  const renderedGeneration = generation.current;
  const acting = useRef(false);
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    if (acting.current || !mounted.current) return;
    acting.current = true;
    const request = generation.current;
    setBusy(true);
    try {
      try {
        await fn();
        if (request === generation.current && done) setNote(done);
      } catch (e) {
        if (request === generation.current) setNote(gitError(e));
      }
      if (request === generation.current) await load();
    } finally {
      acting.current = false;
    }
  };
  const stageReviewed = (fn: () => Promise<unknown>) => {
    if (!mounted.current || scope !== currentScope.current || renderedGeneration !== generation.current || busy || running) return;
    void act(fn);
  };
  const discardReviewed = (review: DiscardReview) => {
    if (!mounted.current || activeDiscard.current !== review) return;
    setDiscard(null);
    if (running || busy || currentScope.current !== "unstaged" || review.generation !== generation.current) return;
    const { file, repo } = review;
    void act(() => c.gitDiscard([file.path], file.state === "untracked", { repo }), `Discarded ${file.path}.`);
  };
  const confirmRemoval = (token: symbol) => {
    const reviewed = activeRemoval.current;
    if (!mounted.current || !reviewed || reviewed.token !== token || running ||
        conv?.id !== reviewed.chat || wt?.path !== reviewed.path || wt.branch !== reviewed.branch) return;
    setRemoving(null);
    void c.removeWorktree(reviewed.chat, { deleteBranch: reviewed.deleteBranch, force: true });
  };
  const commit = async () => {
    const all = latestCommitAll.current;
    if (!mounted.current || currentScope.current !== scope || !st || !canCommitWith(all) ||
        busy || running || committing.current || composing.current) return;
    const draft = latestMessage.current;
    committing.current = true;
    try {
      await act(async () => {
        const r = await c.gitCommit(draft || suggestCommitMessage(files, ""), { all }, { repo: st.repo });
        if (!mounted.current) return;
        setCommitted(true);
        if (latestMessage.current === draft) updateMessage("");
        setNote(`Committed ${r.short}: ${r.subject}`);
      });
    } finally { committing.current = false; }
  };
  const toggle = (p: string) => setOpen((o) => { const n = new Set(o); if (n.has(p)) n.delete(p); else n.add(p); return n; });
  const canCommitWith = (all: boolean) => (scope === "staged" && files.length > 0) || (all && (counts.unstaged > 0 || counts.staged > 0));
  const canCommit = canCommitWith(commitAll);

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
            {scope === "unstaged" && files.length > 0 && <Button size="sm" kind="ghost" disabled={busy || running} onClick={() => stageReviewed(() => c.gitStage([], true, { repo: st!.repo }))}>Stage all</Button>}
            {scope === "staged" && files.length > 0 && <Button size="sm" kind="ghost" disabled={busy || running} onClick={() => stageReviewed(() => c.gitStage([], false, { repo: st!.repo }))}>Unstage all</Button>}
            {files.length > 1 && <Button size="sm" kind="ghost" onClick={() => { setVisible(files.length); setOpen(open.size === files.length ? new Set() : new Set(files.map((f) => f.path))); }}>{open.size === files.length ? "Collapse" : "Expand all"}</Button>}
          </div>
          {data.diff.truncated && <div class="muted ag-change-none">The diff is long; some of it is not shown. Open the files to see all of it.</div>}
          <ul class="ag-change-list" aria-label="Changed files">
            {files.slice(0, visible).map((f) => (
              <FileRow key={`${scope}:${generation.current}:${f.path}`} repo={st!.repo}
                loadPatch={() => {
                  const key = JSON.stringify([st!.repo, scope, f.path, generation.current]);
                  let pending = patches.current.get(key);
                  if (!pending) { pending = c.gitPatch(scope, f.path, {repo: st!.repo, base: target.base}); patches.current.set(key, pending); }
                  return pending;
                }}
                onComment={(comment) => { commentScopes.current.set(JSON.stringify([comment.path, comment.patchHash]), scope); setComments((all) => [...all, comment]); }}
                onStageHunk={(header, hash) => stageReviewed(() => c.gitStageHunk({repo: st!.repo, path: f.path, hunkHeader: header, patchHash: hash}, scope === "staged"))} f={f} scope={scope} open={open.has(f.path)} busy={busy || running}
                onToggle={() => toggle(f.path)}
                onStage={(on) => stageReviewed(() => c.gitStage([f.path], on, { repo: st!.repo }))}
                onDiscard={() => {
                  if (st && currentScope.current === "unstaged" && scope === currentScope.current && renderedGeneration === generation.current) {
                    setDiscard({ file: f, repo: st.repo, generation: renderedGeneration });
                  }
                }}
                onOpen={() => openInEditor(c, `${(wt?.path ?? st?.repo ?? "").replace(/\/+$/, "")}/${f.path}`, undefined, undefined, chatKinFrom(s.conv, s.runs))} />
            ))}
          </ul>
          {visible < files.length && <Button onClick={() => setVisible((n) => n + 50)}>Show 50 more files</Button>}
          {discard && (
            <div class="ag-changes-confirm" role="alertdialog" aria-label={`Discard changes to ${discard.file.path}`}>
              <span>{discard.file.state === "untracked" ? `Delete the new file ${discard.file.path}?` : `Throw away the changes to ${discard.file.path}?`} This cannot be undone.</span>
              <span style={{ flex: 1 }} />
              <Button size="sm" onClick={() => { if (activeDiscard.current === discard) setDiscard(null); }}>Cancel</Button>
              <Button size="sm" kind="danger" disabled={busy || running} onClick={() => discardReviewed(discard)}>Discard</Button>
            </div>
          )}
          {scope !== "base" && (counts.staged > 0 || counts.unstaged > 0) && (
            <form class="ag-commit" onSubmit={(e) => { e.preventDefault(); void commit(); }}>
              <textarea class="inp" rows={2} aria-label="Commit message" placeholder={suggestCommitMessage(scope === "staged" ? files : [], conv?.titleSet ? conv.title : "") || "Commit message"}
                value={message} onInput={(e) => updateMessage(e.currentTarget.value)}
                onCompositionStart={() => { composing.current = true; }}
                onCompositionEnd={() => { composing.current = false; }}
                onKeyDown={(e) => {
                  if (e.defaultPrevented || e.key !== "Enter" || !(e.metaKey || e.ctrlKey) ||
                      composing.current || e.isComposing || e.keyCode === 229) return;
                  e.preventDefault();
                  if (!e.repeat) void commit();
                }} />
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
      {comments.length > 0 && <div>
        <span>{comments.length} pending comments{comments.some((x) => x.stale) ? ` · ${comments.filter((x) => x.stale).length} stale` : ""}</span>
        <Button disabled={busy || running} onClick={() => { void act(async () => {
          await c.pinContext({kind: "text", label: "Diff review comments", content: commentsContext(comments)});
          if (mounted.current) setComments([]);
        }); }}>Send {comments.length} comments to agent</Button>
        <Button onClick={() => setComments([])}>Cancel comments</Button>
      </div>}
      {wt && committed && <Button disabled={busy || running} onClick={() => void act(async () => {
        const run = conv?.lastRunId ? s.runs[conv.lastRunId] : undefined;
        const summary = run?.segments.filter((segment) => segment.type === "text").map((segment) => "text" in segment ? segment.text : "").join("\n") ?? "";
        const url = await c.gitCreatePR(st!.repo, prPrefill(conv?.title ?? "Changes", summary, conv?.goal?.successCriteria.flatMap((criterion) => criterion.evidence ? [`${criterion.text}: ${criterion.evidence}`] : []) ?? []));
        if (mounted.current) { setPrUrl(url); window.open(url, "_blank", "noopener,noreferrer"); }
      })}>Create PR</Button>}
      {prUrl && <a href={prUrl} target="_blank" rel="noopener noreferrer">Open pull request form</a>}
      {note && <div class="muted" role="status">{note}</div>}
      {wt && (
        <div class="ag-worktree-box">
          <div><Pill kind="neutral" icon="branch">Worktree</Pill> <span class="muted" style={{ overflowWrap: "anywhere" }}>{wt.path}</span></div>
          {!removing ? (
            <Button size="sm" kind="ghost" disabled={running} onClick={() => {
              if (mounted.current && conv && !running && !activeRemoval.current) {
                setRemoving({ token: Symbol(), chat: conv.id, path: wt.path, branch: wt.branch, deleteBranch: false });
              }
            }}>Remove worktree…</Button>
          ) : (
            <div class="ag-changes-confirm" role="alertdialog" aria-label="Remove the worktree">
              <span>Remove the folder {shortPath(wt.path)}? The chat stays. Uncommitted changes there are lost.</span>
              <Checkbox checked={removing.deleteBranch} onChange={(on) => {
                const review = activeRemoval.current;
                if (review?.token === removing.token) setRemoving({ ...review, deleteBranch: on });
              }} label={`Also delete the branch ${removing.branch}`} />
              <Button size="sm" onClick={() => { if (activeRemoval.current?.token === removing.token) setRemoving(null); }}>Cancel</Button>
              <Button size="sm" kind="danger" disabled={running} onClick={() => confirmRemoval(removing.token)}>Remove</Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
