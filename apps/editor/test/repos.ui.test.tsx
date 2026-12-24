// @vitest-environment happy-dom
// A workspace folder that is not in git and holds two projects that are: the status bar, the Changes view and a commit are of the
// project of the file in front, and the other one is a press away. git is played.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import { WORKSPACE } from "../src/paths";

const mocks = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, params: undefined as unknown, kept: new Map<string, unknown>(), calls: [] as { op: string; o: Record<string, unknown> }[], heard: new Map<string, Set<(v: unknown) => void>>(),
  changed: {} as Record<string, string[]>, send: vi.fn(async (_: unknown) => ({ ok: true })),
}));
const FILES = ["api/.git/config", "api/a.ts", "web/.git/config", "web/w.ts", "notes.md"];
const rel = (p: string) => (p === WORKSPACE ? "" : p.slice(WORKSPACE.length + 1));
const dirOf = (repo: unknown): string => {
  const dir = typeof repo === "string" ? repo.replace(`${WORKSPACE}/`, "").replace("/home/pat/work/", "") : "";
  if (!(dir in mocks.changed)) throw Object.assign(new Error("that folder is not inside a git repository"), { code: "not_found", detail: { reason: "not_a_repository" } });
  return dir;
};
function git(op: string, answer: (dir: string) => unknown) {
  return async (o: Record<string, unknown> = {}) => { mocks.calls.push({ op, o }); return answer(dirOf(o.repo)); };
}
const files = (dir: string) => (mocks.changed[dir] ?? []).map((path) => ({ path, index: ".", worktree: "M", untracked: false, conflicted: false, staged: false, unstaged: true }));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  git: {
    status: git("status", (dir) => ({ repo: `/home/pat/work/${dir}`, branch: dir === "api" ? "main" : "next", head: `${dir}1234567`, upstream: null, ahead: 0, behind: 0, files: files(dir), clean: false })),
    diff: git("diff", (dir) => ({ files: files(dir).map((f) => ({ path: f.path, additions: 1, deletions: 1, binary: false })), patch: "", truncated: false })),
    stage: git("stage", () => ({})), log: async () => [], stashList: git("stashList", () => []),
    commit: git("commit", (dir) => { mocks.changed[dir] = []; return { short: "f00ba12" }; }),
  },
  fs: {
    stat: async (p: string) => { const r = rel(p), dir = !r || FILES.some((f) => f.startsWith(`${r}/`)); return { exists: dir || FILES.includes(r), kind: dir ? "dir" : "file", size: 1, mtime: 1 }; },
    read: async (p: string) => `${rel(p)}\n`,
    list: async (p: string) => { const start = rel(p) ? `${rel(p)}/` : ""; return [...new Map(FILES.filter((f) => f.startsWith(start)).map((f) => f.slice(start.length)).map((f) => [f.split("/")[0], f.includes("/") ? "dir" : "file"]))].map(([name, kind]) => ({ name, kind, size: 1, mtime: 1 })); },
    write: async () => {}, watch: async () => () => {},
  },
  cap: async () => ({}), context: { workspace: "ws" }, handle: () => () => {}, get view() { return { params: mocks.params }; }, ui: { setTitle: () => {}, toast: () => {}, openView: () => {} }, intents: { send: mocks.send },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async (k: string) => mocks.kept.get(k), set: async (k: string, v: unknown) => { mocks.kept.set(k, v); }, delete: async (k: string) => { mocks.kept.delete(k); }, list: async () => [] },
} }));

let root: HTMLDivElement;
const chip = () => root.querySelector<HTMLButtonElement>(".ed-branch");
const press = async (el: HTMLElement | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { el?.click(); }); };
const row = (words: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => e.textContent?.startsWith(words));

beforeEach(() => {
  mocks.changed = { api: ["a.ts"], web: ["w.ts"] }; mocks.calls.length = 0; mocks.kept.clear(); mocks.heard.clear();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); vi.unstubAllGlobals(); });

it("says which project, commits there, and changes to the other from the head of Changes", async () => {
  mocks.settings = { labsCommit: true }; mocks.params = { path: "web/w.ts" };
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(chip()?.textContent).toBe("web, next, 1 changed"), { timeout: 5000 });
  expect(chip()?.getAttribute("aria-label")).toBe("Project web, branch next, 1 changed. Review and commit");
  await press(chip());
  await vi.waitFor(() => expect(root.querySelector(".gc-row")?.getAttribute("title")).toBe("web/w.ts"), { timeout: 5000 });
  const choice = root.querySelector<HTMLButtonElement>(".gc-head .ed-repo");
  expect(choice?.textContent).toBe("web, next");
  await press(choice);
  await vi.waitFor(() => expect([row("web")?.textContent, row("api")?.textContent]).toEqual(["web, next, 1 changed", "api, main, 1 changed"]));
  await press(row("api"));
  await vi.waitFor(() => expect(root.querySelector(".gc-row")?.getAttribute("title")).toBe("api/a.ts"));
  expect(chip()?.textContent).toBe("api, main, 1 changed");
  const box = root.querySelector<HTMLTextAreaElement>(".gc-msg");
  await act(async () => { if (box) { box.value = "Of the api"; box.dispatchEvent(new Event("input", { bubbles: true })); } });
  await vi.waitFor(() => expect(root.querySelector(".gc-go .btn")?.textContent).toContain("Commit 1 file"));
  await press(root.querySelector<HTMLButtonElement>(".gc-go .btn"));
  await vi.waitFor(() => expect(root.querySelector(".gc-said")?.textContent).toContain("Committed 1 file to main."));
  expect(mocks.calls.filter((c) => c.op === "commit").map((c) => c.o)).toEqual([{ repo: "/home/pat/work/api", message: "Of the api", paths: ["a.ts"] }]);
  expect(mocks.changed.web).toEqual(["w.ts"]);
});

it("sets some files aside in the project they are in, by the names they have there", async () => {
  mocks.changed = { api: ["a.ts", "b.ts"], web: [] }; mocks.send.mockClear();
  mocks.settings = { labsCommit: true }; mocks.params = { path: "api/a.ts" };
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(chip()?.textContent).toBe("api, main, 2 changed"), { timeout: 5000 });
  await press(chip());
  await vi.waitFor(() => expect(root.querySelectorAll(".gc-tick").length).toBe(2), { timeout: 5000 });
  await press(root.querySelector<HTMLElement>(".gc-tick"));
  const button = (words: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === words);
  await vi.waitFor(() => expect(button("Set these aside…")).toBeTruthy());
  await press(button("Set these aside…"));
  await vi.waitFor(() => expect(button("Put the command in Terminal")).toBeTruthy());
  await press(button("Put the command in Terminal"));
  expect(mocks.send).toHaveBeenCalledWith({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/api`, command: "git stash push --include-untracked -- b.ts" } });
});
