// @vitest-environment happy-dom
// Start a folder the way you always do (Labs), as a person meets it: the view runs against the real worker on a fake disk.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { closeMore, menuItem, openMore, press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
vi.mock("../src/api", () => {
  const ctx = () => disk.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      list: async (path = "", includeHidden = false) => {
        const reply = await worker["files.list.v1"]({ path, includeHidden }, ctx());
        reply.entries.sort((a, b) => Number(b.kind === "dir") - Number(a.kind === "dir") || a.name.localeCompare(b.name));
        return reply;
      },
      read: (path: string, options?: { trackRecent?: boolean }) => worker["files.read.v1"]({ path, ...options }, ctx()),
      checkpoints: (path?: string) => worker["files.checkpoint.list.v1"](path ? { path } : {}, ctx()),
      recent: () => worker["files.widget.recent.v1"]({ limit: 20 }, ctx()),
      bookmarks: () => worker["files.bookmark.list.v1"](undefined, ctx()),
      trashItem: (path: string, expectedState?: string) => worker["files.trash.v1"]({ path, ...(expectedState === undefined ? {} : { expectedState }) }, ctx()),
      trash: () => worker["files.trash.list.v1"](undefined, ctx()),
    },
  };
});
const sdk = vi.hoisted(() => ({
  saved: new Map<string, unknown>(), read: [] as string[], toast: vi.fn(), settings: {} as Record<string, unknown>, context: { workspace: "fixture" }, listeners: new Map<string, Set<(value: unknown) => void>>(),
}));
type Wrap = { present: boolean; value?: unknown };
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return sdk.context; },
  get settings() { return sdk.settings; },
  view: { params: {}, slot: "full-page" },
  on: (event: string, fn: (value: unknown) => void) => { const all = sdk.listeners.get(event) ?? new Set(); sdk.listeners.set(event, all.add(fn)); return () => { all.delete(fn); }; },
  handle: () => () => {},
  fs: { watch: async () => () => {} },
  ui: { setTitle: () => {}, toast: sdk.toast, toastError: () => {} }, intents: { send: async () => ({ ok: true }) },
  cap: async (capability: string, op: string, args: Record<string, any>) => {
    if (capability !== "storage.kv") return disk.fake.ctx.cap(capability, op, args);
    const at = (key: string) => `${args.expectedWorkspace}:${key}`;
    for (const [key, was] of Object.entries(args.checks as Record<string, Wrap>)) if (JSON.stringify(sdk.saved.get(at(key))) !== JSON.stringify(was.value)) return { swapped: false };
    for (const [key, value] of Object.entries(args.entries)) sdk.saved.set(at(key), structuredClone(value));
    for (const key of args.deleteKeys) sdk.saved.delete(at(key));
    return { swapped: true };
  },
  kv: {
    get: async (key: string, workspace?: string) => { sdk.read.push(key); return sdk.saved.get(`${workspace}:${key}`); },
    set: async (key: string, value: unknown, workspace?: string) => { sdk.saved.set(`${workspace}:${key}`, value); },
    list: async (prefix: string, workspace?: string) => { sdk.read.push(prefix); return [...sdk.saved.keys()].filter((key) => key.startsWith(`${workspace}:${prefix}`)).map((key) => key.slice(`${workspace}:`.length)); },
  },
} }));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div")), KEEP = "Keep this layout…", NEW = "New from a layout…";
afterEach(async () => { await act(() => render(null, root)); sdk.saved.clear(); sdk.read = []; sdk.toast.mockClear(); sdk.settings = {}; sdk.context = { workspace: "fixture" }; });

const settle = async (rounds = 14) => { for (let i = 0; i < rounds; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
async function mount(files: Record<string, string>, settings: Record<string, unknown> = { labsFolderSetup: true }) {
  sdk.settings = settings;
  disk.fake = fakeCtx(files);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const flip = async (settings: Record<string, unknown>) => { sdk.settings = settings; await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); }); await settle(); };
const sheet = () => document.body.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
const button = (text: string | RegExp, inside: ParentNode | null = sheet()) => [...(inside?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => { const said = (b.getAttribute("aria-label") ?? b.textContent ?? "").trim(); return typeof text === "string" ? said === text : text.test(said); }) ?? null;
const field = (label: string) => [...(sheet()?.querySelectorAll<HTMLInputElement>("input.inp") ?? [])].find((f) => f.getAttribute("aria-label") === label || (f.id && sheet()?.querySelector(`label[for="${f.id}"]`)?.textContent === label)) ?? null;
const type = async (label: string, text: string) => { const f = field(label); await act(() => { if (f) { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); } }); await settle(); };
const rows = () => [...(sheet()?.querySelectorAll<HTMLElement>(".lay-row") ?? [])];
const row = (name: string) => rows().find((r) => r.querySelector(".lay-name")?.textContent === name);
const tick = async (box: Element | null | undefined) => { await act(() => { (box as HTMLInputElement | null)?.click(); }); await settle(4); };
const openNew = async () => { await press(root.querySelector<HTMLElement>('[aria-label="New"]')); await press(menuItem(NEW)); await vi.waitFor(() => expect(sheet()?.querySelector(".lay-card")).toBeTruthy()); await settle(); };
const openKeep = async (folder: string) => { const at = [...root.querySelectorAll<HTMLElement>("[data-flip-key]")].find((el) => el.dataset.flipKey === folder); await act(() => { at?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); }); await press(menuItem(KEEP)); await vi.waitFor(() => expect(sheet()?.querySelector(".lay-tree")).toBeTruthy()); await settle(); };
const onDisk = () => [...disk.fake.files.keys()].filter((path) => !path.startsWith(".")).sort();

const MINE = {
  "Harbour cafe 2026/README.md": "# Harbour cafe, 2026\n", "Harbour cafe 2026/Brief/Brief template.md": "For Harbour cafe", "Harbour cafe 2026/Work/menu 1.txt": "a", "Harbour cafe 2026/Work/menu 2.txt": "b",
  "Harbour cafe 2026/Work/menu 3.txt": "c", "Harbour cafe 2026/Work/menu 4.txt": "d", "Harbour cafe 2026/.env": "KEY=1", "North bakery 2025/README.md": "x",
};

it("adds nothing and reads nothing while the switch is off, and all of it goes when it is switched off", async () => {
  await mount(MINE, {});
  expect(root.querySelector('[aria-label="New file"]')).not.toBeNull();
  await openMore(root);
  expect(menuItem(NEW)).toBeNull();
  await closeMore(root);
  await flip({ labsFolderSetup: true });
  await openNew();
  expect(sheet()).not.toBeNull();
  await flip({});
  expect(sheet()).toBeNull();
  expect(root.querySelector('[aria-label="New"]')).toBeNull();
});

it("keeps a folder, makes a new one from it with other words, and Undo takes that back", async () => {
  await mount(MINE);
  expect(sdk.read.filter((key) => key.includes("layout"))).toEqual([]);
  await openKeep("Harbour cafe 2026");
  expect(field("What to call “Harbour cafe”")?.value).toBe("Name");
  expect(field("What to call “2026”")?.value).toBe("Year");
  expect(sheet()?.textContent).toContain("Keeps 2 folders and 2 files");
  expect(sheet()?.textContent).toContain("4 files, not kept");
  await type("What to call “Harbour cafe”", "Year");
  const wrong = field("What to call “Harbour cafe”");
  expect(wrong?.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(wrong?.getAttribute("aria-describedby") ?? "")?.textContent?.trim()).toBeTruthy();
  await type("What to call “Harbour cafe”", "Client");
  await type("Name of the layout", "Client project");
  await press(button("Keep layout"));
  await vi.waitFor(() => expect(sheet()).toBeNull());
  expect(JSON.stringify([...sdk.saved])).not.toContain("KEY=1");

  await openNew();
  await press(button(/Client project/));
  await settle();
  expect(button(/^Make/)?.disabled).toBe(true);
  expect(sheet()?.textContent).toContain("Fill in Client to go on.");
  await type("Client", "Vale garden");
  await type("Year", "2027");
  expect(rows().map((r) => r.querySelector(".lay-name")?.textContent)).toEqual(["Vale garden 2027", "Brief", "Brief template.md", "Work", "README.md"]);
  await press(button("Make 3 folders and 2 files"));
  await vi.waitFor(() => expect(root.textContent).toContain("Made “Vale garden 2027” with 2 folders and 2 files."));
  expect(disk.fake.files.get("Vale garden 2027/README.md")?.content).toBe("# Vale garden, 2027\n");
  expect(disk.fake.files.get("Vale garden 2027/Brief/Brief template.md")?.content).toBe("For Vale garden");
  await press(button("Undo", root));
  await vi.waitFor(() => expect(root.textContent).toContain("Undone. What was made is in Trash."));
  expect(onDisk().some((path) => path.startsWith("Vale"))).toBe(false);
});

it("marks what is here already, leaves it alone, and does not take back what was changed since", async () => {
  await mount({ "Household papers 2030/What is where.md": "mine", "Household papers 2030/Health/letter.pdf": "x" });
  await openNew();
  await press(button(/Year of household papers/));
  await type("Year", "2030");
  expect(row("Health")?.textContent).toContain("Already here, left alone");
  expect(row("Health")?.querySelector("input")).toBeNull();
  await tick(row("Insurance")?.querySelector("input"));
  await press(button("Make 4 folders"));
  await vi.waitFor(() => expect(root.textContent).toContain("Added 4 folders to “Household papers 2030”. 3 were already here and were left alone."));
  expect(disk.fake.files.get("Household papers 2030/What is where.md")?.content).toBe("mine");
  expect(disk.fake.dirs.has("Household papers 2030/Insurance")).toBe(false);
  disk.fake.files.set("Household papers 2030/Home/lease.pdf", { content: "signed", kind: "file", mtime: 5 });
  await press(button("Undo", root));
  await vi.waitFor(() => expect(root.textContent).toContain("Moved 3 of 4 to Trash."));
  expect(root.textContent).toContain("Changed since, so it was left as it is.");
  // Nothing more to try: what the person put there stays.
  expect(button(/Undo|Try again/, root)).toBeFalsy();
  expect(disk.fake.files.has("Household papers 2030/Home/lease.pdf")).toBe(true);
});

it("says at the field what a name cannot hold, and goes on from field to field with Enter", async () => {
  await mount({});
  await openNew();
  await press(button(/^.*Client project/));
  await settle();
  expect(document.activeElement).toBe(field("Client"));
  await type("Client", "A: B");
  expect(sheet()?.querySelector('[role="alert"]')?.textContent).toMatch(/Windows does not allow :/);
  expect(button(/^Make/)?.disabled).toBe(true);
  await type("Client", "Ana & Zoë");
  await act(() => { field("Client")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(document.activeElement).toBe(field("Year"));
  await press(button("Layouts"));
  await settle();
  expect(document.activeElement?.getAttribute("data-layout")).toBe("example:client");
});

it("lets any words be a blank, and refuses ones that are nowhere", async () => {
  await mount({ "Plans/Menu for Oslo.md": "Oslo", "Plans/Notes.md": "x" });
  await openKeep("Plans");
  await press(button("Mark other words"));
  await type("Words that change", "Bergen");
  await type("What to call them", "Town");
  expect(sheet()?.textContent).toContain("These words are not in a name here, nor inside a ticked text.");
  await type("Words that change", "Oslo");
  await press(button("Add blank"));
  await settle();
  expect(field("What to call “Oslo”")?.value).toBe("Town");
  expect(rows().some((r) => r.querySelector(".lay-name")?.textContent === "Menu for Town.md")).toBe(true);
});

it("deletes a layout with an Undo, renames it, and changes it from its folder", async () => {
  await mount(MINE);
  await openKeep("Harbour cafe 2026");
  await type("Name of the layout", "Studio");
  await press(button("Keep layout"));
  await vi.waitFor(() => expect(sheet()).toBeNull());
  const kept = () => Object.fromEntries([...sdk.saved].filter(([key]) => key.includes("layout"))), before = structuredClone(kept());
  await openNew();
  await press(button("More for Studio"));
  await press(menuItem("Delete layout"));
  await settle();
  expect([...sdk.saved.keys()].filter((key) => key.includes("layout"))).toEqual([]);
  await press(button("Undo"));
  await settle();
  expect(kept()).toEqual(before);
  await press(button("More for Studio"));
  await press(menuItem("Rename"));
  await type("Name of the layout", "Our clients");
  await press(button("Rename"));
  await settle();
  await press(button("More for Our clients"));
  await press(menuItem("Change it from its folder…"));
  await vi.waitFor(() => expect(sheet()?.textContent).toContain("Change “Our clients”"));
  await settle();
  await tick(row("Work")?.querySelector("input"));
  await press(button("Change layout"));
  await vi.waitFor(() => expect(sheet()).toBeNull());
  expect(Object.keys(kept()).filter((key) => key.startsWith("fixture:files:layout:"))).toHaveLength(1);
  expect(JSON.stringify(kept())).not.toContain("Work");
  expect([...sdk.saved.keys()].filter((key) => key.includes("layoutfile"))).toHaveLength(2);
});

it("closes when the workspace changes under it", async () => {
  await mount(MINE);
  await openNew();
  sdk.context = { workspace: "other" };
  await act(() => { for (const fn of sdk.listeners.get("workspace") ?? []) fn({ workspace: "other" }); for (const fn of sdk.listeners.get("context") ?? []) fn({ workspace: "other" }); });
  await settle();
  expect(sheet()).toBeNull();
});
