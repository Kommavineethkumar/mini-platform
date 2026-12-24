// @vitest-environment happy-dom
// Review and commit (Labs, `labsCommit`) through the app, with a git that is played: off, on, what a press sends, and the races.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { toHostPath, WORKSPACE } from "../src/paths";

interface Res { code?: string; message?: string; detail?: unknown }
const mocks = vi.hoisted(() => ({
  toast: vi.fn(), openView: vi.fn(), intent: vi.fn(async (_: unknown) => ({})), settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), kept: new Map<string, unknown>(), context: { workspace: "ws-one" },
  watched: new Map<string, (c: unknown[]) => void>(), params: undefined as unknown,
  calls: [] as { op: string; o: Record<string, unknown> }[], fail: new Map<string, unknown>(), held: new Map<string, Promise<void>>(),
}));
/** The folder: what is on disk and what the last commit holds. */
let disk: Record<string, string>, head: Record<string, string>, clock = 1;
let extra: { path: string; xy: string }[] = [], repo = { branch: "main" as string | null, head: "abc1234def", upstream: null as string | null, ahead: 0, behind: 0 }, dotGit: Record<string, string> = {};
const mtimes = new Map<string, number>();
const rel = (p: string) => (p === WORKSPACE ? "" : p.slice(WORKSPACE.length + 1));
const gone = () => Object.assign(new Error("That file does not exist."), { code: "not_found" });

const status = () => {
  const files = [...new Set([...Object.keys(disk), ...Object.keys(head)])].sort().flatMap((path) => {
    const x = extra.find((e) => e.path === path)?.xy;
    const xy = x ?? (!(path in head) ? "??" : !(path in disk) ? ".D" : disk[path] === head[path] ? "" : ".M");
    return xy ? [{ path, index: xy[0], worktree: xy[1], untracked: xy === "??", conflicted: xy === "UU", staged: !["?", ".", "U"].includes(xy[0] ?? ""), unstaged: false }] : [];
  });
  return { repo: "/w", ...repo, files, clean: !files.length };
};
function git(op: string, answer: (o: { paths?: string[]; message?: string }) => unknown) {
  return async (o: Record<string, unknown> = {}) => {
    mocks.calls.push({ op, o });
    await mocks.held.get(op);
    const no = mocks.fail.get(op);
    if (no) throw no;
    return answer(o);
  };
}
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  git: {
    status: git("status", () => status()),
    diff: git("diff", (o) => ({ files: status().files.filter((f) => o.paths?.includes(f.path)).map((f) => ({ path: f.path, additions: 1, deletions: f.untracked ? 0 : 1, binary: false, untracked: f.untracked })), truncated: false,
      patch: o.paths?.map((p) => `diff --git a/${p} b/${p}\n--- a/${p}\n+++ b/${p}\n@@ -1 +1 @@\n-${head[p]}\n+${disk[p]}\n`).join("") })),
    stage: git("stage", () => status()), unstage: git("unstage", (o) => { extra = extra.filter((e) => !o.paths?.includes(e.path)); return status(); }),
    commit: git("commit", (o) => { for (const p of o.paths ?? Object.keys(disk)) { if (p in disk) head[p] = disk[p] ?? ""; else delete head[p]; } extra = []; repo.ahead = repo.upstream ? repo.ahead + 1 : 0; return { short: "f00ba12" }; }),
    discard: git("discard", (o) => { for (const p of o.paths ?? []) { disk[p] = head[p] ?? ""; mtimes.set(p, ++clock); } return status(); }),
    pushBranch: git("pushBranch", () => { repo.ahead = 0; return { remote: "origin", branch: repo.branch, upstream: repo.upstream }; }), fetch: git("fetch", () => status()),
  },
  fs: {
    stat: async (p: string) => { const r = rel(p); if (!r) return { kind: "dir", size: 0, mtime: 1 }; if (!(r in disk)) throw gone(); return { kind: "file", exists: true, size: disk[r]?.length, mtime: mtimes.get(r) ?? 1 }; },
    read: async (p: string) => { const r = rel(p), at = r.startsWith(".git/") ? dotGit[r.slice(5)] : disk[r]; if (at === undefined) throw gone(); return at; },
    list: async (p: string) => (rel(p) === ".git" ? Object.keys(dotGit) : rel(p) ? [] : Object.keys(disk)).map((name) => ({ name, kind: "file", size: 1, mtime: 1 })),
    write: async (p: string, text: string) => { disk[rel(p)] = text; mtimes.set(rel(p), ++clock); },
    remove: async (p: string) => { delete disk[rel(p)]; },
    watch: async (p: string, fn: (c: unknown[]) => void) => { mocks.watched.set(p, fn); return () => { mocks.watched.delete(p); }; },
  },
  cap: async (_c: string, op: string, o: { path: string; content: string }) => { if (op === "create") disk[rel(o.path)] = o.content; return {}; },
  context: mocks.context, handle: () => () => {}, get view() { return { params: mocks.params }; }, ui: { setTitle: () => {}, toast: mocks.toast, openView: mocks.openView }, intents: { send: mocks.intent },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async (k: string) => mocks.kept.get(k), set: async (k: string, v: unknown) => { mocks.kept.set(k, v); }, delete: async (k: string) => { mocks.kept.delete(k); }, list: async () => [] },
} }));

let root: HTMLDivElement;
const say = async (name: string, v: unknown) => { await act(async () => { for (const fn of [...(mocks.heard.get(name) ?? [])]) fn(v); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await vi.waitFor(() => expect(root.querySelector(".trow")).not.toBeNull()); };
const chip = () => root.querySelector<HTMLButtonElement>(".ed-branch");
const chipSays = (words: string) => vi.waitFor(() => expect(chip()?.textContent).toBe(words));
const view = () => root.querySelector<HTMLElement>(".ed-commit");
const rows = () => [...root.querySelectorAll<HTMLElement>(".gc-row")];
const row = (path: string) => rows().find((r) => r.title === path);
const btn = (words: string) => [...document.querySelectorAll<HTMLButtonElement>(".ed-commit .btn, .mini-dialog .btn")].find((b) => b.textContent?.startsWith(words));
const press = async (el: HTMLElement | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { el?.click(); }); };
const key = async (el: Element | Window | null, init: KeyboardEventInit) => { await act(async () => { el?.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); }); };
const write = async (text: string) => { const box = root.querySelector<HTMLTextAreaElement>(".gc-msg"); expect(box).not.toBeNull(); await act(async () => { if (box) { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); } }); };
/** Into the open file. The played browser can't take an edit while the code has the keyboard, so it is put down first. */
const type = async (text: string) => {
  await act(async () => { await new Promise((ok) => setTimeout(ok, 40)); });
  const v = EditorView.findFromDOM(root.querySelector<HTMLElement>(".cm-editor") as HTMLElement);
  await act(async () => { v?.contentDOM.blur(); v?.dispatch({ changes: { from: 0, insert: text } }); });
};
const answer = (words: string) => vi.waitFor(() => expect(root.querySelector(".gc-said")?.textContent).toContain(words));
const ops = (op: string) => mocks.calls.filter((c) => c.op === op).map((c) => c.o);
const open = async () => { await press(chip()); await vi.waitFor(() => expect(view()).not.toBeNull()); };
const button = (words: string) => vi.waitFor(() => expect(root.querySelector(".gc-go .btn")?.textContent).toContain(words));
const refusal = (over: Res): Error => Object.assign(new Error(over.message ?? "no"), over);

beforeEach(() => {
  disk = { "a.ts": "one\n", "b.ts": "two\n", "c.md": "three\n" }; head = { ...disk }; mtimes.clear();
  extra = []; repo = { branch: "main", head: "abc1234def", upstream: null, ahead: 0, behind: 0 }; dotGit = { HEAD: "ref", config: "" };
  mocks.settings = { labsCommit: true }; mocks.params = undefined; mocks.context.workspace = "ws-one";
  for (const m of [mocks.heard, mocks.kept, mocks.watched, mocks.fail, mocks.held]) m.clear();
  mocks.calls.length = 0; mocks.toast.mockClear(); mocks.openView.mockClear(); mocks.intent.mockClear();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); vi.unstubAllGlobals(); });

it("off: git is not asked, nothing shows, and the key does nothing", async () => {
  mocks.settings = {}; disk["a.ts"] = "ONE\n";
  await mount();
  await key(window, { code: "KeyC", key: "C", altKey: true, shiftKey: true });
  expect([mocks.calls.length, chip(), view(), root.querySelector(".gmark"), mocks.watched.has(toHostPath(".git"))]).toEqual([0, null, null, null, false]);
});

it("the status bar and the file list say it in words, and follow git's own folder", async () => {
  disk["a.ts"] = "ONE\n"; disk["new.md"] = "n\n";
  await mount();
  await chipSays("main, 2 changed");
  expect(chip()?.getAttribute("aria-label")).toBe("Branch main, 2 changed. Review and commit");
  expect(root.querySelector('[data-path="a.ts"]')?.textContent).toBe("a.ts, changed");
  expect(root.querySelector('[data-path="new.md"]')?.textContent).toBe("new.md, new");
  head = { ...disk };
  await vi.waitFor(() => expect(mocks.watched.has(toHostPath(".git"))).toBe(true));
  await act(async () => { mocks.watched.get(toHostPath(".git"))?.([{ name: "index", kind: "modified" }]); });
  await chipSays("main");
  expect(root.querySelector(".gmark")).toBeNull();
});

it("no repository: nothing in the status bar; opened by a route, it says so", async () => {
  mocks.fail.set("status", refusal({ code: "not_found", message: "that folder is not inside a git repository", detail: { reason: "not_a_repository" } }));
  mocks.params = { changes: true };
  await mount();
  await vi.waitFor(() => expect(view()?.textContent).toContain("Not a git repository"));
  expect(chip()).toBeNull();
});

it("not allowed: said in one line with the way to the Library, and it comes by itself once allowed", async () => {
  mocks.fail.set("status", refusal({ code: "capability_not_granted" }));
  await mount();
  await chipSays("git, not allowed");
  await open();
  expect(view()?.textContent).toContain("The Editor is not allowed to use git in this folder.");
  await press(btn("Open in Library"));
  expect(mocks.openView).toHaveBeenCalled();
  mocks.fail.clear();
  await say("access", { lost: [], back: ["host.git"] });
  await chipSays("main");
});

it("commits exactly the ticked files, a new one is told to git first, and what is left stays unticked", async () => {
  disk["a.ts"] = "ONE\n"; disk["b.ts"] = "TWO\n"; disk["new.md"] = "n\n";
  await mount(); await chipSays("main, 3 changed"); await open();
  await button("Commit 3 files");
  await press(row("b.ts")?.querySelector<HTMLElement>(".gc-tick"));
  await button("Commit 2 files");
  await press(root.querySelector<HTMLElement>(".gc-go .btn"));
  expect(root.querySelector(".gc-hint")?.textContent).toContain("Write what changed");
  expect(ops("commit")).toEqual([]);
  await write("Say it louder ");
  await key(root.querySelector(".gc-msg"), { key: "Enter", ctrlKey: true });
  await answer("Committed 2 files to main. 1 file left.");
  expect(ops("stage")).toEqual([{ repo: "/w", paths: ["new.md"] }]);
  expect(ops("commit")).toEqual([{ repo: "/w", message: "Say it louder", paths: ["a.ts", "new.md"] }]);
  expect(root.querySelector<HTMLTextAreaElement>(".gc-msg")?.value).toBe("");
  expect(row("b.ts")?.getAttribute("aria-checked")).toBe("false");
  expect(ops("pushBranch")).toEqual([]);
});

it("keyboard: arrows walk the files, Space ticks, Enter reads the change, Escape puts the view away", async () => {
  disk["a.ts"] = "ONE\n"; disk["b.ts"] = "TWO\n";
  await mount(); await chipSays("main, 2 changed");
  await key(window, { code: "KeyC", key: "C", altKey: true, shiftKey: true });
  await vi.waitFor(() => expect(document.activeElement?.classList.contains("gc-list")).toBe(true));
  const list = root.querySelector(".gc-list");
  await key(list, { key: "ArrowDown" });
  expect(rows().map((r) => r.getAttribute("aria-selected"))).toEqual(["false", "true"]);
  await vi.waitFor(() => expect(root.querySelector(".gc-diff .dr.add .tx")?.textContent).toBe("TWO"));
  await key(list, { key: " " });
  expect(row("b.ts")?.getAttribute("aria-checked")).toBe("false");
  expect(row("b.ts")?.getAttribute("aria-label")).toBe("b.ts, changed, 1 line added, 1 line removed, not ticked");
  await key(list, { key: "Enter" });
  expect(document.activeElement?.classList.contains("gc-diff")).toBe(true);
  await key(document.activeElement, { key: "ArrowUp", altKey: true });
  await vi.waitFor(() => expect(root.querySelector(".gc-diff .dr.add .tx")?.textContent).toBe("ONE"));
  await key(document.activeElement, { key: "Escape" });
  expect(view()).toBeNull();
  // The tick is still off when it comes back.
  await open();
  expect(row("b.ts")?.getAttribute("aria-checked")).toBe("false");
});

it("unsaved edits in a ticked file are saved first, and one that can't be saved stops the commit", async () => {
  disk["a.ts"] = "ONE\n";
  await mount(); await chipSays("main, 1 changed");
  await press(root.querySelector<HTMLElement>('[data-path="a.ts"]'));
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).not.toBeNull());
  await type("zero\n");
  await open();
  await button("Save and commit 1 file");
  expect(root.querySelector(".gc-hint")?.textContent).toContain("a.ts has edits that are not saved");
  await write("All of it");
  // Someone else wrote the file meanwhile: the Editor's save refuses, so there is no commit of an old version.
  disk["a.ts"] = "THEIRS\n"; mtimes.set("a.ts", ++clock);
  await press(root.querySelector<HTMLElement>(".gc-go .btn"));
  await answer("a.ts could not be saved, so nothing was committed.");
  expect(ops("commit")).toEqual([]);
  expect(disk["a.ts"]).toBe("THEIRS\n");
});

it("saves and then commits what was typed", async () => {
  disk["a.ts"] = "ONE\n";
  await mount(); await chipSays("main, 1 changed");
  await press(root.querySelector<HTMLElement>('[data-path="a.ts"]'));
  await vi.waitFor(() => expect(root.querySelector(".cm-editor")).not.toBeNull());
  await type("zero\n");
  await open(); await button("Save and commit 1 file"); await write("All of it");
  await press(root.querySelector<HTMLElement>(".gc-go .btn"));
  await answer("Committed 1 file");
  expect(head["a.ts"]).toBe("zero\nONE\n");
});

it("a hook that refuses: its words, the message kept, and the new file no longer staged", async () => {
  disk["new.md"] = "n\n";
  await mount(); await chipSays("main, 1 changed"); await open(); await button("Commit 1 file");
  mocks.fail.set("commit", refusal({ code: "conflict", message: "git: lint", detail: { stderr: "lint new.md\n  no title\n", code: 1 } }));
  await write("Notes");
  await press(root.querySelector<HTMLElement>(".gc-go .btn"));
  await answer("A check that runs before each commit stopped this one");
  expect(root.querySelector(".gc-out")?.textContent).toBe("lint new.md\n  no title");
  expect(ops("unstage")).toEqual([{ repo: "/w", paths: ["new.md"] }]);
  expect(root.querySelector<HTMLTextAreaElement>(".gc-msg")?.value).toBe("Notes");
});

it("a partly staged file starts unticked; a conflict can't be ticked and holds the commit", async () => {
  disk["a.ts"] = "ONE\n"; disk["b.ts"] = "TWO\n"; extra = [{ path: "a.ts", xy: "MM" }];
  await mount(); await chipSays("main, 2 changed"); await open(); await button("Commit 1 file");
  expect(row("a.ts")?.textContent).toContain("Partly staged, and stays so.");
  extra = [{ path: "b.ts", xy: "UU" }]; dotGit = { ...dotGit, MERGE_HEAD: "x", MERGE_MSG: "Merge branch 'spring'\n# Conflicts:\n" };
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await chipSays("main, 1 file in conflict");
  await press(row("b.ts")?.querySelector<HTMLElement>(".gc-tick"));
  expect(row("b.ts")?.getAttribute("aria-checked")).toBe("false");
  expect(root.querySelector<HTMLButtonElement>(".gc-go .btn")?.disabled).toBe(true);
  expect(root.querySelector<HTMLTextAreaElement>(".gc-msg")?.value).toBe("Merge branch 'spring'");
  disk["b.ts"] = "<<<<<<< HEAD\nx\n=======\ny\n>>>>>>> spring\n";
  await press(row("b.ts")); await press(btn("Mark as fixed"));
  await answer("still has the lines git put around");
  expect(ops("stage")).toEqual([]);
});

it("put back asks by name, and Undo brings the text back; changed since, there is nothing to undo", async () => {
  disk["a.ts"] = "mine\n";
  await mount(); await chipSays("main, 1 changed"); await open(); await button("Commit 1 file");
  await vi.waitFor(() => expect(btn("Put back")).toBeTruthy());
  await press(btn("Put back"));
  await vi.waitFor(() => expect(document.querySelector(".mini-dialog")?.textContent).toContain("Put a.ts back?"));
  await press(btn("Put it back"));
  await answer("You put a.ts back as it was.");
  expect(disk["a.ts"]).toBe("one\n");
  // Kept on this device too, so it is still there after a reload.
  expect(JSON.stringify(mocks.kept.get("mini.editor.putback.v1:ws-one"))).toContain("mine");
  await press(btn("Undo"));
  await answer("a.ts has your changes again.");
  expect(disk["a.ts"]).toBe("mine\n");
  expect(mocks.kept.has("mini.editor.putback.v1:ws-one")).toBe(false);
  await press(btn("Put back")); await vi.waitFor(() => expect(btn("Put it back")).toBeTruthy()); await press(btn("Put it back"));
  await answer("You put a.ts back as it was.");
  disk["a.ts"] = "someone else\n";
  await press(btn("Undo"));
  await answer("a.ts changed since, so it was left as it is.");
  expect(disk["a.ts"]).toBe("someone else\n");
});

it("sending is only ever its own press, and a refusal is said in words", async () => {
  repo.upstream = "origin/main"; repo.ahead = 2; dotGit.config = '[remote "origin"]\n\turl = git@github.com:a/b.git\n';
  await mount(); await chipSays("main"); await open();
  await vi.waitFor(() => expect(btn("Send 2 commits")).toBeTruthy());
  mocks.fail.set("pushBranch", refusal({ code: "conflict", detail: { stderr: " ! [rejected] main -> main (non-fast-forward)\n", code: 1 } }));
  await press(btn("Send 2 commits"));
  await answer("Someone sent commits to this branch that you don't have yet, so nothing was sent.");
  mocks.fail.clear();
  await press(btn("Send 2 commits"));
  await answer("Sent 2 commits to GitHub.");
  expect(ops("pushBranch")).toEqual([{ repo: "/w" }, { repo: "/w" }]);
  expect(btn("Send")).toBeUndefined();
  expect(btn("Open a")).toBeUndefined(); // the main branch is what others are compared with
});

it("another branch that was sent can be offered on the web: its page opens in Mini, and nothing is made there", async () => {
  repo = { ...repo, branch: "honey", upstream: "origin/honey", ahead: 1 }; dotGit.config = '[remote "origin"]\n\turl = git@github.com:a/b.git\n';
  await mount(); await chipSays("honey"); await open();
  await vi.waitFor(() => expect(btn("Send 1 commit")).toBeTruthy());
  expect(btn("Open a pull request")).toBeUndefined();
  await press(btn("Send 1 commit"));
  await answer("Sent 1 commit to GitHub.");
  await press(btn("Open a pull request"));
  expect(mocks.intent.mock.calls).toEqual([[{ intent: "open.url", data: { url: "https://github.com/a/b/compare/honey?expand=1" } }]]);
});

it("another workspace while a commit is being made: it names its own repository, and nothing of it shows here", async () => {
  disk["a.ts"] = "ONE\n";
  await mount(); await chipSays("main, 1 changed"); await open(); await button("Commit 1 file"); await write("Mine");
  let free = () => {};
  mocks.held.set("commit", new Promise((ok) => { free = ok; }));
  await press(root.querySelector<HTMLElement>(".gc-go .btn"));
  await vi.waitFor(() => expect(ops("commit")).toHaveLength(1));
  mocks.context.workspace = "ws-two";
  await say("context", { workspace: "ws-two" });
  expect(view()).toBeNull();
  await act(async () => { free(); await Promise.resolve(); });
  await vi.waitFor(() => expect(chip()).not.toBeNull());
  await open();
  expect(root.querySelector(".gc-said")?.textContent).toBe("");
});

it("switched off while open, and the folder taken back: it goes, or says why, and git is left alone", async () => {
  disk["a.ts"] = "ONE\n";
  await mount(); await chipSays("main, 1 changed"); await open(); await button("Commit 1 file");
  await say("access", { lost: ["host.fs"], back: [] });
  expect(view()?.textContent).toContain("can no longer reach this folder");
  expect([chip(), root.querySelector(".gmark")]).toEqual([null, null]);
  await say("access", { lost: [], back: ["host.fs"] });
  await chipSays("main, 1 changed");
  mocks.settings = {};
  await say("settings", mocks.settings);
  mocks.calls.length = 0;
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect([view(), chip(), root.querySelector(".gmark"), mocks.calls.length]).toEqual([null, null, null, 0]);
  expect(root.querySelector("[inert]")).toBeNull();
});
