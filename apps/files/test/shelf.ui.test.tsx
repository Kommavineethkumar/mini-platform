// @vitest-environment happy-dom
// Shared files (Labs), as Amy meets it: the view runs against the real worker on a fake disk, and shares one set of rooms with Ben.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { copyRoom, MAX_SHARED_BYTES, newToken, piecesFor, sha256, type SharedFile, SHELF_ROOM, splitPieces, pieceId, talkRoom } from "../src/shelf/shelf";
import { fakeCtx } from "./fake-ctx";
import { type FakeClient, FakeRooms, type FakeScope } from "./fake-rooms";
import { closeMore, menuItem, openMore, press } from "./menus";

const place = vi.hoisted(() => ({ folder: true }));
const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
vi.mock("../src/api", async () => {
  const { default: worker } = await import("../src/worker");
  const ctx = () => disk.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      list: async (path = "", includeHidden = false) => !place.folder ? Promise.reject(Object.assign(new Error("No folder"), { code: "forbidden", detail: { reason: "no_workspace_folder", unboundWorkspace: "ws1" } })) : worker["files.list.v1"]({ path, includeHidden }, ctx()),
      search: (query: string, path = "") => worker["files.search.v1"]({ query, path }, ctx()),
      read: (path: string, options?: { trackRecent?: boolean }) => worker["files.read.v1"]({ path, ...options }, ctx()),
      write: (path: string, content: string, expectedRevision: string) => worker["files.write.v1"]({ path, content, expectedRevision }, ctx()),
      rename: (path: string, name: string) => worker["files.rename.v1"]({ path, name }, ctx()),
      checkpoints: (path?: string) => worker["files.checkpoint.list.v1"](path ? { path } : {}, ctx()),
      recent: () => worker["files.widget.recent.v1"]({ limit: 20 }, ctx()),
      bookmarks: () => worker["files.bookmark.list.v1"](undefined, ctx()),
      trashItem: (path: string) => worker["files.trash.v1"]({ path }, ctx()),
      trash: () => worker["files.trash.list.v1"](undefined, ctx()),
    },
  };
});
const sdk = vi.hoisted(() => ({
  toast: vi.fn(), settings: {} as Record<string, unknown>, context: { workspace: "fixture" }, params: {} as Record<string, unknown>,
  listeners: new Map<string, Set<(value: unknown) => void>>(), collab: undefined as unknown, handlers: new Map<string, unknown>(),
}));
vi.mock("@mini/sdk", () => {
  const cap = (capability: string, op: string, args: unknown) => disk.fake.ctx.cap<{ entries: unknown[]; content: string; value: unknown; keys: string[] }>(capability, op, args);
  return { mini: {
    get context() { return sdk.context; }, get settings() { return sdk.settings; }, get collab() { return sdk.collab; },
    view: { get params() { return sdk.params; }, slot: "full-page" },
    on: (event: string, fn: (value: unknown) => void) => { const all = sdk.listeners.get(event) ?? new Set(); sdk.listeners.set(event, all.add(fn)); return () => { all.delete(fn); }; },
    handle: (id: string, fn: unknown) => { sdk.handlers.set(id, fn); return () => {}; },
    cap, intents: { send: async () => ({ ok: true }) },
    fs: {
      watch: async () => () => {}, stat: (path: string) => cap("host.fs", "stat", { path }), list: async (path: string) => (await cap("host.fs", "list", { path })).entries,
      read: async (path: string, o?: { encoding?: string }) => (await cap("host.fs", "read", { path, ...o })).content,
    },
    ui: { setTitle: () => {}, toast: sdk.toast, toastError: () => {} },
    // The page and the worker share one store, as they do in Mini.
    kv: {
      get: async (key: string) => (await cap("storage.kv", "get", { key })).value ?? undefined,
      set: (key: string, value: unknown) => cap("storage.kv", "set", { key, value }),
      delete: (key: string) => cap("storage.kv", "delete", { key }), list: async (prefix: string) => (await cap("storage.kv", "list", { prefix })).keys,
    },
  } };
});
const size = { width: 1000 };
globalThis.ResizeObserver = class { constructor(private cb: (entries: unknown[]) => void) {} observe() { this.cb([{ contentRect: size }]); } disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
let server: FakeRooms, amy: FakeClient;
const AMY = { id: "u-amy", name: "Amy" }, BEN = { id: "u-ben", name: "Ben" };
afterEach(async () => { await act(() => render(null, root)); sdk.toast.mockClear(); sdk.settings = {}; sdk.params = {}; sdk.context = { workspace: "fixture" }; size.width = 1000; });
const settle = async (turns = 8) => { for (let i = 0; i < turns; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const FILES = { "Budget.csv": "Item,Cost\nPaper,40\n", "Plan.md": "# Plan\n\nMeet <b>Ben</b>\n", "docs/Notes.txt": "one\ntwo\n", ".env": "SECRET=1", "server.txt": "hello" };

async function mount({ on = true, files = FILES as Record<string, string>, scope = {} as Partial<FakeScope>, rooms = new FakeRooms(), params = {} as Record<string, unknown>, folder = true } = {}) {
  place.folder = folder;
  sdk.settings = on ? { labsShelf: true } : {};
  sdk.params = params;
  server = rooms;
  amy = server.client(AMY, scope);
  sdk.collab = amy.collab;
  disk.fake = fakeCtx(files);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector(folder ? '[role="listbox"][aria-label="Files and folders"]' : "[data-no-folder]")).not.toBeNull());
  await settle();
}
/** Ben shares a file, as his own Mini would. */
async function bens(name: string, words: string, over: Partial<SharedFile> = {}, by = BEN.id): Promise<SharedFile> {
  const bytes = new TextEncoder().encode(words), id = newToken(), copy = newToken();
  const file: SharedFile = { v: 1, id, name, size: bytes.length, by: BEN, at: server.clock, updatedAt: server.clock, version: 1, sha256: await sha256(bytes), pieces: piecesFor(bytes.length), copy, ...over };
  splitPieces(bytes).forEach((d, i) => { server.put("ws1", copyRoom(file.copy), pieceId(i), { d }, by); });
  server.put("ws1", SHELF_ROOM, file.id, file, by);
  return file;
}
const row = (name: string) => [...root.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')].find((el) => el.querySelector(".file-name")?.textContent === name) ?? null;
const share = () => [...document.body.querySelectorAll<HTMLElement>(".mini-dialog")].find((d) => d.textContent?.includes("Share with")) ?? null;
const sheet = () => [...document.body.querySelectorAll<HTMLElement>(".mini-sheet")].find((d) => d.querySelector(".dh")?.textContent?.startsWith("Shared files")) ?? null;
const button = (scope: ParentNode | null, text: string) => [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text) ?? null;
const type = async (field: HTMLInputElement | HTMLTextAreaElement | null, value: string) => { await act(() => { if (!field) throw new Error("no field"); field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); }); };
const openShare = async (name: string) => { await press(row(name)); await settle(); await openMore(root, "file"); await press(menuItem("Share with Acme…")); await settle(); };
const openShelf = async () => { await openMore(root); await press(menuItem("Shared files")); await settle(); };
const names = () => [...(sheet()?.querySelectorAll(".shelf-row strong") ?? [])].map((el) => el.textContent);
const pick = async (name: string) => { await press([...(sheet()?.querySelectorAll<HTMLElement>(".shelf-row") ?? [])].find((el) => el.querySelector("strong")?.textContent === name)); await settle(); };
const pane = () => sheet()?.querySelector<HTMLElement>(".shelf-pane") ?? null;
const everything = () => JSON.stringify([...server.rooms].map(([at, room]) => [at, [...room]]));

it("does not exist while the switch is off, and opens no room", async () => {
  await mount({ on: false });
  await openMore(root);
  expect(menuItem("Open Trash")).not.toBeNull();
  expect(menuItem("Shared files")).toBeNull();
  await closeMore(root);
  await press(row("Plan.md")); await settle();
  await openMore(root, "file");
  expect(menuItem("Share with Acme…")).toBeNull();
  expect(server.opened).toEqual([]);
});

it("does not exist in a personal workspace", async () => {
  await mount({ scope: { kind: "personal", key: "personal:ws1", self: undefined } });
  await openMore(root);
  expect(menuItem("Shared files")).toBeNull();
  expect(server.opened).toEqual([]);
});

it("says what goes, sends nothing before Share file, and then shares a copy without its folder", async () => {
  await mount();
  await openShare("Plan.md");
  expect(share()?.textContent).toContain("Plan.md");
  expect(share()?.textContent).toContain("Everyone who can open Acme will see this copy");
  await type(share()?.querySelector("input") ?? null, "Is Tuesday right?");
  await settle();
  expect(everything()).not.toContain("Plan");
  expect(everything()).not.toContain("Tuesday");

  await press(button(share(), "Share file")); await settle(20);
  expect(share()).toBeNull();
  expect(sdk.toast).toHaveBeenCalledWith("Shared Plan.md with Acme");
  const [listed] = [...server.room("ws1", SHELF_ROOM).values()].map((e) => e.value as SharedFile);
  expect(listed).toMatchObject({ name: "Plan.md", why: "Is Tuesday right?", by: AMY, version: 1 });
  expect(disk.fake.files.get("Plan.md")?.content).toBe(FILES["Plan.md"]);

  // The same file again: the dialog points at the copy that is there.
  await openMore(root, "file"); await press(menuItem("Share with Acme…")); await settle();
  await press(button(share(), "Look at that copy")); await settle();
  expect(pane()?.textContent).toContain("You shared this");
  expect(pane()?.textContent).toContain("Is Tuesday right?");
});

it("shows what a teammate shares while the list is open, marks it, and draws it as text and never as HTML", async () => {
  await mount();
  await openShelf();
  expect(sheet()?.textContent).toContain("Nothing shared yet");
  await act(async () => { await bens("Agenda.md", "# Agenda\n\n<img src=x onerror=alert(1)> [notes](docs/Notes.txt)", { why: "For Monday" }); });
  await settle();
  expect(names()).toEqual(["Agenda.md"]);
  expect(sheet()?.querySelector(".shelf-row")?.textContent).toContain("Ben");
  expect(sheet()?.querySelector(".shelf-mark")?.textContent).toBe("New");
  expect(sheet()?.querySelector('[role="status"]')?.textContent).toBe("Ben shared Agenda.md");
  await pick("Agenda.md");
  expect(pane()?.querySelector(".pv-page h1")?.textContent).toBe("Agenda");
  expect(pane()?.querySelector("img")).toBeNull();
  expect(pane()?.textContent).toContain("<img src=x");
  // A link to a file would point into this person's own folder.
  expect([...(pane()?.querySelectorAll(".pv-link") ?? [])]).toEqual([]);
  // Nothing of what was looked at stays on this device.
  expect([...disk.fake.store.keys()].filter((k) => k.includes("shelf-copy"))).toEqual([]);

  // Looked at once, it is not new the next time.
  await press(button(sheet(), "Close")); await settle();
  await openShelf();
  expect(sheet()?.querySelector(".shelf-mark")).toBeNull();
});

it("saves a copy under a free name, can undo it, and says when there is a newer one", async () => {
  await mount();
  const file = await bens("Budget.csv", "Item,Cost\nPaper,55\n");
  await openShelf(); await pick("Budget.csv");
  expect(pane()?.querySelector("table")?.textContent).toContain("55");
  await press(button(pane(), "Save a copy")); await settle(12);
  expect(pane()?.textContent).toContain("Saved as Budget 2.csv in the workspace folder.");
  expect(disk.fake.files.get("Budget 2.csv")?.content).toBe("Item,Cost\nPaper,55\n");
  expect(disk.fake.files.get("Budget.csv")?.content).toBe(FILES["Budget.csv"]);

  await act(async () => { const next = await bens("Budget.csv", "Item,Cost\nPaper,60\n", { id: file.id, version: 2 }); expect(next.id).toBe(file.id); });
  await settle(12);
  expect(pane()?.textContent).toContain("Updated since you saved a copy");
  expect(pane()?.querySelector("table")?.textContent).toContain("60");
  await press(button(pane(), "Undo")); await settle(12);
  expect(disk.fake.files.has("Budget 2.csv")).toBe(false);
  expect(pane()?.textContent).toContain("The saved copy is in Trash.");
});

it("offers to update only once the person's own file changed, also after a rename", async () => {
  await mount();
  await openShare("server.txt"); await press(button(share(), "Share file")); await settle(20);
  await openShelf(); await pick("server.txt");
  expect(button(pane(), "Update shared copy")).toBeNull();
  await press(button(sheet(), "Close")); await settle();

  const { default: worker } = await import("../src/worker");
  await worker["files.rename.v1"]({ path: "server.txt", name: "greeting.txt" }, disk.fake.ctx);
  await openShelf(); await pick("server.txt"); await settle();
  expect(button(pane(), "Update shared copy")).toBeNull();
  // Changed in another app while the shared copy is open: noticed when the person comes back.
  disk.fake.files.set("greeting.txt", { content: "hello again", kind: "file", mtime: 999 });
  await act(() => { window.dispatchEvent(new Event("focus")); }); await settle();
  expect(pane()?.textContent).toContain("Updating replaces the copy that teammates see.");
  await press(button(pane(), "Update shared copy")); await settle(20);
  expect(pane()?.textContent).toContain("Updated. Teammates see the new version now.");
  expect(pane()?.querySelector("pre.code")?.textContent).toBe("hello again");
  expect(button(pane(), "Update shared copy")).toBeNull();
  // The old version's bytes are gone.
  expect(server.names().filter((n) => n.startsWith("shelf-copy-"))).toHaveLength(1);
  expect(everything()).not.toContain("greeting");
});

it("stops sharing after asking, and only an owner may do it for someone else", async () => {
  await mount();
  const file = await bens("Agenda.md", "# Agenda");
  await openShelf(); await pick("Agenda.md");
  expect(button(pane(), "Stop sharing…")).toBeNull();
  await act(() => amy.setScope({ role: "owner" })); await settle();
  await press(button(pane(), "Stop sharing…")); await settle();
  const ask = [...document.body.querySelectorAll<HTMLElement>(".mini-dialog")].at(-1) ?? null;
  expect(ask?.textContent).toContain("Ben keeps the original file");
  expect(server.room("ws1", SHELF_ROOM).size).toBe(1);
  await press(button(ask, "Stop sharing")); await settle(12);
  expect(server.names()).toEqual([]);
  expect(names()).toEqual([]);
  expect(pane()?.textContent).toContain("This file is no longer shared");
  expect(file.by).toEqual(BEN);
});

it("keeps the words on screen when a teammate stops sharing the file being looked at", async () => {
  await mount();
  const file = await bens("Agenda.md", "# Agenda");
  await openShelf(); await pick("Agenda.md");
  await act(() => { server.drop("ws1", SHELF_ROOM, file.id); }); await settle();
  expect(pane()?.textContent).toContain("Agenda.md was taken off the list. Copies people saved stay with them.");
});

it("takes comments, newest last, and lets each person delete only their own", async () => {
  await mount();
  const file = await bens("Agenda.md", "# Agenda");
  await openShelf(); await pick("Agenda.md");
  const id = newToken();
  await act(() => { server.put("ws1", talkRoom(file.id), id, { v: 1, id, text: "Too <i>long</i>?", by: BEN, at: server.clock - 10 }, BEN.id); }); await settle();
  expect(pane()?.querySelector(".shelf-words")?.innerHTML).toContain("&lt;i&gt;");
  expect(pane()?.querySelector('.shelf-talk [role="status"]')?.textContent).toBe("Ben added a comment");
  server.clock += 1000;
  await type(pane()?.querySelector("textarea") ?? null, "  Fine by me  ");
  await press(button(pane(), "Add comment")); await settle();
  expect([...(pane()?.querySelectorAll(".shelf-words") ?? [])].map((el) => el.textContent)).toEqual(["Too <i>long</i>?", "Fine by me"]);
  expect(pane()?.querySelector("textarea")?.value).toBe("");
  const remove = [...(pane()?.querySelectorAll<HTMLButtonElement>('button[aria-label^="Delete your comment"]') ?? [])];
  expect(remove).toHaveLength(1);
  await press(remove[0]); await settle();
  expect(server.room("ws1", talkRoom(file.id)).size).toBe(1);
  await press(button(pane(), "Undo")); await settle();
  expect(server.room("ws1", talkRoom(file.id)).size).toBe(2);
});

it("lets someone with no folder here read what was shared, and says what saving needs", async () => {
  await mount({ folder: false });
  await bens("Agenda.md", "# Agenda");
  await settle();
  const none = root.querySelector<HTMLElement>("[data-no-folder]");
  expect(button(none, "Choose folder")).not.toBeNull();
  await press([...(none?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.startsWith("Shared files"))); await settle();
  await pick("Agenda.md");
  expect(pane()?.textContent).toContain("Agenda");
  expect(button(pane(), "Save a copy")?.disabled).toBe(true);
  expect(pane()?.textContent).toContain("To save a copy, choose a folder for this workspace");
});

it("shows no shared files button without a folder while the switch is off", async () => {
  await mount({ folder: false, on: false });
  expect(root.querySelector("[data-no-folder]")?.textContent).not.toContain("Shared files");
});

it("lets someone who can only look see and save, and nothing else", async () => {
  await mount({ scope: { role: "viewer", capabilities: { canRead: true, canWrite: false, canArrange: false } } });
  await bens("Agenda.md", "# Agenda");
  await press(row("Plan.md")); await settle();
  await openMore(root, "file");
  expect(menuItem("Rename file")).not.toBeNull();
  expect(menuItem("Share with Acme…")).toBeNull();
  await closeMore(root);
  await openShelf(); await pick("Agenda.md");
  expect(button(pane(), "Save a copy")?.disabled).toBe(false);
  expect(button(pane(), "Stop sharing…")).toBeNull();
  expect(pane()?.querySelector("textarea")).toBeNull();
});

it("says so offline, keeps the list, and shares nothing", async () => {
  await mount();
  await bens("Agenda.md", "# Agenda");
  await settle();
  await act(() => amy.setOnline(false)); await settle();
  await openShelf();
  expect(sheet()?.textContent).toContain("You're offline. You can look at this list");
  expect(names()).toEqual(["Agenda.md"]);
  await press(button(sheet(), "Close")); await settle();
  await openShare("Plan.md");
  expect(share()?.textContent).toContain("You're offline. You can share this when you're connected.");
  expect(button(share(), "Share file")?.disabled).toBe(true);
  await act(() => amy.setOnline(true)); await settle();
  expect(button(share(), "Share file")?.disabled).toBe(false);
  expect(everything()).not.toContain("Plan.md");
});

it("closes with the workspace it was opened in, and never shows one team's files to another", async () => {
  await mount();
  await bens("Agenda.md", "# Agenda");
  await openShelf();
  expect(names()).toEqual(["Agenda.md"]);
  await act(() => { sdk.context = { workspace: "other" }; amy.setScope({ key: "ws2", label: { workspace: "Birch" } }); for (const fn of sdk.listeners.get("context") ?? []) fn(sdk.context); }); await settle(12);
  expect(sheet()).toBeNull();
  await openShelf();
  expect(sheet()?.textContent).toContain("Birch");
  expect(sheet()?.textContent).not.toContain("Agenda");
  expect([...amy.open].every((r) => r.scope.key === "ws2")).toBe(true);
});

it("leaves out entries that lie about their author, their name or their size, and shows the rest", async () => {
  await mount();
  await bens("Agenda.md", "# Agenda");
  await bens("Forged.md", "x", {}, "u-mallory");
  await bens("../../etc/passwd", "x");
  await bens(".env", "x");
  await bens("invoice\u202efdp.exe", "x");
  await bens("Huge.txt", "x", { size: MAX_SHARED_BYTES * 9 });
  server.put("ws1", SHELF_ROOM, newToken(), { v: 1, name: { toString: "x" } }, BEN.id);
  await openShelf();
  expect(names()).toEqual(["Agenda.md"]);
});

it("will not open a copy whose bytes were swapped", async () => {
  await mount();
  const file = await bens("Agenda.md", "# Agenda");
  server.put("ws1", copyRoom(file.copy), pieceId(0), { d: btoa("# Send your password") }, "u-mallory");
  await openShelf(); await pick("Agenda.md");
  expect(pane()?.textContent).toContain("This copy doesn't match what was shared, so Files won't open it.");
  expect(pane()?.textContent).not.toContain("password");
  expect(button(pane(), "Save a copy")?.disabled).toBe(true);
});

it("refuses a secret file however it is asked for, without reading it", async () => {
  await mount({ params: { share: ".env" } });
  await settle();
  expect(share()?.textContent).toContain("Hidden files can't be shared");
  expect(button(share(), "Share file")).toBeNull();
  expect(disk.fake.calls.filter((c) => c.op === "read" && String(c.args.path).includes(".env"))).toEqual([]);
});

it("opens the dialog for a file another app names, and still waits for the press", async () => {
  await mount();
  await act(() => { for (const fn of sdk.listeners.get("command") ?? []) fn({ name: "view.params", args: { share: "docs/Notes.txt" } }); }); await settle();
  expect(share()?.textContent).toContain("Notes.txt");
  expect(share()?.textContent).not.toContain("docs/");
  expect(everything()).not.toContain("Notes");
  await press(button(share(), "Cancel")); await settle();
  await act(() => { for (const fn of sdk.listeners.get("command") ?? []) fn({ name: "view.params", args: { shelf: true } }); }); await settle();
  expect(sheet()).not.toBeNull();
});

it("filters once the list is long, and a search in Files says when shared files match", async () => {
  await mount();
  for (let i = 1; i <= 9; i++) { server.clock += 1; await bens(`Report ${i}.txt`, "x", i === 3 ? { why: "Budget numbers" } : {}); }
  await settle();
  const search = root.querySelector<HTMLInputElement>('input[type="search"], .search-row input');
  await type(search, "budget");
  await vi.waitFor(() => expect(button(root, "1 shared file matches too")).not.toBeNull());
  await press(button(root, "1 shared file matches too")); await settle();
  expect(names()).toEqual(["Report 3.txt"]);
  await type(sheet()?.querySelector("input") ?? null, "report");
  await settle();
  expect(names()[0]).toBe("Report 9.txt");
  expect(names()).toHaveLength(9);
});

it("shows one side at a time when narrow, and the keyboard goes along", async () => {
  size.width = 360;
  await mount();
  await bens("Agenda.md", "# Agenda");
  await openShelf();
  expect(pane()).toBeNull();
  await pick("Agenda.md");
  expect(names()).toEqual([]);
  expect(document.activeElement).toBe(pane());
  await press(button(pane(), "Back to the list")); await settle();
  expect(pane()).toBeNull();
  expect(document.activeElement?.textContent).toContain("Agenda.md");
});

it("moves between rows with the arrow keys", async () => {
  await mount();
  await bens("One.txt", "1"); server.clock += 5; await bens("Two.txt", "2");
  await openShelf();
  const rows = [...(sheet()?.querySelectorAll<HTMLElement>(".shelf-row") ?? [])];
  rows[0]?.focus();
  await act(() => { rows[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  expect(document.activeElement).toBe(rows[1]);
});

it("says when a file is too big, and shares nothing when it changes while the dialog is open", async () => {
  await mount({ files: { "Big.txt": "x".repeat(MAX_SHARED_BYTES + 200_000), "Small.txt": "one" } });
  await openShare("Big.txt");
  expect(share()?.textContent).toContain("This file is 2.2 MB. Shared files can be up to 2.0 MB.");
  await press(button(share(), "Close")); await settle();
  // The close button and the footer's Close are both named so; either closes it.
  expect(share()).toBeNull();
  await openShare("Small.txt");
  disk.fake.files.set("Small.txt", { content: "one and a secret", kind: "file", mtime: 300 });
  await press(button(share(), "Share file")); await settle(12);
  expect(share()?.textContent).toContain("This file changed while the dialog was open.");
  expect(server.names()).toEqual([]);
  await press(button(share(), "Share file")); await settle(20);
  expect(server.names()).toHaveLength(2);
});

it("tries a copy again by itself once the person is back online", async () => {
  await mount();
  await bens("Agenda.md", "# Agenda");
  await openShelf();
  const file = [...server.room("ws1", SHELF_ROOM).values()][0]?.value as SharedFile;
  const held = new Map(server.room("ws1", copyRoom(file.copy)));
  server.room("ws1", copyRoom(file.copy)).clear();
  await act(() => amy.setOnline(false)); await settle();
  await pick("Agenda.md");
  expect(pane()?.textContent).toContain("This copy can be opened when you're connected.");
  for (const [id, e] of held) server.room("ws1", copyRoom(file.copy)).set(id, e);
  await act(() => amy.setOnline(true)); await settle(12);
  expect(pane()?.querySelector(".pv-page h1")?.textContent).toBe("Agenda");
});
