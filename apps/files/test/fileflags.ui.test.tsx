// @vitest-environment happy-dom
// Files to come back to (Labs), as a person meets it: the view runs against the real worker on a fake disk, and both keep marks in one store.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { markKey, NAMES_KEY } from "../src/flags/model";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { menuItem, moreButton, openMore, press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
vi.mock("../src/api", () => {
  const ctx = () => disk.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      list: async (path = "", includeHidden = false) => worker["files.list.v1"]({ path, includeHidden }, ctx()),
      search: (query: string, path = "") => worker["files.search.v1"]({ query, path }, ctx()),
      read: (path: string, options?: { trackRecent?: boolean }) => worker["files.read.v1"]({ path, ...options }, ctx()),
      checkpoints: (path?: string) => worker["files.checkpoint.list.v1"](path ? { path } : {}, ctx()),
      recent: () => worker["files.widget.recent.v1"]({ limit: 20 }, ctx()),
      bookmarks: () => worker["files.bookmark.list.v1"](undefined, ctx()),
      trashItem: (path: string) => worker["files.trash.v1"]({ path }, ctx()),
      trash: () => worker["files.trash.list.v1"](undefined, ctx()),
      restoreTrash: (id: string) => worker["files.trash.restore.v1"]({ id }, ctx()),
    },
  };
});
const sdk = vi.hoisted(() => ({ toast: vi.fn(), toastError: vi.fn(), kv: 0, settings: {} as Record<string, unknown>, context: { workspace: "fixture" }, listeners: new Map<string, Set<(value: unknown) => void>>() }));
vi.mock("@mini/sdk", () => {
  const store = () => disk.fake.store, own = (key: string) => { if (key.startsWith("files:mark")) sdk.kv++; };
  return { mini: {
    get context() { return sdk.context; },
    get settings() { return sdk.settings; },
    view: { params: {}, slot: "full-page" },
    on: (event: string, fn: (value: unknown) => void) => { const all = sdk.listeners.get(event) ?? new Set(); sdk.listeners.set(event, all.add(fn)); return () => { all.delete(fn); }; },
    handle: () => () => {},
    cap: async () => { throw new Error("no such operation"); },
    fs: { watch: async () => () => {}, stat: async () => ({ exists: true, kind: "file" }), read: async () => "" },
    intents: { send: async () => ({ ok: true }) },
    ui: { openView: () => {}, setTitle: () => {}, toast: sdk.toast, toastError: sdk.toastError },
    kv: {
      get: async (key: string) => { own(key); return structuredClone(store().get(key)); },
      list: async (prefix = "") => { own(prefix); return [...store().keys()].filter((k) => k.startsWith(prefix)); },
      set: async (key: string, value: unknown) => { own(key); store().set(key, structuredClone(value)); },
      delete: async (key: string) => { store().delete(key); },
      compareExchange: async (key: string, was: unknown, value: unknown) => {
        if (JSON.stringify(store().get(key)) !== JSON.stringify(was)) return false;
        if (value === undefined) store().delete(key); else store().set(key, structuredClone(value));
        return true;
      },
    },
  } };
});
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => { await act(() => render(null, root)); vi.clearAllMocks(); sdk.kv = 0; sdk.context = { workspace: "fixture" }; });

const FILES: Record<string, string> = { "Contracts/Lease.md": "# Lease\n", "Contracts/Policy.md": "Policy\n", "Money/Bill.csv": "a,b\n1,2\n", "Plan.md": "# Plan\n", "Notes.md": "Notes\n" };
const settle = async (ms = 0) => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, ms / 6)); }); };
const tell = async (event: string, value: unknown) => { await act(async () => { for (const fn of sdk.listeners.get(event) ?? []) fn(value); }); await settle(); };
const changed = async () => { await tell("storage.changed", { key: markKey("x"), workspace: "fixture" }); await settle(150); };
async function mount(on = true, marks: Record<string, object> = {}, files = FILES) {
  sdk.settings = on ? { labsFlags: true } : {};
  disk.fake = fakeCtx(files);
  (disk.fake.ctx as { settings: unknown }).settings = sdk.settings;
  for (const [path, mark] of Object.entries(marks)) disk.fake.store.set(markKey(path), { path, kind: "file", mark: "rose", at: 1, ...mark });
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle(30);
}
const row = (path: string) => root.querySelector<HTMLElement>(`[data-flip-key="${path}"]`);
const kept = (path: string) => disk.fake.store.get(markKey(path)) as Record<string, unknown> | undefined;
const form = () => document.querySelector<HTMLElement>('[role="dialog"] .flag-form');
const button = (text: string, scope: ParentNode | null = document) => [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === text) ?? null;
const menuOf = async (path: string) => { await act(() => { row(path)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 5, clientY: 5 })); }); };
const markRow = async (path: string, item = "Mark…") => { await menuOf(path); await press(menuItem(item)); await vi.waitFor(() => expect(form()).not.toBeNull()); };
const type = async (el: HTMLInputElement | null | undefined, text: string) => { await act(() => { if (el) { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); } }); };
const field = (label: string) => { const l = [...(form()?.querySelectorAll("label") ?? [])].find((x) => x.textContent === label); return form()?.querySelector<HTMLInputElement>(`[id="${l?.getAttribute("for")}"]`); };
const send = async () => { await act(() => { form()?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle(20); };
const page = () => root.querySelector<HTMLElement>('section[aria-label="Marked files"]');
const openPage = async () => { await openMore(root); await press(menuItem("Marked")); await vi.waitFor(() => expect(page()).not.toBeNull()); await settle(30); };
const names = () => [...(page()?.querySelectorAll(".flag-name") ?? [])].map((el) => el.textContent);
const local = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

it("switch off: no row, no mark, and nothing is read", async () => {
  await mount(false, { "Plan.md": {} });
  await menuOf("Plan.md");
  expect(menuItem("Rename")).not.toBeNull(); expect(menuItem("Mark…")).toBeNull(); expect(row("Plan.md")?.querySelector(".flag-on")).toBeNull();
  expect(sdk.kv).toBe(0);
});

it("words and a day in plain words; a day that cannot be read is said and nothing is kept", async () => {
  await mount();
  await openMore(root); expect(menuItem("Marked")).toBeNull();
  await act(() => { moreButton(root)?.click(); });
  await markRow("Plan.md");
  await type(field("What it waits for"), "  Omar’s signature "); await type(field("Day"), "sometime"); await send();
  expect(form()?.textContent).toContain("Try “friday”"); expect(kept("Plan.md")).toBeUndefined();
  await type(field("Day"), "tomorrow"); await send();
  expect(form()).toBeNull();
  expect(kept("Plan.md")).toMatchObject({ mark: "rose", words: "Omar’s signature", day: local(1), size: 7, kind: "file" });
  expect(row("Plan.md")?.querySelector(".flag-on")?.getAttribute("title")).toMatch(/^To sign: Omar’s signature, .*tomorrow$/);
  expect(row("Plan.md")?.querySelector(".flag-due")?.textContent).toBe("tomorrow");
  expect(disk.fake.files.get("Plan.md")?.content).toBe("# Plan\n");
  // The one used lately, in one press; its day is not used again.
  await markRow("Notes.md");
  await press(form()?.querySelector<HTMLElement>(".flag-lately button")); await settle(20);
  expect(kept("Notes.md")).toMatchObject({ mark: "rose", words: "Omar’s signature" }); expect(kept("Notes.md")?.day).toBeUndefined();
  // And its Undo, by its own words, which leave the Undo of a move alone.
  expect(sdk.toast).toHaveBeenLastCalledWith("Marked Notes.md: To sign", "Undo mark");
  await tell("command", { name: "toast.action", args: { action: "Undo mark" } });
  expect(kept("Notes.md")).toBeUndefined(); expect(row("Notes.md")?.querySelector(".flag-on")).toBeNull();
});

it("over an open file: what it waits for, Change that starts from it, and Done", async () => {
  await mount(true, { "Plan.md": { words: "Omar", day: local(-2) } });
  await act(() => { row("Plan.md")?.click(); }); await settle(20);
  const line = () => root.querySelector<HTMLElement>(".flag-line");
  expect(line()?.textContent).toContain("To sign2 days lateOmar");
  await press(button("Change", line())); await vi.waitFor(() => expect(form()).not.toBeNull());
  expect(field("What it waits for")?.value).toBe("Omar"); expect(form()?.querySelector(".flag-lately")).toBeNull();
  // The words are changed and the day, which is past, stays the very same.
  await type(field("What it waits for"), "Ines"); await send();
  expect(kept("Plan.md")).toMatchObject({ words: "Ines", day: local(-2) });
  await press(button("Done", line())); await settle(20);
  expect(kept("Plan.md")).toBeUndefined(); expect(line()).toBeNull();
});

it("a mark that another window changed is left as it is", async () => {
  await mount(true, { "Plan.md": { words: "Omar" } });
  await markRow("Plan.md", "Change mark…");
  disk.fake.store.set(markKey("Plan.md"), { path: "Plan.md", kind: "file", mark: "blue", at: 5, words: "theirs" });
  await type(field("What it waits for"), "mine"); await send();
  expect(kept("Plan.md")?.words).toBe("theirs"); expect(sdk.toast).toHaveBeenLastCalledWith("That mark had changed meanwhile, so it was left as it is.");
});

it("the page: by day and by mark, one mark at a time, Done with Undo, and back", async () => {
  await mount(true, { "Contracts/Lease.md": { day: local(-1) }, "Money/Bill.csv": { mark: "green", day: local(0), words: "Bank" }, "Plan.md": { mark: "blue" }, Contracts: { kind: "dir", mark: "grey" } });
  expect(row("Money")?.textContent).toContain("1 marked");
  await openPage();
  expect([...(page()?.querySelectorAll("h3") ?? [])].map((h) => h.textContent)).toEqual(["Late1", "Today1", "No day2"]);
  expect(names().slice(0, 2)).toEqual(["Lease.md", "Bill.csv"]);
  await press(button("Done with Bill.csv"));  await settle(20);
  expect(names()).not.toContain("Bill.csv"); expect(kept("Money/Bill.csv")).toBeUndefined(); expect(page()?.querySelector('[role="status"]')?.textContent).toBe("“Bill.csv” is done.");
  await press(button("Undo", page())); await settle(80);
  expect(kept("Money/Bill.csv")).toMatchObject({ words: "Bank", day: local(0) });
  await press([...(page()?.querySelectorAll<HTMLElement>(".flags-chips button") ?? [])].find((b) => b.textContent?.includes("To pay")));
  expect(names()).toEqual(["Bill.csv"]);
  await act(() => { page()?.querySelector<HTMLElement>(".flag-open")?.click(); }); await settle(30);
  expect(root.querySelector(".preview-title h2")?.textContent).toBe("Bill.csv"); expect(page()).not.toBeNull();
  await act(() => { page()?.querySelector("button")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle(20);
  expect(page()).toBeNull(); expect(document.activeElement?.getAttribute("aria-label")).toBe("More");
});

it("the button for more marks goes with the last of them, and the keyboard goes on to the first it brought", async () => {
  const old = Array.from({ length: 205 }, (_, i) => `Old/${i}.md`);
  await mount(true, Object.fromEntries(old.map((path) => [path, {}])), Object.fromEntries(old.map((path) => [path, "x"])));
  await openPage();
  const more = button("Show 5 more", page());
  more?.focus();
  await act(() => { more?.click(); }); await settle(20);
  const rows = page()?.querySelectorAll(".flag-open");
  expect(rows).toHaveLength(205);
  expect(document.activeElement).toBe(rows?.[200]);
});

it("a file that went elsewhere is said, found by its name and size, and that can be taken back", async () => {
  await mount(true, { "Old/Lease.md": { size: 8 }, "Plan.md": {}, "Nowhere.md": { size: 999 } });
  await openPage();
  expect(page()?.textContent).toContain("2 marked files are not where they were."); expect(page()?.textContent).toContain("No longer in Old");
  await press(button("Find Lease.md")); await settle(40);
  expect(kept("Contracts/Lease.md")).toMatchObject({ mark: "rose" }); expect(kept("Old/Lease.md")).toBeUndefined();
  expect(page()?.querySelector(".flags-foot")?.textContent).toContain("Found “Lease.md” in Contracts.");
  await press(button("Undo", page())); await settle(40);
  expect(kept("Old/Lease.md")).toBeDefined(); expect(kept("Contracts/Lease.md")).toBeUndefined();
  await press(button("Find Nowhere.md")); await settle(40);
  expect(page()?.textContent).toContain("Nothing here has its name or its size.");
  await press(button("Remove the mark of Nowhere.md")); await settle(20);
  expect(kept("Nowhere.md")).toBeUndefined();
});

it("the names are the person's to change, and an empty one is Files' own again", async () => {
  await mount(true, { "Plan.md": {} });
  await openPage(); await press(button("Names of the marks", page())); await vi.waitFor(() => expect(form()).not.toBeNull());
  const inputs = () => [...(form()?.querySelectorAll("input") ?? [])];
  await type(inputs()[0], "Sign here"); await type(inputs()[1], ""); await send();
  expect(disk.fake.store.get(NAMES_KEY)).toEqual({ v: 1, names: { rose: "Sign here" } });
  expect(page()?.textContent).toContain("Sign here");
});

it("names that cannot be read are not written over, and an odd one stays with the rest", async () => {
  const newer = { v: 2, list: [{ mark: "rose", name: "Sign by Friday" }] }, odd = { teal: "Ask Ravi", amber: { en: "Waiting on them" } };
  await mount(true, { "Plan.md": {} });
  const say = async (words: string) => { await press(button("Names of the marks", page())); await vi.waitFor(() => expect(form()).not.toBeNull()); await type(form()?.querySelectorAll("input")[0], words); await send(); };
  await openPage();
  disk.fake.store.set(NAMES_KEY, newer);
  await say("Sign here");
  expect(disk.fake.store.get(NAMES_KEY)).toEqual(newer);
  expect(sdk.toastError).toHaveBeenCalledWith(expect.stringContaining("could not be read. Nothing was changed"));
  disk.fake.store.set(NAMES_KEY, { v: 1, names: odd });
  await say("Sign now");
  expect(disk.fake.store.get(NAMES_KEY)).toEqual({ v: 1, names: { ...odd, rose: "Sign now" } });
});

it("marks belong to their workspace, and one moved to Trash waits there", async () => {
  await mount(true, { "Plan.md": {}, "Notes.md": {} });
  await worker["files.trash.v1"]({ path: "Notes.md" }, disk.fake.ctx); await changed();
  await openPage();
  expect(names()).toEqual(["Plan.md"]); expect(page()?.textContent).toContain("1 marked item is in Trash.");
  const theirs = disk.fake; disk.fake = fakeCtx(FILES); sdk.context = { workspace: "other" };
  await tell("context", sdk.context); await settle(60);
  expect(page()).toBeNull(); expect(row("Plan.md")?.querySelector(".flag-on")).toBeNull();
  expect(theirs.store.get(markKey("Plan.md"))).toBeDefined();
});
