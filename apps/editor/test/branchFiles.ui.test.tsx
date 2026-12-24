// @vitest-environment happy-dom
// Files for each branch (Labs, `labsBranchWork`) through the app, over a real git folder (gitHost.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { readWork, workKey } from "../src/lastWork";
import { WORKSPACE } from "../src/paths";
import { gitHost } from "./gitHost";

const mocks = vi.hoisted(() => ({
  host: null as unknown as ReturnType<typeof import("./gitHost").gitHost>, kv: new Map<string, unknown>(), asked: 0,
  toast: vi.fn(), toastError: vi.fn(), send: vi.fn(), settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), link: null as null | ((v: unknown) => void),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  get fs() { return mocks.host.fs; }, get settings() { return mocks.settings; },
  get git() {
    const { host } = mocks;
    return { ...host.git, branches: async () => {
      mocks.asked++;
      if (host.refused.error) throw host.refused.error;
      let current: string | null = null;
      try { current = host.run("symbolic-ref", "--quiet", "--short", "HEAD").trim(); } catch { /* on no branch */ }
      const branches = host.run("for-each-ref", "--format=%(refname:short)%09%(committerdate:unix)", "--sort=-committerdate", "refs/heads").split("\n").filter(Boolean).map((l) => l.split("\t")).map(([name = "", at]) => ({ name, head: "", upstream: null, current: name === current, remote: false, at: Number(at) * 1000, subject: "" }));
      return { branches, current };
    } };
  },
  kv: {
    get: async (k: string) => structuredClone(mocks.kv.get(k)), set: async (k: string, v: unknown) => { mocks.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { mocks.kv.delete(k); },
    list: async (head: string) => [...mocks.kv.keys()].filter((k) => k.startsWith(head)),
  },
  link: { provide: () => ({ publish: () => {}, close: () => {} }), consume: (id: string) => id === "coding.site" ? { on: () => () => {}, call: async () => ({}), close: () => {} } : ({ on: (what: string, fn: (v: unknown) => void) => { if (what === "state") mocks.link = fn; return () => {}; }, call: async () => ({}), close: () => { mocks.link = null; } }) },
  context: { workspace: "w" }, handle: () => () => {}, view: { params: undefined }, intents: { send: mocks.send },
  ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toastError },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
} }));
// happy-dom reports a selection change in the middle of a CodeMirror update; browsers do it afterwards (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));
vi.setConfig({ testTimeout: 40_000 });
const soon = (fn: () => unknown) => vi.waitFor(fn, { timeout: 8_000 });

const TEXT = Array.from({ length: 30 }, (_, i) => `line ${i + 1} of it\n`).join("");
let root: HTMLDivElement;
const mount = async (settings: Record<string, unknown> = { labsBranchWork: true }) => { mocks.settings = settings; root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const unmount = () => { act(() => render(null, root)); root.remove(); };
const wait = async (ms: number) => { for (let t = 0; t < ms; t += 25) await act(async () => { await new Promise((r) => setTimeout(r, 25)); }); };
const tabs = () => [...root.querySelectorAll('.tab')].map((t) => t.getAttribute("title"));
const front = () => root.querySelector('.tab[data-on="true"]')?.getAttribute("title");
const open = async (path: string) => { await act(async () => { root.querySelector<HTMLElement>(`.trow[title="${path}"]`)?.click(); }); await soon(() => expect(front()).toBe(path)); };
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const caret = () => { const s = editor().state; return s.doc.lineAt(s.selection.main.head).number; };
const toLine = async (n: number) => { await act(async () => { const v = editor(); v.dispatch({ selection: { anchor: v.state.doc.line(n).from } }); }); await wait(600); };
const back = async () => { await act(async () => { window.dispatchEvent(new Event("focus")); }); };
const line = () => root.querySelector(".ed-ext")?.textContent ?? "";
const press = async (name: string, among = "button") => { const b = [...document.querySelectorAll<HTMLElement>(among)].find((x) => x.textContent === name || x.getAttribute("aria-label") === name); if (!b) throw new Error(`no ${name}`); await act(async () => { b.click(); }); };
const kept = () => readWork(mocks.kv.get(workKey("w"))).branches ?? [];

/** a, b, c on both branches; f1 and f2 only on feature-x. */
beforeEach(() => {
  localStorage.clear(); mocks.heard.clear(); mocks.kv.clear(); mocks.asked = 0;
  for (const f of [mocks.toast, mocks.toastError, mocks.send]) f.mockReset();
  mocks.send.mockResolvedValue({ ok: true });
  const h = gitHost(); mocks.host = h;
  h.run("init", "-q", "-b", "main");
  for (const f of ["a.txt", "b.txt", "c.txt"]) h.put(f, TEXT);
  h.commit(); h.run("switch", "-qc", "feature-x"); h.put("f1.txt", TEXT); h.put("f2.txt", TEXT); h.commit("feature"); h.run("switch", "-q", "main");
});
afterEach(() => { unmount(); mocks.host.end(); });

/** main with a (line 7) and b open; then feature-x with f1 (line 12), f2 and b, left on main again. */
async function bothBranches() {
  await mount(); await soon(() => expect(root.querySelector('.trow[title="a.txt"]')).not.toBeNull());
  await open("b.txt"); await open("a.txt"); await toLine(7);
  mocks.host.run("switch", "-q", "feature-x"); await back(); await soon(() => expect(root.querySelector(".ed-branch")?.textContent).toContain("feature-x"));
  await wait(200);
  expect(line()).toBe(""); // nothing was open here before, so nothing is asked
  unmount(); mocks.kv.delete("mini.editor.open.v1:w"); await mount(); await soon(() => expect(root.querySelector('.trow[title="f1.txt"]')).not.toBeNull());
  await wait(200);
  await open("b.txt"); await open("f2.txt"); await open("f1.txt"); await toLine(12);
  mocks.host.run("switch", "-q", "main"); await back(); await soon(() => expect(line()).toContain("You're on main now."));
}

it("offers each branch's own files with their lines, and puts the other branch's away until it is back", async () => {
  await bothBranches();
  expect(line()).toContain("You're on main now. Reopen the file you had here? 2 open files are not on this branch, so they were closed.");
  expect(tabs()).toEqual(["b.txt"]);
  await press("Reopen");
  await soon(() => expect(tabs()).toEqual(["b.txt", "a.txt"]));
  expect(front()).toBe("a.txt");
  await soon(() => expect(caret()).toBe(7));
  expect(line()).toBe("");
  mocks.host.run("switch", "-q", "feature-x"); await back();
  await soon(() => expect(line()).toContain("You're on feature-x now. Reopen the 2 files you had here? The other open file closes until you are back on main."));
  await press("Reopen");
  await soon(() => expect(tabs()).toEqual(["b.txt", "f2.txt", "f1.txt"]));
  expect(front()).toBe("f1.txt");
  await soon(() => expect(caret()).toBe(12));
});

it("never closes or changes a file with unsaved changes, and says so; a file that is gone from the branch is counted", async () => {
  await bothBranches();
  await press("Not now");
  expect(line()).toBe("");
  await open("c.txt"); await act(async () => { editor().dispatch({ changes: { from: 0, insert: "mine " } }); });
  await wait(100);
  mocks.host.run("switch", "-q", "feature-x"); mocks.host.run("rm", "-q", "f2.txt"); mocks.host.run("commit", "-qm", "no f2"); await back();
  await soon(() => expect(line()).toContain("You're on feature-x now. Reopen the file you had here? 1 more is not on this branch now. 1 file with unsaved changes stays open."));
  await press("Reopen");
  await soon(() => expect(tabs()).toEqual(["c.txt", "b.txt", "f1.txt"]));
  expect(root.querySelector('.tab[title="c.txt"] .x')?.getAttribute("title")).toContain("unsaved");
  await open("c.txt");
  expect(editor().state.doc.toString()).toBe(`mine ${TEXT}`);
});

it("Not now keeps what is open, and that is what this branch is known by from then on", async () => {
  await bothBranches();
  await press("Not now"); await wait(1100);
  expect(kept().map((s) => [s.name, s.files.map((f) => f.path)])).toEqual([["main", ["b.txt"]], ["feature-x", ["b.txt", "f2.txt", "f1.txt"]]]);
});

it("a branch changed while the Editor was closed is offered when it opens", async () => {
  await bothBranches(); await press("Reopen"); await soon(() => expect(tabs()).toEqual(["b.txt", "a.txt"])); await wait(1100);
  unmount(); mocks.host.run("switch", "-q", "feature-x"); await mount();
  await soon(() => expect(line()).toContain("You're on feature-x now. Reopen the 2 files"));
});

it("forgets a branch that is gone", async () => {
  await bothBranches(); await press("Not now");
  mocks.host.run("branch", "-qD", "feature-x"); await back(); await wait(1200);
  expect(kept().map((s) => s.name)).toEqual(["main"]);
});

it("the last run that failed on a branch is offered with it, and only put at the prompt", async () => {
  await bothBranches(); await press("Reopen"); await soon(() => expect(tabs()).toEqual(["b.txt", "a.txt"]));
  const run = { id: "r1", command: "npm test", folder: mocks.host.dir, endedAt: Date.now() + 10, took: 1, exit: 1, errors: 1, warnings: 0, files: [{ path: `${mocks.host.dir}/a.txt`, problems: [{ line: 2, words: "no" }] }], left: null, tries: 1, running: false };
  mocks.host.fs.stat = ((stat) => async (p: string) => ({ ...(await stat(p.replace(mocks.host.dir, WORKSPACE))), name: p.replace(WORKSPACE, mocks.host.dir).replace(/\/$/, "").split("/").pop() }))(mocks.host.fs.stat);
  await act(async () => { mocks.link?.({ v: 1, run }); }); await wait(200);
  mocks.host.run("switch", "-q", "feature-x"); await back(); await soon(() => expect(line()).toContain("feature-x now"));
  expect(line()).not.toContain("npm test");
  await press("Reopen"); await soon(() => expect(line()).toBe(""));
  mocks.host.run("switch", "-q", "main"); await back(); await soon(() => expect(line()).toContain("The last run that failed here: npm test"));
  await press("npm test");
  expect(mocks.send).toHaveBeenLastCalledWith({ intent: "open.terminal", data: { cwd: mocks.host.dir, command: "npm test" } });
});

it("the branch in the status bar lists the others and puts the command in Terminal", async () => {
  mocks.host.run("branch", "odd;name"); mocks.host.run("branch", "it's");
  await mount(); await soon(() => expect(root.querySelector(".ed-branch")?.textContent).toBe("main"));
  await press("Branch main. See the other branches");
  const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
  await soon(() => expect(rows().length).toBe(3));
  expect(rows().map((r) => r.textContent).join("\n")).toContain("feature-x, Last commit today");
  expect(rows().find((r) => r.textContent?.startsWith("it's"))?.disabled).toBe(true);
  await act(async () => { rows().find((r) => r.textContent?.startsWith("odd;name"))?.click(); });
  expect(mocks.send).toHaveBeenLastCalledWith({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/`, command: "git switch 'odd;name'" } });
});

it("on no branch, without git and with the switch off there is nothing", async () => {
  mocks.host.run("switch", "-q", "--detach"); await mount(); await wait(400);
  expect(root.querySelector(".ed-branch")).toBeNull(); expect(line()).toBe(""); unmount();
  mocks.host.refused.error = Object.assign(new Error("no"), { code: "not_found" }); await mount(); await wait(400);
  expect(root.querySelector(".ed-branch")).toBeNull(); unmount();
  mocks.host.refused.error = undefined; mocks.host.run("switch", "-q", "main"); mocks.asked = 0; await mount({}); await wait(400);
  expect(root.querySelector(".ed-branch")).toBeNull(); expect(mocks.asked).toBe(0);
});
