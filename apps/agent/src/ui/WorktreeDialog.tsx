// "New worktree thread": a chat that works on its own branch in its own folder, so it can change the repository without
// touching the main checkout or other threads. With Labs: Worktree setup file on, it also shows what the repository's
// `.mini/worktree.json` will link, copy and run in the new folder; the script runs only when its box is ticked. With the
// folder taken back on the map (round one hundred and forty-eight), one line with Open in Library stands in the file's place,
// and the file is read again when the folder is put back. Another workspace in view while it is open (round one hundred and
// fifty-one): what was read for the old one goes at once, the file is read once for the new one, and the keyboard stays in
// the dialog. Another workspace in view while the thread is made (round one hundred and fifty-seven): no thread is made, and
// the controller's calm line says so here, in place of the line that asks the person to check Chats.
import { Button, Checkbox, Dialog } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { THREAD_MOVED_AWAY_NOTE, WORKTREE_PREFIX, branchSlug, validBranch } from "../core/worktree";
import { WORKTREE_CONFIG_PATH, type WorktreeSeedPlan } from "../core/worktree-config";
import { TAKEN_LINE } from "./accessTaken";
import type { Controller } from "./controller";

type WorktreeSource = Pick<Controller, "gitBranches" | "newWorktreeThread">
  & Partial<Pick<Controller, "worktreeSeedPlan" | "mini" | "watchFolder" | "openFolderLibrary" | "state">>;
type SeedPreview = { owner: WorktreeSource; scope: string; plan?: WorktreeSeedPlan; checking?: true; retry?: () => void };
type BaseChoice = { value: string; source: "default" | "picker" | "typed" | "review" };
type BranchList = { at: "loading" | "unavailable" } | { at: "ready"; names: string[] };
const initialBase: BaseChoice = { value: "", source: "default" };
// A space cannot be a Git branch name, and the empty option is the deliberate choice to use the current branch.
const reviewBaseOption = " ";

function seedPreviewScope(c: WorktreeSource) {
  const context = c.mini?.context;
  return JSON.stringify([context?.account, context?.org, context?.workspace, context?.project]);
}

export function WorktreeDialog({ c, onClose }: { c: WorktreeSource; onClose(): void }) {
  const [{ title, branch, base }, setDraft] = useState({ title: "", branch: "", base: initialBase });
  const draft = useRef({ title: "", branch: "", base: initialBase });
  const edit = <K extends keyof typeof draft.current,>(field: K, value: (typeof draft.current)[K]) => {
    draft.current = { ...draft.current, [field]: value };
    setDraft(draft.current);
  };
  const active = useRef(true);
  const workspace = c.mini?.context?.workspace;
  const lastWorkspace = useRef(workspace);
  const branchTurnNow = useRef(0);
  const [branchTurn, paintBranchTurn] = useState(0);
  const currentBranchWorkspace = () => branchTurnNow.current === branchTurn
    && lastWorkspace.current === workspace && c.mini?.context?.workspace === workspace;
  const [branchAttempt, retryBranches] = useState(0);
  const [branchRead, setBranchRead] = useState<{ owner: WorktreeSource; turn: number; list: BranchList }>();
  const branchList: BranchList = branchRead?.owner === c && branchRead.turn === branchTurn && currentBranchWorkspace()
    ? branchRead.list : { at: "loading" };
  const branches = branchList.at === "ready" ? branchList.names : [];
  useEffect(() => {
    let here = true;
    const fresh = () => here && active.current && currentBranchWorkspace();
    const show = (list: BranchList) => setBranchRead({ owner: c, turn: branchTurn, list });
    if (!fresh()) return;
    show({ at: "loading" });
    void (async () => {
      try {
        const result = await c.gitBranches();
        if (fresh()) show({ at: "ready", names: result.branches.map((b) => b.name) });
      } catch {
        if (fresh()) show({ at: "unavailable" });
      }
    })();
    return () => { here = false; };
  }, [c, workspace, branchTurn, branchAttempt]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const making = useRef(false);
  const composing = useRef(false);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  // A retry reads only the preview. It never opts the person into running setup, even for an already trusted command.
  const scope = seedPreviewScope(c);
  const [preview, paintPreview] = useState<SeedPreview>();
  const seedPreview = useRef<SeedPreview>();
  const setPreview = (next: SeedPreview) => { seedPreview.current = next; paintPreview(next); };
  const shownPreview = preview?.owner === c && preview.scope === scope ? preview : undefined;
  const plan = shownPreview?.plan;
  const [run, setRun] = useState(false);
  const runSetup = useRef(false);
  const chooseRun = (on: boolean) => { runSetup.current = on; setRun(on); };
  // The file's section, and the first field: where the keyboard goes when what it was on is dropped.
  const seedBox = useRef<HTMLElement>(null);
  const firstField = useRef<HTMLInputElement>(null);
  const refocus = useRef(false);
  const holdFocus = () => {
    const box = seedBox.current;
    if (box && typeof document !== "undefined" && box.contains(document.activeElement)) refocus.current = true;
  };
  // Bumped when the folder is taken back or put back, or another workspace comes into view: the preview is read again
  // (taken, the controller asks the host nothing). Another workspace (`moved`, round one hundred and fifty-one) drops what
  // was read for the old one at once, before the new answer, even when it comes back to the same scope; the scope key
  // still keeps a preview read for one workspace from showing in another.
  const [folderWord, heardFolder] = useState(0);
  useLayoutEffect(() => {
    const moved = () => {
      lastWorkspace.current = c.mini?.context?.workspace;
      paintBranchTurn(++branchTurnNow.current);
      if (draft.current.base.source !== "typed" || !draft.current.base.value.trim()) {
        edit("base", { value: "", source: "review" });
      }
      holdFocus();
      setPreview({ owner: c, scope: seedPreviewScope(c) });
      chooseRun(false);
    };
    if (lastWorkspace.current !== c.mini?.context?.workspace) moved();
    return c.watchFolder?.((word) => {
      if (word.moved) moved();
      heardFolder((n) => n + 1);
    });
  }, [c]);
  useEffect(() => {
    let here = true;
    const target = { owner: c, scope };
    // An answer still for this read and scope is shown, even after the thread was made (the dialog may stay a moment); a
    // read or a retry starts only while the dialog is open.
    const fresh = () => here && seedPreviewScope(c) === scope;
    const current = () => fresh() && active.current;
    const read = async (retrying = false) => {
      if (!c.worktreeSeedPlan || !current()) return;
      // A retry shows that it is checking. A word that is not a switch keeps this scope's preview until the new answer
      // replaces it; a preview for another scope (or none) is cleared.
      const kept = seedPreview.current?.owner === c && seedPreview.current.scope === scope;
      if (retrying || !kept) {
        holdFocus();
        setPreview(retrying ? { ...target, checking: true } : target);
        chooseRun(false);
      }
      try {
        const found = await c.worktreeSeedPlan();
        if (!fresh()) return;
        holdFocus();
        chooseRun(!retrying && !!found?.setup?.trusted);
        setPreview(found ? { ...target, plan: found, ...(found.retryableRead ? { retry } : {}) } : target);
      } catch {
        if (!fresh()) return;
        holdFocus();
        chooseRun(false);
        setPreview(target);
      }
    };
    const retry = () => {
      if (current() && !making.current && seedPreview.current?.retry === retry) void read(true);
    };
    void read();
    return () => { here = false; };
  }, [c, scope, folderWord]);
  // What the keyboard was on went with the old preview: put it on the file's section if it is still shown, else the first field.
  useLayoutEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    if (typeof document === "undefined" || seedBox.current?.contains(document.activeElement)) return;
    (seedBox.current ?? firstField.current)?.focus();
  }, [plan]);
  const shown = branch || (title.trim() ? `${WORKTREE_PREFIX}${branchSlug(title)}` : "");
  const bad = !!branch.trim() && !validBranch(branch.trim());
  const close = () => {
    if (!active.current) return;
    active.current = false;
    onClose();
  };
  const dismiss = () => { if (!making.current) close(); };
  const go = async () => {
    if (!active.current || making.current || composing.current || seedPreviewScope(c) !== scope
      || !currentBranchWorkspace() || draft.current.base.source === "review") return;
    const current = seedPreview.current?.owner === c && seedPreview.current.scope === scope ? seedPreview.current : undefined;
    if (current?.checking) return;
    const title = draft.current.title.trim();
    const branch = draft.current.branch.trim();
    const base = draft.current.base.value.trim();
    if (branch && !validBranch(branch)) return;
    const asked = current?.plan;
    const seed = asked && !asked.problem && !asked.taken
      ? { share: asked.share, copy: asked.copy, ...(asked.setup && runSetup.current ? { setupHash: asked.setup.hash } : {}) }
      : undefined;
    making.current = true;
    setBusy(true);
    setProblem("");
    try {
      const id = await c.newWorktreeThread({ title, ...(branch ? { branch } : {}), ...(base ? { base } : {}), ...(seed ? { seed } : {}) });
      if (active.current && id) close();
      else if (active.current) {
        // Not made because another workspace came into view: the controller's own calm line, with where a folder was left.
        const said = c.state?.error;
        setProblem(said?.startsWith(THREAD_MOVED_AWAY_NOTE) ? said : "Couldn’t confirm the new thread. Check Chats before trying again.");
      }
    } catch {
      if (active.current) setProblem("Couldn’t confirm the new thread. Check Chats before trying again.");
    } finally {
      making.current = false;
      if (active.current) setBusy(false);
    }
  };
  const needsBaseReview = base.source === "review";
  const cannotMake = busy || bad || needsBaseReview || shownPreview?.checking;
  const pickBase = (value: string) => {
    if (!active.current || making.current || !currentBranchWorkspace()) return;
    if (value ? !branches.includes(value) : branchList.at !== "ready" && !needsBaseReview) return;
    edit("base", { value, source: "picker" });
  };
  return (
    <Dialog title="New worktree thread" sub="The chat gets its own branch and folder (a git worktree under .mini/worktrees), so its changes stay apart until you commit or merge them." width={480}
      onClose={dismiss}
      footer={<><span style={{ flex: 1 }} /><Button disabled={busy} onClick={dismiss}>Cancel</Button><Button kind="primary" disabled={cannotMake} onClick={() => void go()}>{busy ? "Making…" : "Make thread"}</Button></>}>
      <form class="ag-wt-form" onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <label><span>What is it for?</span><input ref={firstField} class="inp" disabled={busy} autoFocus value={title} placeholder="Fix the login redirect" onInput={(e) => edit("title", e.currentTarget.value)} /></label>
        <label><span>Branch</span><input class="inp" disabled={busy} value={branch} placeholder={shown || `${WORKTREE_PREFIX}task`} spellcheck={false} aria-invalid={bad} onInput={(e) => edit("branch", e.currentTarget.value)} /></label>
        {bad && <div role="alert" style={{ color: "var(--danger-ink)", fontSize: "var(--fs-meta)" }}>Use letters, digits, “-”, “_”, “.” and “/” only.</div>}
        <label><span>Base branch</span><select class="inp" disabled={busy || (branchList.at !== "ready" && !needsBaseReview)} aria-label="Base branch"
          value={needsBaseReview ? reviewBaseOption : branches.includes(base.value) ? base.value : ""} onChange={(e) => pickBase(e.currentTarget.value)}>
          {needsBaseReview && <option value={reviewBaseOption} disabled>Choose a base branch</option>}
          <option value="">{needsBaseReview ? "Current branch" : "Current branch / custom revision"}</option>
          {branches.map((b) => <option value={b}>{b}</option>)}
        </select></label>
        {needsBaseReview && <div role="status">Workspace changed. Choose a base branch or enter a revision before making the thread.</div>}
        {branchList.at === "loading" && <div role="status">Checking base branches…</div>}
        {branchList.at === "unavailable" && <div>
          <span role="status">Could not list base branches. You can still enter a revision below.</span>{" "}
          <Button type="button" size="sm" disabled={busy} onClick={() => {
            if (active.current && !making.current && currentBranchWorkspace()) retryBranches(n => n + 1);
          }}>Retry branch list</Button>
        </div>}
        <label><span>Start from</span><input class="inp" disabled={busy} value={base.value} placeholder="The current branch" spellcheck={false} onInput={(e) => {
          if (currentBranchWorkspace()) edit("base", { value: e.currentTarget.value, source: "typed" });
        }} /></label>
        {shownPreview?.checking && <div role="status">Checking worktree setup preview…</div>}
        {plan && (
          <section ref={seedBox} class="ag-wt-seed" tabIndex={-1} aria-label={`From ${WORKTREE_CONFIG_PATH}`}>
            <strong>From {WORKTREE_CONFIG_PATH}</strong>
            {plan.taken && <div class="ag-wt-taken">
              <span role="status">{TAKEN_LINE}</span>{" "}
              {c.openFolderLibrary && <Button type="button" size="sm" onClick={() => c.openFolderLibrary?.()}>Open in Library</Button>}
            </div>}
            {plan.problem && <div role="status">{shownPreview?.retry
              ? "Could not read the worktree setup preview. The thread can still be made without it."
              : `This file could not be used: ${plan.problem}. The thread is made without it.`}</div>}
            {shownPreview?.retry && !plan.taken && <Button type="button" size="sm" disabled={busy} onClick={shownPreview.retry}>Retry setup preview</Button>}
            {plan.share.length > 0 && <div style={{ overflowWrap: "anywhere" }}>Link from the main checkout: {plan.share.join(", ")}</div>}
            {plan.copy.length > 0 && <div style={{ overflowWrap: "anywhere" }}>Copy: {plan.copy.join(", ")}</div>}
            {plan.setup && <>
              {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
              {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: the name tells a screen reader what the focused block holds. */}
              <pre class="ag-wt-script" tabIndex={0} aria-label="Setup script">{plan.setup.script}</pre>
              <Checkbox checked={run} disabled={busy} onChange={chooseRun} label="Run this after the folder is made" />
              <div class="muted">Approves this command line. Files it runs are not checked.{plan.setup.trusted ? "" : " You have not run this version before. Read it first."}</div>
            </>}
          </section>
        )}
        {problem && <div role={problem.startsWith(THREAD_MOVED_AWAY_NOTE) ? "status" : "alert"}>{problem}</div>}
        <button type="submit" disabled={cannotMake} hidden />
      </form>
    </Dialog>
  );
}
