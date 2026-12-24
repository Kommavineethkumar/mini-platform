// The Bookmarks page after a change that takes something away: it says what happened, and Undo puts it back.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { BookmarksState } from "../core/types";

const store = new Map<string, unknown>();
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    context: {}, audience: {}, call: vi.fn(), on: () => () => {}, redactWidget: (data: unknown) => ({ level: "full", data, interactive: false }),
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, structuredClone(v)); }, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() }, cap: vi.fn(async () => ({})), request: vi.fn(async () => ({})),
  },
}));
const S = await import("../state");
const P = await import("./Pages");
const { mini } = await import("../mini");

let root: HTMLElement;
beforeEach(() => { store.clear(); root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { render(null, root); root.remove(); S.bookmarks.value = { folders: [], items: [] }; });

const saved = (): BookmarksState => ({
  folders: [{ id: "f", name: "Reading" }, { id: "g", name: "Home" }, { id: "h", name: "Work" }],
  items: [["a", "Lamps", "g"], ["b", "Weather", null], ["c", "Roses", "g"]].map(([id, title, folder], i) => ({ id: id ?? "", url: `https://${id}.fixture.invalid/`, title: title ?? "", folder: folder ?? null, addedAt: i + 1 })),
});
const open = async () => {
  const state = saved();
  store.set("browser.bookmarks", state);
  S.bookmarks.value = state;
  await act(() => { render(<P.BookmarksPage onOpen={() => {}} />, root); });
};
const button = (label: string) => {
  const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((el) => el.getAttribute("aria-label") === label || el.textContent?.trim() === label);
  if (!b) throw new Error(`no ${label}`);
  return b;
};
const press = (el: HTMLElement) => act(async () => { el.focus(); el.click(); await new Promise((done) => setTimeout(done, 10)); });
const folderRow = (name: string) => {
  const b = [...root.querySelectorAll<HTMLButtonElement>('nav[aria-label="Folders"] button.row')].find((el) => el.querySelector(".t")?.textContent === name);
  if (!b) throw new Error(`no folder ${name}`);
  return b;
};
const said = () => [...root.querySelectorAll('[role="status"]')].map((el) => el.textContent).join(" ");

it("deleting a folder says where its bookmarks are, and Undo puts the folder and its bookmarks back", async () => {
  await open();
  await press(folderRow("Home"));
  await press(button("Delete folder Home"));
  expect(S.bookmarks.value.folders.map((f) => f.name)).toEqual(["Reading", "Work"]);
  expect(said()).toContain("Deleted the folder “Home”. Its 2 bookmarks are in Unfiled now.");
  // The Delete button went with the folder: focus is on the folder now in its place.
  expect(document.activeElement).toBe(folderRow("Work"));
  await press(button("Undo"));
  expect(S.bookmarks.value).toEqual(saved());
  expect(store.get("browser.bookmarks")).toEqual(saved());
  expect(said()).not.toContain("Deleted");
  // The person was looking at that folder: they are again, and focus is on it.
  expect(folderRow("Home").getAttribute("aria-current")).toBe("page");
  expect(document.activeElement).toBe(folderRow("Home"));
});

it("keeps Undo when the folder could not be brought back, and says when its name is taken", async () => {
  await open();
  await press(button("Delete folder Home"));
  const write = vi.spyOn(mini.kv, "set").mockRejectedValueOnce(new Error("refused"));
  try { await press(button("Undo")); } finally { write.mockRestore(); }
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t bring the folder back");
  await act(async () => { await S.mutateBookmarks((s) => S.bm.addFolder(s, "new", "Home")); });
  await press(button("Undo"));
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("Another folder is named “Home” now");
  expect(S.bookmarks.value.folders.map((f) => f.id)).toEqual(["f", "h", "new"]);
});

it("offers one Undo at a time, and puts focus on the bookmark it brings back", async () => {
  await open();
  await press(button("Delete folder Reading"));
  expect(said()).toContain("Deleted the folder “Reading”.");
  expect(said()).not.toContain("Unfiled now");
  await press(button("Remove bookmark Weather"));
  expect(said()).toContain("Removed “Weather”.");
  expect(said()).not.toContain("Deleted the folder");
  await press(button("Undo"));
  expect((document.activeElement as HTMLElement).dataset.bookmarkId).toBe("b");
});

const pickFile = async (html: string) => {
  const input = root.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("no file input");
  Object.defineProperty(input, "files", { value: [new File([html], "bookmarks.html", { type: "text/html" })], configurable: true });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); await new Promise((done) => setTimeout(done, 10)); });
  await vi.waitFor(() => expect(document.body.querySelector('[role="dialog"]')).not.toBeNull());
  const go = [...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.trim() === "Import");
  if (!go) throw new Error("no Import");
  await press(go);
};
const FILE = `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p>
<DT><A HREF="https://loose.fixture.invalid/">Loose</A>
<DT><H3>Recipes</H3><DL><p><DT><A HREF="https://soup.fixture.invalid/">Soup</A></DL><p>
</DL><p>`;

it("Undo takes a bookmarks import back: what it added goes, what was here stays", async () => {
  await open();
  await pickFile(FILE);
  expect(S.bookmarks.value.items).toHaveLength(5);
  expect(said()).toContain("Imported 2 bookmarks into 1 new folder");
  expect(root.querySelector(".imp-status.done")).not.toBeNull();
  await press(button("Undo"));
  expect(S.bookmarks.value).toEqual(saved());
  expect(store.get("browser.bookmarks")).toEqual(saved());
  expect(said()).toContain("Removed 2 imported bookmarks");
  expect(() => button("Undo")).toThrow();
  expect(document.activeElement).toBe(button("Import bookmarks or tabs…"));
});

it("keeps the import's Undo when it could not be saved, and drops it when another file is read", async () => {
  await open();
  await pickFile(FILE);
  const write = vi.spyOn(mini.kv, "set").mockRejectedValueOnce(new Error("refused"));
  try { await press(button("Undo")); } finally { write.mockRestore(); }
  expect(said()).toContain("Couldn’t undo the import. Try Undo again.");
  // A refusal is not drawn in the colour of something done.
  expect(root.querySelector(".imp-status.done")).toBeNull();
  expect(S.bookmarks.value.items).toHaveLength(5);
  const input = root.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("no file input");
  Object.defineProperty(input, "files", { value: [new File(["nothing here"], "a.txt")], configurable: true });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); await new Promise((done) => setTimeout(done, 10)); });
  expect(said()).toContain("No bookmarks or tabs found in that file");
  expect(() => button("Undo")).toThrow();
});

const file = async (label: string, folder: string) => {
  const select = root.querySelector<HTMLSelectElement>(`select[aria-label="Folder for ${label}"]`);
  if (!select) throw new Error(`no folder picker for ${label}`);
  await act(async () => { select.focus(); select.value = folder; select.dispatchEvent(new Event("change", { bubbles: true })); await new Promise((done) => setTimeout(done, 10)); });
};

it("filing a bookmark says which folder it went to, and Undo files it back", async () => {
  await open();
  await press(folderRow("Home"));
  await file("Lamps", "f");
  expect(said()).toContain("Moved “Lamps” to “Reading”.");
  // Its row left this folder's list with the picker that had focus: focus is on the bookmark now in its place.
  expect((document.activeElement as HTMLElement).dataset.bookmarkId).toBe("c");
  await press(button("Undo"));
  expect(S.bookmarks.value).toEqual(saved());
  expect(said()).not.toContain("Moved");
  expect((document.activeElement as HTMLElement).dataset.bookmarkId).toBe("a");
  await file("Lamps", "");
  expect(said()).toContain("Moved “Lamps” to Unfiled.");
});

it("does not file a bookmark back over a move made elsewhere since", async () => {
  await open();
  await file("Weather", "f");
  await act(async () => { await S.mutateBookmarks((s) => S.bm.move(s, "b", "h")); });
  await press(button("Undo"));
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("moved to another folder");
  expect(S.bookmarks.value.items.find((x) => x.id === "b")?.folder).toBe("h");
});

it("reads the bookmarks as a list, and says what was done from one line that was there before it", async () => {
  await open();
  const rows = () => root.querySelectorAll('[role="list"][aria-label="Bookmarks"] > [role="listitem"]').length, many = rows();
  expect(many).toBe(saved().items.length);
  const lines = [...root.querySelectorAll('[role="status"]')];
  await press(button("Remove bookmark Lamps"));
  expect(rows()).toBe(many - 1);
  const saying = [...root.querySelectorAll('[role="status"]')].filter((el) => el.textContent?.startsWith("Removed “"));
  expect(saying).toHaveLength(1);
  expect(lines).toContain(saying[0]);
  await press(button("Undo"));
  expect(saying[0]?.textContent).toBe("");
});
