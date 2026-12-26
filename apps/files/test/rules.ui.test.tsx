// @vitest-environment happy-dom
// Folder rules (Labs), as a person meets them: the view runs against the real worker on a fake disk, from the first rule to the undo.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { readRules, RULES_KEY } from "../src/rules/model";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { menuItem, openMore } from "./menus";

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
      create: (path: string, content = "") => worker["files.create.v1"]({ path, content }, ctx()),
      createFolder: (path: string) => worker["files.folder.create.v1"]({ path }, ctx()),
      copy: (path: string, to?: string) => worker["files.copy.v1"]({ path, ...(to === undefined ? {} : { to }) }, ctx()),
      move: (path: string, to: string) => worker["files.move.v1"]({ path, to }, ctx()),
      rename: (path: string, name: string) => worker["files.rename.v1"]({ path, name }, ctx()),
      rulesRun: (input: Parameters<typeof worker["files.rules.run.v1"]>[0]) => worker["files.rules.run.v1"](input, ctx()),
      rulesUndo: (id: string) => worker["files.rules.undo.v1"]({ id }, ctx()),
      restoreTrash: (id: string) => worker["files.trash.restore.v1"]({ id }, ctx()),
    },
  };
});
const sdk = vi.hoisted(() => ({ toast: vi.fn(), toastError: vi.fn(), settings: {} as Record<string, unknown>, watch: new Map<string, () => void>(), context: { workspace: "fixture" }, listeners: new Map<string, Set<(value: unknown) => void>>() }));
vi.mock("@mini/sdk", () => {
  const store = () => disk.fake.store;
  return { mini: {
    get context() { return sdk.context; },
    get settings() { return sdk.settings; },
    view: { params: {}, slot: "full-page" },
    on: (event: string, fn: (value: unknown) => void) => { const all = sdk.listeners.get(event) ?? new Set(); sdk.listeners.set(event, all.add(fn)); return () => { all.delete(fn); }; },
    handle: () => () => {},
    cap: async () => { throw new Error("no such operation"); },
    fs: { watch: async (path: string, fn: () => void) => { sdk.watch.set(path, fn); return () => { sdk.watch.delete(path); }; }, stat: async () => ({ exists: true, kind: "file" }), read: async () => "" },
    intents: { send: async () => ({ ok: true }) },
    ui: { openView: () => {}, setTitle: () => {}, toast: sdk.toast, toastError: sdk.toastError },
    kv: {
      get: async (key: string) => { return structuredClone(store().get(key)); },
      list: async (prefix = "") => { return [...store().keys()].filter((k) => k.startsWith(prefix)); },
      set: async (key: string, value: unknown) => { store().set(key, structuredClone(value)); },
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
afterEach(async () => { await act(() => render(null, root)); vi.clearAllMocks(); sdk.context = { workspace: "fixture" }; });

const text = () => document.body.textContent ?? "";
const button = (label: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLElement>("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label);
const press = (el: Element | null | undefined) => act(async () => { if (!el) throw new Error("nothing to press"); el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
const paths = () => [...disk.fake.files.keys()].sort();
const strip = () => root.querySelector<HTMLElement>(".rules-strip"), kept = () => readRules(disk.fake.store.get(RULES_KEY));
const until = (what: () => void, timeout = 9000) => vi.waitFor(async () => { await act(async () => { await new Promise((done) => setTimeout(done, 20)); }); what(); }, { timeout });
const mount = async (settings: Record<string, unknown> = { labsRules: true }) => {
  sdk.settings = settings; sdk.watch.clear();
  disk.fake = fakeCtx({ "bill March.pdf": "1", "beach.jpg": "22", "plan.md": "# Plan" });
  disk.fake.ctx.settings = settings;
  await act(async () => { render(<App />, root); });
  await until(() => expect(root.querySelectorAll(".file-row").length).toBe(3));
};
const openRules = async () => { await openMore(root); if (!menuItem("Sort this folder by rules…") && !menuItem("Rules for this folder…")) await press(menuItem("More…")); await press(menuItem("Sort this folder by rules…") ?? menuItem("Rules for this folder…")); };
const arrives = (path: string) => { disk.fake.files.set(path, { content: "new", kind: "file", mtime: Date.now() }); for (const [, fn] of sdk.watch) fn(); };

it("is not there with the switch off", async () => {
  await mount({});
  await openMore(root);
  if (menuItem("More…")) await press(menuItem("More…"));
  expect(menuItem("Sort this folder by rules…")).toBeNull();
  expect(sdk.watch.size === 0 || !strip()).toBe(true);
});

it("goes from a ready-made rule, with what would fit, to a file that sorts itself, its record and one Undo", async () => {
  await mount();
  await openRules();
  await until(() => expect(button("Add a rule")).toBeTruthy());
  await press([...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Pictures by month")));
  await until(() => expect(text()).toContain("1 file of the 3 here fits"));
  expect(text()).toContain("When a picture arrives, move it to Pictures, by month.");
  expect(paths()).toEqual(["beach.jpg", "bill March.pdf", "plan.md"]);
  await press(button("Turn on"));
  await until(() => expect(kept()).toMatchObject([{ folder: "", on: true, act: { do: "move", to: "Pictures", into: "month" } }]));
  await until(() => expect(strip()?.textContent).toContain("1 rule sorts new files here"));
  // What was here stays, and a picture that comes in goes to its place once it stands still.
  arrives("river.jpg");
  await until(() => expect(strip()?.textContent).toContain("1 file moved"));
  expect(paths().filter((p) => p.endsWith(".jpg"))).toEqual([expect.stringMatching(/^Pictures\/\d{4}-\d\d \w+\/river\.jpg$/), "beach.jpg"]);
  await press(button("What they did"));
  expect(text()).toMatch(/Moved “river\.jpg” to Pictures\/\d{4}-\d\d \w+Because it is a picture/);
  await press(button("Undo", strip() as HTMLElement));
  await until(() => expect(paths()).toContain("river.jpg"));
  expect(sdk.toast).toHaveBeenCalledWith("All of it is undone.");
}, 25_000);

it("runs on what is here only for the files left ticked, and lets a rule be switched off, ordered and removed", async () => {
  await mount();
  disk.fake.store.set(RULES_KEY, { v: 1, rules: [
    { id: "a", folder: "", on: true, at: 1, when: { words: ["bill"] }, act: { do: "move", to: "Bills" } },
    { id: "b", folder: "", on: true, at: 1, when: { kinds: ["documents"] }, act: { do: "copy", to: "Backup" } },
  ] });
  await act(() => render(null, root)); await act(async () => { render(<App />, root); });
  await until(() => expect(strip()?.textContent).toContain("2 rules sort new files here"));
  await openRules();
  await until(() => expect(button("Run on what is here…")).toBeTruthy());
  await press(button("Run on what is here…"));
  await until(() => expect(button("Run on 2 files")).toBeTruthy());
  const box = [...document.querySelectorAll<HTMLElement>('[role="checkbox"], input[type="checkbox"]')].find((el) => (el.closest("li, label")?.textContent ?? el.getAttribute("aria-label") ?? "").includes("plan.md"));
  await press(box);
  await until(() => expect(button("Run on 1 file")).toBeTruthy());
  await press(button("Run on 1 file"));
  await until(() => expect(paths()).toEqual(["Bills/bill March.pdf", "beach.jpg", "plan.md"]));
  await press(button("This folder"));
  await press([...document.querySelectorAll("button")].find((b) => /down/i.test(b.getAttribute("aria-label") ?? "") && !(b as HTMLButtonElement).disabled));
  await until(() => expect(kept().map((r) => r.id)).toEqual(["b", "a"]));
  await press(document.querySelector('.rules-card [role="switch"], [role="switch"]'));
  await until(() => expect(kept().map((r) => r.on)).toEqual([false, true]));
}, 25_000);
