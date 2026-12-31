// @vitest-environment happy-dom
// What changed since your last commit (Labs, `labsGitMarks`) in a folder that is not in git and holds two projects that are: the changes
// of both together, each file against the last commit of its own project. Real git (gitDisk.ts).
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { WORKSPACE } from "../src/policy";
import worker from "../src/worker";
import { gitDisk, refusal } from "./gitDisk";
import { menuItem, openMore, press } from "./menus";

const m = vi.hoisted(() => ({
  disk: null as unknown as ReturnType<typeof import("./gitDisk").gitDisk>,
  repos: {} as Record<string, ReturnType<typeof import("./gitDisk").gitDisk>>, asked: [] as string[],
  ws: "ws-0", settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), watched: new Map<string, Set<(c: unknown[]) => void>>(),
  toast: vi.fn(), toastError: vi.fn(), send: vi.fn(), openView: vi.fn(), copied: [] as string[],
}));
/** The host's own rule: the folder that is named, else the workspace folder, and that one is not in git. */
const of = (o?: { repo?: string }) => {
  const r = m.repos[(o?.repo ?? "").replace(`${WORKSPACE}/`, "")];
  if (!r) throw refusal("not_found", "that folder is not inside a git repository", { reason: "not_a_repository" });
  return r;
};
vi.mock("../src/api", () => {
  // biome-ignore lint/suspicious/noExplicitAny: a worker's actions by name
  const call = (id: string, input: unknown) => (worker as any)[id](input, m.disk.ctx);
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      list: (path = "", includeHidden = false) => call("files.list.v1", { path, includeHidden }),
      search: (query: string, path = "") => call("files.search.v1", { query, path }),
      read: (path: string, options?: object) => call("files.read.v1", { path, ...options }),
      write: (path: string, content: string, expectedRevision: string) => call("files.write.v1", { path, content, expectedRevision }),
      trashItem: (path: string) => call("files.trash.v1", { path }),
      recent: async () => ({ items: [] }), bookmarks: async () => ({ bookmarks: [] }), checkpoints: async () => ({ checkpoints: [] }),
    },
  };
});
vi.mock("@mini/sdk", () => ({ mini: {
  context: { get workspace() { return m.ws; } }, view: { params: {}, slot: "full-page" }, handle: () => () => {},
  get settings() { return m.settings; },
  git: {
    status: async (o?: { repo?: string }) => { m.asked.push(o?.repo ?? ""); const { files, ...s } = await of(o).git.status(); return { ...s, files }; },
    diff: async (o?: { repo?: string }) => of(o).git.diff(o), log: async (o?: { repo?: string }) => of(o).git.log(o as object),
  },
  get fs() {
    return { ...m.disk.fs, list: async (p: string) => readdirSync(m.disk.dir + p.replace(WORKSPACE, ""), { withFileTypes: true }).map((e) => ({ name: e.name, kind: e.isDirectory() ? "dir" : "file" })), watch: async (path: string, fn: (c: unknown[]) => void) => { const all = m.watched.get(path) ?? new Set(); m.watched.set(path, all.add(fn)); return () => { all.delete(fn); }; } };
  },
  on: (name: string, fn: (v: unknown) => void) => { const all = m.heard.get(name) ?? new Set(); m.heard.set(name, all.add(fn)); return () => { all.delete(fn); }; },
  ui: { setTitle: () => {}, toast: m.toast, toastError: m.toastError, openView: m.openView },
  intents: { send: m.send }, kv: { get: async () => undefined, set: async () => {} },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

// Every answer is a real git command, on a machine that may be busy.
vi.setConfig({ testTimeout: 40_000 });
const soon = (fn: () => unknown) => vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); return fn(); }, { timeout: 10_000 });

const TEXT = Array.from({ length: 40 }, (_, i) => `line ${i + 1}\n`).join("");
const root = document.body.appendChild(document.createElement("div"));
beforeEach(() => {
  m.disk = gitDisk(); m.settings = { labsGitMarks: true }; m.heard.clear(); m.watched.clear(); m.copied.length = 0;
  for (const f of [m.toast, m.toastError, m.send, m.openView]) f.mockReset();
  m.send.mockResolvedValue({ ok: true });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { m.copied.push(t); } } });
  m.asked.length = 0; m.repos = {}; m.ws = `ws-${Math.random()}`; // another workspace each time: what git said of one is kept
  m.disk.put("notes.md", "# Notes\n");
  for (const name of ["api", "web"]) {
    m.disk.put(`${name}/src/cart.ts`, TEXT);
    const d = gitDisk(join(m.disk.dir, name)); m.repos[name] = d;
    d.run("init", "-q", "-b", "main"); d.put("same.txt", "x\n"); d.commit(`Start ${name}`);
  }
  m.disk.put("web/src/cart.ts", TEXT.replace("line 20\n", "line twenty\n"), 5); m.disk.put("api/new.txt", "hello\n", 1);
});
afterEach(async () => { await act(() => render(null, root)); m.disk.end(); });
const mount = async (settings?: Record<string, unknown>) => { if (settings) m.settings = settings; await act(() => render(<App />, root)); await soon(() => expect(names().length).toBeGreaterThan(0)); };
const list = () => root.querySelector<HTMLElement>('[aria-label="Files and folders"]');
const rowEls = () => [...(list()?.querySelectorAll<HTMLButtonElement>(".file-row") ?? [])];
const names = () => rowEls().map((r) => r.querySelector(".file-name")?.textContent);
const marks = () => Object.fromEntries(rowEls().flatMap((r) => { const w = r.querySelector(".git-mark")?.textContent; return w ? [[r.querySelector(".file-name")?.textContent, w]] : []; }));
const row = (name: string) => { const el = rowEls().find((r) => r.querySelector(".file-name")?.textContent === name); if (!el) throw new Error(`no row ${name} in ${names().join()}`); return el; };
const click = (el: Element | null | undefined) => { if (!el) throw new Error("nothing to press"); return act(async () => { (el as HTMLElement).click(); }); };
const chip = () => [...root.querySelectorAll<HTMLElement>('[aria-label="Quick filters"] button')].find((b) => b.textContent?.startsWith("Changed"));
const differ = () => [...document.querySelectorAll(".git-diff .cmp-row.differs")].map((r) => [...r.querySelectorAll(".cmp-t")].map((t) => t.textContent));
const back = () => act(async () => { window.dispatchEvent(new Event("focus")); });
const title = () => root.querySelector(".preview-title h2")?.textContent;

it("marks what changed in each project, and lists all of it together with the project each file is in", async () => {
  await mount();
  await soon(() => expect(marks()).toEqual({ api: "1 changed", web: "1 changed" }));
  await click(chip());
  await soon(() => expect(names()).toEqual(["new.txt", "cart.ts"]));
  expect(rowEls().map((r) => r.querySelector(".file-sub")?.textContent)).toEqual(["api", "web/src"]);
  expect(root.querySelector(".folder-summary")?.textContent).toBe("2 files changed in 2 projects, each since its last commit");
  m.disk.remove("api/new.txt"); await back();
  await soon(() => expect(root.querySelector(".folder-summary")?.textContent).toBe("1 file changed in web since its last commit"));
  // Against the last commit of its own project.
  await click(row("cart.ts"));
  await soon(() => expect(differ()).toEqual([["Changed. In your last commit: line 20", "In the file now: line twenty"]]));
  await openMore(root, "file");
  await press(menuItem("History of this file") ?? menuItem("More…"));
  if (menuItem("History of this file")) await press(menuItem("History of this file"));
  await soon(() => expect(document.querySelector(".git-commits")?.textContent ?? "").toContain("Start web"));
  expect([...m.watched].filter(([p, fns]) => p.endsWith(".git") && fns.size).map(([p]) => p).sort()).toEqual([`${WORKSPACE}/api/.git`, `${WORKSPACE}/web/.git`]);
});

it("hands the changes of both to the Agent, each file named from this folder", async () => {
  await mount();
  await soon(() => expect(chip()?.textContent).toBe("Changed2"));
  await click(chip());
  await openMore(root);
  await press(menuItem("Ask the Agent what changed here"));
  await soon(() => expect(m.send).toHaveBeenCalled());
  const said = JSON.stringify(m.send.mock.lastCall?.[0]);
  expect(said).toContain("+++ b/web/src/cart.ts"); expect(said).toContain("+++ b/api/new.txt");
});

it("in one project it reads as in a folder that is one, and a file outside of them has no history", async () => {
  await mount();
  await soon(() => expect(marks().web).toBe("1 changed"));
  await click(row("notes.md"));
  await soon(() => expect(title()).toBe("notes.md"));
  await openMore(root, "file");
  expect(menuItem("History of this file")).toBeNull();
  await click(row("web"));
  await soon(() => expect(marks()).toEqual({ src: "1 changed" }));
  await click(chip());
  await soon(() => expect(root.querySelector(".folder-summary")?.textContent).toBe("1 file changed since your last commit"));
});

it("asks git once about a folder that is in no repository, not at each folder opened, and hears of one that is made later", async () => {
  for (const name of ["api", "web"]) rmSync(join(m.disk.dir, name, ".git"), { recursive: true });
  m.repos = {};
  await mount();
  await soon(() => expect(m.asked).toEqual([""]));
  const now = Date.now(), clock = vi.spyOn(Date, "now");
  try {
    let at = now;
    clock.mockImplementation(() => (at += 5000)); // every look finds the last one old
    await click(row("api")); await soon(() => expect(names()).toContain("same.txt"));
    await back();
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    expect(m.asked).toEqual([""]);
    // `git init` somewhere else, then back to the window.
    m.repos[""] = m.disk; m.disk.run("init", "-q", "-b", "main"); m.disk.commit("Start"); m.disk.put("api/new.txt", "changed\n");
    await back();
    await soon(() => expect(marks()).toEqual({ "new.txt": "Changed" }));
  } finally { clock.mockRestore(); }
});
