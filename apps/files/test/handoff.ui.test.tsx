// @vitest-environment happy-dom
// From Files to the Editor, a terminal and the Agent, as a person meets it: the file's More, the folder's More and a row's own menu.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { closeMore, menuItem, openMore, press } from "./menus";
import { WORKSPACE } from "../src/policy";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
vi.mock("../src/api", () => {
  const ctx = () => disk.fake.ctx;
  return { explain: (e: unknown) => String((e as Error).message), api: {
    list: async (path = "", includeHidden = false) => worker["files.list.v1"]({ path, includeHidden }, ctx()),
    search: (query: string, path = "") => worker["files.search.v1"]({ query, path }, ctx()),
    read: (path: string, options?: { trackRecent?: boolean }) => worker["files.read.v1"]({ path, ...options }, ctx()),
    rename: (path: string, name: string) => worker["files.rename.v1"]({ path, name }, ctx()),
    checkpoints: async () => ({ checkpoints: [] }), recent: async () => ({ items: [] }), bookmarks: async () => ({ bookmarks: [] }),
    trashItem: (path: string) => worker["files.trash.v1"]({ path }, ctx()),
  } };
});
const sdk = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, toast: vi.fn(), toastError: vi.fn(), send: vi.fn(), read: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "fixture" }, view: { params: {}, slot: "full-page" }, on: () => () => {}, handle: () => () => {},
  get settings() { return sdk.settings; },
  ui: { setTitle: () => {}, toast: sdk.toast, toastError: sdk.toastError }, intents: { send: sdk.send }, fs: { read: sdk.read },
  kv: { get: async () => undefined, set: async () => {} },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
const writeText = vi.fn(async () => {});
beforeEach(() => { sdk.settings = {}; sdk.send.mockResolvedValue({ ok: true, handler: "x" }); Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true }); });
afterEach(async () => { await act(() => render(null, root)); for (const mock of [sdk.toast, sdk.toastError, sdk.send, sdk.read, writeText]) mock.mockClear(); });

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const list = () => root.querySelector<HTMLElement>('[aria-label="Files and folders"]') as HTMLElement;
const row = (path: string) => [...list().querySelectorAll<HTMLElement>("[data-flip-key]")].find((r) => r.dataset.flipKey === path) as HTMLElement;
const names = () => [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((r) => r.querySelector(".t")?.textContent);
async function mount(files: Record<string, string>) {
  disk.fake = fakeCtx(files);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(list()).not.toBeNull());
  await settle();
}
const open = async (path: string) => { await press(row(path)); await settle(); expect(root.querySelector(".preview-title h2")?.textContent).toBe(path.split("/").at(-1)); };
const choose = async (scope: "file" | "folder", name: string) => { await openMore(root, scope); if (!menuItem(name) && menuItem("More…")) await press(menuItem("More…")); const found = menuItem(name); expect(found, name).not.toBeNull(); await press(found); await settle(); };
const rightClick = async (path: string) => { const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 10, clientY: 10 }); await act(() => { row(path).dispatchEvent(e); }); await settle(); return e; };

it("the open file goes to the Editor, to a terminal in its folder, and to the Agent", async () => {
  await mount({ "src/a.ts": "one\ntwo\n" });
  await press(row("src")); await settle();
  await open("src/a.ts");
  await choose("file", "Open in Editor");
  expect(sdk.send).toHaveBeenLastCalledWith({ intent: "open.file", data: { path: `${WORKSPACE}/src/a.ts`, mime: "text/plain" } });
  await choose("file", "Open a terminal here");
  expect(sdk.send).toHaveBeenLastCalledWith({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/src` } });
  await choose("file", "Ask the Agent about this file");
  expect(sdk.send).toHaveBeenLastCalledWith({ intent: "ask.agent", data: { prompt: expect.stringContaining("`src/a.ts`"), attachments: [{ kind: "file", title: "src/a.ts", text: "```ts\none\ntwo\n```" }] } });
  expect(sdk.send).toHaveBeenCalledTimes(3);
  expect(sdk.toast).not.toHaveBeenCalled();
});

it("while a file is edited, the Editor opens at the caret's line and is said to show the saved file; the Agent gets the edits", async () => {
  await mount({ "a.ts": "one\ntwo\nthree\n" });
  await open("a.ts");
  await press([...root.querySelectorAll("button")].find((b) => b.textContent === "Edit"));
  const field = root.querySelector("textarea") as HTMLTextAreaElement;
  await act(() => { field.value = "one\nTWO\nthree\n"; field.dispatchEvent(new Event("input", { bubbles: true })); field.setSelectionRange(9, 9); });
  await choose("file", "Open in Editor");
  expect(sdk.send).toHaveBeenLastCalledWith({ intent: "open.file", data: { path: `${WORKSPACE}/a.ts`, mime: "text/plain", page: { line: 3 } } });
  expect(sdk.toast).toHaveBeenLastCalledWith("The Editor opened the saved file. Your edits here are not saved yet.");
  await choose("file", "Ask the Agent about this file");
  const sent = sdk.send.mock.calls.at(-1)?.[0] as { data: { prompt: string; attachments: { text: string }[] } };
  expect(sent.data.attachments[0]?.text).toContain("TWO");
  expect(sent.data.prompt).toContain("not saved yet");
});

it("offers neither the Editor nor the Agent for a picture, and nothing of a key", async () => {
  await mount({ "photo.png": "x", "a.ts": "x", ".env": "KEY=1" });
  await open("photo.png");
  await openMore(root, "file");
  expect(names()).not.toContain("Open in Editor");
  expect(names()).not.toContain("Ask the Agent about this file");
  if (menuItem("More…")) await press(menuItem("More…"));
  expect(names()).toContain("Open a terminal here");
  await closeMore(root);
  await rightClick(".env");
  expect(names()).toEqual(["Copy path"]);
});

it("keeps the file menu to about ten rows, folding the rarer ones", async () => {
  await mount({ "a.ts": "x" }); await open("a.ts");
  await openMore(root, "file");
  expect(names().length).toBeLessThanOrEqual(10);
  expect(names()).toEqual(expect.arrayContaining(["Open in Editor", "Send to…", "Find in this file", "Rename file", "Move to Trash", "More…"]));
  // The terminal is for few people, so it is behind More…, and still there.
  expect(names()).not.toContain("Open a terminal here");
  await press(menuItem("More…"));
  expect(names()).toContain("Open a terminal here");
  await act(() => render(null, root));
  sdk.settings = { labsCompare: true };
  await mount({ "a.ts": "x" }); await open("a.ts");
  await openMore(root, "file");
  expect(names().length).toBeLessThanOrEqual(10);
  expect(names()).toContain("Compare with…");
  await press(menuItem("More…"));
  expect(names()).toEqual(expect.arrayContaining(["Copy file name", "Duplicate", "Copy to…"]));
});

it("opens a terminal in the folder on screen, the workspace folder included", async () => {
  await mount({ "src/a.ts": "x" });
  await choose("folder", "Open a terminal here");
  expect(sdk.send).toHaveBeenLastCalledWith({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/` } });
  await press(row("src")); await settle();
  await choose("folder", "Open a terminal here");
  expect(sdk.send).toHaveBeenLastCalledWith({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/src` } });
  await openMore(root);
  expect(names().length).toBeLessThanOrEqual(10);
});

it("a right-click on a row opens its menu without opening the file", async () => {
  await mount({ "a.ts": "x", "b.ts": "y", "lib/c.ts": "z" });
  await open("a.ts");
  expect((await rightClick("b.ts")).defaultPrevented).toBe(true);
  expect(names()).toEqual(["Open", "Open in Editor", "Rename", "Move to Trash", "Copy path", "Run a recipe on this…", "Open a terminal here"]);
  expect(root.querySelector(".preview-title h2")?.textContent).toBe("a.ts");
  await press(menuItem("Copy path")); await settle();
  expect(writeText).toHaveBeenCalledExactlyOnceWith("b.ts");
  expect(sdk.toast).toHaveBeenLastCalledWith("Copied the path");
  await rightClick("lib");
  expect(names()).toEqual(["Open", "Rename", "Move to Trash", "Copy path", "Run a recipe on this folder…", "Open a terminal here"]);
  await press(menuItem("Open a terminal here"));
  expect(sdk.send).toHaveBeenLastCalledWith({ intent: "open.terminal", data: { cwd: `${WORKSPACE}/lib` } });
  await rightClick("b.ts");
  await press(menuItem("Open")); await settle();
  expect(root.querySelector(".preview-title h2")?.textContent).toBe("b.ts");
});

it("renames and trashes the row it was opened on, not the open file", async () => {
  await mount({ "a.ts": "x", "b.ts": "y", "c.ts": "z" });
  await open("a.ts");
  await rightClick("b.ts"); await press(menuItem("Rename")); await settle();
  const field = document.querySelector<HTMLInputElement>(".name-input") as HTMLInputElement;
  expect(field.value).toBe("b.ts");
  await act(() => { field.value = "bee.ts"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await press([...document.querySelectorAll("button")].find((b) => b.textContent === "Rename")); await settle();
  expect(disk.fake.files.has("bee.ts")).toBe(true);
  await rightClick("c.ts"); await press(menuItem("Move to Trash")); await settle();
  expect(disk.fake.files.has("c.ts")).toBe(false);
  expect(row("c.ts")).toBeUndefined();
  expect(root.querySelector(".preview-title h2")?.textContent).toBe("a.ts");
});

it("takes a row trashed from its menu off the list even while another file is being edited, and keeps the edits", async () => {
  await mount({ "a.ts": "x", "b.ts": "y" });
  await open("a.ts");
  await press([...root.querySelectorAll("button")].find((b) => b.textContent === "Edit"));
  await act(() => { const field = root.querySelector("textarea") as HTMLTextAreaElement; field.value = "mine"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await rightClick("b.ts"); await press(menuItem("Move to Trash")); await settle();
  expect(row("b.ts")).toBeUndefined();
  expect(root.querySelector("textarea")?.value).toBe("mine");
});

it("takes a trashed row off a search's results", async () => {
  await mount({ "one-note.md": "x", "two-note.md": "y" });
  const field = root.querySelector('[role="combobox"]') as HTMLInputElement;
  await act(() => { field.value = "note"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await vi.waitFor(() => expect(row("two-note.md")).toBeTruthy());
  await rightClick("two-note.md"); await press(menuItem("Move to Trash")); await settle();
  await vi.waitFor(() => expect(row("two-note.md")).toBeUndefined(), { timeout: 2000 });
  expect(row("one-note.md")).toBeTruthy();
});

it.each([{ key: "F10", shiftKey: true }, { key: "ContextMenu" }])("$key opens the menu of the row the keys are on, and Escape goes back to the list", async (key) => {
  await mount({ "a.ts": "x", "b.ts": "y" });
  await open("a.ts");
  list().focus();
  await act(() => { list().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); }); await settle();
  const e = new KeyboardEvent("keydown", { ...key, bubbles: true, cancelable: true });
  await act(() => { list().dispatchEvent(e); }); await settle();
  expect(e.defaultPrevented).toBe(true);
  expect(document.querySelector('[role="menu"]')?.getAttribute("aria-label")).toBe("Actions for b.ts");
  await act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle();
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(document.activeElement).toBe(list());
});

it("says a lost answer, and leaves a refusal to Mini", async () => {
  await mount({ "a.ts": "x" }); await open("a.ts");
  sdk.send.mockResolvedValueOnce({ ok: false, handler: null, status: "none" });
  await choose("file", "Open in Editor");
  expect(sdk.toastError).not.toHaveBeenCalled(); expect(sdk.toast).not.toHaveBeenCalled();
  sdk.send.mockRejectedValueOnce(new Error("timeout"));
  await choose("file", "Open in Editor");
  expect(sdk.toastError).toHaveBeenCalledExactlyOnceWith("Files could not open the file in the Editor. Try again.");
});

it("sends a contacts file or a table with what is in it, by name only, and no other kind of file", async () => {
  await mount({ "lists/friends.vcf": "x", "lists/friends.csv": "Name\nAsha Rao\n", "lists/a.ts": "x" });
  await press(row("lists")); await settle();
  sdk.read.mockResolvedValueOnce("QkVHSU4=");
  await rightClick("lists/friends.vcf");
  await press(menuItem("Send to another app…")); await settle();
  expect(sdk.read).toHaveBeenCalledExactlyOnceWith(`${WORKSPACE}/lists/friends.vcf`, { encoding: "base64" });
  expect(sdk.send).toHaveBeenLastCalledWith({ intent: "share.file", data: { name: "friends.vcf", mime: "text/vcard", base64: "QkVHSU4=" } });
  await open("lists/friends.csv");
  sdk.read.mockResolvedValueOnce("TmFtZQ==");
  await choose("file", "Send to another app…");
  expect(sdk.send).toHaveBeenLastCalledWith({ intent: "share.file", data: { name: "friends.csv", mime: "text/csv", base64: "TmFtZQ==" } });
  await rightClick("lists/a.ts");
  expect(names()).not.toContain("Send to another app…");
});

it("sends nothing of a file that is too large, empty or cannot be read, and says why", async () => {
  await mount({ "friends.csv": "Name\n" });
  const go = async () => { await rightClick("friends.csv"); await press(menuItem("Send to another app…")); await settle(); };
  sdk.read.mockResolvedValueOnce("A".repeat(3 * 1024 * 1024)); await go();
  expect(sdk.toastError).toHaveBeenLastCalledWith("The file is larger than 2 MB, so it cannot be sent to another app.");
  sdk.read.mockRejectedValueOnce(new Error("file is larger than 10 MB")); await go();
  expect(sdk.toastError).toHaveBeenLastCalledWith("The file is larger than 2 MB, so it cannot be sent to another app.");
  sdk.read.mockResolvedValueOnce(""); await go();
  expect(sdk.toastError).toHaveBeenLastCalledWith("The file is empty, so there is nothing to send.");
  sdk.read.mockRejectedValueOnce(new Error("gone")); await go();
  expect(sdk.toastError).toHaveBeenLastCalledWith("Files could not send the file. Try again.");
  expect(sdk.send).not.toHaveBeenCalled();
});
