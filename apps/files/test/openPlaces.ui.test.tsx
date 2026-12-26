// @vitest-environment happy-dom
// Rows for open places, as a person meets them: the view runs against the real worker on a fake disk and a fake sidebar.
import type { SidebarEntry } from "@mini/types";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { moreRow, press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
vi.mock("../src/api", () => {
  const ctx = () => disk.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      list: (path = "", includeHidden = false) => worker["files.list.v1"]({ path, includeHidden }, ctx()),
      read: (path: string, options?: { trackRecent?: boolean }) => worker["files.read.v1"]({ path, ...options }, ctx()),
      write: (path: string, content: string, expectedRevision: string) => worker["files.write.v1"]({ path, content, expectedRevision }, ctx()),
      create: (path: string, content: string) => worker["files.create.v1"]({ path, content }, ctx()),
      rename: (path: string, name: string) => worker["files.rename.v1"]({ path, name }, ctx()),
      trashItem: (path: string) => worker["files.trash.v1"]({ path }, ctx()),
      checkpoints: async () => ({ checkpoints: [] }),
      recent: async () => ({ items: [] }),
      bookmarks: async () => ({ bookmarks: [] }),
    },
  };
});
const sdk = vi.hoisted(() => ({
  workspace: "one", params: {} as Record<string, unknown>, toast: vi.fn(),
  kv: new Map<string, unknown>(), rows: new Map<string, SidebarEntry>(), upserts: [] as string[],
  asked: new Map<string, (args: { id: string }) => unknown>(), heard: new Map<string, Set<(e: unknown) => void>>(),
}));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return { workspace: sdk.workspace }; },
  view: { get params() { return sdk.params; }, slot: "full-page", instance: "v1" },
  on: (event: string, fn: (e: unknown) => void) => {
    const set = sdk.heard.get(event) ?? new Set();
    sdk.heard.set(event, set.add(fn));
    return () => { set.delete(fn); };
  },
  handle: () => () => {},
  ui: { setTitle: () => {}, toast: sdk.toast, toastError: () => {} },
  kv: {
    get: async (key: string, ws?: string) => sdk.kv.get(`${ws}:${key}`),
    set: async (key: string, value: unknown, ws?: string) => { sdk.kv.set(`${ws}:${key}`, value); },
    delete: async (key: string, ws?: string) => { sdk.kv.delete(`${ws}:${key}`); },
  },
  sidebar: {
    upsert: async (list: SidebarEntry[]) => { for (const e of list) { sdk.rows.set(e.id, e); sdk.upserts.push(e.id); } return list.length; },
    remove: async (ids: string[]) => { for (const id of ids) sdk.rows.delete(id); return ids.length; },
    list: async () => [...sdk.rows.values()],
    on: (command: string, fn: (args: { id: string }) => unknown) => { sdk.asked.set(command, fn); return () => { if (sdk.asked.get(command) === fn) sdk.asked.delete(command); }; },
  },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
const wait = (ms = 0) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });
const settle = async () => { for (let i = 0; i < 6; i++) await wait(); };
/** Past the pause a row waits before it is said. */
const said = async () => { await settle(); await wait(140); await settle(); };
afterEach(async () => {
  await act(() => render(null, root));
  sdk.workspace = "one"; sdk.params = {}; sdk.toast.mockClear();
  for (const m of [sdk.kv, sdk.rows, sdk.asked, sdk.heard]) m.clear();
  sdk.upserts.length = 0;
});

const DISK = { "README.md": "# Hello", "docs/a.md": "a", "docs/deep/b.md": "b" };
async function mount(params: Record<string, unknown> = {}, files?: Record<string, string>) {
  if (files) disk.fake = fakeCtx(files);
  sdk.params = params;
  await act(() => render(<App />, root));
  await said();
}
const tell = (event: string, value: unknown = {}) => act(async () => { for (const fn of [...(sdk.heard.get(event) ?? [])]) fn(value); });
const ask = async (command: string, id = "") => {
  let answer: unknown;
  await act(async () => { answer = await sdk.asked.get(command)?.({ id }); });
  await said();
  return answer;
};
const drafts = () => [...sdk.kv.keys()].filter((key) => key.includes("files:draft:"));
const ids = () => [...sdk.rows.keys()];
const title = () => root.querySelector(".preview-title h2")?.textContent;
const button = (text: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text) ?? null;
const pick = async (name: string) => {
  await press([...root.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((r) => r.querySelector(".file-name")?.textContent === name) ?? null);
  await said();
};
const editor = () => root.querySelector<HTMLTextAreaElement>("textarea");
const type = async (text: string) => {
  await press(button("Edit"));
  await act(() => { const box = editor(); if (box) { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); } });
  await said();
};

it("has no row at home, and one row that follows the person from place to place", async () => {
  await mount({}, DISK);
  expect(title()).toBe("README.md");
  expect(ids()).toEqual([]);
  await pick("README.md");
  expect(sdk.rows.get("open:README.md")).toMatchObject({ title: "README.md", subtitle: "Workspace", ownerInstance: "v1" });
  await pick("docs");
  expect(ids()).toEqual(["open:docs/"]);
  await pick("a.md");
  expect(sdk.rows.get("open:docs/a.md")).toMatchObject({ title: "a.md", subtitle: "docs" });
  await pick("deep");
  expect(ids()).toEqual(["open:docs/deep/"]);
  expect(sdk.upserts).toEqual(["open:README.md", "open:docs/", "open:docs/a.md", "open:docs/deep/"]);
  await press(button("Workspace"));
  await said();
  expect(ids()).toEqual([]);
});

it("opens on a folder or a file, and takes both later from the shell", async () => {
  await mount({ folder: "docs" }, DISK);
  expect(ids()).toEqual(["open:docs/"]);
  await tell("command", { name: "view.params", args: { path: "docs/deep/b.md" } });
  await said();
  // What was open stays in the list, to go back to; no view shows it now.
  expect(ids()).toEqual(["open:docs/", "open:docs/deep/b.md"]);
  expect(sdk.rows.get("open:docs/")).toMatchObject({ title: "docs", state: {}, ownerInstance: "" });
  expect(sdk.rows.get("open:docs/deep/b.md")).toMatchObject({ state: { active: true }, ownerInstance: "v1" });
  // The same file again changes nothing.
  await tell("command", { name: "view.params", args: { path: "docs/deep/b.md" } });
  await said();
  expect(sdk.rows.get("open:docs/deep/b.md")).toMatchObject({ state: { active: true }, ownerInstance: "v1" });
  await tell("command", { name: "view.params", args: { folder: "docs" } });
  await said();
  expect(ids()).toEqual(["open:docs/", "open:docs/deep/b.md"]);
  expect(sdk.rows.get("open:docs/")).toMatchObject({ state: { active: true }, ownerInstance: "v1" });
  await tell("command", { name: "view.params", args: { folder: "../out" } });
  await said();
  expect(root.textContent).toContain("leaves the active workspace");
  expect(ids()).toEqual(["open:docs/", "open:docs/deep/b.md"]);
});

it("takes a pressed row at home, sends another to a view of its own, and drops one that is gone", async () => {
  await mount({}, DISK);
  for (const [id, name] of [["open:gone.md", "gone.md"], ["open:docs/", "docs"]] as const) sdk.rows.set(id, { id, kind: "item", title: name });
  expect(await ask("activate", "open:gone.md")).toEqual({ opened: false });
  expect(sdk.toast).toHaveBeenCalledWith("gone.md is no longer in this workspace.");
  expect(title()).toBe("README.md");
  expect(ids()).toEqual(["open:docs/"]);
  expect(await ask("create")).toEqual({ ok: true });
  expect(await ask("activate", "open:docs/")).toEqual({ opened: true });
  expect(sdk.rows.get("open:docs/")?.ownerInstance).toBe("v1");
  expect(await ask("activate", "open:docs/a.md")).toEqual({ another: { path: "docs/a.md" } });
  expect(await ask("activate", "open:docs/deep/")).toEqual({ another: { folder: "docs/deep" } });
  expect(await ask("create")).toEqual({ another: {} });
});

it("closes a row by going home, and asks first when edits are not saved", async () => {
  await mount({ path: "docs/a.md" }, DISK);
  await type("changed");
  expect(await ask("close", "open:docs/a.md")).toEqual({ closed: false });
  expect(editor()?.value).toBe("changed");
  expect(ids()).toEqual(["open:docs/a.md"]);
  await press(button("Discard changes"));
  await said();
  expect(ids()).toEqual([]);
  expect(editor()).toBeNull();
  await pick("docs");
  expect(await ask("close", "open:docs/")).toEqual({ closed: true });
  expect(ids()).toEqual([]);
  expect(sdk.upserts.filter((id) => id === "open:docs/")).toHaveLength(1);
  expect(root.querySelector('[role="listbox"]')?.textContent).toContain("README.md");
});

it("counts editing the file Files opened by itself as choosing it", async () => {
  await mount({}, DISK);
  await type("draft");
  expect(ids()).toEqual(["open:README.md"]);
  expect(await ask("activate", "open:docs/")).toEqual({ another: { folder: "docs" } });
  expect(editor()?.value).toBe("draft");
});

it("follows a rename and lets a trashed file go", async () => {
  await mount({ path: "docs/a.md" }, DISK);
  await press(moreRow(root, "Rename file"));
  const name = document.body.querySelector<HTMLInputElement>('input[aria-label="Name"]');
  await act(() => { if (name) { name.value = "z.md"; name.dispatchEvent(new Event("input", { bubbles: true })); } });
  await press(button("Rename"));
  await said();
  expect(ids()).toEqual(["open:docs/z.md"]);
  await press(moreRow(root, "Move to Trash"));
  await said();
  expect(ids()).toEqual(["open:docs/"]);
});

it("leaves a row in its own workspace, and never takes over a draft left from there", async () => {
  await mount({ path: "docs/a.md" }, DISK);
  await type("private");
  const before = [...sdk.upserts];
  sdk.rows.clear(); // the other workspace's rows
  sdk.workspace = "two";
  await tell("context");
  await said();
  expect(sdk.upserts).toEqual(before);
  expect(await ask("activate", "open:docs/")).toEqual({ another: { folder: "docs" } });
  expect(await ask("create")).toEqual({ another: {} });
  expect(editor()?.value).toBe("private");
});

it("keeps unsaved edits when Mini lets the view go, and forgets them once saved", async () => {
  await mount({ path: "docs/a.md" }, DISK);
  await tell("lifecycle", { state: "discarding" });
  expect(drafts()).toEqual([]);
  await type("not saved yet");
  await tell("lifecycle", { state: "discarding" });
  expect(drafts()).toHaveLength(1);
  await act(() => render(null, root));
  expect(disk.fake.files.get("docs/a.md")?.content).toBe("a");

  await mount({ path: "docs/a.md" });
  expect(editor()?.value).toBe("not saved yet");
  expect(sdk.toast).toHaveBeenCalledWith("Your unsaved edits are back.");
  await press(button("Save file"));
  await said();
  expect(disk.fake.files.get("docs/a.md")?.content).toBe("not saved yet");
  expect(drafts()).toEqual([]);
});

it("brings back edits to a file that is gone, and keeps them in a copy that opens in its place", async () => {
  await mount({ path: "docs/a.md" }, DISK);
  await type("typed for an hour");
  await tell("lifecycle", { state: "discarding" });
  await act(() => render(null, root));
  disk.fake.files.delete("docs/a.md");
  await mount({ path: "docs/a.md" });
  expect(editor()?.value).toBe("typed for an hour");
  expect(root.textContent).toContain("a.md was moved, renamed or removed");
  await press(button("Save a copy"));
  const name = root.ownerDocument.querySelector<HTMLInputElement>('[role="dialog"] input')!;
  expect(name.value).toBe("a.md");
  await act(() => { name.value = "a again.md"; name.dispatchEvent(new Event("input", { bubbles: true })); });
  await press(button("Create copy"));
  await said();
  expect(disk.fake.files.get("docs/a again.md")?.content).toBe("typed for an hour");
  expect(editor()).toBeNull();
  expect(root.textContent).toContain("a again.md");
  expect(drafts()).toEqual([]);
});

it("offers a copy, not a comparison, when the file went away while it was edited", async () => {
  await mount({ path: "docs/a.md" }, DISK);
  await type("mine");
  disk.fake.files.delete("docs/a.md");
  await press(button("Save file"));
  await said();
  expect(editor()?.value).toBe("mine");
  expect(root.textContent).toContain("a.md was moved, renamed or removed");
  expect(button("Save a copy")).toBeTruthy();
  expect(root.textContent).not.toContain("Compare with disk");
  await press(button("Save a copy"));
  await press(button("Create copy"));
  await said();
  expect(disk.fake.files.get("docs/a.md")?.content).toBe("mine");
  expect(editor()).toBeNull();
});

it("does not let a returned edit overwrite a file that changed meanwhile", async () => {
  await mount({ path: "docs/a.md" }, DISK);
  await type("mine");
  await tell("lifecycle", { state: "discarding" });
  await act(() => render(null, root));
  disk.fake.files.set("docs/a.md", { content: "theirs", kind: "file", mtime: 9 });
  await mount({ path: "docs/a.md" });
  expect(editor()?.value).toBe("mine");
  expect(root.textContent).toContain("This file changed on disk since these edits.");
  await press(button("Save file"));
  await said();
  expect(disk.fake.files.get("docs/a.md")?.content).toBe("theirs");
  expect(editor()?.value).toBe("mine");
});
