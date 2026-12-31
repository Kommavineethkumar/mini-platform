// @vitest-environment happy-dom
// Trash, copy, move, duplicate and sort, as a person meets them: the view runs against the real worker on a fake disk.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { SORT_KEY, TRASH_DIR } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { closeMore, menuItem, moreRow, openMore, press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
const calls = vi.hoisted(() => ({ emptyTrash: 0, trashItem: 0 }));
vi.mock("../src/api", () => {
  const ctx = () => disk.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      // The host lists folders first, then by lower-cased name (crates/mini-caps/src/fs.rs); the fake disk keeps no order.
      list: async (path = "", includeHidden = false) => {
        const reply = await worker["files.list.v1"]({ path, includeHidden }, ctx());
        const lower = (name: string) => name.toLowerCase();
        reply.entries.sort((a, b) => Number(b.kind === "dir") - Number(a.kind === "dir") || (lower(a.name) < lower(b.name) ? -1 : lower(a.name) > lower(b.name) ? 1 : 0));
        return reply;
      },
      search: (query: string, path = "") => worker["files.search.v1"]({ query, path }, ctx()),
      read: (path: string, options?: { trackRecent?: boolean }) => worker["files.read.v1"]({ path, ...options }, ctx()),
      write: (path: string, content: string, expectedRevision: string, checkpoint = true) => worker["files.write.v1"]({ path, content, expectedRevision, checkpoint }, ctx()),
      create: (path: string, content = "") => worker["files.create.v1"]({ path, content }, ctx()),
      createFreeFolder: (path: string) => worker["files.folder.create.v1"]({ path, ifTaken: "number" }, ctx()),
      createFolder: (path: string) => worker["files.folder.create.v1"]({ path }, ctx()),
      rename: (path: string, name: string) => worker["files.rename.v1"]({ path, name }, ctx()),
      checkpoints: (path?: string) => worker["files.checkpoint.list.v1"](path ? { path } : {}, ctx()),
      recent: () => worker["files.widget.recent.v1"]({ limit: 20 }, ctx()),
      bookmarks: () => worker["files.bookmark.list.v1"](undefined, ctx()),
      trashItem: (path: string) => { calls.trashItem++; return worker["files.trash.v1"]({ path }, ctx()); },
      trashIf: (path: string, as: object) => worker["files.trash.v1"]({ path, ...as }, ctx()),
      trash: () => worker["files.trash.list.v1"](undefined, ctx()),
      restoreTrash: (id: string) => worker["files.trash.restore.v1"]({ id }, ctx()),
      lookInTrash: (id: string) => worker["files.trash.look.v1"]({ id }, ctx()),
      emptyTrash: (ids: string[]) => { calls.emptyTrash++; return worker["files.trash.empty.v1"]({ ids }, ctx()); },
      copy: (path: string, to?: string) => worker["files.copy.v1"](to === undefined ? { path } : { path, to }, ctx()),
      move: (path: string, to: string) => worker["files.move.v1"]({ path, to }, ctx()),
    },
  };
});
const sdk = vi.hoisted(() => ({ saved: new Map<string, unknown>(), toast: vi.fn(), handlers: new Map<string, () => Promise<unknown>>(), kvSet: vi.fn(), heard: new Map<string, Set<(data: unknown) => void>>(), send: vi.fn(), toastError: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "fixture" },
  cap: (capability: string, op: string, args: unknown) => disk.fake.ctx.cap(capability, op, args),
  view: { params: {}, slot: "full-page" },
  on: (event: string, fn: (data: unknown) => void) => { const all = sdk.heard.get(event) ?? new Set(); sdk.heard.set(event, all.add(fn)); return () => { all.delete(fn); }; },
  handle: (id: string, fn: () => Promise<unknown>) => { sdk.handlers.set(id, fn); return () => { if (sdk.handlers.get(id) === fn) sdk.handlers.delete(id); }; },
  ui: { setTitle: () => {}, toast: sdk.toast, toastError: sdk.toastError },
  intents: { send: sdk.send },
  kv: {
    get: async (key: string, workspace?: string) => sdk.saved.get(`${workspace}:${key}`),
    set: async (key: string, value: unknown, workspace?: string) => { sdk.kvSet(key, value, workspace); sdk.saved.set(`${workspace}:${key}`, value); },
  },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => {
  await act(() => render(null, root));
  document.getSelection()?.removeAllRanges();
  sdk.saved.clear(); sdk.toast.mockClear(); sdk.kvSet.mockClear();
  calls.emptyTrash = 0; calls.trashItem = 0;
});

async function mount(files: Record<string, string>) {
  disk.fake = fakeCtx(files);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
/** Dates the three files of the sort test, newest c, then b, then a. */
const dated = () => { for (const [name, mtime] of [["c.md", 900], ["b.md", 500], ["a.md", 200]] as const) { const file = disk.fake.files.get(name); if (file) file.mtime = mtime; } };
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const rows = () => [...root.querySelectorAll('[role="listbox"] [role="option"] .file-name')].map((el) => el.textContent);
const modal = (label: string) => document.body.querySelector<HTMLElement>(`[aria-modal="true"][aria-label="${label}"]`);
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text) ?? null;
const toasts = () => sdk.toast.mock.calls.map((c) => String(c[0]));
const opened = async (name: string) => vi.waitFor(() => expect(root.querySelector(".preview-title h2")?.textContent).toBe(name));
const enter = async (name: string) => {
  const row = [...root.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((r) => r.querySelector(".file-name")?.textContent === name);
  await press(row);
  await settle();
};

it("keeps the end of a long name in sight, so two pictures from the same week can be told apart", async () => {
  await mount({ "Screenshot 2026-12-02.png": "x", "Screenshot 2026-12-03 at 10.14.png": "x", "notes.md": "a" });
  await vi.waitFor(() => expect(rows()).toContain("notes.md"));
  // The name itself is whole; only its start gives way when the column is narrow.
  expect(rows()).toEqual(expect.arrayContaining(["Screenshot 2026-12-02.png", "Screenshot 2026-12-03 at 10.14.png"]));
  expect([...root.querySelectorAll(".file-row .file-name-end")].map((el) => el.textContent).sort()).toEqual([" 10.14.png", "-12-02.png"]);
  // Read aloud as one name: two parts side by side would be two words.
  expect([...root.querySelectorAll(".file-row [aria-label]")].map((el) => el.getAttribute("aria-label")).sort()).toEqual(["Screenshot 2026-12-02.png", "Screenshot 2026-12-03 at 10.14.png"]);
});

it("moves a file to Trash from its More menu and puts it back from Trash", async () => {
  await mount({ "README.md": "# Hello", "notes/a.md": "a" });
  await opened("README.md");
  await press(moreRow(root, "Move to Trash"));
  await settle();
  expect(rows()).toEqual(["notes"]);
  expect(toasts()).toContain("Moved README.md to Trash");
  expect(root.querySelector(".preview-title h2")?.textContent).toBe("Preview");
  expect(disk.fake.files.has("README.md")).toBe(false);

  await press(moreRow(root, "Open Trash"));
  await settle();
  const sheet = modal("Trash") ?? document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Trash"]');
  expect(sheet?.textContent).toContain("README.md");
  expect(sheet?.textContent).toContain("from the workspace folder");
  await press(buttonIn(sheet, "Put back README.md"));
  await settle();
  expect(disk.fake.files.get("README.md")?.content).toBe("# Hello");
  expect(rows()).toEqual(["notes", "README.md"]);
  expect(toasts()).toContain("Put back README.md");
  expect(document.body.textContent).toContain("Trash is empty");
});

it("restoring over an existing name keeps both and says which name it got", async () => {
  await mount({ "README.md": "old", "other.md": "x" });
  await enter("README.md");
  await opened("README.md");
  await press(moreRow(root, "Move to Trash"));
  await settle();
  disk.fake.files.set("README.md", { content: "new", kind: "file", mtime: 5 });
  await press(moreRow(root, "Open Trash"));
  await settle();
  await press(buttonIn(document.body, "Put back README.md"));
  await settle();
  expect(disk.fake.files.get("README.md")?.content).toBe("new");
  expect(disk.fake.files.get("README 2.md")?.content).toBe("old");
  expect(toasts()).toContain("Put back as README 2.md, because README.md is in use now");
});

it("empties Trash only after asking", async () => {
  await mount({ "README.md": "# Hello", "keep.md": "k" });
  await enter("README.md");
  await opened("README.md");
  await press(moreRow(root, "Move to Trash"));
  await settle();
  await press(moreRow(root, "Open Trash"));
  await settle();
  await press(buttonIn(document.body, "Empty Trash…"));
  const ask = modal("Empty Trash?");
  expect(ask?.textContent).toContain("1 item will be deleted for good. This cannot be undone.");
  expect(calls.emptyTrash).toBe(0);
  await press(buttonIn(ask, "Cancel"));
  expect(modal("Empty Trash?")).toBeNull();
  expect(calls.emptyTrash).toBe(0);
  expect([...disk.fake.files.keys()].some((k) => k.startsWith(`${TRASH_DIR}/t_`))).toBe(true);

  await press(buttonIn(document.body, "Empty Trash…"));
  await press(buttonIn(modal("Empty Trash?"), "Empty Trash"));
  await settle();
  expect(calls.emptyTrash).toBe(1);
  expect([...disk.fake.files.keys()].some((k) => k.startsWith(`${TRASH_DIR}/t_`))).toBe(false);
  expect(disk.fake.files.get("keep.md")?.content).toBe("k");
  expect(document.body.textContent).toContain("Trash is empty");
  expect(buttonIn(document.body, "Empty Trash…")).toBeNull();
});

it("empties Trash of what it showed, and leaves what came there meanwhile", async () => {
  await mount({ "old.md": "old", "new.md": "new", "keep.md": "k" });
  await worker["files.trash.v1"]({ path: "old.md" }, disk.fake.ctx);
  await press(moreRow(root, "Open Trash"));
  await settle();
  await press(buttonIn(document.body, "Empty Trash…"));
  // Another window, or an agent, moves something there while the question is on screen.
  const { item } = await worker["files.trash.v1"]({ path: "new.md" }, disk.fake.ctx);
  await press(buttonIn(modal("Empty Trash?"), "Empty Trash"));
  await settle();
  expect(disk.fake.files.get(`${TRASH_DIR}/${item.id}/new.md`)?.content).toBe("new");
  expect([...disk.fake.files.keys()].some((k) => k.endsWith("/old.md"))).toBe(false);
  expect(buttonIn(document.body, "Put back new.md")).not.toBeNull();
});

it("deletes one item of Trash for good after asking, and leaves the rest", async () => {
  await mount({ "a.md": "a", "b.md": "b", "keep.md": "k" });
  const a = (await worker["files.trash.v1"]({ path: "a.md" }, disk.fake.ctx)).item, b = (await worker["files.trash.v1"]({ path: "b.md" }, disk.fake.ctx)).item;
  await press(moreRow(root, "Open Trash"));
  await settle();
  const row = [...document.body.querySelectorAll<HTMLButtonElement>(".trash-card .checkpoint-main")].find((button) => button.textContent?.includes("a.md")) ?? null;
  await press(row);
  await settle();
  await press(buttonIn(document.body, "Delete a.md for good"));
  expect(disk.fake.files.has(`${TRASH_DIR}/${a.id}/a.md`)).toBe(true);
  await press(buttonIn(modal("Delete “a.md” for good?"), "Delete for good"));
  await settle();
  expect(disk.fake.files.has(`${TRASH_DIR}/${a.id}/a.md`)).toBe(false);
  expect(disk.fake.files.get(`${TRASH_DIR}/${b.id}/b.md`)?.content).toBe("b");
  expect((await worker["files.trash.list.v1"](undefined, disk.fake.ctx)).items.map((item) => item.id)).toEqual([b.id]);
});

it("asks before moving a file with unsaved edits to Trash", async () => {
  await mount({ "README.md": "# Hello" });
  await opened("README.md");
  await press(buttonIn(root, "Edit"));
  const editor = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit README.md"]');
  if (!editor) throw new Error("missing the editor");
  await act(() => { editor.value = "# Changed"; editor.dispatchEvent(new Event("input", { bubbles: true })); });
  await press(moreRow(root, "Move to Trash"));
  await settle();
  expect(modal("Save your changes?")).not.toBeNull();
  expect(calls.trashItem).toBe(0);
  await press(buttonIn(modal("Save your changes?"), "Keep editing"));
  expect(disk.fake.files.has("README.md")).toBe(true);
  expect(root.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("# Changed");
});

it("duplicates the open file beside it without replacing anything", async () => {
  await mount({ "README.md": "# Hello", "README 2.md": "taken" });
  await enter("README.md");
  await opened("README.md");
  await press(moreRow(root, "Duplicate"));
  await settle();
  expect(rows()).toEqual(["README 2.md", "README 3.md", "README.md"]);
  expect(disk.fake.files.get("README 2.md")?.content).toBe("taken");
  expect(disk.fake.files.get("README 3.md")?.content).toBe("# Hello");
  expect(toasts()).toContain("Duplicated as README 3.md.");
});

it("moves the open file into a chosen folder, keeping both when the name is taken there", async () => {
  await mount({ "README.md": "mine", "archive/README.md": "theirs", "archive/old/x.md": "x" });
  await opened("README.md");
  await press(moreRow(root, "Move to…"));
  await settle();
  const picker = () => modal("Move README.md");
  expect(picker()?.textContent).toContain("In Workspace");
  expect(buttonIn(picker(), "Move here")?.disabled).toBe(true);
  expect(picker()?.textContent).toContain("It is already in this folder.");
  await press(buttonIn(picker(), "archive"));
  await settle();
  expect(picker()?.textContent).toContain("In archive");
  expect(buttonIn(picker(), "old")).not.toBeNull();
  await press(buttonIn(picker(), "Move here"));
  await settle();
  expect(picker()).toBeNull();
  expect(disk.fake.files.has("README.md")).toBe(false);
  expect(disk.fake.files.get("archive/README.md")?.content).toBe("theirs");
  expect(disk.fake.files.get("archive/README 2.md")?.content).toBe("mine");
  expect(toasts()).toContain("Moved to archive/README 2.md");
  expect(rows()).toEqual(["archive"]);
  await opened("README 2.md");
});

it("copies the open file into a chosen folder and leaves the original where it is", async () => {
  await mount({ "README.md": "mine", "archive/k.md": "k" });
  await opened("README.md");
  await press(moreRow(root, "Copy to…"));
  await settle();
  await press(buttonIn(modal("Copy README.md"), "archive"));
  await settle();
  await press(buttonIn(modal("Copy README.md"), "Copy here"));
  await settle();
  expect(disk.fake.files.get("README.md")?.content).toBe("mine");
  expect(disk.fake.files.get("archive/README.md")?.content).toBe("mine");
  expect(toasts()).toContain("Copied to archive/README.md.");
  expect(rows()).toEqual(["archive", "README.md"]);
});

it("shows a refusal inside the folder chooser and keeps it open", async () => {
  await mount({ "README.md": "mine", "archive/k.md": "k" });
  await opened("README.md");
  await press(moreRow(root, "Move to…"));
  await settle();
  await press(buttonIn(modal("Move README.md"), "archive"));
  await settle();
  disk.fake.files.delete("README.md");
  await press(buttonIn(modal("Move README.md"), "Move here"));
  await settle();
  expect(modal("Move README.md")?.querySelector('[role="alert"]')?.textContent).toContain("README.md no longer exists.");
});

it("keeps the folder's own actions behind More… and moves the open folder to Trash from there", async () => {
  await mount({ "README.md": "r", "drafts/a.md": "a" });
  await enter("drafts");
  expect(rows()).toEqual(["a.md"]);
  await openMore(root);
  expect(menuItem("Move folder to Trash")).toBeNull();
  expect(document.querySelectorAll('[role="menu"] [role="menuitem"]').length).toBeLessThanOrEqual(10);
  await press(menuItem("More…"));
  for (const label of ["Duplicate folder", "Copy folder to…", "Move folder to…", "Move folder to Trash"]) expect(menuItem(label), label).not.toBeNull();
  await press(menuItem("Move folder to Trash"));
  await settle();
  expect(rows()).toEqual(["README.md"]);
  expect([...disk.fake.files.keys()].some((k) => k.startsWith("drafts/"))).toBe(false);
  expect([...disk.fake.files.keys()].some((k) => k.endsWith("/drafts/a.md") && k.startsWith(TRASH_DIR))).toBe(true);
});

it("opens Trash from its own action, so the command bar reaches it", async () => {
  await mount({ "README.md": "r" });
  const open = sdk.handlers.get("files.trash.open.v1");
  expect(open).toBeDefined();
  await act(async () => { await expect(open?.()).resolves.toEqual({ opened: true }); });
  await settle();
  expect(document.body.textContent).toContain("Trash is empty");
});

it("sorts by name, date and size, folders first, and remembers the choice", async () => {
  const files = { "b.md": "bb", "a.md": "aaaaaaaa", "c.md": "c", "zeta/x.md": "x", "alpha/y.md": "y" };
  await mount(files);
  dated();
  expect(rows()).toEqual(["alpha", "zeta", "a.md", "b.md", "c.md"]);
  expect(moreRow(root, "Sort by name")?.getAttribute("aria-current")).toBe("true");
  expect(menuItem("Sort by size")?.getAttribute("aria-current")).toBeNull();

  await press(moreRow(root, "Sort by size"));
  expect(rows()).toEqual(["alpha", "zeta", "a.md", "b.md", "c.md"]);
  expect(sdk.kvSet).toHaveBeenLastCalledWith(SORT_KEY, "size", "fixture");
  await press(moreRow(root, "Sort by date"));
  // The dates changed on disk after the first listing: a fresh listing shows them.
  await enter("alpha");
  await press(root.querySelector<HTMLButtonElement>('button[aria-label="Go to parent folder"]'));
  await settle();
  expect(rows()).toEqual(["alpha", "zeta", "c.md", "b.md", "a.md"]);
  expect(sdk.kvSet).toHaveBeenLastCalledWith(SORT_KEY, "date", "fixture");

  // A later visit starts from the remembered choice.
  await act(() => render(null, root));
  disk.fake = fakeCtx(files);
  dated();
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(rows()).toEqual(["alpha", "zeta", "c.md", "b.md", "a.md"]));
  expect(moreRow(root, "Sort by date")?.getAttribute("aria-current")).toBe("true");
});

it("sends a text file's words with Send to…, prose as written and code as a block, and offers it for text and pictures only", async () => {
  sdk.send.mockReset().mockResolvedValue({ ok: true, handler: "x" });
  await mount({ "README.md": "# Trip\n\n- [ ] Book", "src.ts": "let a;", "photo.png": "\u0000\u0001", "empty.txt": "" });
  await enter("README.md");
  await opened("README.md");
  expect(moreRow(root, "Send to…")).not.toBeNull();
  const names = [...document.body.querySelectorAll('[role="menuitem"] .t')].map((el) => el.textContent);
  expect(names[names.indexOf("Send to…") - 1]).toBe("Ask the Agent about this file");
  await press(menuItem("Send to…"));
  await settle();
  expect(sdk.send).toHaveBeenCalledExactlyOnceWith({ intent: "share.text", choose: true, data: { text: "# Trip\n\n- [ ] Book", title: "README.md", back: { view: "main", params: { path: "README.md" } } } });
  await enter("src.ts");
  sdk.send.mockResolvedValueOnce({ ok: false, handler: null, status: "cancelled" });
  await press(moreRow(root, "Send to…"));
  await settle();
  expect(sdk.send.mock.calls[1]?.[0].data.text).toBe("```ts\nlet a;\n```");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("More for src.ts");
  expect(sdk.toastError).not.toHaveBeenCalled();
  // A picture goes as a small copy (@mini/sdk/picture); one that cannot be read is said and not sent.
  await enter("photo.png");
  await opened("photo.png");
  await press(moreRow(root, "Send to…"));
  await vi.waitFor(() => expect(sdk.toastError).toHaveBeenCalledOnce());
  expect(sdk.send).toHaveBeenCalledTimes(2);
  for (const name of ["empty.txt"]) {
    await enter(name);
    await opened(name);
    expect(moreRow(root, "Send to…")).toBeNull();
    expect(menuItem("Duplicate")).not.toBeNull();
    await closeMore(root);
  }
  await enter("src.ts");
  await press(buttonIn(root, "Edit"));
  expect(moreRow(root, "Send to…")).toBeNull();
});

const field = (scope: ParentNode | null, label: string) => scope?.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`) ?? null;
const write = (input: HTMLInputElement | HTMLTextAreaElement | null, text: string) => act(() => {
  if (!input) throw new Error("missing the field");
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const key = (target: EventTarget | null, init: KeyboardEventInit) => act(() => { target?.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); });

it("makes a new folder from More, says so and puts the keyboard on its row", async () => {
  await mount({ "README.md": "r", "archive/a.md": "a" });
  await press(moreRow(root, "New folder"));
  const ask = () => modal("New folder");
  expect(ask()?.textContent).toContain("In your workspace folder.");
  await write(field(ask(), "Name"), "  Plans ");
  await press(buttonIn(ask(), "Create folder"));
  await settle();
  expect(ask()).toBeNull();
  expect(disk.fake.dirs.has("Plans")).toBe(true);
  expect(rows()).toEqual(["archive", "Plans", "README.md"]);
  expect(toasts()).toContain("Created the folder Plans");
  const list = root.querySelector('[role="listbox"]');
  expect(document.activeElement).toBe(list);
  expect(document.getElementById(list?.getAttribute("aria-activedescendant") ?? "")?.textContent).toContain("Plans");
  await key(list, { key: "Enter" });
  await settle();
  expect(root.querySelector("h1")?.textContent).toBe("Plans");
  expect(root.textContent).toContain("Folder is empty");
});

it("still marks the file on show while the cursor stands on another row", async () => {
  await mount({ "README.md": "r" });
  const row = (name: string) => [...root.querySelectorAll<HTMLElement>(".file-row")].find((r) => r.textContent?.includes(name));
  expect(row("README.md")?.getAttribute("aria-current")).toBeNull();
  await press(moreRow(root, "New folder"));
  await write(field(modal("New folder"), "Name"), "Plans");
  await press(buttonIn(modal("New folder"), "Create folder"));
  await settle();
  expect([row("Plans")?.getAttribute("aria-selected"), row("README.md")?.getAttribute("aria-current")]).toEqual(["true", "true"]);
});

it("keeps the New folder dialog open when the name is empty or in use, and changes nothing", async () => {
  await mount({ "archive/a.md": "a" });
  await press(moreRow(root, "New folder"));
  await press(buttonIn(modal("New folder"), "Create folder"));
  await settle();
  expect(modal("New folder")?.querySelector('[role="alert"]')?.textContent).toContain("Enter a name.");
  await write(field(modal("New folder"), "Name"), "archive");
  await press(buttonIn(modal("New folder"), "Create folder"));
  await settle();
  expect(modal("New folder")?.querySelector('[role="alert"]')?.textContent).toContain('"archive" already exists in this folder.');
  expect(rows()).toEqual(["archive"]);
  expect(disk.fake.dirs.size).toBe(0);
});

it("leaves an edit that is not saved alone while a folder is made", async () => {
  await mount({ "README.md": "# Hello" });
  await opened("README.md");
  await press(buttonIn(root, "Edit"));
  await write(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit README.md"]'), "# Changed");
  await press(moreRow(root, "New folder"));
  await write(field(modal("New folder"), "Name"), "Plans");
  await press(buttonIn(modal("New folder"), "Create folder"));
  await settle();
  expect(rows()).toEqual(["Plans", "README.md"]);
  expect(modal("Save your changes?")).toBeNull();
  expect(root.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("# Changed");
});

it("moves a file into a folder made on the way there", async () => {
  await mount({ "README.md": "mine", "archive/k.md": "k" });
  await opened("README.md");
  await press(moreRow(root, "Move to…"));
  await settle();
  const picker = () => modal("Move README.md");
  await press(buttonIn(picker(), "New folder"));
  expect(document.activeElement).toBe(field(picker(), "Folder name"));
  expect(buttonIn(picker(), "Move here")?.disabled).toBe(true);
  // A name in use is refused in place; Escape then puts away the name, not the whole chooser.
  await write(field(picker(), "Folder name"), "archive");
  await press(buttonIn(picker(), "Create"));
  await settle();
  expect(picker()?.querySelector('[role="alert"]')?.textContent).toContain("already exists");
  expect(document.getElementById(field(picker(), "Folder name")?.getAttribute("aria-describedby") ?? "")?.textContent).toContain("already exists");
  await key(field(picker(), "Folder name"), { key: "Escape" });
  expect(picker()).not.toBeNull();
  expect(field(picker(), "Folder name")).toBeNull();
  expect(picker()?.contains(document.activeElement)).toBe(true);

  await press(buttonIn(picker(), "New folder"));
  await write(field(picker(), "Folder name"), "Plans");
  await key(field(picker(), "Folder name"), { key: "Enter" });
  await settle();
  expect(picker()?.textContent).toContain("In Plans");
  expect(picker()?.textContent).toContain("No folders inside Plans.");
  await press(buttonIn(picker(), "Move here"));
  await settle();
  expect(disk.fake.files.get("Plans/README.md")?.content).toBe("mine");
  expect(rows()).toEqual(["archive", "Plans"]);
});

const pressUndo = async () => {
  await act(async () => { for (const fn of [...sdk.heard.get("command") ?? []]) fn({ name: "toast.action", args: { action: "Undo" } }); });
  await settle();
};
const undoKey = async (target: EventTarget = document.body) => { await key(target, { key: "z", ctrlKey: true }); await settle(); };

it("Undo takes back a duplicate and a new folder, newest first, and leaves one that was written in", async () => {
  await mount({ "README.md": "# Hello", "old.md": "o" });
  const z = async () => { await key(root.querySelector('[role="listbox"]'), { key: "z", ctrlKey: true }); await settle(); };
  await enter("old.md");
  await opened("old.md");
  await press(moreRow(root, "Move to Trash"));
  await settle();
  await enter("README.md");
  await opened("README.md");
  await press(moreRow(root, "Duplicate"));
  await settle();
  expect(sdk.toast).toHaveBeenLastCalledWith("Duplicated as README 2.md.", "Undo");
  await press(moreRow(root, "New folder"));
  await write(field(modal("New folder"), "Name"), "Plans");
  await press(buttonIn(modal("New folder"), "Create folder"));
  await settle();
  await z();
  expect(rows()).toEqual(["README 2.md", "README.md"]);
  await pressUndo();
  expect(rows()).toEqual(["README.md"]);
  await z();
  expect(rows()).toEqual(["old.md", "README.md"]);

  await enter("old.md");
  await opened("old.md");
  await press(moreRow(root, "Duplicate"));
  await settle();
  const copy = disk.fake.files.get("old 2.md");
  if (!copy) throw new Error("no copy");
  copy.content = "much more"; copy.mtime = 999;
  await pressUndo();
  expect(disk.fake.files.get("old 2.md")?.content).toBe("much more");
  expect(root.textContent).toContain("“old 2.md” changed since, so it was left as it is.");
});

it("Undo on the Trash line puts the file back and opens it again", async () => {
  await mount({ "README.md": "# Hello", "notes/a.md": "a" });
  await opened("README.md");
  await press(moreRow(root, "Move to Trash"));
  await settle();
  expect(rows()).toEqual(["notes"]);
  expect(sdk.toast).toHaveBeenLastCalledWith("Moved README.md to Trash", "Undo");
  await pressUndo();
  expect(disk.fake.files.get("README.md")?.content).toBe("# Hello");
  expect(rows()).toEqual(["notes", "README.md"]);
  expect(toasts()).toContain("Put back README.md");
  await opened("README.md");
  // Pressed once more there is nothing behind it, and it says so.
  await pressUndo();
  expect(toasts().at(-1)).toBe("There is nothing left to undo here.");
});

it("Ctrl+Z takes back a rename and then the move before it, one press each", async () => {
  await mount({ "README.md": "mine", "archive/README.md": "theirs" });
  await opened("README.md");
  await press(moreRow(root, "Move to…"));
  await settle();
  await press(buttonIn(modal("Move README.md"), "archive"));
  await settle();
  await press(buttonIn(modal("Move README.md"), "Move here"));
  await settle();
  expect(disk.fake.files.get("archive/README 2.md")?.content).toBe("mine");
  await press(moreRow(root, "Rename file"));
  await write(field(modal("Rename README 2.md"), "Name"), "mine.md");
  await press(buttonIn(modal("Rename README 2.md"), "Rename"));
  await settle();
  expect(sdk.toast).toHaveBeenLastCalledWith("Renamed to archive/mine.md", "Undo");
  await undoKey();
  expect(disk.fake.files.get("archive/README 2.md")?.content).toBe("mine");
  expect(toasts().at(-1)).toBe("Renamed back to README 2.md");
  await undoKey();
  expect(disk.fake.files.get("README.md")?.content).toBe("mine");
  expect(disk.fake.files.get("archive/README.md")?.content).toBe("theirs");
  expect(toasts().at(-1)).toBe("Moved README.md back to the workspace folder");
  expect(root.querySelector(".preview-title h2")?.textContent).toBe("README.md");
});

it("leaves Ctrl+Z to the text while a person is typing", async () => {
  await mount({ "README.md": "# Hello", "b.md": "b" });
  await opened("b.md");
  await press(moreRow(root, "Move to Trash"));
  await settle();
  await undoKey(root.querySelector('input[aria-label="Filter and search workspace files"]') ?? undefined);
  expect(disk.fake.files.has("b.md")).toBe(false);
});

it("takes a move back without losing an edit that is not saved", async () => {
  await mount({ "README.md": "# Hello", "archive/k.md": "k" });
  await opened("README.md");
  await press(moreRow(root, "Move to…"));
  await settle();
  await press(buttonIn(modal("Move README.md"), "archive"));
  await settle();
  await press(buttonIn(modal("Move README.md"), "Move here"));
  await settle();
  await press(buttonIn(root, "Edit"));
  await write(root.querySelector<HTMLTextAreaElement>("textarea"), "# Changed");
  await pressUndo();
  expect(disk.fake.files.get("README.md")?.content).toBe("# Hello");
  expect(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit README.md"]')?.value).toBe("# Changed");
});

it("says why an undo did not work and leaves everything where it is", async () => {
  await mount({ "README.md": "# Hello", "b.md": "b" });
  await opened("b.md");
  await press(moreRow(root, "Rename file"));
  await write(field(modal("Rename b.md"), "Name"), "c.md");
  await press(buttonIn(modal("Rename b.md"), "Rename"));
  await settle();
  disk.fake.files.set("b.md", { content: "someone else's", kind: "file", mtime: 5 });
  await pressUndo();
  expect(root.querySelector('.error-note, [role="alert"]')?.textContent).toContain('Undo did not finish. "b.md" already exists in this folder.');
  expect(disk.fake.files.get("c.md")?.content).toBe("b");
  expect(disk.fake.files.get("b.md")?.content).toBe("someone else's");
});

// happy-dom has no drag handlers on elements, and Preact asks for them before it settles on an event's name.
for (const name of ["ondragover", "ondragleave", "ondrop"]) if (!(name in HTMLElement.prototype)) Object.defineProperty(HTMLElement.prototype, name, { value: null, writable: true, configurable: true });
const pickFiles = async (...files: File[]) => {
  const input = root.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("missing the file field");
  Object.defineProperty(input, "files", { value: files, configurable: true });
  await act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await settle();
};
const drag = async (type: string, target: Element | null | undefined, files: File[] = [], types = ["Files"]) => {
  const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer: { types, files, items: [], dropEffect: "none" } });
  await act(() => { target?.dispatchEvent(event); });
  await settle();
  return event;
};
const optionRow = (name: string) => [...root.querySelectorAll('[role="option"]')].find((r) => r.querySelector(".file-name")?.textContent === name);

it("adds a file from this computer to the open folder, shows it, and one Undo takes it to Trash", async () => {
  await mount({ "README.md": "# Hello", "Plans/a.md": "a" });
  expect(moreRow(root, "Add files…")).not.toBeNull();
  await pickFiles(new File(["mine"], "README.md"));
  expect(disk.fake.files.get("README.md")?.content).toBe("# Hello");
  expect(disk.fake.files.get("README 2.md")?.content).toBe("mine");
  expect(sdk.toast).toHaveBeenLastCalledWith("Added README 2.md, because README.md is in use", "Undo");
  await opened("README 2.md");
  await pressUndo();
  expect(rows()).toEqual(["Plans", "README.md"]);
  expect(toasts().at(-1)).toBe("Moved README 2.md to Trash");
  await press(moreRow(root, "Open Trash"));
  await settle();
  expect(buttonIn(document.body, "Put back README 2.md")).not.toBeNull();
});

it("a drop on a folder's row adds the files there, says so first, and one Undo takes them all back", async () => {
  await mount({ "README.md": "# Hello", "Plans/a.md": "a" });
  const over = await drag("dragover", optionRow("Plans")?.querySelector(".file-name"));
  expect(over.defaultPrevented).toBe(true);
  expect(root.querySelector(".add-drop")?.textContent).toBe("Add to Plans");
  await drag("dragover", root.querySelector(".preview-column"));
  expect(root.querySelector(".add-drop")?.textContent).toBe("Add to the workspace folder");
  await drag("drop", optionRow("Plans"), [new File(["1"], "one.txt"), new File(["2"], "two.txt"), new File(["k"], "id.key")]);
  expect(root.querySelector(".add-drop")).toBeNull();
  expect(disk.fake.files.get("Plans/one.txt")?.content).toBe("1");
  expect(sdk.toast).toHaveBeenLastCalledWith("Added 2 files to Plans", "Undo");
  expect(root.querySelector(".error-note")?.textContent).toBe("Error: id.key was not added. Secret or private-key files are blocked.");
  await pressUndo();
  expect([...disk.fake.files.keys()].filter((p) => p.startsWith("Plans/"))).toEqual(["Plans/a.md"]);
});

it("a dropped folder comes with what is in it, and one Undo takes all of it back", async () => {
  await mount({ "README.md": "# Hello", "Plans/a.md": "a" });
  const entry = (name: string, inside?: unknown[]) => ({ name, isDirectory: !!inside, file: (yes: (f: File) => void) => yes(new File([name], name)),
    // A hundred at a time in a browser, and nothing at the end.
    createReader: () => { const left = [...inside ?? []]; return { readEntries: (yes: (some: unknown[]) => void) => yes(left.splice(0, 2)) }; } });
  const trip = entry("Trip", [entry("one.txt"), entry("two.txt"), entry("Day 1", [entry("three.txt")])]);
  const event = Object.assign(new Event("drop", { bubbles: true, cancelable: true }), { dataTransfer: { types: ["Files"], files: [], items: [{ kind: "file", getAsFile: () => new File([], "Trip"), webkitGetAsEntry: () => trip }], dropEffect: "none" } });
  await act(() => { optionRow("Plans")?.dispatchEvent(event); });
  await vi.waitFor(async () => { await settle(); expect(disk.fake.files.size).toBe(5); });
  expect([...disk.fake.files.keys()].filter((p) => p.startsWith("Plans/")).sort()).toEqual(["Plans/Trip/Day 1/three.txt", "Plans/Trip/one.txt", "Plans/Trip/two.txt", "Plans/a.md"]);
  expect(sdk.toast).toHaveBeenLastCalledWith("Added Trip with 3 files to Plans", "Undo");
  await pressUndo();
  expect([...disk.fake.files.keys()].filter((p) => p.startsWith("Plans/"))).toEqual(["Plans/a.md"]);
});

it("leaves a drag that holds no files alone, and keeps an edit that is not saved when a file is added", async () => {
  await mount({ "README.md": "# Hello" });
  expect((await drag("dragover", root.querySelector("main"), [], ["text/plain"])).defaultPrevented).toBe(false);
  await opened("README.md");
  await press(buttonIn(root, "Edit"));
  await write(root.querySelector<HTMLTextAreaElement>("textarea"), "# Changed");
  await pickFiles(new File(["b"], "b.md"));
  expect(disk.fake.files.get("b.md")?.content).toBe("b");
  expect(root.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("# Changed");
});

const findField = () => root.querySelector<HTMLInputElement>('input[aria-label="Find in this file"]');
const count = () => root.querySelector(".find-count")?.textContent;

it("finds words in the open file with Ctrl+F, steps round them, and Escape hands focus back", async () => {
  await mount({ "README.md": "plan a\nPlan b\nplan c", "b.md": "b" });
  await enter("README.md");
  await opened("README.md");
  await key(document.body, { key: "f", ctrlKey: true });
  await settle();
  expect(document.activeElement).toBe(findField());
  await write(findField(), "plan");
  await settle();
  expect(count()).toBe("1 of 3");
  await key(findField() ?? document.body, { key: "Enter" });
  expect(count()).toBe("2 of 3");
  await press(buttonIn(root, "Previous match"));
  await press(buttonIn(root, "Previous match"));
  expect(count()).toBe("3 of 3");
  await write(findField(), "nowhere");
  await settle();
  expect(count()).toBe("No matches");
  expect(buttonIn(root, "Next match")?.disabled).toBe(true);
  await key(findField() ?? document.body, { key: "Escape" });
  await settle();
  expect(findField()).toBeNull();
  expect(root.querySelector(".preview-column")?.contains(document.activeElement)).toBe(true);
});

it("a file found by its text opens at the words, with focus left where it was; one found by name does not", async () => {
  await mount({ "README.md": "# Hello", "docs/trip.md": "Pack light.\nMuseum tickets", "docs/museum.md": "x" });
  await opened("README.md");
  await write(root.querySelector<HTMLInputElement>('input[aria-label="Filter and search workspace files"]'), "museum");
  await vi.waitFor(() => expect(rows().sort()).toEqual(["museum.md", "trip.md"]));
  await enter("trip.md");
  await opened("trip.md");
  expect(findField()?.value).toBe("museum");
  expect(count()).toBe("1 of 1");
  expect(document.activeElement).not.toBe(findField());
  await enter("museum.md");
  await opened("museum.md");
  expect(findField()).toBeNull();
});

it("offers no find while a file is edited, and none for a file without text", async () => {
  await mount({ "README.md": "# Hello", "x.pdf": "%PDF" });
  await opened("README.md");
  expect(moreRow(root, "Find in this file")).not.toBeNull();
  await press(buttonIn(root, "Edit"));
  await key(document.body, { key: "f", ctrlKey: true });
  expect(findField()).toBeNull();
  await press(buttonIn(root, "Cancel"));
  await enter("x.pdf");
  await key(document.body, { key: "f", ctrlKey: true });
  expect(findField()).toBeNull();
});

it("says where a file is only when it is not in the folder on screen, and lists headings only when there are several", async () => {
  await mount({ "Trip/plan.md": "# Plan\n\nPack light", "Trip/days.md": "# One\n\n## Two", "a.md": "a" });
  await enter("Trip");
  await enter("plan.md");
  const where = () => root.querySelector(".preview-path");
  expect(where()?.textContent).toBe("Trip/plan.md");
  expect(where()?.hasAttribute("hidden")).toBe(true);
  expect(root.querySelector(".outline")).toBeNull();
  await enter("days.md");
  expect(root.querySelectorAll(".outline button")).toHaveLength(2);
  await press(buttonIn(root.querySelector("nav"), "Workspace"));
  await settle();
  const field = root.querySelector<HTMLInputElement>('[role="combobox"]');
  if (!field) throw new Error("no search field");
  await act(() => { field.value = "pack"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await vi.waitFor(() => expect(root.querySelector(".file-sub mark")?.textContent).toBe("Pack"));
  await enter("plan.md");
  expect(where()?.hasAttribute("hidden")).toBe(false);
  expect(where()?.firstChild?.textContent).toBe("Trip");
});

const dragRow = async (name: string, over: Element | null | undefined, drop = true) => {
  const data = new Map<string, string>();
  const dataTransfer = { setData: (type: string, value: string) => { data.set(type, value); }, get types() { return [...data.keys()]; }, files: [], items: [], effectAllowed: "all", dropEffect: "none" };
  const send = async (type: string, target: Element | null | undefined) => {
    const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer });
    await act(() => { target?.dispatchEvent(event); });
    return event;
  };
  // happy-dom has no `ondragstart`, so Preact listens there for the name as it is written in the view.
  await send("ondragstart" in root ? "dragstart" : "DragStart", optionRow(name));
  const taken = (await send("dragover", over)).defaultPrevented;
  const words = root.querySelector(".drag-move")?.textContent;
  if (drop) await send("drop", over);
  await send("dragend", optionRow(name));
  await settle();
  return { taken, words, data };
};

it("moves a file by dragging its row onto a folder, and Undo brings it back", async () => {
  await mount({ "README.md": "# Hello", "notes.md": "n", "Plans/a.md": "a" });
  const { taken, words, data } = await dragRow("notes.md", optionRow("Plans")?.querySelector(".file-name"));
  expect(taken).toBe(true);
  expect(words).toBe("Move to Plans");
  expect(JSON.stringify([...data])).not.toContain("notes");
  expect(disk.fake.files.has("notes.md")).toBe(false);
  expect(disk.fake.files.get("Plans/notes.md")?.content).toBe("n");
  expect(sdk.toast).toHaveBeenLastCalledWith("Moved to Plans/notes.md", "Undo");
  expect(root.querySelector(".drag-move")).toBeNull();
  await pressUndo();
  expect(disk.fake.files.get("notes.md")?.content).toBe("n");
});

it("moves a file up by dragging it onto a folder's name in the path", async () => {
  await mount({ "Plans/a.md": "a", "Plans/b.md": "b" });
  await enter("Plans");
  const { words } = await dragRow("a.md", buttonIn(root.querySelector("nav"), "Workspace"));
  expect(words).toBe("Move to the workspace folder");
  expect(disk.fake.files.get("a.md")?.content).toBe("a");
  expect(rows()).toEqual(["b.md"]);
});

it("takes no drop on a file, on the folder itself or where the item is already", async () => {
  await mount({ "README.md": "# Hello", "notes.md": "n", "Plans/a.md": "a" });
  expect((await dragRow("notes.md", optionRow("README.md"))).taken).toBe(false);
  expect((await dragRow("Plans", optionRow("Plans"))).taken).toBe(false);
  expect((await dragRow("notes.md", buttonIn(root.querySelector("nav"), "Workspace"))).taken).toBe(false);
  expect([...disk.fake.files.keys()].sort()).toEqual(["Plans/a.md", "README.md", "notes.md"]);
  expect(sdk.toast).not.toHaveBeenCalled();
});

const text = () => root.querySelector<HTMLTextAreaElement>("textarea");
const inText = async (name: string) => { await act(async () => { text()?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); }); await settle(); };

it("saves the edits and goes on to the file that was pressed, in one step", async () => {
  await mount({ "a.md": "# A", "b.md": "# B" });
  await opened("a.md");
  await press(buttonIn(root, "Edit"));
  expect(root.querySelector(".unsaved")).toBeNull();
  await write(text(), "# A longer");
  expect(root.querySelector(".preview-meta")?.textContent).toContain("Edits not saved yet");
  await press(optionRow("b.md") as HTMLElement | undefined);
  await press(buttonIn(modal("Save your changes?"), "Save"));
  await settle();
  await opened("b.md");
  expect(disk.fake.files.get("a.md")?.content).toBe("# A longer");
  expect([text(), modal("Save your changes?")]).toEqual([null, null]);
});

it("stays with the edits when they could not be saved", async () => {
  await mount({ "a.md": "# A", "b.md": "# B" });
  await opened("a.md");
  await press(buttonIn(root, "Edit"));
  await write(text(), "# A longer");
  const file = disk.fake.files.get("a.md");
  if (file) file.content = "# Changed by somebody";
  await press(optionRow("b.md") as HTMLElement | undefined);
  await press(buttonIn(modal("Save your changes?"), "Save"));
  await settle();
  expect(text()?.value).toBe("# A longer");
  expect(root.querySelector(".preview-title h2")?.textContent).toBe("a.md");
  expect(disk.fake.files.get("a.md")?.content).toBe("# Changed by somebody");
});

it("leaves an edit with Escape, and asks first once something was typed", async () => {
  await mount({ "a.md": "# A" });
  await opened("a.md");
  await press(buttonIn(root, "Edit"));
  await inText("Escape");
  expect([text(), modal("Save your changes?")]).toEqual([null, null]);
  await press(buttonIn(root, "Edit"));
  await write(text(), "# A longer");
  await inText("Escape");
  expect(text()?.value).toBe("# A longer");
  await press(buttonIn(modal("Save your changes?"), "Save"));
  await settle();
  expect([text(), disk.fake.files.get("a.md")?.content]).toEqual([null, "# A longer"]);
});

it("goes on with a list at Enter, and brings the text to a heading that is pressed", async () => {
  await mount({ "a.md": "# A\n\n- [x] one\n\n## B\n" });
  await opened("a.md");
  await press(buttonIn(root, "Edit"));
  text()?.setSelectionRange(14, 14);
  await inText("Enter");
  expect(text()?.value).toBe("# A\n\n- [x] one\n- [ ] \n\n## B\n");
  await write(text(), "# A\n\n## Before\n\n## B\n");
  await press(buttonIn(root.querySelector('nav[aria-label="Markdown outline"]'), "Before"));
  expect([text()?.selectionStart, document.activeElement === text()]).toEqual([5, true]);
});

it("asks about unsaved edits before a dragged file is moved", async () => {
  await mount({ "README.md": "# Hello", "Plans/a.md": "a" });
  await opened("README.md");
  await press(buttonIn(root, "Edit"));
  await write(root.querySelector<HTMLTextAreaElement>("textarea"), "# Changed");
  await dragRow("README.md", optionRow("Plans"));
  expect(document.body.textContent).toContain("Save your changes?");
  expect(disk.fake.files.get("README.md")?.content).toBe("# Hello");
  await press(buttonIn(document.body, "Keep editing"));
  expect(root.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("# Changed");
});

it("opens a folder that is held over for a moment, takes the file there, and goes back when the drag is given up", async () => {
  await mount({ "notes.md": "n", "Plans/2026/a.md": "a", "Plans/b.md": "b" });
  const data = new Map<string, string>();
  const dataTransfer = { setData: (type: string, value: string) => { data.set(type, value); }, get types() { return [...data.keys()]; }, files: [], items: [], effectAllowed: "all", dropEffect: "none" };
  const send = async (type: string, target: Element | Document | null | undefined) => { await act(() => { target?.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer })); }); };
  const start = () => send("ondragstart" in root ? "dragstart" : "DragStart", optionRow("notes.md"));
  const opening = () => [...root.querySelectorAll("[data-opening]")].map((r) => r.querySelector(".file-name")?.textContent);
  await start();
  await send("dragover", optionRow("Plans"));
  expect(opening()).toEqual(["Plans"]);
  // Passed over, it stays shut.
  await send("dragover", optionRow("notes.md"));
  expect(opening()).toEqual([]);
  await send("dragover", optionRow("Plans"));
  await vi.waitFor(() => expect(rows()).toEqual(["2026", "b.md"]), { timeout: 3000 });
  // Given up: the row it began with is gone from the page, so the end of the drag is heard by the document.
  await send("dragend", document);
  await vi.waitFor(() => expect(rows()).toEqual(["Plans", "notes.md"]));
  expect(disk.fake.files.has("notes.md")).toBe(true);
  expect(root.querySelector(".drag-move")).toBeNull();

  await start();
  await send("dragover", optionRow("Plans"));
  await vi.waitFor(() => expect(rows()).toEqual(["2026", "b.md"]), { timeout: 3000 });
  // Beside the folders in there is the folder itself.
  await send("dragover", optionRow("b.md"));
  expect(root.querySelector(".drag-move")?.textContent).toBe("Move to Plans");
  await send("drop", optionRow("b.md"));
  await settle();
  expect(disk.fake.files.get("Plans/notes.md")?.content).toBe("n");
  await vi.waitFor(() => expect(rows()).toEqual(["2026", "b.md", "notes.md"]));
});

const boxes = () => [...root.querySelectorAll<HTMLInputElement>('.pv-page input[type="checkbox"]')];
const pressBox = async (label: string) => { await act(async () => { boxes().find((b) => b.getAttribute("aria-label") === label)?.click(); }); await settle(); };

it("ticks a task on the page with one press, changes only that line of the file, and takes the tick away again", async () => {
  const text = "# Trip\r\n\r\nNot a box: [ ]\r\n\r\n- [ ] Book **the** train\r\n  1. [x] Ask Mina\r\n\r\n> * [ ] Pack\r\n";
  await mount({ "trip.md": text });
  const now = () => disk.fake.files.get("trip.md")?.content;
  expect(boxes().map((b) => [b.getAttribute("aria-label"), b.checked, b.disabled])).toEqual([["Book the train", false, false], ["Ask Mina", true, false], ["Pack", false, false]]);
  await pressBox("Book the train");
  expect(now()).toBe(text.replace("- [ ] Book", "- [x] Book"));
  expect(boxes().map((b) => b.checked)).toEqual([true, true, false]);
  await pressBox("Ask Mina"); await pressBox("Pack"); await pressBox("Book the train");
  expect(now()).toBe(text.replace("[x] Ask", "[ ] Ask").replace("[ ] Pack", "[x] Pack"));
  // Pressing again is the way back, so a list of ticks does not push out the checkpoints of real edits.
  expect((await worker["files.checkpoint.list.v1"]({ path: "trip.md" }, disk.fake.ctx)).checkpoints).toEqual([]);
});

it("does not tick over a file that changed on disk, and says so", async () => {
  await mount({ "trip.md": "- [ ] Book\n" });
  const file = disk.fake.files.get("trip.md");
  if (file) file.content = "- [ ] Book a boat\n";
  await pressBox("Book");
  expect(disk.fake.files.get("trip.md")?.content).toBe("- [ ] Book a boat\n");
  expect(boxes().map((b) => b.checked)).toEqual([false]);
  expect(root.textContent).toContain("The file changed since you opened it.");
});

it.each(["ideas.md", "groceries"])("opens the new file %s ready to write in", async (name) => {
  await mount({ "README.md": "r" });
  await press(root.querySelector<HTMLElement>('[aria-label="New file"]'));
  await write(field(modal("New file"), "Name"), name);
  await press(buttonIn(modal("New file"), "Create file"));
  await settle();
  const text = root.querySelector("textarea");
  expect([text?.getAttribute("aria-label"), document.activeElement === text]).toEqual([`Edit ${name}`, true]);
  // Left as it is, it says that it is empty, and has the way back in.
  await press(buttonIn(root, "Cancel"));
  expect(root.querySelector(".preview-column")?.textContent).toContain("This file is empty");
  expect(buttonIn(root, "Write in it")).not.toBeNull();
});

/** Ctrl+V, as the browser tells of it: with what the clipboard holds. */
const paste = async (text: string, files: File[] = [], html = "") => {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { files, getData: (type: string) => type === "text/plain" ? text : type === "text/html" ? html : "" } });
  await act(() => { (document.activeElement ?? document.body).dispatchEvent(event); });
  await settle();
  return event;
};
const onList = async (letter: string) => { await key(root.querySelector('[role="listbox"]'), { key: letter, ctrlKey: true }); await settle(); };
const intoFolder = async (name: string) => { await enter(name); await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe(name)); await settle(); };

it("copies a file with Ctrl+C and pastes it with Ctrl+V, here and in another folder, and Undo takes the last one away", async () => {
  await mount({ "README.md": "# Hello", "archive/k.md": "k" });
  const wrote = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await enter("README.md");
  await opened("README.md");
  await onList("c");
  expect(wrote).toHaveBeenCalledWith("README.md");
  await paste("README.md");
  expect(disk.fake.files.get("README 2.md")?.content).toBe("# Hello");
  await intoFolder("archive");
  await paste("README.md");
  expect(disk.fake.files.get("archive/README.md")?.content).toBe("# Hello");
  expect(root.textContent).toContain("Copied 1 item to “archive”.");
  await onList("z");
  expect(disk.fake.files.has("archive/README.md")).toBe(false);
  expect(disk.fake.files.has("README 2.md")).toBe(true);
  // Something else was copied since: that is what a paste is about now.
  expect((await paste("some words")).defaultPrevented).toBe(false);
  expect(disk.fake.files.has("archive/README.md")).toBe(false);
  wrote.mockRestore();
});

it("cuts a file, which stays until it is pasted in another folder, and then moves once", async () => {
  await mount({ "README.md": "mine", "archive/README.md": "theirs" });
  const wrote = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await enter("README.md");
  await opened("README.md");
  // Words selected on the page are what Ctrl+C is about.
  const name = root.querySelector(".preview-title h2");
  if (name) document.getSelection()?.selectAllChildren(name);
  await onList("c");
  expect(wrote).not.toHaveBeenCalled();
  document.getSelection()?.removeAllRanges();
  await onList("x");
  expect(disk.fake.files.has("README.md")).toBe(true);
  await paste("README.md");
  expect(toasts()).toContain("It is already in this folder. Go to another one to paste there.");
  await intoFolder("archive");
  await paste("README.md");
  expect(disk.fake.files.has("README.md")).toBe(false);
  expect(disk.fake.files.get("archive/README.md")?.content).toBe("theirs");
  expect(disk.fake.files.get("archive/README 2.md")?.content).toBe("mine");
  expect((await paste("README.md")).defaultPrevented).toBe(false);
  wrote.mockRestore();
});

it("adds files that were copied outside Mini, and leaves a paste into a field alone", async () => {
  await mount({ "README.md": "# Hello" });
  const photo = new File(["pixels"], "README.md");
  root.querySelector<HTMLElement>('[role="listbox"]')?.focus();
  expect((await paste("a\tb", [photo], "<table></table>")).defaultPrevented).toBe(false);
  expect((await paste("", [photo])).defaultPrevented).toBe(true);
  await vi.waitFor(() => expect(disk.fake.files.has("README 2.md")).toBe(true));
  expect(disk.fake.files.get("README.md")?.content).toBe("# Hello");
  root.querySelector<HTMLInputElement>(".search-row input")?.focus();
  expect((await paste("", [photo])).defaultPrevented).toBe(false);
});
