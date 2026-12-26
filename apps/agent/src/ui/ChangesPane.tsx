// The Changes pane: what changed in the chat's repository (its worktree, else the workspace folder), from git, in one
// place with the diff of each file: unstaged, staged or against the branch's base; stage, unstage, discard and commit.
import { tidyPath } from "@mini/kit/src/nativePath";
import { Button, Checkbox, EmptyPanel, Icon, IconButton, Pill } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { GitDiff, GitStatus } from "@mini/types";
import type { WorktreeInfo } from "../core/types";
import { shortPath } from "../core/worktree";
import { seedNote } from "../core/worktree-config";
import { prPrefill, type LineComment, changeFiles, changeTotals, gitError, isNotRepo, scopeCounts, suggestCommitMessage, type ChangeFile, type ChangeScope, LIVE_RELOAD_MS, settledToolCalls } from "./changes";
import { firstChangedLine, leavesNothing } from "./firstChange";
import { openFileHere } from "./openPlace";
import { chatKinFrom } from "./sidebar";
import type { Controller, UiState } from "./controller";
import { DiffView } from "./DiffView";
import { keptWords } from "./keptWords";
import { useKeepFocus } from "./keyFocus";
import { shownMasked } from "./numbersShown";
import { PathName } from "./PathName";
import { ReviewNotes } from "./ReviewNotesList";
import { addNote, applyStale, clearSent, clearUnsent, editNote, markSent, matchesNoteVersion, notePins, patchKey, pinLabel, pinsThatFit, removeNote, restoreNotes, reviewNoteQueues, snapshotOf, stillPending, unsentNotes, type ReviewNote } from "./reviewNotes";

/** How long the Editor button waits for the file's patch before it opens the file without a line. */
const PATCH_WAIT_MS = 1_500;
const LETTER_KIND: Record<string, "ok" | "danger" | "agent" | "neutral" | "warn"> = { A: "ok", "?": "ok", D: "danger", U: "warn", R: "agent", M: "neutral", C: "agent", T: "neutral" };
const LETTER_WORD: Record<string, string> = { A: "added", "?": "new, not tracked", D: "deleted", U: "conflict", R: "renamed", M: "modified", C: "copied", T: "type changed" };

function FileRow({ f, scope, open, busy, onToggle, onStage, onDiscard, onOpen, loadPatch, repo, onComment, onStageHunk }: {
  loadPatch(): Promise<GitDiff> | undefined; repo: string; onComment(comment: LineComment): void; onStageHunk(header: string, hash: string): void;
  f: ChangeFile; scope: ChangeScope; open: boolean; busy: boolean;
  onToggle(): void; onStage(stage: boolean): void; onDiscard(): void; onOpen(line?: number): void;
}) {
  const [patch, setPatch] = useState<GitDiff | null>(null);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const fileToggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setPatch(null);
    setError("");
    const read = async () => {
      try {
        const pending = loadPatch();
        if (!pending) return;
        const next = await pending;
        if (alive) setPatch(next);
      } catch (e) {
        if (alive) setError(gitError(e));
      }
    };
    void read();
    return () => { alive = false; };
  }, [open, attempt]);
  // The file opens at its first change. A row still closed has no patch yet: it is read first, and the file opens at its top
  // when that fails or takes too long.
  const openAtChange = async () => {
    let got = patch;
    if (!got && !f.binary) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), PATCH_WAIT_MS); });
      got = await Promise.race([loadPatch(), late]).catch(() => null) ?? null;
      clearTimeout(timer);
    }
    onOpen(got?.patch ? firstChangedLine({ path: f.path, unified: got.patch }) : undefined);
  };
  // Round two hundred and thirty: the row names the file with a card or routing number masked, in its label, its title and
  // its buttons' names, as its diff does; staging, discarding and opening still use the real path.
  const path = shownMasked(f.path);
  const oldPath = f.oldPath ? shownMasked(f.oldPath) : undefined;
  return (
    <li class={`ag-change${open ? " open" : ""}`}>
      <div class="ag-change-row">
        <button ref={fileToggle} type="button" class="ag-change-name" aria-expanded={open} onClick={onToggle} title={oldPath ? `${oldPath} → ${path}` : path}>
          <Icon name={open ? "down" : "right"} size={12} />
          <span class={`ag-change-letter k-${LETTER_KIND[f.letter] ?? "neutral"}`} role="img" aria-label={LETTER_WORD[f.letter] ?? f.state}>{f.letter}</span>
          <PathName class="p" path={path} />
        </button>
        {!f.binary && (f.additions > 0 || f.deletions > 0) && <span class="ag-change-stat"><span class="add">+{f.additions}</span> <span class="del">−{f.deletions}</span></span>}
        {f.binary && <span class="muted ag-change-stat">binary</span>}
        <span class="ag-change-acts">
          <IconButton icon="code" size={12} label={`Open ${path} in Editor`} onClick={() => void openAtChange()} />
          {scope === "unstaged" && <IconButton icon="trash" size={12} label={`Discard changes to ${path}`} disabled={busy} onClick={onDiscard} />}
          {scope === "unstaged" && <IconButton icon="plus" size={12} label={`Stage ${path}`} disabled={busy} onClick={() => onStage(true)} />}
          {scope === "staged" && <IconButton icon="minus" size={12} label={`Unstage ${path}`} disabled={busy} onClick={() => onStage(false)} />}
        </span>
      </div>
      {open && (patch?.patch
        ? <DiffView diff={{ path: f.path, unified: patch.patch, additions: patch.additions, deletions: patch.deletions, complete: !patch.truncated }} defaultExpanded collapsedLines={400} maskNumbers
            openFromHead={false} onOpenInEditor={leavesNothing(patch.patch) ? undefined : (_, line) => onOpen(line)}
            review={patch.patchHash ? {repo, patchHash: patch.patchHash} : undefined} onComment={onComment}
            hunkAction={scope === "staged" ? "Unstage hunk" : "Stage hunk"}
            onStageHunk={scope !== "base" && !busy && !patch.truncated && patch.patchHash && f.state !== "conflicted" ? (header) => onStageHunk(header, patch.patchHash!) : undefined} />
        : <div class="muted ag-change-none">{error
            ? <><span role="status">{error}</span>{" "}<Button size="sm" onClick={(event) => {
                const toggle = fileToggle.current;
                if (toggle && event.currentTarget && toggle.ownerDocument.activeElement === event.currentTarget) toggle.focus();
                retry((n) => n + 1);
              }}>Retry diff</Button></>
            : !patch ? "Loading patch…" : f.binary ? "A binary file: no text diff." : "No text diff. This file may be renamed or empty."}</div>)}
    </li>
  );
}

export function ChangesPane({ c, s }: { c: Controller; s: UiState }) {
  const identity = JSON.stringify([s.conv?.id, s.conv?.projectWorkspace, s.conv?.projectId, c.gitRepo().repo, s.conv?.worktree?.baseCommit, s.conv?.worktree?.base]);
  return <CheckoutChanges key={identity} c={c} s={s} />;
}

/** Commit messages begun and not committed when the pane closed, by chat. */
const unsentMessages = keptWords<string>();

function CheckoutChanges({ c, s }: { c: Controller; s: UiState }) {
  const conv = s.conv;
  const wt = conv?.worktree;
  // The chat's review notes live in the session's queues, so they outlast this pane. A chat not saved yet has no id to
  // keep them under: its notes are this pane's alone and go with it.
  const queueKey = useRef(conv?.id ? reviewNoteQueues.key(conv.id, c.gitRepo(conv).repo) : `draft:${crypto.randomUUID()}`).current;
  const [notes, setNotes] = useState<ReviewNote[]>(() => reviewNoteQueues.get(queueKey));
  useEffect(() => {
    setNotes(reviewNoteQueues.get(queueKey));
    const off = reviewNoteQueues.subscribe(queueKey, setNotes);
    return () => { off(); if (queueKey.startsWith("draft:")) reviewNoteQueues.drop(queueKey); };
  }, []);
  const editNotes = (fn: (all: ReviewNote[]) => ReviewNote[]) => reviewNoteQueues.update(queueKey, fn);
  // The unsent comments deleted together, until they are put back or this pane closes.
  const [deleted, setDeleted] = useState<ReviewNote[]>([]);
  const undo = useRef<HTMLSpanElement>(null);
  // The pressed button went with its comments: the keyboard goes to Undo, not to the page.
  useLayoutEffect(() => { if (deleted.length) undo.current?.querySelector("button")?.focus(); }, [deleted]);
  const [visible, setVisible] = useState(50);
  const [committed, setCommitted] = useState(false);
  const [prUrl, setPrUrl] = useState("");
  const patches = useRef(new Map<string, Promise<GitDiff>>());
  const [scope, paintScope] = useState<ChangeScope>("unstaged");
  const currentScope = useRef<ChangeScope>("unstaged");
  const [data, setData] = useState<{ status: GitStatus; diff: GitDiff } | null>(null);
  const [error, setError] = useState("");
  const [noRepo, setNoRepo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  // A chat not saved yet has no id to keep the words under: they go with the pane, as its notes do.
  const chatId = conv?.id;
  const keepMessage = (value: string) => { if (chatId) unsentMessages.set(c, chatId, value.trim() ? value : undefined); };
  const [message, setMessage] = useState(() => (chatId && unsentMessages.get(c, chatId)) || "");
  const latestMessage = useRef(message);
  const composing = useRef(false);
  const committing = useRef(false);
  const updateMessage = (value: string) => { latestMessage.current = value; setMessage(value); keepMessage(value); };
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
  const [applyCleanup, paintApplyCleanup] = useState(false);
  const latestApplyCleanup = useRef(false);
  const setApplyCleanup = (value: boolean) => { latestApplyCleanup.current = value; paintApplyCleanup(value); };
  const running = !!(conv && s.sessions[conv.id]?.running);
  const lastStatus = conv?.lastRunId ? s.runs[conv.lastRunId]?.status : undefined;
  const liveRunId = conv ? s.sessions[conv.id]?.runId : undefined;
  const settled = settledToolCalls(running, liveRunId ? s.runs[liveRunId] : undefined);

  const target = { ...c.gitRepo(conv), base: wt?.baseCommit ?? wt?.base };
  const generation = useRef(0);
  // A tool call finished in the run going since the last read of git.
  const stale = useRef(false);
  const seenCalls = useRef(settled);
  const mounted = useRef(true);
  useLayoutEffect(() => () => { mounted.current = false; activeDiscard.current = null; activeRemoval.current = null; generation.current++; }, []);
  const load = async () => {
    const request = ++generation.current;
    patches.current.clear();
    stale.current = false;
    setError("");
    setBusy(true);
    try {
      const result = await c.gitChanges(scope, target);
      if (request !== generation.current) return;
      setData(result); setError(""); setNoRepo(false);
      // One patch per file and scope with notes, however many notes it has.
      const noted = new Map(reviewNoteQueues.get(queueKey).map((n) => [patchKey(n), n]));
      const hashes = new Map(await Promise.all([...noted].map(async ([key, n]): Promise<[string, string | null]> => {
        try { return [key, (await c.gitPatch(n.scope, n.path, {repo: n.repo, base: target.base})).patchHash ?? null]; }
        catch { return [key, null]; }
      })));
      if (request !== generation.current) return;
      editNotes((all) => applyStale(all, hashes));
    } catch (e) { if (request !== generation.current) return; setError(gitError(e)); setNoRepo(isNotRepo(e)); setData(null); }
    setBusy(false);
  };
  // Again when the scope or the chat changes, and when a run in it ends (it may have changed files).
  useEffect(() => { setData(null); setDiscard(null); setRemoving(null); void load(); return () => { generation.current++; }; }, [scope, conv?.id, wt?.path, running, lastStatus]);
  // While a run goes, again soon after each tool call finishes, so the list follows the run's edits; a burst of calls is
  // one read. No review (discard, removal) or action can be open then: the run's start closes them and the buttons
  // wait until it ends, so nothing here has to hold back for them.
  useEffect(() => {
    if (settled !== seenCalls.current) { seenCalls.current = settled; if (running) stale.current = true; }
  }, [settled, running]);
  useEffect(() => {
    if (!running || !stale.current) return;
    const timer = setTimeout(() => { if (stale.current && mounted.current) void load(); }, LIVE_RELOAD_MS);
    return () => clearTimeout(timer);
  }, [settled, running]);
  useEffect(() => { setScope("unstaged"); setOpen(new Set()); setNote(""); }, [conv?.id]);

  const files = useMemo(() => (data ? changeFiles(scope, data.status, data.diff) : []), [data, scope]);
  const totals = changeTotals(files);
  const counts = scopeCounts(data?.status);
  const st = data?.status;
  const renderedGeneration = generation.current;
  const acting = useRef(false);
  const refresh = () => {
    if (!mounted.current || busy || acting.current || scope !== currentScope.current || renderedGeneration !== generation.current) return;
    void load();
  };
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
  /**
   * Pins the unsent notes (of one file, when given) to the chat, in as many pinned texts as it takes for each to reach
   * the model whole. Only what the chat's pinned context still has room for is sent; the rest stays queued and says so.
   */
  const sendNotes = async (path?: string) => {
    // One send per queue at a time, whichever pane started it: a pane closed and reopened mid-send is a new instance
    // whose `busy` knows nothing of the send still going, and would pin the same notes again.
    if (!reviewNoteQueues.beginSend(queueKey)) throw new Error("These comments are already being sent.");
    try {
      const pins = notePins(unsentNotes(reviewNoteQueues.get(queueKey), path));
      const fit = pinsThatFit(c.state.conv?.pinnedContext ?? [], pins.map((p) => p.content));
      for (let i = 0; i < fit; i++) {
        // Pins go to the open chat: stop if the person moved to another one part-way.
        if (c.state.conv?.id !== conv?.id) return;
        const pin = pins[i];
        const delivered = snapshotOf(pin.notes);
        // Editing and deleting stay on during a send. A chunk whose notes changed since it was built would pin text
        // the queue no longer holds (and pin it again on the next send), so it waits for that next send instead.
        if (!stillPending(reviewNoteQueues.get(queueKey), delivered)) continue;
        await c.pinContext({kind: "text", label: pinLabel(i + 1, pins.length, path), content: pin.content});
        editNotes((all) => markSent(all, delivered, Date.now()));
      }
      if (fit < pins.length) {
        const left = pins.slice(fit).reduce((n, p) => n + p.notes.length, 0);
        throw new Error(`${left === 1 ? "1 comment" : `${left} comments`} did not fit in this chat's pinned context. Unpin older items in the Inspector, then send again.`);
      }
    } finally { reviewNoteQueues.endSend(queueKey); }
  };
  const discardReviewed = (review: DiscardReview) => {
    if (!mounted.current || activeDiscard.current !== review) return;
    setDiscard(null);
    if (running || busy || currentScope.current !== "unstaged" || review.generation !== generation.current) return;
    const { file, repo } = review;
    void act(() => c.gitDiscard([file.path], file.state === "untracked", { repo }), `Discarded ${shownMasked(file.path)}.`);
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
        // Closed while git worked: the words are committed, so they do not come back with the pane.
        if (chatId && unsentMessages.get(c, chatId) === draft) keepMessage("");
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

  // The two questions show under the list, away from the button that asked: the keyboard goes to Cancel, and back when it is answered.
  const pane = useRef<HTMLDivElement>(null);
  const askedFrom = useRef<{ button: Element; at: number } | null>(null);
  useLayoutEffect(() => {
    if (!discard && !removing) return;
    const button = document.activeElement ?? document.body;
    askedFrom.current = { button, at: [...pane.current?.querySelectorAll(".ag-change") ?? []].findIndex((r) => r.contains(button)) };
    pane.current?.querySelector<HTMLElement>(".ag-changes-confirm button")?.focus();
  }, [discard, removing?.token]);
  // Every read of git draws the rows anew, and a staged file leaves the list: the keyboard stays on its file, or the next one.
  useKeepFocus(pane, ({ gone, at }) => {
    const all = (sel: string) => [...pane.current?.querySelectorAll<HTMLElement>(sel) ?? []];
    const asked = gone.closest(".ag-changes-confirm") ? askedFrom.current : null;
    if (asked?.button instanceof HTMLButtonElement && asked.button.isConnected && !asked.button.disabled) return asked.button;
    const names = all(".ag-change-name");
    const file = (asked?.button ?? gone).closest(".ag-change")?.querySelector<HTMLElement>(".ag-change-name")?.title;
    return names.find((n) => n.title === file) ?? names[Math.min(asked?.at ?? at, names.length - 1)]
      ?? all(".ag-worktree-box button").find((b) => b.textContent?.startsWith("Remove worktree")) ?? all('.ag-changes-scope [aria-pressed="true"]')[0];
  }, { rows: ".ag-change", only: ".ag-change, .ag-changes-sum, .ag-changes-confirm" });
  const onEscape = (cancel: () => void) => (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); } };

  // A folder with no repository has no branch and nothing to stage: say so once, with the one thing left to do.
  if (noRepo && !wt && !notes.length && !deleted.length) return (
    <div class="ag-changes" aria-label="Changes in the repository">
      <EmptyPanel size="compact" icon="branch" title="This folder keeps no history" body="It is not a git repository, so there is nothing to compare. The files a run wrote still show below."
        secondary={{ label: "Check again", icon: "refresh", disabled: busy, onClick: refresh }} />
    </div>
  );
  return (
    <div ref={pane} class="ag-changes" aria-label="Changes in the repository">
      <div class="ag-changes-head">
        <Icon name="branch" size={14} />
        <span class="ag-changes-where" title={tidyPath(wt?.path ?? st?.repo ?? "") || undefined}>
          <b>{st?.branch ?? wt?.branch ?? "—"}</b>
          <span class="muted">{wt ? ` · worktree ${shortPath(wt.path)}` : st?.repo ? ` · ${shortPath(st.repo)}` : ""}</span>
        </span>
        {st && (st.ahead > 0 || st.behind > 0) && <span class="muted" title={`Compared with ${st.upstream}`}>{st.ahead ? `↑${st.ahead}` : ""}{st.behind ? ` ↓${st.behind}` : ""}</span>}
        <span style={{ flex: 1 }} />
        <IconButton icon="term" size={14} label="Open a terminal here" onClick={() => c.openTerminalHere()} />
        <IconButton icon="refresh" size={14} label="Refresh changes" disabled={busy} onClick={refresh} />
      </div>
      <div class="ag-filter-bar ag-changes-scope" role="group" aria-label="What to compare">
        <button type="button" aria-pressed={scope === "unstaged"} onClick={() => setScope("unstaged")}>Unstaged{counts.unstaged ? ` ${counts.unstaged}` : ""}</button>
        <button type="button" aria-pressed={scope === "staged"} onClick={() => setScope("staged")}>Staged{counts.staged ? ` ${counts.staged}` : ""}</button>
        {wt?.base && <button type="button" aria-pressed={scope === "base"} onClick={() => setScope("base")} title={`Everything this branch changed since ${wt.base}`}>vs {wt.base}</button>}
      </div>
      {counts.conflicted > 0 && <div class="ag-changes-warn" role="alert"><Icon name="warn" size={12} />{counts.conflicted} file{counts.conflicted === 1 ? " has" : "s have"} merge conflicts.</div>}
      {error ? <div class="muted">
        <span role="alert">{error}</span>{" "}<Button size="sm" disabled={busy} onClick={refresh}>Retry changes</Button>
      </div> : !data ? <div class="muted" role="status">Reading the repository…</div> : (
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
              <FileRow key={`${scope}:${renderedGeneration}:${f.path}`} repo={st!.repo}
                loadPatch={() => {
                  if (!mounted.current || scope !== currentScope.current || renderedGeneration !== generation.current) return;
                  const key = JSON.stringify([st!.repo, scope, f.path, renderedGeneration]);
                  const pending = patches.current.get(key);
                  if (pending) return pending;
                  const read = c.gitPatch(scope, f.path, {repo: st!.repo, base: target.base}).catch((error) => {
                    if (patches.current.get(key) === read) patches.current.delete(key);
                    throw error;
                  });
                  patches.current.set(key, read);
                  return read;
                }}
                onComment={(comment) => { editNotes((all) => addNote(all, comment, scope, Date.now(), crypto.randomUUID())); }}
                onStageHunk={(header, hash) => stageReviewed(() => c.gitStageHunk({repo: st!.repo, path: f.path, hunkHeader: header, patchHash: hash}, scope === "staged"))} f={f} scope={scope} open={open.has(f.path)} busy={busy || running}
                onToggle={() => toggle(f.path)}
                onStage={(on) => stageReviewed(() => c.gitStage([f.path], on, { repo: st!.repo }))}
                onDiscard={() => {
                  if (st && currentScope.current === "unstaged" && scope === currentScope.current && renderedGeneration === generation.current) {
                    setDiscard({ file: f, repo: st.repo, generation: renderedGeneration });
                  }
                }}
                onOpen={(line) => openFileHere(c, tidyPath(`${(wt?.path ?? st?.repo ?? "").replace(/\/+$/, "")}/${f.path}`), line, undefined, chatKinFrom(s.conv, s.runs))} />
            ))}
          </ul>
          {visible < files.length && <Button onClick={() => setVisible((n) => n + 50)}>Show 50 more files</Button>}
          {discard && (
            <div class="ag-changes-confirm" role="alertdialog" onKeyDown={onEscape(() => setDiscard(null))} aria-label={`Discard changes to ${shownMasked(discard.file.path)}`}>
              <span>{discard.file.state === "untracked" ? `Delete the new file ${shownMasked(discard.file.path)}?` : `Throw away the changes to ${shownMasked(discard.file.path)}?`} This cannot be undone.</span>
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
      <ReviewNotes notes={notes} sendDisabled={busy || running} running={running}
        onEdit={(original, text) => {
          let accepted = false;
          editNotes((all) => {
            if (!matchesNoteVersion(all.find((n) => n.id === original.id), original)) return all;
            accepted = true;
            return editNote(all, original.id, text, Date.now());
          });
          return accepted;
        }}
        onRemove={(id) => { editNotes((all) => removeNote(all, id)); }}
        onClearSent={() => { editNotes(clearSent); }}
        onClearUnsent={() => { const gone = unsentNotes(reviewNoteQueues.get(queueKey)); editNotes(clearUnsent); setDeleted(gone); }}
        onSend={(path) => void act(() => sendNotes(path))} />
      {deleted.length > 0 && (
        <div class="ag-notes-acts">
          <span class="muted" role="status">Deleted {deleted.length} unsent comment{deleted.length === 1 ? "" : "s"}.</span>
          <span ref={undo}><Button size="sm" label="Undo deleting the comments" onClick={() => { editNotes((all) => restoreNotes(all, deleted)); setDeleted([]); }}>Undo</Button></span>
        </div>
      )}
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
          <div><Pill kind="neutral" icon="branch">Worktree</Pill> <span class="muted" style={{ overflowWrap: "anywhere" }}>{tidyPath(wt.path)}</span></div>
          {seedNote(wt.seeded) && <div class="muted" role="status" style={{ overflowWrap: "anywhere" }}>{seedNote(wt.seeded)}</div>}
          {wt.setup && conv && <WorktreeSetup key={wt.setup.taskId} c={c} convId={conv.id} setup={wt.setup} />}
          {wt.base && conv && (
            <div>
              <Button size="sm" disabled={running || busy || !!removing} title={`Commit what is not committed here, then merge ${wt.branch} into ${wt.base} in the main checkout`} onClick={() => {
                const id = conv.id;
                const cleanup = latestApplyCleanup.current;
                void act(async () => {
                  const r = await c.applyWorktree(id, { cleanup });
                  const text = `Applied ${r.merged.merged} to ${r.merged.into} (${r.merged.sha.slice(0, 7)}).`;
                  if (mounted.current) setNote(cleanup && !r.removed ? `${text} The worktree was kept.` : text);
                });
              }}>{`Apply to ${wt.base}`}</Button>
              <Checkbox checked={applyCleanup} onChange={setApplyCleanup} label="Remove the worktree and branch afterwards" />
            </div>
          )}
          {!removing ? (
            <Button size="sm" kind="ghost" disabled={running} onClick={() => {
              if (mounted.current && conv && !running && !activeRemoval.current) {
                setRemoving({ token: Symbol(), chat: conv.id, path: wt.path, branch: wt.branch, deleteBranch: false });
              }
            }}>Remove worktree…</Button>
          ) : (
            <div class="ag-changes-confirm" role="alertdialog" onKeyDown={onEscape(() => setRemoving(null))} aria-label="Remove the worktree">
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

const SETUP_SKIPPED: Record<NonNullable<NonNullable<WorktreeInfo["setup"]>["skipped"]>, string> = {
  changed: "Setup was not run: the script on this branch is not the one you approved.",
  unavailable: "Setup could not be started here.",
  blocked: "Setup was not run: a permission rule blocks shell commands.",
};
const SETUP_POLL_MS = 2000;
type SetupStatus = Awaited<ReturnType<Controller["worktreeSetupStatus"]>>;

function setupLine(status: SetupStatus): string {
  switch (status.state) {
    case "running": return "Setup is running…";
    case "exited": return status.exitCode === 0 ? "Setup finished." : `Setup failed (exit ${status.exitCode ?? "unknown"}).`;
    case "killed": return "Setup was stopped.";
    case "timed_out": return "Setup ran out of time and was stopped.";
    case "gone": return "Setup status is no longer available.";
  }
}

/** The setup script the person approved for this worktree: why it did not run, or how it is going, with its output on request. */
function WorktreeSetup({ c, convId, setup }: {
  c: Pick<Controller, "worktreeSetupStatus" | "worktreeSetupOutput" | "stopWorktreeSetup">; convId: string; setup: NonNullable<WorktreeInfo["setup"]>;
}) {
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [statusFailed, setStatusFailed] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [output, setOutput] = useState<{ state: "hidden" | "reading" | "failed" } | { state: "shown"; text: string | null }>({ state: "hidden" });
  const reading = useRef(false);
  const [stopping, setStopping] = useState(false);
  const stopInFlight = useRef(false);
  const statusLine = useRef<HTMLSpanElement>(null);
  const setupActions = useRef<HTMLDivElement>(null);
  const focusVersion = useRef(0);
  const retiringStop = useRef<{ button: HTMLButtonElement; target: HTMLSpanElement; version: number }>();
  useLayoutEffect(() => {
    const doc = statusLine.current?.ownerDocument;
    const moved = () => { focusVersion.current++; };
    doc?.addEventListener("focusin", moved);
    return () => { doc?.removeEventListener("focusin", moved); retiringStop.current = undefined; };
  }, []);
  useLayoutEffect(() => {
    if (!status || status.state === "running") return;
    const retired = retiringStop.current;
    retiringStop.current = undefined;
    if (!retired || retired.version !== focusVersion.current || retired.button.isConnected) return;
    const { target } = retired;
    const doc = target.ownerDocument;
    if (statusLine.current === target && target.isConnected && doc.activeElement === doc.body) target.focus({ preventScroll: true });
  }, [status]);
  const [stopFailed, setStopFailed] = useState(false);
  const active = useRef(true);
  const poll = useRef<(fresh?: boolean) => Promise<void>>(async () => {});
  useEffect(() => {
    active.current = true;
    let here = true;
    let checking: Promise<SetupStatus> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async (fresh = false) => {
      if (!here || !setup.taskId) return;
      if (checking) {
        if (!fresh) return;
        // A poll started before Stop returned can still report the old state.
        try { await checking; } catch { /* The original read handles its own error. */ }
        if (!here) return;
      }
      clearTimeout(timer);
      // Capture actual focus before the passive read can disable and then retire Stop.
      const button = !fresh && setupActions.current?.querySelector<HTMLButtonElement>(".ag-wt-setup-stop");
      const target = statusLine.current;
      const owned = button && target && button.ownerDocument.activeElement === button
        ? { button, target, version: focusVersion.current } : undefined;
      setCheckingStatus(true);
      try {
        checking = c.worktreeSetupStatus(convId);
        const next = await checking;
        if (!here) return;
        retiringStop.current = next.state === "running" ? undefined : owned;
        setStatus(next);
        setStatusFailed(false);
        if (next.state === "running") timer = setTimeout(() => void check(), SETUP_POLL_MS);
      } catch {
        if (here) setStatusFailed(true);
      } finally {
        checking = undefined;
        if (here) setCheckingStatus(false);
      }
    };
    poll.current = check;
    stopInFlight.current = false;
    setStopping(false);
    setStopFailed(false);
    setStatus(null);
    setStatusFailed(false);
    setCheckingStatus(false);
    void check();
    return () => { here = false; active.current = false; clearTimeout(timer); };
  }, [c, convId, setup.taskId]);
  if (setup.skipped) return <div class="muted" role="status">{SETUP_SKIPPED[setup.skipped]}</div>;
  if (!setup.taskId) return null;
  const toggleOutput = async () => {
    if (!active.current || reading.current) return;
    if (output.state === "shown") { setOutput({ state: "hidden" }); return; }
    reading.current = true;
    setOutput({ state: "reading" });
    try {
      const text = await c.worktreeSetupOutput(convId);
      if (active.current) setOutput({ state: "shown", text });
    } catch {
      if (active.current) setOutput({ state: "failed" });
    } finally {
      reading.current = false;
    }
  };
  return (
    <div class="ag-wt-setup">
      <div ref={setupActions} class="ag-commit-acts">
        <span ref={statusLine} role="status" tabIndex={-1}>{statusFailed && !checkingStatus ? "Could not check setup status." : status && !statusFailed ? setupLine(status) : "Checking setup status…"}</span>
        {statusFailed && <>
          {status && <span class="muted">Last confirmed: {setupLine(status)}</span>}
          <Button size="sm" disabled={checkingStatus} onClick={() => void poll.current()}>Retry setup status</Button>
        </>}
        {status?.state === "running" && <Button size="sm" class="ag-wt-setup-stop" disabled={stopping || statusFailed || checkingStatus} onClick={(event) => {
          if (stopInFlight.current) return;
          const check = poll.current;
          const current = () => active.current && poll.current === check;
          stopInFlight.current = true;
          // Focus moves before disabling Stop, but only if Stop owned the keyboard.
          const stop = event.currentTarget;
          if (stop instanceof HTMLButtonElement && stop.ownerDocument.activeElement === stop) statusLine.current?.focus();
          setStopping(true);
          setStopFailed(false);
          void c.stopWorktreeSetup(convId).catch(() => {
            if (current()) setStopFailed(true);
          }).then(() => check(true)).finally(() => {
            if (!current()) return;
            stopInFlight.current = false;
            setStopping(false);
          });
        }}>Stop</Button>}
        {(output.state === "shown" || status && status.state !== "gone") && <Button size="sm" kind="ghost" disabled={output.state === "reading"} onClick={() => void toggleOutput()}>
          {output.state === "shown" ? "Hide output" : output.state === "reading" ? "Reading output…" : output.state === "failed" ? "Retry output" : "Show output"}
        </Button>}
      </div>
      {stopFailed && status?.state === "running" && <div class="muted" role="alert">Could not stop setup. Try again.</div>}
      {output.state === "failed" && <div class="muted" role="alert">Could not read setup output.</div>}
      {output.state === "shown" && (output.text === null ? <div class="muted" role="status">Setup output is no longer available.</div> : <>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
        {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: the name tells a screen reader what the focused block holds. */}
        <pre class="ag-wt-script" tabIndex={0} aria-label="Setup output">{output.text || "No output yet."}</pre>
      </>)}
    </div>
  );
}
