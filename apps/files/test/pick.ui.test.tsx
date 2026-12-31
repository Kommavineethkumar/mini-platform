// @vitest-environment happy-dom
// Pick several files (Labs), as a person meets it: the view runs against the real worker on a fake disk.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { addToProject, setCanAddToProject } from "@mini/kit";
import { menuItem, openMore, press } from "./menus";

const disk = vi.hoisted(() => ({ fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx> }));
const calls = vi.hoisted(() => ({ gate: undefined as Promise<void> | undefined, fail: new Set<string>() }));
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
      trashItem: (path: string) => worker["files.trash.v1"]({ path }, ctx()),
      trashIf: (path: string, as: object) => worker["files.trash.v1"]({ path, ...as }, ctx()),
      trash: () => worker["files.trash.list.v1"](undefined, ctx()),
      restoreTrash: (id: string) => worker["files.trash.restore.v1"]({ id }, ctx()),
      emptyTrash: () => worker["files.trash.empty.v1"](undefined, ctx()),
      copy: (path: string, to?: string) => worker["files.copy.v1"](to === undefined ? { path } : { path, to }, ctx()),
      move: async (path: string, to: string) => { await calls.gate; if (calls.fail.has(path)) throw new Error("This file is in use."); return worker["files.move.v1"]({ path, to }, ctx()); },
    },
  };
});
const sdk = vi.hoisted(() => ({
  saved: new Map<string, unknown>(), toast: vi.fn(), send: vi.fn(async (_: unknown) => ({ ok: false, handler: null, status: "cancelled" })), handlers: new Map<string, () => Promise<unknown>>(), kvSet: vi.fn(),
  settings: {} as Record<string, unknown>, context: { workspace: "fixture" }, listeners: new Map<string, Set<(value: unknown) => void>>(),
}));
const told = vi.hoisted(() => ({ visible: true, trigger: vi.fn(async () => "sent") }));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return sdk.context; },
  get settings() { return sdk.settings; },
  get visible() { return told.visible; },
  activities: { trigger: told.trigger },
  view: { params: {}, slot: "full-page" },
  on: (event: string, fn: (value: unknown) => void) => {
    const all = sdk.listeners.get(event) ?? new Set();
    sdk.listeners.set(event, all.add(fn));
    return () => { all.delete(fn); };
  },
  handle: (id: string, fn: () => Promise<unknown>) => { sdk.handlers.set(id, fn); return () => { if (sdk.handlers.get(id) === fn) sdk.handlers.delete(id); }; },
  ui: { setTitle: () => {}, toast: sdk.toast, toastError: () => {} },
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
  sdk.saved.clear(); sdk.toast.mockClear(); sdk.kvSet.mockClear();
  calls.gate = undefined; calls.fail.clear(); sdk.settings = {}; sdk.context = { workspace: "fixture" };
});

async function mount(files: Record<string, string>, on = true) {
  sdk.settings = on ? { labsPick: true } : {};
  disk.fake = fakeCtx(files);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const rows = () => [...root.querySelectorAll('[role="listbox"] [role="option"] .file-name')].map((el) => el.textContent);
const modal = (label: string) => document.body.querySelector<HTMLElement>(`[aria-modal="true"][aria-label="${label}"]`);
const buttonIn = (scope: ParentNode | null, text: string) =>
  [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text) ?? null;
const flip = async (value: boolean) => {
  sdk.settings = { labsPick: value };
  await act(() => { for (const fn of sdk.listeners.get("settings") ?? []) fn(sdk.settings); });
  await settle();
};
const FILES = { "Reports/old.md": "old", "agenda.md": "a", "budget.csv": "b", "notes.md": "n", "plan.md": "p" };
const list = () => { const el = root.querySelector<HTMLElement>('[role="listbox"]'); if (!el) throw new Error("no list"); return el; };
const row = (name: string) => { const el = [...root.querySelectorAll<HTMLButtonElement>('[role="option"]')].find((r) => r.querySelector(".file-name")?.textContent === name); if (!el) throw new Error(`no row ${name}`); return el; };
const click = async (name: string, init: MouseEventInit = {}, part?: string) => {
  const target = part ? row(name).querySelector<HTMLElement>(part) : row(name);
  await act(() => { target?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })); });
  await settle();
};
const key = async (name: string, init: KeyboardEventInit = {}, on: HTMLElement = list()) => {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init });
  await act(() => { on.dispatchEvent(event); });
  await settle();
  return event;
};
const picked = () => [...root.querySelectorAll('[role="option"][aria-selected="true"] .file-name')].map((el) => el.textContent);
const bar = () => root.querySelector<HTMLElement>('[aria-label="Picked items"]');
const line = () => root.querySelector<HTMLElement>('[data-mini-region="file-column/job-result"]');
const on = (path: string) => disk.fake.files.has(path);
const type = async (label: string, value: string) => {
  const box = [...document.body.querySelectorAll<HTMLLabelElement>("label.lbl")].find((l) => l.textContent === label);
  const input = box && document.getElementById(box.htmlFor) as HTMLInputElement | null;
  if (!input) throw new Error(`no field ${label}`);
  await act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
};

it("shows nothing new while the switch is off, and a modified click or Space opens the row and picks nothing", async () => {
  await mount(FILES, false);
  expect(list().hasAttribute("aria-multiselectable")).toBe(false);
  expect(root.querySelector(".pick-box, .pickable, .pick-bar")).toBeNull();
  await click("notes.md", { metaKey: true });
  expect(root.querySelector(".preview-title h2")?.textContent).toBe("notes.md");
  expect(picked()).toEqual(["notes.md"]);
  await key(" ");
  expect(root.querySelector(".preview-title h2")?.textContent).toBe("notes.md");
  expect(picked()).toEqual(["notes.md"]);
  expect((await key("a", { metaKey: true })).defaultPrevented).toBe(false);
  expect(bar()).toBeNull();
  expect(root.querySelector(".folder-summary")?.textContent).toContain("4 files");
});

it("picks with a modified click, Shift, the box, Space and all, and lets go with Escape", async () => {
  await mount({ ...FILES, ".env": "SECRET=1" });
  expect(list().getAttribute("aria-multiselectable")).toBe("true");
  expect(picked()).toEqual([]);
  expect(row("agenda.md").getAttribute("aria-current")).toBe("true");
  await click("budget.csv", { metaKey: true });
  expect(root.querySelector(".preview-title h2")?.textContent).toBe("agenda.md");
  await click("plan.md", { shiftKey: true });
  expect(picked()).toEqual(["budget.csv", "notes.md", "plan.md"]);
  expect(bar()?.textContent).toContain("3 picked");
  expect(root.querySelector(".folder-summary")).toBeNull();
  await click("notes.md", {}, "[data-pick-box]");
  expect(picked()).toEqual(["budget.csv", "plan.md"]);
  await key("Escape");
  expect(picked()).toEqual([]);
  expect(root.querySelector(".folder-summary")).not.toBeNull();

  await key("ArrowUp"); // from notes.md, the row pressed last
  await key(" ");
  expect(picked()).toEqual(["budget.csv"]);
  await key("ArrowDown", { shiftKey: true });
  expect(picked()).toEqual(["budget.csv", "notes.md"]);
  expect((await key("a", { ctrlKey: true })).defaultPrevented).toBe(true);
  expect(picked()).toEqual(["Reports", "agenda.md", "budget.csv", "notes.md", "plan.md"]);
  expect(bar()?.textContent).toContain("1 blocked item left out.");
  await click(".env", { metaKey: true });
  expect(root.textContent).toContain("“.env” can't be picked. Secret or private-key files are blocked.");
  // The filter field keeps its own Select all.
  const field = root.querySelector<HTMLInputElement>(".search-row input");
  if (!field) throw new Error("no filter");
  await key("Escape");
  expect((await key("a", { metaKey: true }, field)).defaultPrevented).toBe(false);
  expect(picked()).toEqual([]);
});

it("moves several files, says what happened, and one Undo puts them all back", async () => {
  await mount(FILES);
  calls.fail.add("plan.md");
  for (const name of ["agenda.md", "budget.csv", "plan.md"]) await click(name, { metaKey: true });
  await press(buttonIn(bar(), "Move to…"));
  await settle();
  const picker = modal("Move 3 items");
  await press(buttonIn(picker, "Reports"));
  await settle();
  await press(buttonIn(modal("Move 3 items"), "Move here"));
  await settle();
  expect(on("Reports/agenda.md") && on("Reports/budget.csv") && on("plan.md")).toBe(true);
  expect(rows()).toEqual(["Reports", "notes.md", "plan.md"]);
  // The open file was one of them, so it is shown where it is now.
  expect(root.querySelector(".preview-path")?.textContent).toBe("Reports/agenda.md");
  expect(line()?.textContent).toContain("Moved 2 of 3 items to “Reports”.");
  expect(line()?.textContent).toContain("This file is in use.");
  expect(picked()).toEqual([]);
  await press(buttonIn(line(), "Undo"));
  await settle();
  expect(on("agenda.md") && on("budget.csv") && !on("Reports/agenda.md")).toBe(true);
  expect(line()?.textContent).toContain("Put back 2 items.");
  expect(buttonIn(line(), "Undo")).toBeNull();
  await press(buttonIn(line(), "Dismiss"));
  expect(line()).toBeNull();
});

it("Ctrl+Z takes back what was done last: a job over several items, the one before it, then the single change before them", async () => {
  await mount({ ...FILES, "extra.md": "e" });
  const z = () => key("z", { ctrlKey: true });
  await click("extra.md");
  await key("Delete");
  expect(on("extra.md")).toBe(false);
  for (const names of [["agenda.md", "budget.csv"], ["notes.md", "plan.md"]]) {
    for (const name of names) await click(name, { ctrlKey: true });
    await press(buttonIn(bar(), "Move to Trash"));
    await settle();
  }
  expect(rows()).toEqual(["Reports"]);
  await z();
  expect(line()?.textContent).toContain("Put back 2 items.");
  expect(rows()).toEqual(["Reports", "notes.md", "plan.md"]);
  await z();
  expect(rows()).toEqual(["Reports", "agenda.md", "budget.csv", "notes.md", "plan.md"]);
  await z();
  expect(on("extra.md")).toBe(true);
  expect((await z()).defaultPrevented).toBe(false);
});

it("Undo of several copies leaves the one that was written in since", async () => {
  await mount(FILES);
  for (const name of ["agenda.md", "plan.md"]) await click(name, { metaKey: true });
  await press(buttonIn(bar(), "Copy to…"));
  await settle();
  await press(buttonIn(modal("Copy 2 items"), "Reports"));
  await settle();
  await press(buttonIn(modal("Copy 2 items"), "Copy here"));
  await settle();
  const copy = disk.fake.files.get("Reports/plan.md");
  if (!copy) throw new Error("no copy");
  copy.content = "an hour of work"; copy.mtime = 999;
  await press(buttonIn(line(), "Undo"));
  await settle();
  expect(on("Reports/agenda.md")).toBe(false);
  expect(disk.fake.files.get("Reports/plan.md")?.content).toBe("an hour of work");
  expect(line()?.textContent).toContain("“plan.md” changed since, so it was left as it is.");
});

it("an Undo that could not take everything back can be asked for again, for what is left", async () => {
  await mount(FILES);
  for (const name of ["agenda.md", "budget.csv", "plan.md"]) await click(name, { metaKey: true });
  await press(buttonIn(bar(), "Move to…"));
  await settle();
  await press(buttonIn(modal("Move 3 items"), "Reports"));
  await settle();
  await press(buttonIn(modal("Move 3 items"), "Move here"));
  await settle();
  // The disk went away for a moment: only one of them goes back.
  calls.fail.add("Reports/agenda.md"); calls.fail.add("Reports/plan.md");
  await press(buttonIn(line(), "Undo"));
  await settle();
  expect(line()?.textContent).toContain("Put back 1 of 3 items.");
  calls.fail.clear();
  await press(buttonIn(line(), "Undo the rest"));
  await settle();
  expect(on("agenda.md") && on("budget.csv") && on("plan.md")).toBe(true);
  expect(line()?.textContent).toContain("Put back 2 items.");
  expect(buttonIn(line(), "Undo")).toBeNull();
  expect(buttonIn(line(), "Undo the rest")).toBeNull();
});

it("picks the ones that could not be moved again, so they can be tried once more", async () => {
  await mount(FILES);
  for (const name of ["agenda.md", "budget.csv", "plan.md"]) await click(name, { metaKey: true });
  const moveThem = async (title: string) => {
    await press(buttonIn(bar(), "Move to…"));
    await settle();
    await press(buttonIn(modal(title), "Reports"));
    await settle();
    await press(buttonIn(modal(title), "Move here"));
    await settle();
  };
  calls.fail.add("agenda.md"); calls.fail.add("plan.md");
  await moveThem("Move 3 items");
  expect(line()?.textContent).toContain("Moved 1 of 3 items to “Reports”.");
  expect(line()?.textContent).toContain("2 were not moved");
  await press(buttonIn(line(), "Pick them again"));
  expect(picked()).toEqual(["agenda.md", "plan.md"]);
  expect(document.activeElement).toBe(list());
  expect(buttonIn(line(), "Pick them again")).toBeNull();
  calls.fail.clear();
  await moveThem("Move 2 items");
  expect(on("Reports/agenda.md") && on("Reports/plan.md")).toBe(true);
  expect(line()?.textContent).toContain("Moved 2 items to “Reports”.");
  expect(buttonIn(line(), "Pick them again")).toBeNull();
});

it("tells Mini how a long job ended when Files is not on screen, and nothing when it is", async () => {
  await mount(FILES);
  const move = async (names: string[]) => {
    for (const name of names) await click(name, { metaKey: true });
    await press(buttonIn(bar(), "Move to…"));
    await settle();
    const title = `Move ${names.length} items`;
    await press(buttonIn(modal(title), "Reports"));
    await settle();
    // The clock of the job alone: it began, and ended eleven seconds later.
    const real = Date.now.bind(Date);
    let asked = 0;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => real() + (asked++ === 0 ? 0 : 11_000));
    try { await press(buttonIn(modal(title), "Move here")); await settle(); } finally { clock.mockRestore(); }
  };
  await move(["agenda.md", "budget.csv"]);
  expect(told.trigger).not.toHaveBeenCalled();
  told.visible = false;
  try {
    await move(["notes.md", "plan.md"]);
    expect(told.trigger).toHaveBeenCalledWith("job.done", { said: "Moved 2 items" }, { title: "Moved 2 items", priority: "normal" });
  } finally { told.visible = true; told.trigger.mockClear(); }
});

it("does not offer a picked folder as the place its own things go", async () => {
  await mount(FILES);
  await click("Reports", { metaKey: true });
  await click("notes.md", { metaKey: true });
  await press(buttonIn(bar(), "Copy to…"));
  await settle();
  const folder = [...(modal("Copy 2 items")?.querySelectorAll<HTMLButtonElement>(".file-row") ?? [])][0];
  expect(folder?.disabled).toBe(true);
  expect(folder?.textContent).toContain("Can’t go into itself");
});

it("moves to Trash and restores by Undo; copies and the copies go to Trash by Undo", async () => {
  await mount(FILES);
  await click("notes.md", { metaKey: true });
  await click("plan.md", { metaKey: true });
  await press(buttonIn(bar(), "Move to Trash"));
  await settle();
  expect(on("notes.md") || on("plan.md")).toBe(false);
  expect(line()?.textContent).toContain("Moved 2 items to Trash.");
  await press(buttonIn(line(), "Undo"));
  await settle();
  expect(on("notes.md") && on("plan.md")).toBe(true);

  await click("notes.md", { metaKey: true });
  await press(buttonIn(bar(), "Copy to…"));
  await settle();
  await press(buttonIn(modal("Copy notes.md"), "Reports"));
  await settle();
  await press(buttonIn(modal("Copy notes.md"), "Copy here"));
  await settle();
  expect(on("notes.md") && on("Reports/notes.md")).toBe(true);
  await press(buttonIn(line(), "Undo"));
  await settle();
  expect(on("notes.md") && !on("Reports/notes.md")).toBe(true);
  expect(line()?.textContent).toContain("Moved the copy to Trash.");
});

it("previews every new name, will not start on a clash, then renames and takes it back", async () => {
  await mount(FILES);
  await click("notes.md", { metaKey: true });
  await click("plan.md", { metaKey: true });
  await press(buttonIn(bar(), "Rename…"));
  await settle();
  const sheet = () => document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Rename 2 items"]');
  const start = () => [...(sheet()?.querySelectorAll<HTMLButtonElement>(".btn.primary") ?? [])][0];
  expect(start()?.disabled).toBe(true);
  await type("Words to look for", "notes");
  await type("Put instead", "plan");
  expect(sheet()?.textContent).toContain("Same new name as “plan.md”.");
  expect(start()?.disabled).toBe(true);
  await press([...(sheet()?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [])].find((b) => b.textContent === "Number them"));
  await type("Name for all of them", "Meeting");
  expect([...(sheet()?.querySelectorAll(".pick-new") ?? [])].map((el) => el.textContent)).toEqual(["Meeting 1.md", "Meeting 2.md"]);
  expect(start()?.disabled).toBe(false);
  await press(start());
  await settle();
  expect(on("Meeting 1.md") && on("Meeting 2.md") && !on("notes.md")).toBe(true);
  expect(line()?.textContent).toContain("Renamed 2 items.");
  await press(buttonIn(line(), "Undo"));
  await settle();
  expect(on("notes.md") && on("plan.md") && !on("Meeting 1.md")).toBe(true);
});

it("asks before unsaved edits go with a moved file, and a rename keeps them open at the new name", async () => {
  await mount(FILES);
  await press(buttonIn(root, "Edit"));
  const editor = () => root.querySelector<HTMLTextAreaElement>("textarea");
  await act(() => { const el = editor(); if (el) { el.value = "typed"; el.dispatchEvent(new Event("input", { bubbles: true })); } });
  await click("agenda.md", { metaKey: true });
  await click("notes.md", { metaKey: true });
  await press(buttonIn(bar(), "Move to Trash"));
  await settle();
  expect(on("agenda.md") && on("notes.md")).toBe(true);
  await press(buttonIn(modal("Save your changes?"), "Keep editing"));
  await settle();
  expect(picked()).toEqual(["agenda.md", "notes.md"]);
  await press(buttonIn(bar(), "Rename…"));
  await settle();
  await press([...document.body.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === "Add before or after"));
  await type("Words to add", "May ");
  await press([...document.body.querySelectorAll<HTMLButtonElement>('[aria-label="Rename 2 items"] .btn.primary')][0]);
  await settle();
  expect(on("May agenda.md")).toBe(true);
  expect(editor()?.value).toBe("typed");
  expect(root.querySelector(".preview-title h2")?.textContent).toBe("May agenda.md");
  await press(buttonIn(root, "Save file"));
  await settle();
  expect(disk.fake.files.get("May agenda.md")?.content).toBe("typed");
});

it("shows how far a job is and can be stopped between items", async () => {
  await mount(FILES);
  let open = () => {};
  calls.gate = new Promise((done) => { open = done; });
  for (const name of ["agenda.md", "budget.csv", "plan.md"]) await click(name, { metaKey: true });
  await press(buttonIn(bar(), "Move to…"));
  await settle();
  await press(buttonIn(modal("Move 3 items"), "Reports"));
  await settle();
  await press(buttonIn(modal("Move 3 items"), "Move here"));
  await settle();
  const job = () => root.querySelector<HTMLElement>('[data-mini-region="file-column/job"]');
  expect(job()?.textContent).toContain("Moving 1 of 3…");
  await press(buttonIn(job(), "Stop"));
  open();
  await settle();
  expect(line()?.textContent).toContain("Moved 1 of 3 items to “Reports”. Stopped before the rest.");
  expect(on("Reports/agenda.md") && on("budget.csv") && on("plan.md")).toBe(true);
});

it("lets go on another folder or filter and when the switch goes off, and keeps the open file", async () => {
  await mount(FILES);
  await click("notes.md", { metaKey: true });
  await press([...root.querySelectorAll<HTMLButtonElement>(".quick-filters button")].find((b) => b.textContent === "Files"));
  await settle();
  expect(bar()).toBeNull();
  await click("notes.md", { metaKey: true });
  await flip(false);
  expect(bar()).toBeNull();
  expect(root.querySelector(".pick-box")).toBeNull();
  expect(root.querySelector(".preview-title h2")?.textContent).toBe("agenda.md");
  await flip(true);
  expect(picked()).toEqual([]);
  await press([...root.querySelectorAll<HTMLButtonElement>(".quick-filters button")].find((b) => b.textContent === "All"));
  await settle();
  await click("notes.md", { metaKey: true });
  await click("Reports");
  expect(rows()).toEqual(["old.md"]);
  expect(bar()).toBeNull();
});

it("offers Copy names in the bar's menu", async () => {
  await mount(FILES);
  await click("notes.md", { metaKey: true });
  await press(buttonIn(bar(), "More for picked items"));
  expect(menuItem("Copy names")).not.toBeNull();
  await press(menuItem("Pick all shown"));
  await settle();
  expect(picked()).toHaveLength(5);
});

// ---- "Add to project…" (Labs: Projects; src/toProject.ts). Mini says whether it is offered; Files says only which of its own things.
const withProjects = async (run: (said: () => unknown[]) => Promise<void>) => {
  const said: { type: string }[] = [], real = Object.getOwnPropertyDescriptor(window, "parent");
  Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: (m: { type: string }) => { said.push(m); } } });
  await act(() => setCanAddToProject(true));
  try { await run(() => said.filter((m) => m.type.startsWith("project."))); } finally {
    await act(() => setCanAddToProject(false));
    if (real) Object.defineProperty(window, "parent", real);
  }
};
const rowOf = (path: string) => root.querySelector<HTMLElement>(`[role="option"][data-flip-key="${path}"]`);
const rightClickRow = async (path: string) => { await act(() => { rowOf(path)?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })); }); };

it("offers no project command until Mini does", async () => {
  await mount({ "a.md": "a" });
  await rightClickRow("a.md");
  expect(menuItem("Rename")).not.toBeNull();
  expect(menuItem("Add to project…")).toBeNull();
});

it("asks Mini to add a file or a folder from its row's menu, by the ids its sidebar rows have", async () => {
  await mount({ "a.md": "a", "Plans/b.md": "b" });
  await withProjects(async (said) => {
    await rightClickRow("a.md");
    await press(menuItem("Add to project…"));
    await rightClickRow("Plans");
    await press(menuItem("Add to project…"));
    expect(said()).toMatchObject([
      { mini: 1, type: "project.pick", items: [{ id: "open:a.md", title: "a.md" }] },
      { mini: 1, type: "project.pick", items: [{ id: "open:Plans/", title: "Plans" }] },
    ]);
  });
});

it("asks for the open file from its More, and for all picked rows from theirs", async () => {
  await mount({ "a.md": "a", "b.md": "b", "Plans/c.md": "c" });
  await withProjects(async (said) => {
    await press(rowOf("a.md"));
    await settle();
    await openMore(root, "file");
    if (!menuItem("Add to project…")) await press(menuItem("More…"));
    await press(menuItem("Add to project…"));
    expect(said()).toMatchObject([{ items: [{ id: "open:a.md" }] }]);
    for (const path of ["Plans", "b.md"]) await act(() => { rowOf(path)?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true })); });
    await press(root.querySelector<HTMLElement>('[aria-label="More for picked items"]'));
    await press(menuItem("Add to project…"));
    expect(said().at(-1)).toMatchObject({ items: [{ id: "open:Plans/", title: "Plans" }, { id: "open:b.md", title: "b.md" }] });
  });
});

it("says so when a path is too long, and asks for nothing", async () => {
  const long = `${"folder-with-a-long-name/".repeat(9)}a.md`;
  await mount({ [long]: "a" });
  const { projectItem } = await import("../src/toProject");
  await withProjects(async (said) => {
    expect(addToProject([projectItem({ path: long, kind: "file" })])).toBe("a.md can't go in a project, because its path is too long.");
    expect(said()).toEqual([]);
  });
});

it("tells Mini alone what a dragged row is, and that the drag is over", async () => {
  await mount({ "a.md": "a", "Plans/b.md": "b" });
  await withProjects(async (said) => {
    const data = new Map<string, string>();
    const send = (type: string) => act(() => { rowOf("Plans")?.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer: { setData: (k: string, v: string) => { data.set(k, v); }, types: [], effectAllowed: "all" } })); });
    await send("ondragstart" in root ? "dragstart" : "DragStart");
    expect(JSON.stringify([...data])).not.toContain("Plans");
    expect(data.has("application/x-mini-project-items")).toBe(true);
    await send("ondragend" in root ? "dragend" : "DragEnd");
    await send("dragend");
    expect(said()).toMatchObject([{ type: "project.carry", items: [{ id: "open:Plans/", title: "Plans" }] }, { type: "project.carry", items: [] }]);
  });
});

it("sends the picked names as a list with Send to…, with the way back to the folder, and keeps them picked", async () => {
  await mount(FILES);
  await click("notes.md", { metaKey: true });
  await click("Reports", { metaKey: true });
  await press(buttonIn(bar(), "More for picked items"));
  await press(menuItem("Send to…"));
  await settle();
  expect(sdk.send).toHaveBeenCalledExactlyOnceWith({ intent: "share.text", choose: true, data: { text: expect.stringMatching(/^- (?:Reports \(folder\)\n- notes\.md|notes\.md\n- Reports \(folder\))$/), title: "2 items", back: { view: "main", params: { folder: "" } } } });
  expect(picked()).toHaveLength(2);
});
