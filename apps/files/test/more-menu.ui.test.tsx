// @vitest-environment happy-dom
// Reachability after the declutter: every action that left the bars is still one More away, by shortcut, or by route.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { closeMore, menuItem, moreButton, moreRow, openMore, press } from "./menus";

type Entry = { path: string; name: string; kind: "file" | "dir"; size: number; mtime: number; hidden: boolean; blocked: boolean };
const leaf = (path: string) => path.split("/").at(-1) ?? path;
const file = (path: string, blocked = false): Entry => ({ path, name: leaf(path), kind: "file", size: 9, mtime: 1, hidden: false, blocked });
const dir = (path: string): Entry => ({ path, name: leaf(path), kind: "dir", size: 0, mtime: 1, hidden: false, blocked: false });

const api = vi.hoisted(() => ({
  list: vi.fn(),
  recent: vi.fn(async () => ({ items: [] as { id: string }[] })),
  bookmarks: vi.fn(async () => ({ bookmarks: [] as string[] })),
  addBookmark: vi.fn(async (path: string) => ({ bookmarks: [path] })),
  removeBookmark: vi.fn(async () => ({ bookmarks: [] as string[] })),
  read: vi.fn(async () => ({ preview: { kind: "markdown", content: "# Welcome", outline: ["Welcome"], size: 9 } })),
  checkpoints: vi.fn(async () => ({ checkpoints: [] as unknown[] })),
  createCheckpoint: vi.fn(async () => ({})),
  search: vi.fn(async () => ({ results: [] })),
  create: vi.fn(async (path: string) => ({ path, bytes: 0 })),
  rename: vi.fn(async (path: string, name: string) => ({ path: name, from: path })),
}));
vi.mock("../src/api", () => ({ api, explain: (e: unknown) => String((e as Error).message) }));
const sdk = vi.hoisted(() => ({ params: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "fixture" },
  view: { get params() { return sdk.params; }, slot: "full-page" },
  on: () => () => {},
  handle: () => () => {},
  ui: { setTitle: () => {}, toast: () => {}, toastError: () => {} },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => {
  await act(() => render(null, root));
  sdk.params = {};
  for (const mock of Object.values(api)) mock.mockClear();
});

function listing(byFolder: Record<string, Entry[]>) {
  api.list.mockImplementation(async (path: string) => ({ path, entries: byFolder[path] ?? [] }));
}

async function mount(byFolder: Record<string, Entry[]> = { "": [dir("research"), file("README.md")] }) {
  listing(byFolder);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await act(async () => { await Promise.resolve(); });
}

const must = <T,>(value: T | null | undefined): T => { if (value == null) throw new Error("expected a rendered control"); return value; };
const sheet = () => root.querySelector('[role="dialog"][aria-label="Checkpoints"]');
const button = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const chips = () => [...root.querySelectorAll('[aria-label="Quick filters"] button')].map(chip => chip.textContent?.trim());

async function enter(name: string) {
  const row = await vi.waitFor(() => {
    const found = [...root.querySelectorAll<HTMLElement>('[role="option"]')].find(option => option.textContent?.includes(name));
    if (!found) throw new Error(`missing ${name}`);
    return found;
  });
  await act(() => { row.click(); });
  await vi.waitFor(() => expect(api.list.mock.calls.at(-1)?.[0]).toBe(name));
  await act(async () => { await Promise.resolve(); });
}

it("keeps the bar to the crumbs, New file and More at the root, with the moved actions out of sight", async () => {
  await mount();
  await vi.waitFor(() => expect(root.querySelector(".preview-path")?.textContent).toBe("README.md"));
  expect(button("New file")).not.toBeNull();
  expect(moreButton(root)).not.toBeNull();
  expect(moreButton(root, "file")?.getAttribute("aria-label")).toBe("More for README.md");
  for (const label of ["Go to parent folder", "Rename file", "Rename folder", "Create checkpoint", "Open checkpoints", "Bookmark this folder"]) expect(button(label)).toBeNull();
  expect(root.querySelector(".root-switch")).toBeNull();
  expect(root.querySelector(".preview-footer")).toBeNull();
  expect(root.querySelector(".preview-meta")?.textContent).toContain("Markdown");
  expect(root.querySelector(".preview-meta")?.textContent).not.toContain("markdown");
});

it("opens checkpoints from the folder More, from Ctrl+Shift+Z and from the route", async () => {
  await mount();
  await press(moreRow(root, "Open checkpoints"));
  await vi.waitFor(() => expect(sheet()).not.toBeNull());
  await act(() => render(null, root));

  await mount();
  const list = must(root.querySelector<HTMLElement>('[role="listbox"][aria-label="Files and folders"]'));
  list.focus();
  await act(() => { list.dispatchEvent(new KeyboardEvent("keydown", { key: "Z", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(sheet()).not.toBeNull());
  await act(() => render(null, root));

  sdk.params = { checkpoints: true };
  await mount();
  await vi.waitFor(() => expect(sheet()).not.toBeNull());
});

it("bookmarks a folder from More and then lists it there as a place to go", async () => {
  await mount({ "": [dir("research"), file("README.md")], research: [file("research/notes.md")] });
  await enter("research");
  await vi.waitFor(() => expect(moreRow(root, "Bookmark this folder")?.disabled).toBe(false));
  await press(moreRow(root, "Bookmark this folder"));
  expect(api.addBookmark).toHaveBeenCalledExactlyOnceWith("research");
  await vi.waitFor(() => expect(moreRow(root, "Remove folder bookmark")).not.toBeNull());
  expect(menuItem("research")).not.toBeNull();
});

it("shows the first bookmark of many at once and folds the rest behind More… in the same menu", async () => {
  const saved = Array.from({ length: 8 }, (_, i) => `place-${i + 1}`);
  api.bookmarks.mockResolvedValueOnce({ bookmarks: saved });
  await mount();
  await vi.waitFor(() => expect(moreRow(root, "Open checkpoints")).not.toBeNull());
  await openMore(root);
  expect(menuItem("place-1")).not.toBeNull();
  expect(menuItem("place-2")).toBeNull();
  // Simple first: with the new folder, Add files, sort and Trash rows, the menu still opens at about ten rows.
  expect(document.querySelectorAll('[role="menu"] [role="menuitem"]').length).toBeLessThanOrEqual(10);
  await press(menuItem("More…"));
  expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1);
  const last = menuItem("place-8");
  expect(last).not.toBeNull();
  await press(last);
  await vi.waitFor(() => expect(api.list.mock.calls.at(-1)?.[0]).toBe("place-8"));
});

it("shows both bookmarks when there are two", async () => {
  api.bookmarks.mockResolvedValueOnce({ bookmarks: ["place-1", "place-2"] });
  await mount();
  await vi.waitFor(() => expect(moreRow(root, "Open checkpoints")).not.toBeNull());
  await openMore(root);
  expect(["place-1", "place-2"].every(name => menuItem(name))).toBe(true);
  expect(document.querySelectorAll('[role="menu"] [role="menuitem"]').length).toBeLessThanOrEqual(11);
});

it("offers Go to parent folder and Rename folder only inside a subfolder", async () => {
  await mount({ "": [dir("research"), file("README.md")], research: [file("research/notes.md")] });
  expect(moreRow(root, "Rename folder")).toBeNull();
  await closeMore(root);
  await enter("research");
  expect(button("Go to parent folder")).not.toBeNull();
  expect(moreRow(root, "Rename folder")).not.toBeNull();
});

it("renames and checkpoints the open file from the preview header's More", async () => {
  await mount();
  await vi.waitFor(() => expect(root.querySelector(".preview-path")?.textContent).toBe("README.md"));
  await press(moreRow(root, "Rename file"));
  expect(root.querySelector('[role="dialog"]')?.textContent).toContain("Rename README.md");
  await act(() => { root.querySelector<HTMLButtonElement>('[role="dialog"] [aria-label="Close"]')?.click(); });
  await vi.waitFor(() => expect(moreRow(root, "Create checkpoint")?.disabled).toBe(false));
  await press(moreRow(root, "Create checkpoint"));
  expect(api.createCheckpoint).toHaveBeenCalledExactlyOnceWith("README.md", "Manual checkpoint");
});

it("closes a More menu with Escape and gives focus back to its button", async () => {
  await mount();
  const more = must(moreButton(root));
  more.focus();
  await openMore(root);
  const row = must(menuItem("Open checkpoints"));
  row.focus();
  await act(() => { row.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(menuItem("Open checkpoints")).toBeNull());
  await vi.waitFor(() => expect(document.activeElement).toBe(more));
});

it("shows the Recent and Blocked chips only when they have something to show", async () => {
  // A folder with nothing opened yet and nothing blocked: no Recent, no Blocked.
  await mount({ "": [dir("research")] });
  expect(chips()).toEqual(["All", "Files", "Folders"]);
  await act(() => render(null, root));
  await mount({ "": [dir("research"), file("secret.key", true)] });
  expect(chips()).toEqual(["All", "Files", "Folders", "Blocked"]);
});

it("stacks two failures into one banner and a quiet count that unfolds the rest", async () => {
  api.bookmarks.mockRejectedValueOnce(new Error("Synthetic bookmark failure"));
  api.list.mockRejectedValueOnce(new Error("Synthetic folder failure"));
  listing({});
  await act(() => render(<App />, root));
  const more = await vi.waitFor(() => {
    const found = root.querySelector<HTMLButtonElement>(".banner-more");
    if (!found) throw new Error("missing the banner count");
    return found;
  });
  expect(more.textContent).toBe("1 more");
  // The one behind the count is said all the same.
  const behind = root.querySelector('.file-column > .sr-only[role="status"]');
  expect(behind?.textContent).toBe("Saved folder bookmarks could not be loaded.");
  expect(root.textContent).not.toContain("Retry bookmarks");
  await act(() => { more.click(); });
  expect(root.textContent).toContain("Retry bookmarks");
  expect(more.textContent).toBe("Show fewer");
  expect(behind?.textContent).toBe("");
});

it("offers New file as the main step of an empty folder", async () => {
  await mount({ "": [] });
  const create = await vi.waitFor(() => {
    const found = [...root.querySelectorAll<HTMLButtonElement>(".empty-panel button, [class*=empty] button")].find(b => b.textContent?.trim() === "New file");
    if (!found) throw new Error("missing the empty-folder New file");
    return found;
  });
  await act(() => { create.click(); });
  expect(root.querySelector('[role="dialog"]')?.textContent).toContain("New file");
});
