// @vitest-environment happy-dom
// Quick look and details, the start page, collections and folder rules (Labs), all on at once: each knows of the others.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { PREFIX, readCollection } from "../src/collections/model";
import { RULES_KEY } from "../src/rules/model";
import { PINS_KEY, readPins } from "../src/start/pins";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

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

const FILES = { "In/beach.jpg": "12", "In/bill.pdf": "123", "Trip/plan.md": "# Plan", "Trip/hotel.md": "Hotel", "notes.md": "Notes" };
const ALL = { labsLook: true, labsStart: true, labsCollections: true, labsRules: true };
const item = (path: string) => ({ path, kind: "file", at: 1 });
const TRIP = { id: "c_0000000000000001", name: "Lisbon", colour: "teal", icon: "star", at: 1, changed: 1, items: [item("Trip/plan.md"), item("In/bill.pdf"), item("notes.md")] };
const RULE = { id: "a", folder: "In", on: true, at: 1, when: { kinds: ["documents"] }, act: { do: "move", to: "Papers" } };
const text = () => document.body.textContent ?? "", win = () => document.querySelector<HTMLElement>(".look-win"), part = (id: string) => root.querySelector<HTMLElement>(`[data-part="${id}"]`);
const button = (words: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").includes(words));
const press = (el: Element | null | undefined) => act(async () => { if (!el) throw new Error("nothing to press"); el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
const key = (name: string, more: KeyboardEventInit = {}, on: Element | null = document.activeElement) => act(async () => { (on ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more })); });
const until = (what: () => void, timeout = 9000) => vi.waitFor(async () => { await act(async () => { await new Promise((done) => setTimeout(done, 20)); }); what(); }, { timeout });
const title = () => win()?.querySelector("h2")?.textContent;
const mount = async (settings: Record<string, unknown> = ALL) => {
  sdk.settings = settings; sdk.watch.clear();
  disk.fake = fakeCtx(FILES); disk.fake.ctx.settings = settings;
  disk.fake.store.set(PREFIX + TRIP.id, TRIP); disk.fake.store.set(RULES_KEY, { v: 1, rules: [RULE] });
  await act(async () => { render(<App />, root); });
  await until(() => expect(root.querySelector(".start-top h1")?.textContent).toBeTruthy());
};

it("has collections and the rules on the start page while they are on, and neither while they are off", async () => {
  await mount({ labsStart: true });
  expect(part("collections")).toBeNull(); expect(part("rules")).toBeNull();
  await act(() => render(null, root));
  await mount();
  await until(() => expect(part("collections")?.textContent).toContain("Lisbon3 items"));
  expect(part("rules")?.textContent).toContain("Waiting for new files in 1 folder");
  await press(button("All rules"));
  await until(() => expect(document.querySelector('[role="dialog"]')?.textContent).toContain("When a document arrives, move it to Papers"));
}, 20_000);

it("looks at the files of a part of the start page, and gives the keyboard back to the one that showed last", async () => {
  await mount();
  await until(() => expect(part("changes")?.querySelectorAll("[data-path]").length).toBe(5));
  const lines = [...part("changes")?.querySelectorAll<HTMLElement>("[data-path]") ?? []], names = lines.map((el) => el.dataset.path?.split("/").pop());
  for (const el of lines) el.getClientRects = () => [{}] as unknown as DOMRectList;
  lines[0]?.focus();
  await key(" ");
  await until(() => expect(title()).toBe(names[0]));
  await key("ArrowRight", {}, win());
  await until(() => expect(title()).toBe(names[1]));
  await key("Escape", {}, win());
  await until(() => expect(win()).toBeNull());
  await until(() => expect((document.activeElement as HTMLElement).dataset.path).toBe(lines[1]?.dataset.path));
  // No panel to open beside this page, so the details come with the large view.
  await key("Enter", { altKey: true });
  await until(() => expect(win()?.querySelector(".look-side")?.textContent).toContain("Details"));
}, 20_000);

it("goes through a collection in its own order with Space, and picks with Ctrl and Space", async () => {
  await mount();
  await until(() => expect(button("Lisbon", part("collections") as HTMLElement)).toBeTruthy());
  await press(button("Lisbon", part("collections") as HTMLElement));
  await until(() => expect(root.querySelectorAll(".coll-row").length).toBe(3));
  root.querySelector<HTMLElement>(".coll-open")?.focus();
  await key(" ");
  await until(() => expect(title()).toBe("plan.md"));
  expect(win()?.textContent).toContain("1 of 3");
  await key("ArrowRight", {}, win());
  await until(() => expect(title()).toBe("bill.pdf"));
  await key("Escape", {}, win());
  await until(() => expect(win()).toBeNull());
  await until(() => expect((document.activeElement as HTMLElement).closest<HTMLElement>(".coll-row")?.dataset.flipKey).toBe("In/bill.pdf"));
  await key(" ", { ctrlKey: true });
  await until(() => expect(text()).toContain("1 picked"));
  expect(win()).toBeNull();
  // The panel tells of the one the keys are on, not of a row behind the page.
  await key("Enter", { altKey: true });
  await until(() => expect(root.querySelector(".look-panel")?.textContent).toContain("bill.pdf"));
}, 20_000);

it("keeps a file in its collection and among the bookmarks when a rule moves it, and when that is undone", async () => {
  disk.fake = fakeCtx(FILES); disk.fake.ctx.settings = ALL;
  const { store, ctx, files } = disk.fake, run = (input: object) => worker["files.rules.run.v1"](input, ctx) as Promise<{ id?: string; moved?: unknown[] }>;
  store.set(PREFIX + TRIP.id, TRIP); store.set(RULES_KEY, { v: 1, rules: [RULE] }); store.set(PINS_KEY, { v: 1, items: [{ path: "In/bill.pdf", kind: "file" }] });
  const where = () => [readCollection(PREFIX + TRIP.id, store.get(PREFIX + TRIP.id))?.items.map((i) => i.path)[1], readPins(store.get(PINS_KEY))[0]?.path];
  await run({ folder: "In", here: { names: ["bill.pdf"] } });
  expect([...files.keys()]).toContain("Papers/bill.pdf");
  expect(where()).toEqual(["Papers/bill.pdf", "Papers/bill.pdf"]);
  const id = [...store.keys()].find((k) => k.startsWith("files:rules:run:"))?.split(":").pop() ?? "";
  await worker["files.rules.undo.v1"]({ id }, ctx);
  expect(where()).toEqual(["In/bill.pdf", "In/bill.pdf"]);
});

it("has the sign of the rules in every view: on the row, on its picture, and in the columns beside the list", async () => {
  sdk.settings = { labsRules: true, labsViews: true, labsNewHere: true };
  disk.fake = fakeCtx(FILES); disk.fake.ctx.settings = sdk.settings; disk.fake.store.set(RULES_KEY, { v: 1, rules: [RULE] });
  await act(async () => { render(<App />, root); });
  const row = (name: string, within = ".file-list") => [...root.querySelectorAll<HTMLElement>(`${within} .file-row`)].find((el) => el.textContent?.startsWith(name));
  const signed = (name: string, within?: string) => !!row(name, within)?.querySelector(".rules-dot");
  await until(() => expect(signed("In")).toBe(true));
  expect(signed("Trip")).toBe(false);
  await key("2", { altKey: true, code: "Digit2" });
  await until(() => expect(root.querySelector(".file-row[data-flip-key='In'] .rules-dot")).toBeTruthy());
  await key("1", { altKey: true, code: "Digit1" });
  await press(row("Trip"));
  await until(() => expect(row("plan.md")).toBeTruthy());
  await key("3", { altKey: true, code: "Digit3" });
  await until(() => expect(signed("In", ".views-column")).toBe(true));
  expect(row("In", ".views-column")?.textContent).toContain("1 rule sorts new files here");
  expect(signed("Trip", ".views-column")).toBe(false);
}, 20_000);

it("moves from a folder column only on an ordinary Right key", async () => {
  sdk.settings = { labsViews: true };
  disk.fake = fakeCtx(FILES); disk.fake.ctx.settings = sdk.settings;
  await act(async () => { render(<App />, root); });
  const row = (name: string, within = ".file-list") => [...root.querySelectorAll<HTMLElement>(`${within} .file-row`)].find((el) => el.textContent?.startsWith(name));
  await until(() => expect(row("Trip")).toBeTruthy());
  await press(row("Trip"));
  await until(() => expect(row("plan.md")).toBeTruthy());
  await key("3", { altKey: true, code: "Digit3" });
  await until(() => expect(row("In", ".views-column")).toBeTruthy());
  const source = row("In", ".views-column"), destination = root.querySelector<HTMLElement>(".file-list");
  if (!source || !destination) throw new Error("Missing column or current folder list");
  for (const [init, handled, legacy] of [
    [{ isComposing: true }, false, false],
    [{}, false, true],
    [{}, true, false],
    [{ shiftKey: true }, false, false],
  ] as const) {
    source.focus();
    expect(document.activeElement).toBe(source);
    const event = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true, ...init });
    if (handled) event.preventDefault();
    if (legacy) Object.defineProperty(event, "keyCode", { value: 229 });
    await act(() => { source.dispatchEvent(event); });
    expect(document.activeElement).toBe(source);
    expect(event.defaultPrevented).toBe(handled);
  }
  const right = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true });
  await act(() => { source.dispatchEvent(right); });
  expect(document.activeElement).toBe(destination);
  expect(right.defaultPrevented).toBe(true);
  expect([...disk.fake.files.keys()].sort()).toEqual(Object.keys(FILES).sort());
}, 20_000);
