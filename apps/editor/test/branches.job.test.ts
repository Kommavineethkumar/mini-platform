// Switch branches from the Editor (Labs, `labsBranches`): what each press sends to git, in which order, and what happens to the
// person's work when something says no half way or the workspace is left.
import { beforeEach, expect, it, vi } from "vitest";
import type { GitStash } from "@mini/types";
import type { RepoState } from "../src/branches/repo";

const h = vi.hoisted(() => ({ calls: [] as [string, Record<string, unknown>][], answers: new Map<string, (o: Record<string, unknown>) => unknown>(), toast: vi.fn(), kept: new Map<string, unknown>() }));
vi.mock("@mini/sdk", () => ({ mini: {
  git: new Proxy({}, { get: (_t, op: string) => async (o: Record<string, unknown> = {}) => { h.calls.push([op, o]); const a = h.answers.get(op); if (!a) throw new Error(`no answer for ${op}`); return a(o); } }),
  ui: { toast: h.toast }, kv: { get: async (k: string) => h.kept.get(k), set: async (k: string, v: unknown) => { h.kept.set(k, v); } },
} }));
const { makeBranchHost } = await import("../src/branches/job");

const no = (reason: string, more: object = {}, code = "conflict") => Object.assign(new Error("git: no"), { code, detail: { reason, ...more } });
const stash: GitStash = { ref: "stash@{0}", sha: "s1", branch: "rota", message: null, at: 1 };
const row = (name: string, o = {}) => ({ name, ref: name, place: "here" as const, subject: "", at: 0, ...o });
let repo: RepoState, unsaved: string[], ws: string, taken: boolean, settles: boolean;
const save = vi.fn(async (p: string) => { unsaved = unsaved.filter((x) => x !== p); return true; }), after = vi.fn(async () => {}), settle = vi.fn((_: readonly string[]) => {});
const look = { state: () => repo, subscribe: () => () => {}, look: () => {}, now: vi.fn(async () => {}), follow: () => () => {}, reset: () => {} };
const make = () => makeBranchHost(() => ({ workspace: () => ws, folderTaken: () => taken, unsaved: () => unsaved, save, after, settle, canFinish: () => settles }), look);
/** What was written, without the lists that are read again after. */
const did = () => h.calls.filter(([op]) => !["branches", "stashList", "diff", "status"].includes(op) && op !== "stash").map(([op, o]) => { const { repo: _r, ...rest } = o; return [op, rest]; });
const is = (op: string, a: unknown) => h.answers.set(op, typeof a === "function" ? a as never : () => a);

beforeEach(() => {
  h.calls.length = 0; h.answers.clear(); h.kept.clear(); h.toast.mockClear(); save.mockClear(); after.mockClear(); settle.mockClear();
  repo = { seen: "repo", shut: null, repo: "/w", branch: "rota", head: "abc", upstream: "origin/rota", ahead: 2, behind: 0, changed: 3, conflicts: [], busy: false, server: true, looks: 1 };
  unsaved = []; ws = "one"; taken = false; settles = true;
  is("branches", { branches: [], current: "rota" }); is("stashList", []); is("switchBranch", {}); is("stashSave", { stash }); is("stashRestore", { restored: { sha: "s1", conflicts: [], kept: false } }); is("diff", { files: [], truncated: false }); is("status", { files: [] });
});

it("opens a branch that is here, and makes one from the server's with what it follows", async () => {
  const b = make(); b.watch(true);
  expect(await b.switchTo(row("main"))).toBe(true);
  expect(await b.switchTo(row("van", { ref: "origin/van", place: "server" }))).toBe(true);
  expect(did()).toEqual([["switchBranch", { branch: "main" }], ["switchBranch", { branch: "van", create: true, from: "origin/van" }]]);
  expect(h.calls.every(([, o]) => !("repo" in o) || o.repo === "/w")).toBe(true);
  expect(after).toHaveBeenCalledTimes(2);
  expect(b.state()).toMatchObject({ busy: null, stop: null, said: "You are on van now." });
  expect(h.toast).not.toHaveBeenCalled(); // the menu shows, so it says so there
});

it("asks before a switch would change a file with edits that are not saved, and only then", async () => {
  unsaved = ["a.ts", "b.ts"]; is("diff", { files: [{ path: "x.ts" }], truncated: false });
  const b = make(); b.watch(true);
  expect(await b.switchTo(row("main"))).toBe(true);
  h.calls.length = 0; is("diff", { files: [{ path: "a.ts" }], truncated: false });
  expect(await b.switchTo(row("old"))).toBe(false);
  expect(did()).toEqual([]);
  expect(b.state().stop).toMatchObject({ files: ["a.ts"], ways: [{ do: "aside" }] });
  expect(save).not.toHaveBeenCalled();
  // The way on: everything is saved, put aside under words that lead back, and the branch opened.
  expect(await b.way({ do: "aside", words: "" })).toBe(true);
  expect(save.mock.calls).toEqual([["a.ts"], ["b.ts"]]);
  expect(did()).toEqual([["stashSave", { message: "Before switching to old" }], ["switchBranch", { branch: "old" }]]);
  expect(b.state().said).toBe("You are on old now. Your changes are put aside for when you come back.");
});

it("git can't say what differs: every unsaved file counts", async () => {
  unsaved = ["a.ts"]; is("diff", () => { throw new Error("slow"); });
  const b = make();
  expect(await b.switchTo(row("main"))).toBe(false);
  expect(b.state().stop?.files).toEqual(["a.ts"]);
});

it("a file that can't be saved stops it before anything is put aside", async () => {
  is("switchBranch", () => { throw no("would_overwrite", { files: ["a.ts"], count: 1 }); });
  const b = make(); await b.switchTo(row("main"));
  unsaved = ["a.ts"]; save.mockImplementationOnce(async () => false);
  h.calls.length = 0;
  expect(await b.way({ do: "aside", words: "" })).toBe(false);
  expect(did()).toEqual([]);
  expect(b.state().stop?.text).toBe("a.ts could not be saved, so nothing was put aside. Open it to see why.");
});

it("what was put aside comes straight back when the thing itself is refused", async () => {
  is("switchBranch", () => { throw no("would_overwrite", { files: ["a.ts"], count: 1 }); });
  const b = make(); await b.switchTo(row("main"));
  is("switchBranch", () => { throw no("in_other_worktree", { path: "/tree" }); });
  h.calls.length = 0;
  expect(await b.way({ do: "aside", words: "" })).toBe(false);
  expect(did()).toEqual([["stashSave", { message: "Before switching to main" }], ["switchBranch", { branch: "main" }], ["stashRestore", { ref: "s1" }]]);
  expect(b.state().stop?.text).toContain("/tree");
});

it("gets the newest with changes aside, and brings them back", async () => {
  is("pull", () => { throw no("would_overwrite", { files: ["a.ts"], count: 1 }); });
  const b = make(); await b.get();
  is("pull", { pulled: { commits: 2 } });
  h.calls.length = 0;
  expect(await b.way({ do: "aside", words: "" })).toBe(true);
  expect(did()).toEqual([["stashSave", { message: "Before getting new commits" }], ["pull", {}], ["stashRestore", { ref: "s1" }]]);
  expect(b.state().said).toBe("Got 2 commits. Your changes are back.");
  // They clash with what came: both versions stay, and the first file opens.
  is("pull", () => { throw no("would_overwrite", { files: ["a.ts"], count: 1 }); }); await b.get(); is("pull", { pulled: { commits: 1 } });
  is("stashRestore", { restored: { sha: "s1", conflicts: ["a.ts"], kept: true } });
  await b.way({ do: "aside", words: "" });
  expect(settle).toHaveBeenLastCalledWith(["a.ts"]);
  expect(b.state().said).toContain("clash with it in a.ts");
});

it("follows a branch that has none on the server only by looking, and sends to the one that was chosen", async () => {
  repo.upstream = null; is("fetch", { fetched: { count: 0 } });
  const b = make(); await b.get();
  expect(did()).toEqual([["fetch", { prune: true }]]);
  is("pushBranch", () => { throw no("which_remote", { remotes: ["origin", "fork"] }); });
  await b.send();
  is("pushBranch", { branch: "rota", created: true, upToDate: false });
  await b.way(b.state().stop?.ways[1] as never);
  expect(did().at(-1)).toEqual(["pushBranch", { branch: "rota", remote: "fork" }]);
  expect(b.state().said).toBe("rota is on the server now.");
});

it("both sides have commits: theirs are brought in by the server's name", async () => {
  is("pull", () => { throw no("diverged", { ahead: 1, behind: 1 }); }); is("merge", { conflicts: [], upToDate: false });
  const b = make(); await b.get();
  expect(await b.way({ do: "bringTheirs", words: "" })).toBe(true);
  expect(did().at(-1)).toEqual(["merge", { branch: "origin/rota", remote: true, keepConflicts: true }]);
});

it("a clash is settled in the Editor, or undone where there is no way to settle it, or was by an older Mini", async () => {
  is("merge", { conflicts: ["a.ts", "b.ts"], upToDate: false }); is("mergeAbort", {});
  const b = make();
  expect(await b.bring(row("main"))).toBe(true);
  expect(settle).toHaveBeenCalledWith(["a.ts", "b.ts"]);
  expect(b.state().said).toBe("main and rota clash in a.ts and b.ts. Choose what stays, then finish.");
  expect(did().some(([op]) => op === "mergeAbort")).toBe(false);
  settles = false;
  expect(await b.bring(row("main"))).toBe(false);
  expect(did().at(-1)).toEqual(["mergeAbort", {}]);
  expect(b.state().stop?.text).toContain("so nothing was changed. To settle it here, turn on");
  is("merge", () => { throw Object.assign(new Error("clash"), { code: "conflict", detail: { conflicts: ["a.ts"] } }); });
  expect(await b.bring(row("main"))).toBe(false);
  expect(b.state().stop).toMatchObject({ text: "main and rota clash, so nothing was changed. Update Mini to settle this here.", files: ["a.ts"] });
});

it("with a clash to settle, the person's own changes stay aside until that is done", async () => {
  is("merge", () => { throw no("would_overwrite", { files: ["a.ts"], count: 1 }); });
  const b = make(); await b.bring(row("main"));
  is("merge", { conflicts: ["a.ts"], upToDate: false }); is("status", { files: [{ path: "a.ts", conflicted: true }] });
  h.calls.length = 0;
  await b.way({ do: "aside", words: "" });
  expect(did().map(([op]) => op)).toEqual(["stashSave", "merge"]);
  expect(b.state().said).toMatch(/Your own changes are put aside until then\.$/);
});

it("one press at a time, none in a folder that was taken back, and silence after the workspace was left", async () => {
  let go = () => {}; const held = new Promise<void>((r) => { go = r; }); is("switchBranch", async () => { await held; });
  const b = make(), first = b.switchTo(row("main"));
  expect(await b.switchTo(row("old"))).toBe(false);
  b.reset(); ws = "two"; go();
  expect(await first).toBe(false);
  expect(b.state()).toMatchObject({ busy: null, said: null, stop: null });
  expect(h.toast).not.toHaveBeenCalled();
  taken = true;
  expect(await b.switchTo(row("main"))).toBe(false);
  expect(did()).toHaveLength(1);
});

it("closed meanwhile, the end is said at the edge", async () => {
  const b = make(); b.watch(false);
  await b.start("van");
  expect(h.toast).toHaveBeenCalledWith("Started van. You are on it now.");
});

it("shows the names first and the counts after, keeps the ones used lately per workspace, and an old answer never wins", async () => {
  let slow = (_: unknown) => {};
  const one = { name: "main", head: "a", upstream: null, current: false, remote: false, at: 1, subject: "s" }, two = { ...one, name: "zed", at: 0 };
  h.kept.set("mini.editor.branches.v1:one", ["zed"]);
  is("branches", (o: { details?: boolean }) => (o.details ? new Promise((r) => { slow = r; }) : { branches: [one, two] }));
  const b = make(); void b.read();
  await vi.waitFor(() => expect(b.state().rows.map((r) => r.name)).toEqual(["zed", "main"]));
  const old = slow;
  is("branches", { branches: [{ ...one, ahead: 1, behind: 0, merged: true }] });
  await b.read();
  old({ branches: [two] }); await Promise.resolve();
  expect(b.state().rows).toMatchObject([{ name: "main", send: 1, merged: true }]);
  b.opened("main"); await vi.waitFor(() => expect(h.kept.get("mini.editor.branches.v1:one")).toEqual(["main", "zed"]));
});

it("reads an entry with the files that were new beside the changed ones", async () => {
  is("diff", (o: { commit: string }) => { if (o.commit.endsWith("^3")) return { files: [{ path: "new.md", additions: 1, deletions: 0, binary: false }] }; return { files: [{ path: "-a.ts", additions: 1, deletions: 2, binary: false }], patch: "" }; });
  const b = make(), got = await b.asideFiles(stash);
  expect(got.map((f) => [f.path, f.rev, !!f.untracked])).toEqual([["-a.ts", "s1", false], ["new.md", "s1^3", true]]);
  await b.asideDiff(got[0] as never);
  expect(h.calls.at(-1)?.[1]).toMatchObject({ commit: "s1", paths: ["./-a.ts"] });
});
