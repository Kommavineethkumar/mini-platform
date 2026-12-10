// "New worktree thread": a chat that works on its own branch in its own folder, so it can change the repository without
// touching the main checkout or other threads.
import { Button, Dialog } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { WORKTREE_PREFIX, branchSlug, validBranch } from "../core/worktree";
import type { Controller } from "./controller";

export function WorktreeDialog({ c, onClose }: { c: Pick<Controller, "gitBranches" | "newWorktreeThread">; onClose(): void }) {
  const [{ title, branch, base }, setDraft] = useState({ title: "", branch: "", base: "" });
  const draft = useRef({ title: "", branch: "", base: "" });
  const edit = (field: keyof typeof draft.current, value: string) => {
    draft.current = { ...draft.current, [field]: value };
    setDraft(draft.current);
  };
  const [branches, setBranches] = useState<string[]>([]);
  useEffect(() => { let active = true; void c.gitBranches().then((r) => { if (active) setBranches(r.branches.map((b) => b.name)); }).catch(() => {}); return () => { active = false; }; }, [c]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const making = useRef(false);
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const shown = branch || (title.trim() ? `${WORKTREE_PREFIX}${branchSlug(title)}` : "");
  const bad = !!branch.trim() && !validBranch(branch.trim());
  const close = () => {
    if (!active.current) return;
    active.current = false;
    onClose();
  };
  const dismiss = () => { if (!making.current) close(); };
  const go = async () => {
    if (!active.current || making.current) return;
    const title = draft.current.title.trim();
    const branch = draft.current.branch.trim();
    const base = draft.current.base.trim();
    if (branch && !validBranch(branch)) return;
    making.current = true;
    setBusy(true);
    setProblem("");
    try {
      const id = await c.newWorktreeThread({ title, ...(branch ? { branch } : {}), ...(base ? { base } : {}) });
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
      footer={<><span style={{ flex: 1 }} /><Button disabled={busy} onClick={dismiss}>Cancel</Button><Button kind="primary" disabled={busy || bad} onClick={() => void go()}>{busy ? "Making…" : "Make thread"}</Button></>}>
      <form class="ag-wt-form" onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <label><span>What is it for?</span><input class="inp" disabled={busy} autoFocus value={title} placeholder="Fix the login redirect" onInput={(e) => edit("title", e.currentTarget.value)} /></label>
        <label><span>Branch</span><input class="inp" disabled={busy} value={branch} placeholder={shown || `${WORKTREE_PREFIX}task`} spellcheck={false} aria-invalid={bad} onInput={(e) => edit("branch", e.currentTarget.value)} /></label>
        {bad && <div role="alert" style={{ color: "var(--danger-ink)", fontSize: "var(--fs-meta)" }}>Use letters, digits, “-”, “_”, “.” and “/” only.</div>}
        <label><span>Base branch</span><select class="inp" disabled={busy} aria-label="Base branch" value={branches.includes(base) ? base : ""} onChange={(e) => edit("base", e.currentTarget.value)}><option value="">Current branch / custom revision</option>{branches.map((b) => <option value={b}>{b}</option>)}</select></label>
        <label><span>Start from</span><input class="inp" disabled={busy} value={base} placeholder="The current branch" spellcheck={false} onInput={(e) => edit("base", e.currentTarget.value)} /></label>
        {problem && <div role="alert">{problem}</div>}
        <button type="submit" disabled={busy || bad} hidden />
      </form>
    </Dialog>
  );
}
