// "New worktree thread": a chat that works on its own branch in its own folder, so it can change the repository without
// touching the main checkout or other threads.
import { Button, Dialog } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { WORKTREE_PREFIX, branchSlug, validBranch } from "../core/worktree";
import type { Controller } from "./controller";

export function WorktreeDialog({ c, onClose }: { c: Controller; onClose(): void }) {
  const [title, setTitle] = useState("");
  const [branch, setBranch] = useState("");
  const [base, setBase] = useState("");
  const [branches, setBranches] = useState<string[]>([]);
  useEffect(() => { let active = true; void c.gitBranches().then((r) => { if (active) setBranches(r.branches.map((b) => b.name)); }).catch(() => {}); return () => { active = false; }; }, [c]);
  const [busy, setBusy] = useState(false);
  const shown = branch || (title.trim() ? `${WORKTREE_PREFIX}${branchSlug(title)}` : "");
  const bad = !!branch && !validBranch(branch);
  const go = async () => {
    setBusy(true);
    const id = await c.newWorktreeThread({ title: title.trim(), ...(branch.trim() ? { branch: branch.trim() } : {}), ...(base.trim() ? { base: base.trim() } : {}) });
    setBusy(false);
    if (id) onClose();
  };
  return (
    <Dialog title="New worktree thread" sub="The chat gets its own branch and folder (a git worktree under .mini/worktrees), so its changes stay apart until you commit or merge them." width={480}
      onClose={onClose}
      footer={<><span style={{ flex: 1 }} /><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy || bad} onClick={() => void go()}>{busy ? "Making…" : "Make thread"}</Button></>}>
      <form class="ag-wt-form" onSubmit={(e) => { e.preventDefault(); if (!bad) void go(); }}>
        <label><span>What is it for?</span><input class="inp" autoFocus value={title} placeholder="Fix the login redirect" onInput={(e) => setTitle(e.currentTarget.value)} /></label>
        <label><span>Branch</span><input class="inp" value={branch} placeholder={shown || `${WORKTREE_PREFIX}task`} spellcheck={false} aria-invalid={bad} onInput={(e) => setBranch(e.currentTarget.value)} /></label>
        {bad && <div role="alert" style={{ color: "var(--danger-ink)", fontSize: "var(--fs-meta)" }}>Use letters, digits, “-”, “_”, “.” and “/” only.</div>}
        <label><span>Base branch</span><select class="inp" aria-label="Base branch" value={branches.includes(base) ? base : ""} onChange={(e) => setBase(e.currentTarget.value)}><option value="">Current branch / custom revision</option>{branches.map((b) => <option value={b}>{b}</option>)}</select></label>
        <label><span>Start from</span><input class="inp" value={base} placeholder="The current branch" spellcheck={false} onInput={(e) => setBase(e.currentTarget.value)} /></label>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
