// "New worktree thread": a chat that works on its own branch in its own folder, so it can change the repository without
// touching the main checkout or other threads. With Labs: Worktree setup file on, it also shows what the repository's
// `.mini/worktree.json` will link, copy and run in the new folder; the script runs only when its box is ticked. With the
// folder taken back on the map (round one hundred and forty-eight), one line with Open in Library stands in the file's place,
// and the file is read again when the folder is put back.
import { Button, Checkbox, Dialog } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { WORKTREE_PREFIX, branchSlug, validBranch } from "../core/worktree";
import { WORKTREE_CONFIG_PATH, type WorktreeSeedPlan } from "../core/worktree-config";
import { TAKEN_LINE } from "./accessTaken";
import type { Controller } from "./controller";

type WorktreeSource = Pick<Controller, "gitBranches" | "newWorktreeThread">
  & Partial<Pick<Controller, "worktreeSeedPlan" | "mini" | "watchFolder" | "openFolderLibrary">>;
type SeedPreview = { owner: WorktreeSource; scope: string; plan?: WorktreeSeedPlan; checking?: true; retry?: () => void };

function seedPreviewScope(c: WorktreeSource) {
  const context = c.mini?.context;
  return JSON.stringify([context?.account, context?.org, context?.workspace, context?.project]);
}

export function WorktreeDialog({ c, onClose }: { c: WorktreeSource; onClose(): void }) {
  const [{ title, branch, base }, setDraft] = useState({ title: "", branch: "", base: "" });
  const draft = useRef({ title: "", branch: "", base: "" });
  const edit = (field: keyof typeof draft.current, value: string) => {
    draft.current = { ...draft.current, [field]: value };
    setDraft(draft.current);
  };
  const [branchAttempt, retryBranches] = useState(0);
  const [branchList, setBranchList] = useState<{ at: "loading" | "unavailable" } | { at: "ready"; names: string[] }>({ at: "loading" });
  const branches = branchList.at === "ready" ? branchList.names : [];
  useEffect(() => {
    let here = true;
    setBranchList({ at: "loading" });
    void (async () => {
      try {
        const result = await c.gitBranches();
        if (here) setBranchList({ at: "ready", names: result.branches.map((b) => b.name) });
      } catch {
        if (here) setBranchList({ at: "unavailable" });
      }
    })();
    return () => { here = false; };
  }, [c, branchAttempt]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const making = useRef(false);
  const composing = useRef(false);
  const active = useRef(true);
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
  // Bumped when the folder is taken back or put back: the preview is read again (taken, the controller asks the host nothing).
  const [folderWord, heardFolder] = useState(0);
  useEffect(() => c.watchFolder?.(() => heardFolder((n) => n + 1)), [c]);
  useEffect(() => {
    let here = true;
    const target = { owner: c, scope };
    const current = () => here && active.current && seedPreviewScope(c) === scope;
    const read = async (retrying = false) => {
      if (!c.worktreeSeedPlan || !current()) return;
      setPreview(retrying ? { ...target, checking: true } : target);
      chooseRun(false);
      try {
        const found = await c.worktreeSeedPlan();
        if (!current()) return;
        chooseRun(!retrying && !!found?.setup?.trusted);
        setPreview(found ? { ...target, plan: found, ...(found.retryableRead ? { retry } : {}) } : target);
      } catch {
        if (current()) setPreview(target);
      }
    };
    const retry = () => {
      if (current() && !making.current && seedPreview.current?.retry === retry) void read(true);
    };
    void read();
    return () => { here = false; };
  }, [c, scope, folderWord]);
  const shown = branch || (title.trim() ? `${WORKTREE_PREFIX}${branchSlug(title)}` : "");
  const bad = !!branch.trim() && !validBranch(branch.trim());
  const close = () => {
    if (!active.current) return;
    active.current = false;
    onClose();
  };
  const dismiss = () => { if (!making.current) close(); };
  const go = async () => {
    if (!active.current || making.current || composing.current || seedPreviewScope(c) !== scope) return;
    const current = seedPreview.current?.owner === c && seedPreview.current.scope === scope ? seedPreview.current : undefined;
    if (current?.checking) return;
    const title = draft.current.title.trim();
    const branch = draft.current.branch.trim();
    const base = draft.current.base.trim();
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
      else if (active.current) setProblem("Couldn’t confirm the new thread. Check Chats before trying again.");
    } catch {
      if (active.current) setProblem("Couldn’t confirm the new thread. Check Chats before trying again.");
    } finally {
      making.current = false;
      if (active.current) setBusy(false);
    }
  };
  return (
    <Dialog title="New worktree thread" sub="The chat gets its own branch and folder (a git worktree under .mini/worktrees), so its changes stay apart until you commit or merge them." width={480}
      onClose={dismiss}
      footer={<><span style={{ flex: 1 }} /><Button disabled={busy} onClick={dismiss}>Cancel</Button><Button kind="primary" disabled={busy || bad || shownPreview?.checking} onClick={() => void go()}>{busy ? "Making…" : "Make thread"}</Button></>}>
      <form class="ag-wt-form" onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <label><span>What is it for?</span><input class="inp" disabled={busy} autoFocus value={title} placeholder="Fix the login redirect" onInput={(e) => edit("title", e.currentTarget.value)} /></label>
        <label><span>Branch</span><input class="inp" disabled={busy} value={branch} placeholder={shown || `${WORKTREE_PREFIX}task`} spellcheck={false} aria-invalid={bad} onInput={(e) => edit("branch", e.currentTarget.value)} /></label>
        {bad && <div role="alert" style={{ color: "var(--danger-ink)", fontSize: "var(--fs-meta)" }}>Use letters, digits, “-”, “_”, “.” and “/” only.</div>}
        <label><span>Base branch</span><select class="inp" disabled={busy || branchList.at !== "ready"} aria-label="Base branch" value={branches.includes(base) ? base : ""} onChange={(e) => edit("base", e.currentTarget.value)}><option value="">Current branch / custom revision</option>{branches.map((b) => <option value={b}>{b}</option>)}</select></label>
        {branchList.at === "loading" && <div role="status">Checking base branches…</div>}
        {branchList.at === "unavailable" && <div>
          <span role="status">Could not list base branches. You can still enter a revision below.</span>{" "}
          <Button type="button" size="sm" disabled={busy} onClick={() => {
            if (active.current && !making.current) retryBranches(n => n + 1);
          }}>Retry branch list</Button>
        </div>}
        <label><span>Start from</span><input class="inp" disabled={busy} value={base} placeholder="The current branch" spellcheck={false} onInput={(e) => edit("base", e.currentTarget.value)} /></label>
        {shownPreview?.checking && <div role="status">Checking worktree setup preview…</div>}
        {plan && (
          <section class="ag-wt-seed" aria-label={`From ${WORKTREE_CONFIG_PATH}`}>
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
        {problem && <div role="alert">{problem}</div>}
        <button type="submit" disabled={busy || bad || shownPreview?.checking} hidden />
      </form>
    </Dialog>
  );
}
