// @vitest-environment happy-dom
// Find a file you half remember (Labs), as a person meets it: the view runs against the real worker on a fake disk.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { menuItem, openMore, press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
const calls = vi.hoisted(() => ({ list: 0, gate: undefined as Promise<void> | undefined }));
vi.mock("../src/api", () => {
  const ctx = () => disk.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      list: async (path = "", includeHidden = false) => {
        calls.list++;
        if (path) await calls.gate;
        return worker["files.list.v1"]({ path, includeHidden }, ctx());
      },
      search: (query: string, path = "") => worker["files.search.v1"]({ query, path }, ctx()),
      read: (path: string, options?: { trackRecent?: boolean }) => worker["files.read.v1"]({ path, ...options }, ctx()),
      checkpoints: (path?: string) => worker["files.checkpoint.list.v1"](path ? { path } : {}, ctx()),
      recent: () => worker["files.widget.recent.v1"]({ limit: 20 }, ctx()),
      bookmarks: () => worker["files.bookmark.list.v1"](undefined, ctx()),
    },
  };
});
const sdk = vi.hoisted(() => ({ saved: new Map<string, unknown>(), toastError: vi.fn(), refuse: false, reads: 0, gate: undefined as Promise<void> | undefined, changed: undefined as ((changes: unknown[]) => void) | undefined, settings: {} as Record<string, unknown>, context: { workspace: "fixture" }, listeners: new Map<string, Set<(value: unknown) => void>>() }));
const at = vi.hoisted(() => (path: string) => disk.fake.files.get(path.replace(/^\$\{workspace\}\//, "")));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return sdk.context; },
  get settings() { return sdk.settings; },
  view: { params: {}, slot: "full-page" },
  on: (event: string, fn: (value: unknown) => void) => {
    const all = sdk.listeners.get(event) ?? new Set();
    sdk.listeners.set(event, all.add(fn));
    return () => { all.delete(fn); };
  },
  handle: () => () => {},
  fs: { watch: async (_: string, fn: (changes: unknown[]) => void) => { sdk.changed = fn; return () => {}; }, stat: async () => ({ exists: true, kind: "file" }), read: async (path: string) => {
    const file = at(path);
    sdk.reads++;
    await sdk.gate;
    if (!file) throw new Error("no file");
    return Buffer.from(file.content, "utf8").toString("base64");
  } },
  intents: { send: async () => ({ ok: true }) },
  ui: { openView: () => {}, setTitle: () => {}, toast: () => {}, toastError: sdk.toastError },
  kv: {
    get: async (key: string, workspace?: string) => sdk.saved.get(`${workspace}:${key}`),
    set: async (key: string, value: unknown, workspace?: string) => { sdk.saved.set(`${workspace}:${key}`, value); },
    compareExchange: async (key: string, was: unknown, value: unknown, workspace?: string) => {
      if (sdk.refuse) throw new Error("no storage");
      if (JSON.stringify(sdk.saved.get(`${workspace}:${key}`)) !== JSON.stringify(was)) return false;
      sdk.saved.set(`${workspace}:${key}`, value);
      return true;
    },
  },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => {
  await act(() => render(null, root));
  sdk.saved.clear(); sdk.toastError.mockClear(); sdk.refuse = false; sdk.gate = undefined; sdk.settings = {}; sdk.context = { workspace: "fixture" }; calls.list = 0; calls.gate = undefined;
});

const FILES: Record<string, string> = {
  "Money/Invoices sent.csv": "Invoice,Client\n2041,Harbour cafe\n", "Money/Year plan.xlsx": "PK", "Money/Notes.txt": "Ask Marta.\nThe invoice for the sign is paid.\n",
  "Trip/Porto/Tickets.pdf": "%PDF", "Trip/Porto/Tram.jpg": "x", "readme.md": "# Hello\n", ".env": "invoice",
};
const settle = async (ms = 0) => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, ms / 6)); }); };
async function mount(files = FILES, on = true) {
  sdk.settings = on ? { labsFinder: true } : {};
  disk.fake = fakeCtx(files);
  for (const file of disk.fake.files.values()) file.mtime = Date.now() - 60 * 86_400_000;
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const panel = () => root.querySelector<HTMLElement>('section[aria-label="Find a file"]');
const field = () => { const el = panel()?.querySelector<HTMLInputElement>(".finder-field input"); if (!el) throw new Error("no field"); return el; };
const open = async () => { await openMore(root); await press(menuItem("Find a file…")); await vi.waitFor(() => expect(panel()).not.toBeNull()); await settle(60); };
const type = async (text: string) => { const el = field(); await act(() => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(260); };
const names = () => [...(panel()?.querySelectorAll(".finder-row .finder-name") ?? [])].map((el) => el.textContent).sort();
const button = (text: string, scope: ParentNode | null = panel()) => [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text) ?? null;
const key = async (el: HTMLElement, name: string) => { await act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); }); await settle(180); };
const title = () => root.querySelector(".preview-title h2")?.textContent;

it("switch off: no row, no link and nothing is read", async () => {
  await mount(FILES, false);
  await openMore(root);
  expect(menuItem("Open Trash")).not.toBeNull(); expect(menuItem("Find a file…")).toBeNull(); expect(panel()).toBeNull();
  expect(calls.list).toBe(1);
});

it("a sentence becomes filters, words are found in names and inside files, and a filter can be taken off", async () => {
  await mount(); await open();
  expect(document.activeElement).toBe(field());
  expect(panel()?.textContent).toContain("Documents this year");
  await type("invoice");
  expect(names()).toEqual(["Invoices sent.csv", "Notes.txt"]);
  expect(panel()?.querySelector(".finder-line")?.textContent).toBe("The invoice for the sign is paid.");
  expect([...(panel()?.querySelectorAll("mark") ?? [])].map((m) => m.textContent)).toEqual(expect.arrayContaining(["Invoice", "invoice"]));
  expect(panel()?.querySelector(".finder-foot")?.textContent).toContain("Looked at 6 files, 2 of them inside.");
  await type("spreadsheet with invoice");
  expect(names()).toEqual(["Invoices sent.csv"]);
  await press(button("Remove Spreadsheets"));
  await settle(260);
  expect(field().value).toBe("with invoice"); expect(names()).toEqual(["Invoices sent.csv", "Notes.txt"]);
});

it("the keys move through the files and show each, and Escape gives the list its place back", async () => {
  await mount(); await open(); await type("trip");
  await key(field(), "ArrowDown");
  expect(title()).toBe(names()[0]);
  await key(field(), "ArrowDown");
  expect(title()).toBe(names()[1]);
  expect(field().getAttribute("aria-activedescendant")).toContain(names()[1]);
  expect(document.activeElement).toBe(field());
  await key(field(), "Escape");
  expect(panel()).toBeNull();
  expect(root.querySelector(".file-column")).not.toBeNull();
  await settle(); expect(document.activeElement?.getAttribute("aria-label")).toBe("More");
  // The question is still there when it opens again.
  await open(); expect(field().value).toBe("trip");
});

it("goes to a file's own folder with the file chosen", async () => {
  await mount(); await open(); await type("tickets");
  await press(panel()?.querySelector<HTMLElement>(".finder-row"));
  await settle(60);
  expect(title()).toBe("Tickets.pdf");
  await press(button("Show in its folder"));
  await settle(60);
  expect(panel()).toBeNull();
  expect([...root.querySelectorAll('nav[aria-label="Breadcrumbs"] button')].map((b) => b.textContent)).toEqual(["Workspace", "Trip", "Porto"]);
  expect(root.querySelector(".file-row.selected .file-name")?.textContent).toBe("Tickets.pdf");
});

it("says which one thing to leave out when nothing fits", async () => {
  await mount(); await open(); await type("pictures invoice");
  expect(names()).toEqual([]);
  expect(panel()?.textContent).toContain("No file fits all of this");
  const way = [...(panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.startsWith("Any kind"));
  expect(way?.textContent).toBe("Any kind1");
  await press(way); await settle(260);
  expect(field().value).toBe("invoice"); expect(names()).toEqual(["Invoices sent.csv", "Notes.txt"]);
});

it("keeps a search with its name, shows it at the start, and removing it can be undone", async () => {
  await mount(); await open(); await type("pdf");
  await press(button("Keep search"));
  const name = document.body.querySelector<HTMLInputElement>('[role="dialog"] input');
  expect(name?.value).toBe("Pdf");
  await act(() => { if (name) { name.value = "Papers"; name.dispatchEvent(new Event("input", { bubbles: true })); } });
  await act(() => { document.body.querySelector<HTMLFormElement>('[role="dialog"] form')?.requestSubmit(); });
  await settle(60);
  expect(sdk.saved.get("fixture:files:searches")).toMatchObject({ items: [{ name: "Papers", text: "pdf", kinds: [], root: "" }] });
  expect(panel()?.querySelector(".finder-kept")).not.toBeNull();
  await press(button("Start over")); await settle(260);
  button("Remove Papers")?.focus();
  await press(button("Remove Papers")); await settle();
  expect(sdk.saved.get("fixture:files:searches")).toMatchObject({ items: [] });
  expect(document.activeElement).toBe(button("Undo removing Papers"));
  await press(button("Undo")); await settle();
  await press(panel()?.querySelector<HTMLElement>(".finder-saved .finder-pick")); await settle(260);
  expect(field().value).toBe("pdf"); expect(names()).toEqual(["Tickets.pdf"]);
});

it("says so when a search could not be kept", async () => {
  await mount(); await open(); await type("pdf");
  sdk.refuse = true;
  await press(button("Keep search"));
  await act(() => { document.body.querySelector<HTMLFormElement>('[role="dialog"] form')?.requestSubmit(); });
  await settle(60);
  expect(sdk.toastError).toHaveBeenCalledWith("Files could not change your kept searches. Try again.");
  expect(panel()?.querySelector(".finder-kept")).toBeNull();
});

it("leaves kept searches it cannot read as they are", async () => {
  const keep = async () => {
    await press(button("Keep search"));
    await act(() => { document.body.querySelector<HTMLFormElement>('[role="dialog"] form')?.requestSubmit(); });
    await settle(60);
  };
  sdk.saved.set("fixture:files:searches", { v: 2, searches: { a: "Taxes 2025" } });
  await mount(); await open(); await type("pdf"); await keep();
  expect(sdk.saved.get("fixture:files:searches")).toEqual({ v: 2, searches: { a: "Taxes 2025" } });
  expect(sdk.toastError).toHaveBeenCalledWith(expect.stringContaining("could not be read. Nothing was changed"));
  // One search in the list that cannot be read stays beside the new one.
  const odd = { id: "a", title: "Taxes 2025" };
  sdk.saved.set("fixture:files:searches", { v: 1, items: [odd] });
  await press(document.body.querySelector<HTMLElement>('[role="dialog"] button[data-cancel]')); await keep();
  expect(sdk.saved.get("fixture:files:searches")).toMatchObject({ items: [{ text: "pdf" }, odd] });
});

it("can be stopped, and says what it had looked at", async () => {
  await mount();
  let letGo = () => {};
  calls.gate = new Promise((done) => { letGo = done; });
  await open(); await type("md");
  expect(names()).toEqual(["readme.md"]);
  await press(button("Stop"));
  expect(panel()?.querySelector(".finder-foot")?.textContent).toContain("Stopped after 1 file.");
  calls.gate = undefined; letGo();
  await press(button("Look again")); await settle(120);
  expect(panel()?.querySelector(".finder-foot")?.textContent).toContain("Looked at 6 files");
});

it("closed while it looks inside files, it reads no more of them, and goes on when it opens again", async () => {
  await mount(Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`Notes ${i}.txt`, `line ${i} about tiles`])));
  await open();
  let letGo = () => {};
  sdk.reads = 0; sdk.gate = new Promise((done) => { letGo = done; });
  await type("tiles");
  const { reads } = sdk;
  expect(reads).toBeGreaterThan(0); expect(reads).toBeLessThan(40);
  await press(button("Close and show the files"));
  sdk.gate = undefined; letGo(); await settle(120);
  expect(sdk.reads).toBe(reads);
  await open(); await settle(260);
  expect(panel()?.textContent).toContain("40 files");
  expect(panel()?.querySelector(".finder-foot")?.textContent).toContain("40 of them inside");
});

it("opens from a search that found nothing, with its words", async () => {
  await mount();
  const list = root.querySelector<HTMLInputElement>(".search-row input");
  await act(() => { if (list) { list.value = "tram picture"; list.dispatchEvent(new Event("input", { bubbles: true })); } });
  await settle(420);
  await press(button("More ways to find", root)); await vi.waitFor(() => expect(panel()).not.toBeNull()); await settle(260);
  expect(field().value).toBe("tram picture"); expect(names()).toEqual(["Tram.jpg"]);
});

it("waits for an input method to finish a word", async () => {
  await mount({ "請求書.pdf": "x" }); await open();
  await act(() => { field().dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
  await type("せいきゅう");
  expect(panel()?.textContent).not.toContain("No file fits");
  await act(() => { field().value = "請求書"; field().dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })); });
  await settle(260);
  expect(names()).toEqual(["請求書.pdf"]);
});

it("a file that arrives in the open folder joins the results", async () => {
  await mount(); await open(); await type("readme");
  expect(names()).toEqual(["readme.md"]);
  await settle(600);
  disk.fake.files.set("readme too.md", { content: "x", kind: "file", mtime: Date.now() });
  await act(() => { sdk.changed?.([{ kind: "created", name: "readme too.md" }]); }); await settle(700);
  expect(names()).toEqual(["readme too.md", "readme.md"]);
});

it("the keys open nothing while edits are not saved, and a press asks first", async () => {
  await mount();
  await press([...root.querySelectorAll<HTMLElement>(".file-row")].find((r) => r.textContent?.includes("readme.md"))); await settle(60);
  await press(button("Edit", root)); await settle();
  const text = root.querySelector<HTMLTextAreaElement>(".preview-column textarea");
  await act(() => { if (text) { text.value = "# Hello again"; text.dispatchEvent(new Event("input", { bubbles: true })); } });
  await open(); await type("trip");
  await key(field(), "ArrowDown");
  expect(panel()?.querySelector(".finder-row.at")).not.toBeNull(); expect(title()).toBe("readme.md");
  expect(document.querySelector('[role="alertdialog"], [role="dialog"]')).toBeNull();
  await key(field(), "Enter");
  expect(document.querySelector('[role="alertdialog"], [role="dialog"]')).not.toBeNull(); expect(title()).toBe("readme.md");
  expect(root.querySelector<HTMLTextAreaElement>(".preview-column textarea")?.value).toBe("# Hello again");
});

it("another folder, another workspace or the switch closes it", async () => {
  await mount(); await open();
  await act(() => { sdk.settings = {}; for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); });
  await settle(); expect(panel()).toBeNull();
  await act(() => { sdk.settings = { labsFinder: true }; for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); });
  await settle(); await open();
  sdk.context = { workspace: "other" };
  await act(() => { for (const fn of sdk.listeners.get("context") ?? []) fn(sdk.context); });
  await settle(60); expect(panel()).toBeNull();
  expect(root.querySelector(".error-note")).toBeNull();
});
