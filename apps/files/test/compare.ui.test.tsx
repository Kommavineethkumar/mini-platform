// @vitest-environment happy-dom
// Compare two files (Labs), as a person meets it: the view runs against the real worker on a fake disk.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { menuItem, openMore, press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
const calls = vi.hoisted(() => ({ gate: undefined as Promise<void> | undefined, list: 0 }));
vi.mock("../src/api", () => {
  const ctx = () => disk.fake.ctx;
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      // The host lists folders first, then by lower-cased name (crates/mini-caps/src/fs.rs); the fake disk keeps no order.
      list: async (path = "", includeHidden = false) => {
        calls.list++;
        if (path) await calls.gate;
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
      trashItem: (path: string) => worker["files.trash.v1"]({ path }, ctx()),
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
  handle: (id: string, fn: () => Promise<unknown>) => { sdk.handlers.set(id, fn); return () => { if (sdk.handlers.get(id) === fn) sdk.handlers.delete(id); }; },
  fs: { watch: async () => () => {}, stat: async (path: string) => {
    const file = at(path);
    if (!file) throw Object.assign(new Error("no file"), { code: "not_found" });
    return { exists: true, kind: file.kind, size: Buffer.byteLength(file.content), mtime: file.mtime };
  }, read: async (path: string, range?: { offset?: number; length?: number }) => {
    const file = at(path);
    if (!file) throw new Error("no file");
    const bytes = Buffer.from(file.content, "utf8");
    return range?.offset === undefined ? bytes.toString("base64") : { data: bytes.subarray(range.offset, range.offset + (range.length ?? 0)).toString("base64"), eof: true };
  } },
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
  calls.gate = undefined; calls.list = 0; sdk.settings = {}; sdk.context = { workspace: "fixture" };
});

async function mount(files: Record<string, string> = FILES, on = true) {
  sdk.settings = on ? { labsCompare: true, labsPick: true } : {};
  disk.fake = fakeCtx(files);
  for (const [path, file] of disk.fake.files) file.mtime = Date.UTC(2026, 4, path.startsWith("Archive") ? 1 : 12);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text) ?? null;
const flip = async (value: boolean) => {
  sdk.settings = { labsCompare: value, labsPick: true };
  await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); });
  await settle();
};
const lines = Array.from({ length: 30 }, (_, i) => `Point ${i + 1} of the visit`);
const FILES = {
  "Harbour cafe notes (copy).md": `# Harbour cafe\n\nOpens at 8:00\n${lines.join("\n")}\nAsk about parking\n`,
  "Harbour cafe notes.md": `# Harbour cafe\n\nOpens at 7:30\n${lines.join("\n")}\nAsk about parking\nBring samples\n`,
  "Agenda.md": "# Agenda\n", "Orders.csv": "Order,Item,Amount\nA1,Paper,40\nA2,Printing,120\nA3,Tape,6\n",
  "Archive/Orders.csv": "Order,Item,Amount\nA1,Paper,40\nA2,Printing,95\nA4,Ink,31\n",
  "Windows.txt": "one\r\ntwo\r\n", "Mac.txt": "one\ntwo\n", "Photos/a.txt": "x",
};
const row = (name: string) => [...root.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')].find((el) => el.querySelector(".file-name")?.textContent === name) ?? null;
const picker = () => document.body.querySelector<HTMLElement>('[aria-modal="true"][aria-label^="Compare "][aria-label$="with…"]');
const sheet = () => document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Compare two files"]');
const answer = () => sheet()?.querySelector(".cmp-answer h3")?.textContent;
const cards = () => [...(sheet()?.querySelectorAll(".cmp-card strong") ?? [])].map((el) => el.textContent);
const choose = async (from: string, to: string) => {
  await press(row(from)); await settle();
  await openMore(root, "file");
  await press(menuItem("Compare with…")); await settle();
  await press([...(picker()?.querySelectorAll<HTMLElement>("button.file-row") ?? [])].find((el) => el.querySelector(".file-name")?.textContent === to));
  await settle(); await settle();
};
const key = async (name: string) => { await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); }); await settle(); };

it("switch off: the menu and the pick bar are as before", async () => {
  await mount(FILES, false);
  await press(row("Agenda.md")); await settle();
  await openMore(root, "file");
  expect(menuItem("Compare with…")).toBeNull();
  expect(menuItem("Rename file")).not.toBeNull();
});

it("offers this folder's files, the most alike name first, and says what differs", async () => {
  await mount();
  await press(row("Harbour cafe notes.md")); await settle();
  await openMore(root, "file");
  await press(menuItem("Compare with…")); await settle();
  const names = [...(picker()?.querySelectorAll(".file-name") ?? [])].map((el) => el.textContent);
  expect(names[0]).toBe("Harbour cafe notes (copy).md");
  expect(names).not.toContain("Harbour cafe notes.md");
  await press(picker()?.querySelector<HTMLElement>("button.file-row")); await settle(); await settle();
  expect(answer()).toBe("2 places differ");
  expect([...(sheet()?.querySelectorAll(".cmp-text del, .cmp-text ins") ?? [])].map((el) => el.textContent)).toEqual(["7", "30", "8", "00"]);
  // Said in words too, not only by a sign and a colour.
  expect(sheet()?.querySelector(".differs.left:not(.changed) .sr-only")?.textContent).toBe("Only in the first file: ");
  expect(buttonIn(sheet(), "Show 25 equal lines")).not.toBeNull();
  await press(buttonIn(sheet(), "Show 25 equal lines"));
  expect(sheet()?.textContent).toContain("Point 15 of the visit");
  expect(document.activeElement?.textContent).toContain("Point 15 of the visit");
  expect(disk.fake.calls.some((c) => ["write", "create", "rename", "remove", "mkdir"].includes(c.op))).toBe(false);
});

it("goes to the next and previous difference with the buttons and the keys, and swaps sides", async () => {
  await mount();
  await choose("Harbour cafe notes.md", "Harbour cafe notes (copy).md");
  const count = () => sheet()?.querySelector(".cmp-count")?.textContent;
  expect(count()).toBe("");
  await key("n"); expect(count()).toBe("1 of 2");
  await press(buttonIn(sheet(), "Next difference")); await settle(); expect(count()).toBe("2 of 2");
  await key("n"); expect(count()).toBe("2 of 2");
  await key("p"); expect(count()).toBe("1 of 2");
  const before = cards();
  await press(buttonIn(sheet(), "Swap sides")); await settle(); await settle();
  expect(cards()).toEqual([...before].reverse());
  expect(answer()).toBe("2 places differ");
});

it("finds a file of another folder, puts the older one first and compares a CSV by row", async () => {
  await mount();
  await press(row("Orders.csv")); await settle();
  await openMore(root, "file");
  await press(menuItem("Compare with…")); await settle();
  const field = picker()?.querySelector("input");
  await act(() => { if (field) { field.value = "orders"; field.dispatchEvent(new Event("input", { bubbles: true })); } });
  await vi.waitFor(() => expect(picker()?.querySelector(".file-sub")?.textContent).toBe("Archive"));
  await press(picker()?.querySelector<HTMLElement>("button.file-row")); await settle(); await settle();
  expect(answer()).toBe("3 rows differ");
  const ages = [...(sheet()?.querySelectorAll(".cmp-card") ?? [])].map((el) => el.textContent);
  expect(ages[0]).toMatch(/Older.*Archive/); expect(ages[1]).toMatch(/Newer, by 11 days.*Workspace/);
  expect([...(sheet()?.querySelectorAll("tbody th") ?? [])].map((el) => el.textContent)).toEqual(["Equal", "Changed", "Only in newer", "Only in older"]);
  expect([sheet()?.querySelector("tr.changed del")?.textContent, sheet()?.querySelector("tr.changed ins")?.textContent]).toEqual(["95", "120"]);
  await press(buttonIn(sheet(), "Text")); await settle();
  expect(sheet()?.querySelector(".cmp-table")).toBeNull();
  expect(sheet()?.querySelectorAll(".differs").length).toBeGreaterThan(0);
});

it("with two files picked the bar offers Compare; with three or a folder it does not", async () => {
  await mount();
  const pick = async (name: string) => { await act(() => { row(name)?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true })); }); await settle(); };
  const bar = () => root.querySelector('[aria-label="Picked items"]');
  await pick("Windows.txt"); expect(buttonIn(bar(), "Compare")).toBeNull();
  await pick("Photos"); expect(buttonIn(bar(), "Compare")).toBeNull();
  await pick("Photos"); await pick("Mac.txt");
  await press(buttonIn(bar(), "Compare")); await settle(); await settle();
  expect(answer()).toBe("Only the line endings differ");
  expect(sheet()?.textContent).toContain("the Windows way (CRLF)");
  await press(buttonIn(sheet(), "Close")); await settle();
  await pick("Agenda.md"); expect(buttonIn(bar(), "Compare")).toBeNull();
});

it("says so when a file is gone, and Retry reads again", async () => {
  await mount();
  await press(row("Agenda.md")); await settle();
  await openMore(root, "file");
  await press(menuItem("Compare with…")); await settle();
  const gone = disk.fake.files.get("Mac.txt");
  disk.fake.files.delete("Mac.txt");
  await press([...(picker()?.querySelectorAll<HTMLElement>("button.file-row") ?? [])].find((el) => el.textContent?.includes("Mac.txt"))); await settle(); await settle();
  expect(sheet()?.querySelector('.mini-banner-text')?.textContent).toContain("Mac.txt is no longer there.");
  if (gone) disk.fake.files.set("Mac.txt", gone);
  await press(buttonIn(sheet(), "Retry")); await settle(); await settle();
  expect(answer()).toBe("Nothing is the same in these two");
});

it("flipping the switch off closes it and keeps an unsaved edit; the edit is said to be left out", async () => {
  await mount();
  await press(row("Agenda.md")); await settle();
  await press(buttonIn(root, "Edit")); await settle();
  const field = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit Agenda.md"]');
  await act(() => { if (field) { field.value = "# Agenda, changed\n"; field.dispatchEvent(new Event("input", { bubbles: true })); } });
  await openMore(root, "file");
  await press(menuItem("Compare with…")); await settle();
  await press([...(picker()?.querySelectorAll<HTMLElement>("button.file-row") ?? [])].find((el) => el.textContent?.includes("Mac.txt"))); await settle(); await settle();
  expect(sheet()?.textContent).toContain("Your unsaved edits to Agenda.md are not in this comparison.");
  await flip(false);
  expect(sheet()).toBeNull();
  expect(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Edit Agenda.md"]')?.value).toBe("# Agenda, changed\n");
  await flip(true);
  expect(sheet()).toBeNull();
  await openMore(root, "file");
  expect(menuItem("Compare with…")).not.toBeNull();
});
