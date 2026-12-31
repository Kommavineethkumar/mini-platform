// @vitest-environment happy-dom
// Look inside a zip (Labs), as a person meets it: the view runs against the real worker on a fake disk.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { closeMore, menuItem, openMore, press } from "./menus";
import { build, type Part } from "./zip-build";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
const calls = vi.hoisted(() => ({ gate: undefined as Promise<void> | undefined, reads: 0, away: false }));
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
      write: (path: string, content: string, expectedRevision: string) => worker["files.write.v1"]({ path, content, expectedRevision }, ctx()),
      create: (path: string, content = "") => worker["files.create.v1"]({ path, content }, ctx()),
      rename: (path: string, name: string) => worker["files.rename.v1"]({ path, name }, ctx()),
      checkpoints: (path?: string) => worker["files.checkpoint.list.v1"](path ? { path } : {}, ctx()),
      recent: () => worker["files.widget.recent.v1"]({ limit: 20 }, ctx()),
      bookmarks: () => worker["files.bookmark.list.v1"](undefined, ctx()),
      trashItem: async (path: string) => { if (calls.away) throw new Error("The disk is away."); return worker["files.trash.v1"]({ path }, ctx()); },
      trash: () => worker["files.trash.list.v1"](undefined, ctx()),
      restoreTrash: (id: string) => worker["files.trash.restore.v1"]({ id }, ctx()),
      emptyTrash: () => worker["files.trash.empty.v1"](undefined, ctx()),
      copy: (path: string, to?: string) => worker["files.copy.v1"](to === undefined ? { path } : { path, to }, ctx()),
      move: (path: string, to: string) => worker["files.move.v1"]({ path, to }, ctx()),
    },
  };
});
const sdk = vi.hoisted(() => ({
  saved: new Map<string, unknown>(), toast: vi.fn(), handlers: new Map<string, () => Promise<unknown>>(), kvSet: vi.fn(),
  settings: {} as Record<string, unknown>, context: { workspace: "fixture" }, listeners: new Map<string, Set<(value: unknown) => void>>(),
}));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return sdk.context; },
  get settings() { return sdk.settings; },
  view: { params: {}, slot: "full-page" },
  on: (event: string, fn: (value: unknown) => void) => {
    const all = sdk.listeners.get(event) ?? new Set();
    sdk.listeners.set(event, all.add(fn));
    return () => { all.delete(fn); };
  },
  handle: (id: string, fn: () => Promise<unknown>) => { sdk.handlers.set(id, fn); return () => { if (sdk.handlers.get(id) === fn) sdk.handlers.delete(id); }; },
  cap: async (capability: string, op: string, args: Record<string, unknown>) => { if (op === "create") await calls.gate; return disk.fake.ctx.cap(capability, op, args); },
  fs: {
    watch: async () => () => {},
    list: async (path: string) => (await disk.fake.ctx.cap<{ entries: unknown[] }>("host.fs", "list", { path })).entries,
    stat: (path: string) => disk.fake.ctx.cap("host.fs", "stat", { path }),
    read: (path: string, opts?: Record<string, unknown>) => { calls.reads++; return disk.fake.ctx.cap("host.fs", "read", { path, ...opts }); },
  },
  ui: { setTitle: () => {}, toast: sdk.toast, toastError: () => {} },
  kv: {
    get: async (key: string, workspace?: string) => sdk.saved.get(`${workspace}:${key}`),
    set: async (key: string, value: unknown, workspace?: string) => { sdk.kvSet(key, value, workspace); sdk.saved.set(`${workspace}:${key}`, value); },
  },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => {
  await act(() => render(null, root));
  sdk.saved.clear(); sdk.toast.mockClear(); sdk.kvSet.mockClear();
  calls.gate = undefined; calls.reads = 0; sdk.settings = {}; sdk.context = { workspace: "fixture" };
});

async function mount(files: Record<string, string>, zips: Record<string, readonly Part[] | Uint8Array>, settings: Record<string, unknown> = { labsZip: true, labsPick: true }) {
  sdk.settings = settings;
  disk.fake = fakeCtx(files);
  for (const [path, parts] of Object.entries(zips)) { const raw = Buffer.from(parts instanceof Uint8Array ? parts : build(parts)); disk.fake.files.set(path, { content: "\0", kind: "file", mtime: 100, raw }); disk.fake.unreadable.add(path); }
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const buttonIn = (scope: ParentNode | null, text: string) => [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text) ?? null;
const card = () => root.querySelector<HTMLElement>(".zip-card"), tree = () => root.querySelector<HTMLElement>('[role="tree"][aria-label="What is in this zip"]');
const inside = () => [...(tree()?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])];
const names = () => inside().map((row) => row.querySelector(".zip-name")?.firstChild?.textContent);
const row = (name: string) => inside().find((one) => one.querySelector(".zip-name")?.firstChild?.textContent === name);
const until = (check: () => void) => vi.waitFor(async () => { await settle(); check(); }, { timeout: 4000 });
const open = async (name: string) => { await press([...root.querySelectorAll<HTMLElement>('[role="option"]')].find((el) => el.querySelector(".file-name")?.textContent === name)); await until(() => expect(card()?.textContent).not.toContain("Checking")); };
const key = (name: string) => act(() => { tree()?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });
const paths = () => [...disk.fake.files.keys()].filter((path) => !path.startsWith(".mini-trash")).sort();
const textOf = (path: string) => { const file = disk.fake.files.get(path); return file?.raw?.toString() ?? file?.content; };

const TRIP: Part[] = [{ name: "Trip/Plan.md", data: "# Lisbon\n\nTake tram 28." }, { name: "Trip/Costs.csv", data: "Item,Euro\nFlat,612\nTrain,19\n" }, { name: "Trip/Maps/Alfama.txt", data: "Up the hill." }, { name: "Trip/Setup.exe", data: "MZ" }];

it("adds nothing while the switch is off, and goes with it", async () => {
  await mount({ "a.txt": "a" }, { "Trip.zip": TRIP }, { labsPick: true });
  await press([...root.querySelectorAll<HTMLElement>('[role="option"]')].find((el) => el.textContent?.includes("Trip.zip")));
  await settle();
  expect([tree(), card(), calls.reads]).toEqual([null, null, 0]);
  await act(() => { sdk.settings = { labsZip: true }; for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); });
  await until(() => expect(tree()).not.toBeNull());
  await act(() => { sdk.settings = {}; for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); });
  expect(tree()).toBeNull();
});

it("lists what is inside, shows a file of it, and goes back to where it was", async () => {
  await mount({}, { "Trip.zip": TRIP });
  await open("Trip.zip");
  expect(names()).toEqual(["Maps", "Alfama.txt", "Costs.csv", "Plan.md", "Setup.exe"]);
  expect(card()?.textContent).toContain("Goes into a new folder, “Trip”, beside the zip.");
  expect(card()?.textContent).toContain("1 of these is a program.");
  await key("End"); await key("ArrowUp"); await key("Enter");
  await until(() => expect(root.querySelector(".zip-file h1, .zip-file h2")?.textContent).toBe("Lisbon"));
  expect(paths()).toEqual(["Trip.zip"]);
  await act(() => { root.querySelector(".zip-file")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await settle();
  expect(row("Plan.md")?.classList.contains("at-cursor")).toBe(true);
  await press(row("Setup.exe"));
  await until(() => expect(root.querySelector(".zip-file")?.textContent).toContain("This is a program"));
});

it("unpacks into one folder, and one Undo moves it to Trash", async () => {
  await mount({}, { "Trip.zip": TRIP });
  await open("Trip.zip");
  await press(buttonIn(card(), "Unpack"));
  await until(() => expect(card()?.textContent).toContain("Unpacked 4 files into “Trip”."));
  expect(paths()).toEqual(["Trip.zip", "Trip/Costs.csv", "Trip/Maps/Alfama.txt", "Trip/Plan.md", "Trip/Setup.exe"]);
  expect(textOf("Trip/Maps/Alfama.txt")).toBe("Up the hill.");
  // It is said in the preview, not a second time under the list.
  expect(root.querySelector(".pick-result")).toBeNull();
  expect(buttonIn(card(), "Move the zip to Trash")).not.toBeNull();
  await press(buttonIn(card(), "Undo"));
  await until(() => expect(paths()).toEqual(["Trip.zip"]));
  expect(card()?.textContent).toContain("Undone. What was unpacked is in Trash.");
});

it("an Undo that did not work says why, and can be tried again", async () => {
  await mount({}, { "Trip.zip": TRIP });
  await open("Trip.zip");
  await press(buttonIn(card(), "Unpack"));
  await until(() => expect(card()?.textContent).toContain("Unpacked 4 files into “Trip”."));
  calls.away = true;
  await press(buttonIn(card(), "Undo"));
  await until(() => expect(card()?.textContent).toContain("The disk is away."));
  calls.away = false;
  await press(buttonIn(card(), "Try again"));
  await until(() => expect(paths()).toEqual(["Trip.zip"]));
  expect(card()?.textContent).toContain("Undone. What was unpacked is in Trash.");
});

it("says what is here already and unpacks only the rest, never over a file", async () => {
  await mount({ "Trip/Plan.md": "# Mine", "Trip/Costs.csv": "Item,Euro\nFlat,612\nTrain,19\n" }, { "Trip (1).zip": TRIP });
  await open("Trip (1).zip");
  await until(() => expect(card()?.textContent).toContain("1 of these 4 files is already in “Trip”, unchanged"));
  expect(["Costs.csv", "Plan.md", "Setup.exe"].map((name) => row(name)?.querySelector(".zip-state")?.textContent)).toEqual(["Already here", "Changed", "New"]);
  await press(buttonIn(card(), "Unpack 3 new or changed"));
  await until(() => expect(card()?.textContent).toContain("1 has a number in its name, beside yours."));
  expect(paths()).toEqual(["Trip (1).zip", "Trip/Costs.csv", "Trip/Maps/Alfama.txt", "Trip/Plan 2.md", "Trip/Plan.md", "Trip/Setup.exe"]);
  expect(textOf("Trip/Plan.md")).toBe("# Mine");
  await press(buttonIn(card(), "Dismiss"));
  await until(() => expect(card()?.textContent).toContain("Nothing new in this zip"));
});

it("unpacks what is ticked, with the keyboard alone", async () => {
  await mount({}, { "Trip.zip": TRIP });
  await open("Trip.zip");
  await key("Home"); await key(" "); await key("End"); await key(" ");
  expect(row("Alfama.txt")?.getAttribute("aria-checked")).toBe("true");
  expect(card()?.textContent).toContain("2 files ticked");
  await press(buttonIn(card(), "Unpack 2"));
  await until(() => expect(paths()).toEqual(["Trip.zip", "Trip/Maps/Alfama.txt", "Trip/Setup.exe"]));
});

it("stops when asked, and keeps only whole files", async () => {
  await mount({}, { "Many.zip": Array.from({ length: 30 }, (_, i) => ({ name: `f${i}.txt`, data: `${i}` })) });
  let letGo = () => {};
  calls.gate = new Promise((done) => { letGo = done; });
  await open("Many.zip");
  await press(buttonIn(card(), "Unpack"));
  await until(() => expect(buttonIn(card(), "Stop")).not.toBeNull());
  await press(buttonIn(card(), "Stop"));
  letGo();
  await until(() => expect(card()?.textContent).toContain("Stopped before the rest."));
  expect(paths().length).toBeLessThan(10);
  expect(paths().some((path) => path.includes("making"))).toBe(false);
});

it("says a zip needs a password, and what is wrong with a damaged one", async () => {
  await mount({}, { "Locked.zip": [{ name: "pay.pdf", data: "x", flags: 1 }], "Cut.zip": build(TRIP).slice(0, 90) });
  await open("Locked.zip");
  expect(card()?.textContent).toContain("This zip needs a password");
  expect([names(), buttonIn(card(), "Unpack")]).toEqual([["pay.pdf"], null]);
  await press([...root.querySelectorAll<HTMLElement>('[role="option"]')].find((el) => el.textContent?.includes("Cut.zip")));
  await until(() => expect(root.textContent).toContain("The end of this zip is missing."));
});

it("makes a zip of a folder, says what stayed out, and Undo takes it back", async () => {
  await mount({ "Menus/Lunch.txt": "Soup 6.50\n".repeat(200), "Menus/.DS_Store": "x" }, {});
  await press([...root.querySelectorAll<HTMLElement>('[role="option"]')].find((el) => el.textContent?.includes("Menus")));
  await settle();
  await openMore(root);
  await press(menuItem("Make a zip of this folder"));
  await until(() => expect(root.querySelector(".pick-result")?.textContent).toMatch(/Made “Menus\.zip” in the workspace folder from 1 file: .* instead of 2\.0 KB\. Left out: \.DS_Store\./));
  expect(paths()).toContain("Menus.zip");
  await press(buttonIn(root.querySelector(".pick-result"), "Undo"));
  await until(() => expect(paths()).not.toContain("Menus.zip"));
  await closeMore(root);
});

it("offers Unpack in a zip's own menu and Make a zip in any other", async () => {
  await mount({ "a.txt": "a" }, { "Trip.zip": TRIP });
  const menu = async (name: string) => { await act(() => { [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((el) => el.textContent?.includes(name))?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })); }); };
  await menu("a.txt");
  expect([menuItem("Unpack"), !!menuItem("Make a zip")]).toEqual([null, true]);
  await act(() => { document.body.querySelector('[role="menu"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await settle();
  await menu("Trip.zip");
  await press(menuItem("Unpack"));
  // The zip is not what the preview shows, so this is said under the list.
  await until(() => expect(root.textContent).toContain("Unpacked 4 files into “Trip”."));
  expect(paths()).toContain("Trip/Plan.md");
});

it("says which files stayed in the zip when all of it was unpacked, and does not offer to throw it away", async () => {
  const mixed: Part[] = [{ name: "Trip/Plan.md", data: "# Lisbon" }, { name: "Trip/Map.txt", data: "Up." }, { name: "Trip/Pay.pdf", data: "%PDF", flags: 0x801 }, { name: "Trip/.env", data: "KEY=1" }, { name: "Trip/.DS_Store", data: "x" }];
  await mount({}, { "Trip.zip": mixed });
  await act(() => { [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((el) => el.textContent?.includes("Trip.zip"))?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })); });
  await press(menuItem("Unpack"));
  await until(() => expect(card()?.textContent).toContain("Unpacked 2 of 4 files into “Trip”"));
  const missed = card()?.querySelector(".zip-missed");
  expect(missed?.getAttribute("aria-label")).toBe("2 files were not unpacked");
  expect([...(missed?.querySelectorAll("li") ?? [])].map((li) => [...li.children].map((el) => el.textContent))).toEqual([
    ["Trip/Pay.pdf", "It needs a password, which Mini can't open yet."], ["Trip/.env", "Secret or private-key files are blocked."]]);
  // They are named once, not in the list under the card too.
  expect(root.querySelector(".zip-left")).toBeNull();
  expect(paths()).toEqual(["Trip.zip", "Trip/Map.txt", "Trip/Plan.md"]);
  expect(buttonIn(card(), "Undo")).not.toBeNull();
  expect(buttonIn(card(), "Move the zip to Trash")).toBeNull();
});

it("says how the unpacking went, and how many files a filter leaves, in lines that were there before", async () => {
  await mount({}, { "Many.zip": Array.from({ length: 14 }, (_, i) => ({ name: `f${i}.txt`, data: `${i}` })) });
  await open("Many.zip");
  const said = root.querySelector('.zip-view > [role="status"]'), found = root.querySelector('.zip-find [role="status"]'), field = root.querySelector<HTMLInputElement>(".zip-find input");
  expect([said?.textContent, found?.textContent]).toEqual(["", ""]);
  await act(() => { if (field) { field.value = "f13"; field.dispatchEvent(new Event("input", { bubbles: true })); } });
  expect(found?.textContent).toBe("1 file");
  await press(buttonIn(card(), "Unpack"));
  await until(() => expect(said?.textContent).toContain("Unpacked 14 files"));
});

it("shows a list from Excel on Windows that is no UTF-8, with its own letters", async () => {
  await mount({}, { "Trip.zip": [{ name: "Trip/Kunden.csv", data: Buffer.from("Name,Stadt\r\nM\u00fcller,K\u00f6ln\r\n", "latin1") }, { name: "Trip/tool.bin", data: new Uint8Array([0x4d, 0x5a, 0, 0xff]) }] });
  await open("Trip.zip");
  await press(row("Kunden.csv"));
  await until(() => expect(root.querySelector(".zip-file")?.textContent).toContain("M\u00fcller"));
  await act(() => { root.querySelector(".zip-file")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await settle();
  await press(row("tool.bin"));
  await until(() => expect(root.querySelector(".zip-file")?.textContent).toContain("can\u2019t show this kind of file"));
});
