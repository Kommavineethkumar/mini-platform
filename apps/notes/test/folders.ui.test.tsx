// @vitest-environment happy-dom
// Folders in the Notes view: the row above the list, filing a note from More, a new note written inside a folder, search
// inside a folder, the delete question, and none of it in a shared or view-only space.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { FolderView } from "../src/folders";

const WORK: FolderView = { id: "f_work", name: "Work", path: "Work", depth: 1 };
const Q3: FolderView = { id: "f_q3", name: "Q3", parent: "f_work", path: "Work / Q3", depth: 2 };
const HOME: FolderView = { id: "f_home", name: "Home", path: "Home", depth: 1 };
const note = (id: string, title: string, extra: Record<string, unknown> = {}) => ({ id, text: `# ${title}\nbody`, title, pinned: false, kind: "note", createdAt: 1, updatedAt: 2, ...extra });
const PLAN = note("n_1", "Plan", { folder: "f_q3", text: "# Plan\nbody #work" });
const MEMO = note("n_2", "Memo", { folder: "f_work" });
const SHOP = note("n_3", "Shopping", { folder: "f_home", text: "# Shopping\nmilk #home" });
const LOOSE = note("n_4", "Loose");

const apiMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), search: vi.fn(async () => [] as unknown[]), create: vi.fn(), update: vi.fn(), remove: vi.fn(),
  revisions: vi.fn(async () => [] as unknown[]), restoreRevision: vi.fn(), trash: vi.fn(async () => [] as unknown[]), importFiles: vi.fn(),
}));
const folderMocks = vi.hoisted(() => ({
  list: vi.fn(async () => [] as unknown[]), create: vi.fn(), change: vi.fn(), remove: vi.fn(), moveNote: vi.fn(), search: vi.fn(async () => [] as unknown[]),
}));
const sdk = vi.hoisted(() => ({ toast: vi.fn(async () => {}), toastError: vi.fn(), params: {} as Record<string, string>, collab: undefined as unknown }));
vi.mock("../src/api", () => ({ api: apiMocks, explain: (e: unknown) => String((e as Error)?.message ?? e) }));
vi.mock("../src/ui/folderApi", () => ({ folderApi: folderMocks }));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return sdk.params; }, slot: "pane" },
    get collab() { return sdk.collab; },
    on: () => () => {}, handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: sdk.toast, toastError: sdk.toastError, openView: vi.fn() },
  },
}));
import { App } from "../src/App";

if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
const host = document.createElement("div");
document.body.append(host);
afterEach(() => { render(null, host); vi.clearAllMocks(); vi.restoreAllMocks(); sdk.params = {}; sdk.collab = undefined; });
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const ALL = [PLAN, MEMO, SHOP, LOOSE];
async function mount(notes: unknown[] = ALL, folders: FolderView[] = [HOME, WORK, Q3]) {
  apiMocks.list.mockResolvedValue(notes); folderMocks.list.mockResolvedValue(folders);
  await act(async () => { render(<App />, host); });
  await tick();
}
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing"); return x; };
const press = async (el: HTMLElement) => { await act(async () => { el.click(); }); await tick(); };
const bar = () => host.querySelector<HTMLElement>('[role="group"][aria-label="Folders"]');
const chips = () => [...(bar()?.querySelectorAll<HTMLButtonElement>("button.chip, button.mini-chip, button") ?? [])].filter((b) => b.getAttribute("aria-label") !== "Folder options");
const chip = (name: string) => must(chips().find((b) => b.textContent === name || (b.textContent?.startsWith(name) && /^\d+$/.test(b.textContent.slice(name.length)))));
const rows = () => [...host.querySelectorAll<HTMLElement>(".list .item .title")].map((t) => t.textContent);
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
const menuRow = (menu: string, name: string) => [...document.querySelectorAll<HTMLButtonElement>(`[role="menu"][aria-label="${menu}"] [role="menuitem"]`)].find((b) => b.querySelector(".t")?.firstChild?.textContent === name);
const type = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => { await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); await tick(2); };
const openNote = async (title: string) => press(must([...host.querySelectorAll<HTMLButtonElement>(".list .item")].find((b) => b.querySelector(".title")?.textContent === title)));
const more = () => must(host.querySelector<HTMLButtonElement>('.editor .bar [aria-label="More"]'));

describe("the folders row above the list", () => {
  it("is not drawn while there are no folders; the footer offers New folder", async () => {
    await mount(ALL, []);
    expect(bar()).toBeNull();
    expect(button("New folder")).toBeTruthy();
    expect(rows().sort()).toEqual(["Loose", "Memo", "Plan", "Shopping"]);
  });

  it("shows the top folders with their note counts, and every note until one is opened", async () => {
    await mount();
    expect(chips().map((b) => b.textContent)).toEqual(["Home1", "Work2"]);
    expect(rows().sort()).toEqual(["Loose", "Memo", "Plan", "Shopping"]);
  });

  it("opening a folder shows its notes with those of the folders inside it, the folders inside as chips, and the way back", async () => {
    await mount();
    await press(chip("Work"));
    expect(rows().sort()).toEqual(["Memo", "Plan"]);
    expect(bar()?.querySelector(".folder-here")?.textContent).toBe("Work");
    expect(chips().map((b) => b.textContent)).toEqual(["All notes", "Q31"]);
    await press(chip("Q3"));
    expect(rows()).toEqual(["Plan"]);
    expect(chips().map((b) => b.textContent)).toEqual(["Work"]);
    await press(chip("Work"));
    expect(rows().sort()).toEqual(["Memo", "Plan"]);
    await press(chip("All notes"));
    expect(rows().sort()).toEqual(["Loose", "Memo", "Plan", "Shopping"]);
  });

  it("the tag chips count only the folder on screen, and a tag still filters inside it", async () => {
    await mount();
    const tagNames = () => [...host.querySelectorAll('[aria-label="Filter by tag"] button')].map((b) => b.textContent);
    expect(tagNames()).toEqual(["#home1", "#work1"]);
    await press(chip("Work"));
    expect(tagNames()).toEqual(["#work1"]);
    await press(must(host.querySelector<HTMLButtonElement>('[aria-label="Filter by tag"] button')));
    expect(rows()).toEqual(["Plan"]);
  });

  it("keeps at most six folder chips in sight; the rest open in place", async () => {
    const many: FolderView[] = Array.from({ length: 9 }, (_, i) => ({ id: `f_${i}`, name: `F${i}`, path: `F${i}`, depth: 1 }));
    await mount(ALL, many);
    expect(chips().map((b) => b.textContent)).toEqual(["F0", "F1", "F2", "F3", "F4", "F5", "+3 more"]);
    await press(chip("+3 more"));
    expect(chips().map((b) => b.textContent)).toEqual(["F0", "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "Show fewer"]);
  });

  it("an empty folder says how to fill it", async () => {
    await mount([LOOSE], [HOME]);
    await press(chip("Home"));
    expect(host.querySelector(".list")?.textContent).toContain("No notes in this folder");
  });

  it("a folder shows its own notes however old they are, not only those among the newest 200", async () => {
    // The list holds the newest 200 notes; none of them is in Work. The worker lists a folder's notes when asked for it.
    const newest = Array.from({ length: 200 }, (_, i) => note(`n_new${i}`, `Recent ${i}`, { updatedAt: 1000 + i }));
    const OLD = note("n_old", "Old memo", { folder: "f_work", updatedAt: 1 });
    apiMocks.list.mockImplementation(async (...a: unknown[]) => (a[1] === "f_work" ? [OLD] : a[1] ? [] : newest));
    folderMocks.list.mockResolvedValue([HOME, WORK, Q3]);
    await act(async () => { render(<App />, host); });
    await tick();
    await press(chip("Work"));
    expect(apiMocks.list.mock.calls.some((c: unknown[]) => c[1] === "f_work")).toBe(true);
    expect(rows()).toEqual(["Old memo"]);
    expect(host.textContent).not.toContain("No notes in this folder");
    // and it opens, though it is not among the newest notes
    await openNote("Old memo");
    expect(host.querySelector<HTMLTextAreaElement>(".editor textarea")?.value).toContain("# Old memo");
    expect(host.textContent).not.toContain("That note no longer exists");
    // back among all notes it is still one list, and an empty folder still says so
    await press(chip("All notes"));
    await press(chip("Home"));
    expect(rows()).toEqual([]);
    expect(host.textContent).toContain("No notes in this folder");
  });

  it("claims no folder counts once the list is at its cap: older notes are not counted here", async () => {
    const newest = Array.from({ length: 200 }, (_, i) => note(`n_new${i}`, `Recent ${i}`, { updatedAt: 1000 + i, ...(i < 3 ? { folder: "f_work" } : {}) }));
    await mount(newest);
    expect(chips().map((b) => b.textContent)).toEqual(["Home", "Work"]);
    // below the cap the counts are exact and shown
    render(null, host);
    await mount(newest.slice(0, 199));
    expect(chips().map((b) => b.textContent)).toEqual(["Home", "Work3"]);
  });

  it("a folder named in the view's params opens", async () => {
    sdk.params = { folder: "f_home" };
    await mount();
    expect(rows()).toEqual(["Shopping"]);
  });
});

describe("searching", () => {
  it("inside a folder asks the worker for that folder only; outside it searches everything and says where each hit is", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      apiMocks.list.mockResolvedValue(ALL); folderMocks.list.mockResolvedValue([HOME, WORK, Q3]);
      apiMocks.search.mockResolvedValue([{ ...PLAN, snippet: "body" }, { ...LOOSE, snippet: "body" }]);
      folderMocks.search.mockResolvedValue([{ ...PLAN, snippet: "body" }]);
      await act(async () => { render(<App />, host); });
      const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await vi.advanceTimersByTimeAsync(200); }); };
      await settle();
      const box = must(host.querySelector<HTMLInputElement>(".list-head input"));
      await act(async () => { box.value = "body"; box.dispatchEvent(new Event("input", { bubbles: true })); });
      await settle();
      expect(apiMocks.search).toHaveBeenCalledWith("body");
      expect(rows()).toEqual(["Plan", "Loose"]);
      expect([...host.querySelectorAll(".list .item")].map((r) => r.querySelector(".where")?.textContent ?? null)).toEqual(["In the folder Work / Q3", null]);
      await act(async () => { chip("Work").click(); });
      await settle();
      expect(folderMocks.search).toHaveBeenCalledWith("body", "f_work", undefined);
      expect(rows()).toEqual(["Plan"]);
    } finally { vi.useRealTimers(); }
  });
});

describe("filing notes", () => {
  it("Move to folder… from More files the open note and the list follows", async () => {
    await mount();
    folderMocks.moveNote.mockResolvedValue({ ...LOOSE, folder: "f_home" });
    await openNote("Loose");
    await press(more());
    await press(must(menuRow("More", "Move to folder…")));
    expect(dialog()?.textContent).toContain("Move to folder");
    const select = must(dialog()?.querySelector<HTMLSelectElement>("select"));
    expect([...select.options].map((o) => o.textContent)).toEqual(["No folder", "Home", "Work", "Work / Q3"]);
    await act(async () => { select.value = "f_home"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await press(must(button("Move")));
    expect(folderMocks.moveNote).toHaveBeenCalledWith("n_4", "f_home", "local:ws_1");
    expect(sdk.toast).toHaveBeenCalledWith("Moved to Home");
    expect(dialog()).toBeNull();
    expect(chips().map((b) => b.textContent)).toEqual(["Home2", "Work2"]);
  });

  it("with no folder yet, Move to folder… makes the first one and puts the note in it", async () => {
    await mount([LOOSE], []);
    const made: FolderView = { id: "f_new", name: "Ideas", path: "Ideas", depth: 1 };
    folderMocks.create.mockImplementation(async () => { folderMocks.list.mockResolvedValue([made]); return made; });
    folderMocks.moveNote.mockResolvedValue({ ...LOOSE, folder: "f_new" });
    await openNote("Loose");
    await press(more());
    await press(must(menuRow("More", "Move to folder…")));
    expect(dialog()?.textContent).toContain("New folder");
    await type(must(dialog()?.querySelector<HTMLInputElement>("input")), "Ideas");
    await press(must(button("Create folder")));
    expect(folderMocks.create).toHaveBeenCalledWith("Ideas", undefined, "local:ws_1");
    expect(folderMocks.moveNote).toHaveBeenCalledWith("n_4", "f_new", "local:ws_1");
    expect(chips().map((b) => b.textContent)).toEqual(["Ideas1"]);
  });

  it("a note written while a folder is open is filed there", async () => {
    await mount();
    await press(chip("Home"));
    const made = note("n_9", "Fresh");
    apiMocks.create.mockResolvedValue({ id: "n_9", note: made });
    apiMocks.update.mockImplementation(async (_id: string, patch: { text?: string }) => ({ ...made, folder: "f_home", ...patch }));
    folderMocks.moveNote.mockResolvedValue({ ...made, folder: "f_home" });
    await press(must(host.querySelector<HTMLButtonElement>('.list-head [aria-label="New note"]')));
    await type(must(host.querySelector<HTMLTextAreaElement>(".editor textarea")), "# Fresh\nbody");
    await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
    await tick();
    expect(apiMocks.create).toHaveBeenCalledTimes(1);
    expect(folderMocks.moveNote).toHaveBeenCalledWith("n_9", "f_home", "local:ws_1");
    expect(rows()).toContain("Fresh");
  });

  it("says why a name was refused and keeps the dialog up", async () => {
    await mount();
    folderMocks.create.mockRejectedValue(new Error("There is already a folder named “Work”."));
    await press(must(button("New folder")));
    await type(must(dialog()?.querySelector<HTMLInputElement>("input")), "Work");
    await press(must(button("Create folder")));
    expect(dialog()?.textContent).toContain("There is already a folder named “Work”.");
  });
});

describe("the folder's own menu", () => {
  const option = async (name: string) => {
    await press(must(bar()?.querySelector<HTMLButtonElement>('[aria-label="Folder options"]')));
    await press(must(menuRow("Folder options", name)));
  };

  it("deleting a folder asks first, says its notes go to Trash, then shows what happened", async () => {
    await mount();
    await press(chip("Work"));
    await option("Delete folder…");
    const asked = must(document.querySelector<HTMLElement>('[role="alertdialog"]'));
    expect(asked.textContent).toContain("Delete this folder?");
    expect(asked.textContent).toContain("The 2 notes in it move to Trash, where you can restore them or delete them for good. The folder inside it is deleted too. A restored note comes back in no folder.");
    expect(folderMocks.remove).not.toHaveBeenCalled();
    folderMocks.remove.mockImplementation(async () => {
      folderMocks.list.mockResolvedValue([HOME]); apiMocks.list.mockResolvedValue([SHOP, LOOSE]);
      apiMocks.trash.mockResolvedValue([{ ...PLAN, trashedAt: 5 }, { ...MEMO, trashedAt: 5 }]);
      return { deleted: true, folders: 2, trashed: 2 };
    });
    await press(must(button("Delete folder")));
    expect(folderMocks.remove).toHaveBeenCalledWith("f_work", "local:ws_1");
    expect(sdk.toast).toHaveBeenCalledWith("Deleted the folder Work. 2 notes moved to Trash.");
    expect(rows().sort()).toEqual(["Loose", "Shopping"]);
    expect(chips().map((b) => b.textContent)).toEqual(["Home1"]);
    expect(must(button("Trash2")).textContent).toBe("Trash2");
  });

  it("cancel deletes nothing", async () => {
    await mount();
    await press(chip("Home"));
    await option("Delete folder…");
    await press(must(button("Cancel")));
    expect(folderMocks.remove).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it("renames, and moves into another folder but never into itself or a folder inside it", async () => {
    await mount();
    await press(chip("Work"));
    await option("Rename…");
    const field = must(dialog()?.querySelector<HTMLInputElement>("input"));
    expect(field.value).toBe("Work");
    folderMocks.change.mockResolvedValue({ ...WORK, name: "Job", path: "Job" });
    await type(field, "Job");
    await press(must(button("Rename")));
    expect(folderMocks.change).toHaveBeenCalledWith("f_work", { name: "Job" }, "local:ws_1");
    await option("Move…");
    const select = must(dialog()?.querySelector<HTMLSelectElement>("select"));
    expect([...select.options].map((o) => o.textContent)).toEqual(["No folder (top level)", "Home"]);
    folderMocks.change.mockResolvedValue({ ...WORK, parent: "f_home", path: "Home / Work", depth: 2 });
    await act(async () => { select.value = "f_home"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await press(must(button("Move")));
    expect(folderMocks.change).toHaveBeenLastCalledWith("f_work", { parent: "f_home" }, "local:ws_1");
    expect(sdk.toast).toHaveBeenCalledWith("Moved to Home / Work");
  });
});
