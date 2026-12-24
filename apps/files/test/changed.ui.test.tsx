// @vitest-environment happy-dom
// What changed since your last commit (Labs, `labsGitMarks`), as a person meets it: Files over a real git folder (gitDisk.ts).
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
  settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), watched: new Map<string, Set<(c: unknown[]) => void>>(),
  toast: vi.fn(), toastError: vi.fn(), send: vi.fn(), openView: vi.fn(), copied: [] as string[],
}));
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
  context: { workspace: "ws-git" }, view: { params: {}, slot: "full-page" }, handle: () => () => {},
  get settings() { return m.settings; },
  get git() { return m.disk.git; },
  get fs() {
    return { ...m.disk.fs, watch: async (path: string, fn: (c: unknown[]) => void) => { const all = m.watched.get(path) ?? new Set(); m.watched.set(path, all.add(fn)); return () => { all.delete(fn); }; } };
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
  const d = m.disk;
  d.run("init", "-q", "-b", "main");
  d.put("src/cart.ts", TEXT); d.put("src/deep/price.ts", "one\ntwo\n"); d.put("gone.txt", "was here\nonce\n"); d.put("notes.md", "# Notes\n"); d.put(".env", "KEY=1\n"); d.put("same.txt", "x\n");
  d.commit("Start");
});
afterEach(async () => { await act(() => render(null, root)); m.disk.end(); });
const change = () => {
  const d = m.disk;
  d.put("src/cart.ts", TEXT.replace("line 20\n", "line twenty\n").replace("line 35\n", ""), 5); d.put("src/deep/price.ts", "one\ntwo\nthree\n", 9); d.put("notes.md", "# Notes\n\nMore\n", 60); d.put("new.txt", "hello\n", 1); d.put(".env", "KEY=2\n", 30); d.remove("gone.txt");
};
const mount = async (settings?: Record<string, unknown>) => { if (settings) m.settings = settings; await act(() => render(<App />, root)); await soon(() => expect(names().length).toBeGreaterThan(0)); };
const list = () => root.querySelector<HTMLElement>('[aria-label="Files and folders"]');
const rowEls = () => [...(list()?.querySelectorAll<HTMLButtonElement>(".file-row") ?? [])];
const names = () => rowEls().map((r) => r.querySelector(".file-name")?.textContent);
const marks = () => Object.fromEntries(rowEls().flatMap((r) => { const w = r.querySelector(".git-mark")?.textContent; return w ? [[r.querySelector(".file-name")?.textContent, w]] : []; }));
const row = (name: string) => { const el = rowEls().find((r) => r.querySelector(".file-name")?.textContent === name); if (!el) throw new Error(`no row ${name} in ${names().join()}`); return el; };
const click = (el: Element | null | undefined) => { if (!el) throw new Error("nothing to press"); return act(async () => { (el as HTMLElement).click(); }); };
const button = (text: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text);
const chip = () => [...root.querySelectorAll<HTMLElement>('[aria-label="Quick filters"] button')].find((b) => b.textContent?.startsWith("Changed"));
const chips = () => [...root.querySelectorAll('[aria-label="Quick filters"] button')].map((b) => b.textContent);
const tab = () => root.querySelector('.git-bar [role="tab"][aria-selected="true"]')?.textContent;
const differ = () => [...document.querySelectorAll(".git-diff .cmp-row.differs")].map((r) => [...r.querySelectorAll(".cmp-t")].map((t) => t.textContent));
const key = (name: string, on: Element | null, init: KeyboardEventInit = {}) => act(async () => { on?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init })); });
const back = () => act(async () => { window.dispatchEvent(new Event("focus")); });
const say = (name: string, v: unknown) => act(async () => { for (const fn of [...(m.heard.get(name) ?? [])]) fn(v); });
const title = () => root.querySelector(".preview-title h2")?.textContent;
const statuses = () => m.disk.asked.filter((a) => a === "status").length;

it("off: git is never asked, and nothing of it is on screen", async () => {
  change();
  await mount({});
  await back();
  expect(marks()).toEqual({});
  expect(chips()).toEqual(["All", "Files", "Folders", "Recent", "Blocked"]);
  await openMore(root);
  expect(menuItem("Changed since last commit")).toBeNull();
  await openMore(root, "file");
  expect(menuItem("History of this file")).toBeNull();
  expect(m.disk.asked).toEqual([]);
});

it("says in words which files changed and how many a folder holds, with one question to git, also in another folder", async () => {
  change();
  await mount();
  await soon(() => expect(marks()).toEqual({ src: "2 changed", ".env": "Changed", "new.txt": "New", "notes.md": "Changed" }));
  expect(names()).not.toContain("gone.txt");
  expect(statuses()).toBe(1);
  await click(row("src"));
  await soon(() => expect(marks()).toEqual({ deep: "1 changed", "cart.ts": "Changed" }));
  expect(chip()?.textContent).toBe("Changed2");
});

it("lists what changed, the last to change first, with deleted files, and opens each at what changed", async () => {
  change();
  await mount();
  await soon(() => expect(chip()?.textContent).toBe("Changed6"));
  await click(chip());
  await soon(() => expect(names()).toEqual(["new.txt", "cart.ts", "price.ts", ".env", "notes.md", "gone.txt"]));
  expect(row("price.ts").querySelector(".file-sub")?.textContent).toBe("src/deep");
  expect(marks()["gone.txt"]).toBe("Deleted");
  expect(root.querySelector(".folder-summary")?.textContent).toBe("6 files changed since your last commit");
  // By keys, as in the other lists.
  await click(row("new.txt"));
  await soon(() => expect(title()).toBe("new.txt"));
  await key("ArrowDown", list());
  await soon(() => expect(differ()).toEqual([["Changed. In your last commit: line 20", "In the file now: line twenty"], ["Only in your last commit: line 35"]]));
  expect(title()).toBe("cart.ts");
  expect(tab()).toBe("What changed");
  expect(root.querySelector(".git-counts .sr-only")?.textContent).toBe("1 line added, 2 removed");
  expect(root.querySelector(".cmp-count")?.textContent).toBe("1 of 2");
  await key("n", root.querySelector(".git-diff .cmp-body"));
  expect(root.querySelector(".cmp-count")?.textContent).toBe("2 of 2");
  // The Editor opens at the change on screen.
  await openMore(root, "file");
  // Find looks through the file, which is not what is on screen.
  expect(menuItem("Find in this file")).toBeNull();
  await press(menuItem("Open in Editor"));
  expect(m.send).toHaveBeenCalledWith(expect.objectContaining({ intent: "open.file", data: expect.objectContaining({ page: { line: 35 } }) }));
});

it("shows what was in a deleted file, and offers only what can be done with it", async () => {
  change();
  await mount();
  await soon(() => expect(chip()).toBeDefined());
  await click(chip());
  await soon(() => expect(names()).toContain("gone.txt"));
  await click(row("gone.txt"));
  await soon(() => expect(differ()).toEqual([["Only in your last commit: was here"], ["Only in your last commit: once"]]));
  expect(root.querySelector(".git-line")?.textContent).toBe("Deleted since your last commit");
  expect(button("Edit", root)).toBeUndefined();
  await openMore(root, "file");
  expect([...document.querySelectorAll('[role="menuitem"]')].map((r) => r.textContent)).toEqual(["History of this file"]);
});

it("switches the open file between the file and what changed, and names edits that are not saved", async () => {
  change();
  await mount();
  await soon(() => expect(marks()["notes.md"]).toBe("Changed"));
  await click(row("notes.md"));
  await soon(() => expect(tab()).toBe("File"));
  expect(root.querySelector(".git-line")?.textContent).toContain("14 B");
  await click(button("What changed", root));
  await soon(() => expect(differ()).toEqual([["Only in the file now: "], ["Only in the file now: More"]]));
  await click(button("Edit", root));
  expect(tab()).toBe("File");
  const field = root.querySelector("textarea");
  expect(document.activeElement).toBe(field);
  await act(async () => { if (field) { field.value = "# Notes\n\nMore\nMine\n"; field.dispatchEvent(new Event("input", { bubbles: true })); } });
  await click(button("What changed", root));
  await soon(() => expect(differ()).toHaveLength(3));
  expect(root.querySelector(".git-note")?.textContent).toBe("This includes your edits here that are not saved yet.");
  await click(button("File", root));
  expect(root.querySelector("textarea")?.value).toBe("# Notes\n\nMore\nMine\n");
  // Saved, it is asked again, and the note goes.
  await click(button("What changed", root));
  await click(button("Save file", root));
  await soon(() => expect(root.querySelector(".git-note")).toBeNull());
  expect(differ()).toHaveLength(3);
});

it("follows a commit made elsewhere, a change in the folder, and Files' own Trash, and asks nothing between", async () => {
  change();
  await mount();
  await soon(() => expect(marks()["notes.md"]).toBe("Changed"));
  await soon(() => expect(m.watched.get(`${WORKSPACE}/.git`)?.size).toBe(1));
  m.disk.commit("All of it");
  await act(async () => { for (const fn of m.watched.get(`${WORKSPACE}/.git`) ?? []) fn([{ kind: "modified", name: "index" }]); });
  await soon(() => expect(marks()).toEqual({}));
  expect(chip()).toBeUndefined();
  m.disk.put("same.txt", "y\n");
  await act(async () => { for (const fn of m.watched.get(WORKSPACE) ?? []) fn([{ kind: "modified", name: "same.txt" }]); });
  await soon(() => expect(marks()).toEqual({ "same.txt": "Changed" }));
  await click(row("new.txt"));
  await soon(() => expect(title()).toBe("new.txt"));
  await openMore(root, "file");
  await press(menuItem("Move to Trash"));
  await soon(() => expect(chip()?.textContent).toBe("Changed2"));
  await click(chip());
  // What waits in Files' own Trash is not one of the person's changes.
  await soon(() => expect(names()).toEqual(["same.txt", "new.txt"]));
  const before = statuses();
  await act(async () => { await new Promise((r) => setTimeout(r, 1200)); });
  expect(statuses()).toBe(before);
});

it("shows the commits that touched a file, and what one of them did to it", async () => {
  const d = m.disk;
  d.put("notes.md", "# Notes\nfirst\n"); d.commit("Say the first thing", "Grace");
  d.put("same.txt", "z\n"); d.commit("Not about notes");
  d.put("notes.md", "# Notes\nsecond\nthird\n");
  await mount();
  await soon(() => expect(marks()["notes.md"]).toBe("Changed"));
  await click(row("notes.md"));
  await soon(() => expect(tab()).toBe("File"));
  await openMore(root, "file");
  await press(menuItem("History of this file") ?? menuItem("More…"));
  if (menuItem("History of this file")) await press(menuItem("History of this file"));
  const commits = () => [...document.querySelectorAll<HTMLElement>(".git-commits button")];
  await soon(() => expect(commits().map((c) => c.querySelector("strong")?.textContent)).toEqual(["Say the first thing", "Start"]));
  expect(commits()[0]?.textContent).toContain("Grace");
  await click(commits()[0]);
  const sheet = () => document.querySelector(".git-commit");
  // The file on disk has other lines by now: only the commit's own are shown.
  await soon(() => expect([...(sheet()?.querySelectorAll(".differs .cmp-t") ?? [])].map((t) => t.textContent)).toEqual(["Only in this commit: first"]));
  await click(button("All commits"));
  expect(document.activeElement).toBe(commits()[0]);
  await click(commits()[1]);
  await soon(() => expect(sheet()?.querySelector(".git-line")?.textContent).toBe("This commit added the file"));
});

it("copies the list and hands the changes to the Agent on a press, with a file that may hold keys only named", async () => {
  change();
  await mount();
  await soon(() => expect(chip()).toBeDefined());
  await openMore(root);
  expect(menuItem("Ask the Agent what changed here")).toBeNull();
  await openMore(root);
  await press(menuItem("More…"));
  await press(menuItem("Changed since last commit"));
  await soon(() => expect(names()).toHaveLength(6));
  await openMore(root);
  expect(document.querySelectorAll('[role="menuitem"]').length).toBeLessThanOrEqual(11);
  await press(menuItem("Copy the list of changed files"));
  expect(m.copied[0]?.split("\n").sort()).toEqual([".env (changed)", "gone.txt (deleted)", "new.txt (new)", "notes.md (changed)", "src/cart.ts (changed)", "src/deep/price.ts (changed)"]);
  await openMore(root);
  await press(menuItem("Ask the Agent what changed here"));
  await soon(() => expect(m.send).toHaveBeenCalledTimes(1));
  const { intent, data } = m.send.mock.calls[0]?.[0] ?? {};
  expect(intent).toBe("ask.agent");
  expect(data.prompt).toBe("Tell me what changed in this folder since my last commit, and what stands out. Not attached, because it may hold passwords or keys: `.env`.");
  expect(data.attachments[0].text).toContain("+line twenty");
  expect(data.attachments[0].text).not.toContain("KEY=");
  expect(m.disk.asked.some((a) => a.startsWith("diff") && a.includes(".env"))).toBe(false);
});

for (const [name, error, words] of [
  ["no repository", refusal("not_found", "that folder is not inside a git repository", { reason: "not_a_repository" }), /not kept in git/],
  ["a repository that begins above the folder", refusal("forbidden", "that repository reaches outside the folders this app may use"), /begins above it/],
  ["no git", refusal("upstream_error", "git is not installed or not on the PATH"), /Git is not installed/],
  ["access not given", refusal("capability_not_granted", "host.git was not granted"), /not allowed to see/],
] as const) it(`${name}: Files works as before, and one sentence says why where the person asks`, async () => {
  change();
  m.disk.refused.error = error;
  await mount();
  await soon(() => expect(statuses()).toBeGreaterThan(0));
  expect(marks()).toEqual({});
  expect(chips()).toEqual(["All", "Files", "Folders", "Recent", "Blocked"]);
  await click(row("notes.md"));
  await soon(() => expect(title()).toBe("notes.md"));
  expect(root.querySelector(".git-bar")).toBeNull();
  await openMore(root);
  await press(menuItem("More…"));
  await press(menuItem("Changed since last commit"));
  await soon(() => expect(list()?.textContent).toMatch(words));
  expect(!!button("Open in Library", root)).toBe(name === "access not given");
  await click(button("All", root));
  expect(names()).toContain("notes.md");
});

it("flipped off while open: the words go, and the file stays", async () => {
  change();
  await mount();
  await soon(() => expect(chip()).toBeDefined());
  await click(chip());
  await soon(() => expect(names()).toHaveLength(6));
  await click(row("cart.ts"));
  await soon(() => expect(tab()).toBe("What changed"));
  m.settings = {};
  await say("settings", {});
  expect(chips()).toEqual(["All", "Files", "Folders", "Recent", "Blocked"]);
  expect(marks()).toEqual({});
  expect(title()).toBe("cart.ts");
  expect(root.querySelector(".git-bar")).toBeNull();
  expect(root.querySelector(".numbered-code")?.textContent).toContain("line twenty");
});
