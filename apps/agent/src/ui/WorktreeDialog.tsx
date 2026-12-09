// "New worktree thread": a chat that works on its own branch in its own folder, so it can change the repository without
// touching the main checkout or other threads.
import { Button, Dialog } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { WORKTREE_PREFIX, branchSlug, validBranch } from "../core/worktree";
import type { Controller } from "./controller";

export function WorktreeDialog({ c, onClose }: { c: Controller; onClose(): void }) {
  const [title, setTitle] = useState("");
  const [branch, setBranch] = useState("");
  const [base, setBase] = useState("");
  const [branches, setBranches] = useState<string[]>([]);
  useEffect(() => { let active = true; void c.gitBranches().then((r) => { if (active) setBranches(r.branches.map((b) => b.name)); }).catch(() => {}); return () => { active = false; }; }, [c]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const making = useRef(false);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const shown = branch || (title.trim() ? `${WORKTREE_PREFIX}${branchSlug(title)}` : "");
  const bad = !!branch.trim() && !validBranch(branch.trim());
  const dismiss = () => { if (!making.current) onClose(); };
  const go = async () => {
    if (making.current || bad) return;
    making.current = true;
    setBusy(true);
    setProblem("");
    try {
      const id = await c.newWorktreeThread({ title: title.trim(), ...(branch.trim() ? { branch: branch.trim() } : {}), ...(base.trim() ? { base: base.trim() } : {}) });
      if (active.current && id) onClose();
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
      footer={<><span style={{ flex: 1 }} /><Button disabled={busy} onClick={dismiss}>Cancel</Button><Button kind="primary" disabled={busy || bad} onClick={() => void go()}>{busy ? "Making…" : "Make thread"}</Button></>}>
      <form class="ag-wt-form" onSubmit={(e) => { e.preventDefault(); if (!bad) void go(); }}>
        <label><span>What is it for?</span><input class="inp" disabled={busy} autoFocus value={title} placeholder="Fix the login redirect" onInput={(e) => setTitle(e.currentTarget.value)} /></label>
        <label><span>Branch</span><input class="inp" disabled={busy} value={branch} placeholder={shown || `${WORKTREE_PREFIX}task`} spellcheck={false} aria-invalid={bad} onInput={(e) => setBranch(e.currentTarget.value)} /></label>
        {bad && <div role="alert" style={{ color: "var(--danger-ink)", fontSize: "var(--fs-meta)" }}>Use letters, digits, “-”, “_”, “.” and “/” only.</div>}
        <label><span>Base branch</span><select class="inp sel-native" disabled={busy} aria-label="Base branch" value={branches.includes(base) ? base : ""} onChange={(e) => setBase(e.currentTarget.value)}><option value="">Current branch / custom revision</option>{branches.map((b) => <option value={b}>{b}</option>)}</select></label>
        <label><span>Start from</span><input class="inp" disabled={busy} value={base} placeholder="The current branch" spellcheck={false} onInput={(e) => setBase(e.currentTarget.value)} /></label>
        {problem && <div role="alert">{problem}</div>}
        <button type="submit" disabled={busy || bad} hidden />
      </form>
    </Dialog>
  );
}
