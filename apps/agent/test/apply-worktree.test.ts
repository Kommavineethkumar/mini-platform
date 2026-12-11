// Merge-back (applyWorktree) and moving a chat into a worktree (moveToWorktree), against the fake git host.
import { afterEach, describe, expect, it } from "vitest";
import { Controller, type UiState } from "../src/ui/controller";
import { REPO, WT, seedHost, seedInit } from "./worktreeSeedFixture";

const controllers: Controller[] = [];
afterEach(async () => { await Promise.all(controllers.splice(0).map((c) => c.dispose())); });

type Host = ReturnType<typeof seedHost>;
const clash = () => Object.assign(new Error("Could not merge mini/fix-login into main: it clashes in a.txt"), { code: "conflict" });

/** A worktree thread, with merge-back's git calls recorded in `host.order`. */
async function thread(over: { current?: string | null; files?: unknown[]; merge?: () => Promise<unknown>; commit?: () => Promise<unknown> } = {}) {
  const host: Host = seedHost({});
  const git = host.mini.git as Record<string, unknown>;
  const dirty = over.files ?? [];
  git.status = async () => ({ repo: WT, branch: "mini/fix-login", head: "abc", upstream: null, ahead: 0, behind: 0, clean: !dirty.length, files: dirty });
  git.stage = async (a: { paths: string[] }) => { host.order.push(`stage ${a.paths.join(",")}`); return {}; };
  git.commit = over.commit ?? (async (a: { all?: boolean }) => { host.order.push(`commit${a.all ? " all" : ""}`); return { short: "c0ffee1", subject: "x" }; });
  git.merge = over.merge ?? (async (a: { repo: string; branch: string }) => { host.order.push(`merge ${a.branch} in ${a.repo}`); return { merged: a.branch, into: "main", sha: "1234567890" }; });
  const c = new Controller(host.mini as never, seedInit as never);
  controllers.push(c);
  await c.load();
  const id = (await c.newWorktreeThread({ title: "Fix login", seed: { share: [], copy: [], setupHash: undefined as never } })) ?? "";
  // The base was recorded as main when the thread was made; only now does the main checkout move.
  if ("current" in over) git.branches = async () => ({ branches: [], current: over.current });
  host.order.length = 0;
  return { c, host, id };
}

describe("applyWorktree", () => {
  it("commits new files too, merges into the base in the main checkout, and keeps the worktree by default", async () => {
    const { c, host, id } = await thread({ files: [{ path: "new.txt", untracked: true, conflicted: false }, { path: "a.txt", untracked: false, conflicted: false }] });
    const r = await c.applyWorktree(id);
    expect(r).toMatchObject({ committed: true, removed: false, merged: { into: "main" } });
    expect(host.order).toEqual(["stage new.txt,a.txt", "commit", `merge mini/fix-login in ${REPO}`]);
    expect(c.state.conv?.worktree).toBeDefined();
  });

  it("only merges when nothing is left to commit", async () => {
    const { c, host, id } = await thread();
    expect((await c.applyWorktree(id)).committed).toBe(false);
    expect(host.order).toEqual([`merge mini/fix-login in ${REPO}`]);
  });

  it("removes the worktree and its branch after a successful merge when asked", async () => {
    const { c, host, id } = await thread();
    const r = await c.applyWorktree(id, { cleanup: true });
    expect(r.removed).toBe(true);
    expect(host.order).toEqual([`merge mini/fix-login in ${REPO}`, "worktreeRemove"]);
    expect(host.removed).toEqual([{ repo: REPO, path: WT, deleteBranch: true }]);
    expect(c.state.conv?.worktree).toBeUndefined();
  });

  it("throws the conflict and keeps the worktree when the merge clashes", async () => {
    const { c, host, id } = await thread({ merge: async () => { throw clash(); } });
    await expect(c.applyWorktree(id, { cleanup: true })).rejects.toThrow(/clashes in a\.txt/);
    expect(host.removed).toEqual([]);
    expect(c.state.conv?.worktree).toBeDefined();
  });

  it("keeps the merge when only the cleanup is refused", async () => {
    const { c, host, id } = await thread();
    host.mini.git.worktreeRemove = async () => { throw Object.assign(new Error("has changes"), { code: "conflict" }); };
    const r = await c.applyWorktree(id, { cleanup: true });
    expect(r.removed).toBe(false);
    expect(r.merged.merged).toBe("mini/fix-login");
    expect(c.state.error).toContain("Could not remove the worktree");
  });

  it("refuses when the main checkout is not on the base branch, before committing anything", async () => {
    const { c, host, id } = await thread({ current: "dev", files: [{ path: "a.txt", untracked: false, conflicted: false }] });
    await expect(c.applyWorktree(id)).rejects.toThrow("The main checkout is on dev, not main");
    expect(host.order).toEqual([]);
  });

  it("refuses a detached main checkout", async () => {
    const { c, id } = await thread({ current: null });
    await expect(c.applyWorktree(id)).rejects.toThrow("not on a branch");
  });

  it("refuses while a run is active", async () => {
    const { c, host, id } = await thread({ files: [{ path: "a.txt", untracked: false, conflicted: false }] });
    c.set({ sessions: { [id]: { running: true } } as unknown as UiState["sessions"] });
    await expect(c.applyWorktree(id)).rejects.toThrow("Wait for the run to finish");
    expect(host.order).toEqual([]);
  });

  it("refuses unresolved conflicts in the worktree", async () => {
    const { c, host, id } = await thread({ files: [{ path: "a.txt", untracked: false, conflicted: true }] });
    await expect(c.applyWorktree(id)).rejects.toThrow("unresolved conflicts");
    expect(host.order).toEqual([]);
  });

  it("does not merge when the commit fails", async () => {
    const { c, host, id } = await thread({ files: [{ path: "a.txt", untracked: false, conflicted: false }], commit: async () => { throw new Error("hook failed"); } });
    await expect(c.applyWorktree(id)).rejects.toThrow("hook failed");
    expect(host.order.some((o) => o.startsWith("merge"))).toBe(false);
  });

  it("explains a merge that git refuses because the main checkout has edits of its own", async () => {
    const refused = () => Promise.reject(Object.assign(new Error("Could not merge mini/fix-login into main: Your local changes to the following files would be overwritten by merge:"), { code: "conflict" }));
    const { c, host, id } = await thread({ merge: refused });
    await expect(c.applyWorktree(id, { cleanup: true })).rejects.toThrow(/uncommitted changes.*Commit or stash/);
    expect(host.removed).toEqual([]);
  });

  it("says the pending worktree changes are already committed when the merge is refused", async () => {
    const refused = () => Promise.reject(Object.assign(new Error("Could not merge mini/fix-login into main: Your local changes to the following files would be overwritten by merge:"), { code: "conflict" }));
    const { c, host, id } = await thread({ files: [{ path: "a.txt", untracked: false, conflicted: false }], merge: refused });
    const err = await c.applyWorktree(id).then(() => null, (e: Error) => e);
    expect(err?.message).toMatch(/Nothing was merged\. The worktree's changes are already committed/);
    expect(err?.message).not.toMatch(/as it was/);
    expect(host.order.some((o) => o.startsWith("commit"))).toBe(true);
  });

  it("refuses a chat with no worktree", async () => {
    const { c } = await thread();
    await expect(c.applyWorktree("nope")).rejects.toThrow("no worktree");
  });
});

describe("moveToWorktree", () => {
  async function plain() {
    const host: Host = seedHost({});
    const c = new Controller(host.mini as never, seedInit as never);
    controllers.push(c);
    await c.load();
    await c.createBot("Relay", "Escalations");
    return { c, host };
  }

  it("gives the open chat a worktree of its own", async () => {
    const { c, host } = await plain();
    expect(await c.moveToWorktree()).toBe(true);
    expect(c.state.conv?.worktree?.path).toBe(WT);
    expect(host.added).toHaveLength(1);
  });

  it("refuses while the chat is running", async () => {
    const { c, host } = await plain();
    c.set({ sessions: { [c.state.conv?.id ?? ""]: { running: true } } as unknown as UiState["sessions"] });
    expect(await c.moveToWorktree()).toBe(false);
    expect(host.added).toHaveLength(0);
    expect(c.state.error).toContain("Wait for the run");
  });

  it("makes no folder at all for a chat that was never saved, and says to send a message first", async () => {
    const { c, host } = await plain();
    c.set({ conv: { ...c.state.conv, id: "never-saved" } as never });
    expect(await c.moveToWorktree()).toBe(false);
    expect(host.added).toHaveLength(0);
    expect(c.state.error).toContain("Send a message first");
  });
});
