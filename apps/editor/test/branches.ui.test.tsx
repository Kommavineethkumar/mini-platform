// @vitest-environment happy-dom
// Switch branches and settle conflicts (Labs, `labsBranches` and `labsConflicts`) through the app, with a git that is played: off,
// on, what a press does to the open files, and the races.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { toHostPath, WORKSPACE } from "../src/paths";

const m = vi.hoisted(() => ({
  toast: vi.fn(), openView: vi.fn(), settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), kept: new Map<string, unknown>(), context: { workspace: "ws-one" },
  watched: new Map<string, (c: unknown[]) => void>(), calls: [] as { op: string; o: Record<string, unknown> }[], fail: new Map<string, unknown>(), held: new Map<string, Promise<void>>(),
}));
type Files = Record<string, string>;
let trees: Record<string, Files>, disk: Files, branch: string, clash: string[], versions: Record<string, { base: string | null; ours: string | null; theirs: string | null }>, state: string | null, stashes: { sha: string; branch: string; message: string; files: Files }[], clock = 1;
const mtimes = new Map<string, number>();
const rel = (p: string) => (p === WORKSPACE ? "" : p.slice(WORKSPACE.length + 1));
const gone = () => Object.assign(new Error("file not found"), { code: "not_found" });
const put = (files: Files) => { for (const p of new Set([...Object.keys(disk), ...Object.keys(files)])) if (disk[p] !== files[p]) mtimes.set(p, ++clock); disk = { ...files }; };
const changed = () => [...new Set([...Object.keys(disk), ...Object.keys(trees[branch] ?? {}), ...clash])].filter((p) => disk[p] !== trees[branch]?.[p] || clash.includes(p));
const status = () => ({ repo: "/w", branch, head: `head-${branch}`, upstream: null, ahead: 0, behind: 0, clean: !changed().length, files: changed().map((path) => ({ path, index: ".", worktree: "M", staged: false, unstaged: true, untracked: !(path in (trees[branch] ?? {})), conflicted: clash.includes(path) })) });
const commit = (name: string) => ({ sha: "a", short: "a", name, subject: "x" });
const mergeState = () => ({ state, branch, incoming: state ? commit("main") : null, onto: null, step: null, steps: null, ours: branch, theirs: "main", conflicts: clash, canContinue: !!state && !clash.length });
function git<T>(op: string, answer: (o: T) => unknown) { return async (o: T = {} as T) => { m.calls.push({ op, o: o as Record<string, unknown> }); await m.held.get(op); const no = m.fail.get(op); if (no) throw no; return answer(o); }; }
const version = (text: string | null) => (text === null ? { kind: "missing", text: null, size: null } : { kind: "text", text, size: text.length });
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  git: {
    status: git("status", () => status()), mergeState: git("mergeState", () => mergeState()),
    branches: git("branches", () => ({ current: branch, branches: Object.keys(trees).map((name, i) => ({ name, head: "a", upstream: null, current: name === branch, remote: false, at: 9 - i, subject: `last on ${name}`, ahead: 0, behind: 0, merged: false })) })),
    diff: git("diff", (o: { to?: string }) => ({ files: o.to ? [...new Set([...Object.keys(trees[o.to] ?? {}), ...Object.keys(trees[branch] ?? {})])].filter((p) => trees[o.to as string]?.[p] !== trees[branch]?.[p]).map((path) => ({ path, additions: 1, deletions: 1, binary: false })) : [], patch: "", truncated: false })),
    switchBranch: git("switchBranch", (o: { branch: string; create?: boolean }) => { const dirty = Object.fromEntries(changed().map((p) => [p, disk[p]])); if (o.create) trees[o.branch] = { ...trees[branch] }; branch = o.branch; put({ ...trees[branch], ...(dirty as Files) }); return status(); }),
    stashList: git("stashList", () => stashes.map((s, i) => ({ ref: `stash@{${i}}`, sha: s.sha, branch: s.branch, message: s.message, at: Date.now() }))),
    stashSave: git("stashSave", (o: { message: string }) => { const s = { sha: `s${++clock}`, branch, message: o.message, files: Object.fromEntries(changed().map((p) => [p, disk[p]])) as Files }; stashes.unshift(s); put({ ...trees[branch] }); return { stash: s }; }),
    stashRestore: git("stashRestore", (o: { ref: string }) => { const s = stashes.find((x) => x.sha === o.ref); stashes = stashes.filter((x) => x !== s); put({ ...disk, ...s?.files }); return { restored: { sha: o.ref, conflicts: [], kept: false } }; }),
    conflicts: git("conflicts", (o: { path: string }) => { const v = versions[o.path]; return { path: o.path, conflicted: clash.includes(o.path), base: version(v?.base ?? null), ours: version(v?.ours ?? null), theirs: version(v?.theirs ?? null), oursName: null, theirsName: null, markers: [] }; }),
    resolve: git("resolve", (o: { path: string }) => { clash = clash.filter((p) => p !== o.path); return status(); }),
    stage: git("stage", () => status()),
    mergeContinue: git("mergeContinue", () => { state = null; trees[branch] = { ...disk }; return { done: true, sha: "b", state: mergeState() }; }),
    mergeSkip: git("mergeSkip", () => { state = null; return { done: true, sha: "b", state: mergeState(), skipped: null }; }),
    mergeAbort: git("mergeAbort", () => { state = null; clash = []; put({ ...trees[branch] }); return status(); }),
  },
  fs: {
    // As the host does it: a file that is not there is an answer, not an error.
    stat: async (p: string) => { const r = rel(p); if (!r) return { kind: "dir", size: 0, mtime: 1 }; return r in disk ? { kind: "file", exists: true, size: disk[r]?.length, mtime: mtimes.get(r) ?? 1 } : { exists: false }; },
    read: async (p: string) => { const r = rel(p); if (!(r in disk)) throw gone(); return disk[r]; },
    list: async (p: string) => (rel(p) === ".git" ? ["HEAD", "config", ...(state === "merge" ? ["MERGE_HEAD"] : state === "cherryPick" ? ["CHERRY_PICK_HEAD"] : [])] : rel(p) ? [] : Object.keys(disk)).map((name) => ({ name, kind: "file", size: 1, mtime: 1 })),
    write: async (p: string, text: string) => { disk[rel(p)] = text; mtimes.set(rel(p), ++clock); }, remove: async (p: string) => { delete disk[rel(p)]; },
    watch: async (p: string, fn: (c: unknown[]) => void) => { m.watched.set(p, fn); return () => { m.watched.delete(p); }; },
  },
  cap: async () => ({}), context: m.context, handle: () => () => {}, view: { params: undefined }, ui: { setTitle: () => {}, toast: m.toast, openView: m.openView }, intents: { send: async () => ({}) },
  get settings() { return m.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = m.heard.get(name) ?? new Set(); m.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async (k: string) => m.kept.get(k), set: async (k: string, v: unknown) => { m.kept.set(k, v); }, delete: async (k: string) => { m.kept.delete(k); }, list: async () => [] },
} }));

vi.setConfig({ testTimeout: 20_000 }); // the first one loads the whole Editor
let root: HTMLDivElement;
const say = async (name: string, v: unknown) => { await act(async () => { for (const fn of [...(m.heard.get(name) ?? [])]) fn(v); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await vi.waitFor(() => expect(root.querySelector(".trow")).not.toBeNull(), { timeout: 5_000 }); };
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); };
const btn = (words: string, within = "body") => [...document.querySelectorAll<HTMLButtonElement>(`${within} button`)].find((b) => b.textContent?.includes(words) && !b.disabled);
const key = async (init: KeyboardEventInit) => { await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); }); };
const open = async (path: string) => { await press(root.querySelector(`.trow[data-path="${path}"]`)); await vi.waitFor(() => expect(root.querySelector(`.tab[data-on="true"]`)?.textContent).toContain(path), { timeout: 5_000 }); await vi.waitFor(() => expect(view()?.state.doc.toString()).toBe(disk[path])); };
const view = () => { const el = root.querySelector<HTMLElement>(".cm-editor"); return el ? EditorView.findFromDOM(el) : null; };
const text = () => view()?.state.doc.toString();
const type = async (words: string) => { await act(async () => { await new Promise((ok) => setTimeout(ok, 40)); }); const v = view(); await act(async () => { v?.contentDOM.blur(); v?.dispatch({ changes: { from: 0, insert: words } }); }); };
const item = () => root.querySelector<HTMLButtonElement>(".ed-branch");
const says = (words: string) => vi.waitFor(() => expect(item()?.textContent).toBe(words));
const menu = async () => { await press(item()); await vi.waitFor(() => expect(document.querySelectorAll(".br-row").length).toBeGreaterThan(1)); };
const row = (name: string) => [...document.querySelectorAll<HTMLElement>(".br-row")].find((r) => r.querySelector("b")?.textContent === name);
const ops = (op: string) => m.calls.filter((c) => c.op === op).map((c) => c.o);
const bar = () => root.querySelector<HTMLElement>(".ed-conflict-bar");
const barSays = (words: string) => vi.waitFor(() => expect(bar()?.textContent).toContain(words));
const moved = async () => { await act(async () => { m.watched.get(toHostPath(".git"))?.([{ name: "HEAD", kind: "modified" }]); await new Promise((ok) => setTimeout(ok, 350)); }); };

const BOTH = "top\n<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> main\nend\n";
const merging = (paths: string[] = ["a.ts"]) => { state = "merge"; clash = paths; const now = { ...disk }; for (const p of paths) { now[p] = BOTH; versions[p] = { base: "top\nwas\nend\n", ours: "top\nmine\nend\n", theirs: "top\ntheirs\nend\n" }; } put(now); };

beforeEach(() => {
  trees = { rota: { "a.ts": "one\n", "b.ts": "two\n", "only.ts": "here\n" }, main: { "a.ts": "one\nmore\n", "b.ts": "two\n" } }; branch = "rota"; disk = { ...trees.rota } as Files; clash = []; versions = {}; state = null; stashes = [];
  m.settings = { labsBranches: true, labsConflicts: true }; m.context.workspace = "ws-one"; mtimes.clear();
  for (const x of [m.heard, m.kept, m.watched, m.fail, m.held]) x.clear();
  m.calls.length = 0; m.toast.mockClear(); m.openView.mockClear();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  root = document.createElement("div"); document.body.append(root);
  // A browser says that the selection moved in a task of its own; happy-dom says it in the middle of the call that moved it,
  // where CodeMirror takes no change. Nothing here selects with the pointer, so it is left unsaid.
  const now = document.dispatchEvent.bind(document);
  document.dispatchEvent = (e) => e.type === "selectionchange" || now(e);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.innerHTML = ""; delete (document as Partial<Document>).dispatchEvent; vi.unstubAllGlobals(); });

it("off: git is not asked, nothing shows, and the keys do nothing", async () => {
  m.settings = {}; merging();
  await mount(); await open("a.ts");
  await key({ code: "KeyB", key: "B", altKey: true, shiftKey: true }); await key({ key: "F8" });
  expect([m.calls.length, item(), bar(), document.querySelector(".br"), m.watched.has(toHostPath(".git"))]).toEqual([0, null, null, null, false]);
  // The two sides are drawn for everybody, by what the marks alone say.
  await vi.waitFor(() => expect([...root.querySelectorAll(".cm-cf-who")].map((x) => x.textContent)).toEqual(["On this side", "Coming in (main)"]));
});

it("switches: clean files are read again with the caret in place, and one that is not there says so and can be closed", async () => {
  await mount(); await says("rota");
  await open("only.ts"); await open("a.ts");
  await act(async () => { view()?.dispatch({ selection: { anchor: 2 } }); });
  await menu(); await press(row("main"));
  await says("main"); await vi.waitFor(() => expect(text()).toBe("one\nmore\n"));
  expect(view()?.state.selection.main.head).toBe(2);
  expect(document.querySelector(".br")).toBeNull();
  await press([...root.querySelectorAll(".tab button")].find((b) => b.textContent?.includes("only.ts")));
  await vi.waitFor(() => expect(root.querySelector(".ed-ext")?.textContent).toContain("only.ts is not on main. You still see it as it was on rota."));
  expect(root.textContent).not.toContain("file not found");
  await press(btn("Close it")); expect(root.querySelector(".ed-ext")).toBeNull();
});

it("a switch made in Terminal is followed the same way, and coming back makes it whole", async () => {
  await mount(); await open("only.ts"); await says("rota");
  await vi.waitFor(() => expect(m.watched.has(toHostPath(".git"))).toBe(true));
  branch = "main"; put({ ...trees.main } as Files); await moved();
  await vi.waitFor(() => expect(root.querySelector(".ed-ext")?.textContent).toContain("only.ts is not on main"));
  branch = "rota"; put({ ...trees.rota } as Files); await moved();
  await vi.waitFor(() => expect(root.querySelector(".ed-ext")).toBeNull());
});

it("unsaved edits are asked about, saved and put aside, and offered when the branch is open again", async () => {
  await mount(); await open("a.ts"); await type("MINE ");
  await menu(); await press(row("main"));
  await vi.waitFor(() => expect(document.querySelector(".br-stop")?.textContent).toContain("One open file has edits that are not saved, and main has another version."));
  expect(ops("switchBranch")).toEqual([]); expect(disk["a.ts"]).toBe("one\n");
  await press(btn("Save, put aside, then switch"));
  await says("main"); await vi.waitFor(() => expect(text()).toBe("one\nmore\n"));
  expect(stashes[0]).toMatchObject({ branch: "rota", message: "Before switching to main", files: { "a.ts": "MINE one\n" } });
  await menu(); await press(row("rota")); await says("rota");
  await vi.waitFor(() => expect(root.querySelector(".ed-ext")?.textContent).toContain("You put changes aside on rota"));
  await press(btn("Bring them back"));
  await vi.waitFor(() => expect(text()).toBe("MINE one\n"));
  await vi.waitFor(() => expect(root.querySelector(".ed-ext")).toBeNull());
});

it("a refusal goes with Escape at once, also while the files are still being looked at again", async () => {
  await mount(); await open("a.ts"); await type("MINE "); await menu();
  await press(btn("Bring another branch into this one")); await vi.waitFor(() => expect(row("main")).toBeTruthy());
  let go = () => {}; m.held.set("status", new Promise((r) => { go = r; }));
  await press(row("main")); await vi.waitFor(() => expect(document.querySelector(".br-stop")).not.toBeNull());
  const goBack = async () => { await act(async () => { document.querySelector(".br > *")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); };
  await goBack(); expect(document.querySelector(".br-stop")).toBeNull(); expect(document.querySelector(".br h2")?.textContent).toBe("Bring which branch into rota?");
  await goBack(); expect(document.querySelector(".br h2")).toBeNull(); expect(btn("Start a new branch from here")).toBeTruthy();
  await act(async () => { go(); await new Promise((r) => setTimeout(r, 20)); });
  expect(document.querySelector(".br-stop")).toBeNull();
});

it("the workspace is left while a switch is under way: the new one hears nothing of it", async () => {
  let go = () => {}; m.held.set("switchBranch", new Promise((r) => { go = r; }));
  await mount(); await says("rota"); await menu(); await press(row("main"));
  m.context.workspace = "ws-two"; await say("context", { workspace: "ws-two" });
  await act(async () => { go(); await new Promise((r) => setTimeout(r, 20)); });
  expect(document.querySelector(".br")).toBeNull();
  expect(m.toast).not.toHaveBeenCalledWith(expect.stringContaining("You are on"));
});

it("switched off, or the folder taken back, with the menu open: it goes", async () => {
  await mount(); await says("rota"); await menu();
  await say("access", { lost: ["host.fs"], back: [] });
  expect(document.querySelector(".br")).toBeNull(); expect(item()).toBeNull();
  await say("access", { lost: [], back: ["host.fs"] }); await says("rota"); await menu();
  m.settings = {}; await say("settings", {});
  expect(document.querySelector(".br")).toBeNull(); expect(item()).toBeNull();
});

it("not allowed to use git: said on the item and in the menu", async () => {
  m.fail.set("status", Object.assign(new Error("no"), { code: "capability_not_granted" }));
  await mount(); await says("git, not allowed"); await press(item());
  await vi.waitFor(() => expect(document.querySelector(".br")?.textContent).toContain("The Editor is not allowed to use git in this folder."));
});

it("with Review and commit on, git is asked once, and the branch and the count are two buttons", async () => {
  m.settings = { labsBranches: true, labsCommit: true }; disk["b.ts"] = "TWO\n";
  await mount();
  await vi.waitFor(() => expect([...root.querySelectorAll(".ed-branch")].map((b) => b.textContent)).toEqual(["rota", "1 changed"]));
  expect(ops("status")).toHaveLength(1);
  await press(root.querySelectorAll(".ed-branch")[1]); await vi.waitFor(() => expect(root.querySelector(".ed-commit")).not.toBeNull());
});

it("F8 goes to a conflict before anything else that steps by it, and is left alone when there is none", async () => {
  const other = vi.fn(), late = (e: KeyboardEvent) => { if (e.key === "F8" && !e.defaultPrevented) other(); };
  try {
    merging(); await mount(); await open("a.ts"); await barSays("1 conflict left");
    window.addEventListener("keydown", late, true);
    await key({ key: "F8" }); expect(other).not.toHaveBeenCalled();
    await press(btn("Keep yours")); await press(btn("Save and mark as settled")); await barSays("Every file is settled.");
    await key({ key: "F8" }); expect(other).toHaveBeenCalledTimes(1);
  } finally { window.removeEventListener("keydown", late, true); }
});

it("settles a conflict from the first choice to the end, saving first", async () => {
  merging(["a.ts", "b.ts"]);
  await mount(); await barSays("2 files are left to settle."); await press(btn("Settle the first", ".ed-conflict-bar"));
  await barSays("1 conflict left in a.ts"); await vi.waitFor(() => expect(root.querySelector(".cm-cf-did")?.textContent).toBe("changed 1 line"));
  expect([...root.querySelectorAll(".cm-cf-who")].map((x) => x.textContent)).toEqual(["Yours, on rota", "Theirs, from main"]);
  await press(btn("Keep theirs")); await barSays("Nothing is left to choose in a.ts.");
  expect(disk["a.ts"]).toBe(BOTH); expect(ops("resolve")).toEqual([]);
  await press(btn("Save and mark as settled")); await barSays("1 conflict left in b.ts");
  expect(disk["a.ts"]).toBe("top\ntheirs\nend\n"); expect(ops("resolve")).toEqual([{ repo: "/w", path: "a.ts" }]);
  await press(btn("Keep both")); await press(btn("Save and mark as settled")); await barSays("Every file is settled.");
  // A settled file changed again goes in as it reads now.
  await press(btn("Finish the merge")); await vi.waitFor(() => expect(bar()).toBeNull());
  expect(ops("stage")).toEqual([{ repo: "/w", paths: ["a.ts", "b.ts"] }]);
  expect(m.toast).toHaveBeenCalledWith("main is in rota now.");
});

it("stop and go back is confirmed by name, and takes the choices back without a banner", async () => {
  merging(); await mount(); await open("a.ts"); await barSays("1 conflict left"); await press(btn("Keep yours"));
  await press(btn("Stop…")); expect(document.querySelector(".mini-dialog")?.textContent).toContain("Stop bringing main in?"); expect(ops("mergeAbort")).toEqual([]);
  await press(btn("Stop and go back")); await vi.waitFor(() => expect(bar()).toBeNull());
  await vi.waitFor(() => expect(text()).toBe("one\n")); expect(root.querySelector(".ed-ext")).toBeNull();
});

it("a file one side deleted, one gone on both, and a commit that comes to nothing", async () => {
  state = "cherryPick"; clash = ["gone.ts", "a.ts"]; versions = { "a.ts": { base: "x", ours: "one\n", theirs: null } };
  await mount(); await barSays("2 files are left to settle."); await press(btn("Settle the first", ".ed-conflict-bar"));
  await barSays("main deleted a.ts, and you changed it.");
  await press(btn("Keep the file")); await barSays("Every file is settled.");
  expect(ops("resolve").map((o) => o.path)).toEqual(["a.ts", "gone.ts"]); // the one gone on both sides had nothing to choose
  m.fail.set("mergeContinue", Object.assign(new Error("x"), { code: "conflict", detail: { reason: "nothing_to_commit" } }));
  await press(btn("Take it over")); await barSays("nothing is left of this commit"); await press(btn("Leave it out"));
  await vi.waitFor(() => expect(bar()).toBeNull()); expect(ops("mergeSkip")).toHaveLength(1);
});

it("a mark left on disk, a hook that says no, and marks in a file git knows nothing of", async () => {
  merging(); await mount(); await open("a.ts"); await barSays("1 conflict left"); await press(btn("Keep yours"));
  m.fail.set("resolve", Object.assign(new Error("x"), { code: "conflict", detail: { reason: "markers_left", lines: [4] } }));
  await press(btn("Save and mark as settled")); await barSays("Line 4 of a.ts on disk still looks like one of git's marks."); await press(btn("Hide"));
  m.fail.clear(); await press(btn("Mark as settled")); await barSays("Every file is settled.");
  m.fail.set("mergeContinue", Object.assign(new Error("git: x"), { code: "conflict", detail: { stderr: "lint: 1 problem", code: 1 } }));
  await press(btn("Finish the merge")); await barSays("A check that runs before each commit stopped this one"); expect(bar()?.textContent).toContain("lint: 1 problem");
  await press(btn("Hide")); m.fail.clear(); await press(btn("Finish the merge")); await vi.waitFor(() => expect(bar()).toBeNull());
  await act(async () => { view()?.dispatch({ changes: { from: 0, to: view()?.state.doc.length, insert: BOTH } }); });
  await barSays("1 conflict left in a.ts"); expect(btn("Stop…")).toBeUndefined();
  await press(btn("Show the marks")); await barSays("git's marks show in a.ts."); await vi.waitFor(() => expect(root.querySelector(".cm-content")?.textContent).toContain("======="));
  m.settings = { labsBranches: true }; await say("settings", m.settings); expect(bar()).toBeNull();
  await vi.waitFor(() => expect(root.querySelector(".cm-cf-who")?.textContent).toBe("On this side (rota)")); // by the marks alone, as for everybody
});

it("another workspace while one is being finished: nothing of it shows there", async () => {
  merging(); clash = []; let go = () => {}; m.held.set("mergeContinue", new Promise((r) => { go = r; }));
  await mount(); await barSays("Every file is settled."); await press(btn("Finish the merge")); await barSays("Finishing…");
  state = null; m.context.workspace = "ws-two"; await say("context", { workspace: "ws-two" });
  await act(async () => { go(); await new Promise((r) => setTimeout(r, 20)); });
  await vi.waitFor(() => expect(bar()).toBeNull()); expect(m.toast).not.toHaveBeenCalledWith("main is in rota now.");
});
