// @vitest-environment happy-dom
// About this file (Labs), as a person meets it: the view runs against the real worker on a fake disk, with a made-up Notes and Board.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { originKey } from "../src/story/origin";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { menuItem, openMore, press } from "./menus";

type Note = { id: string; title: string; text: string; updatedAt: number };
const it2 = vi.hoisted(() => ({
  fake: undefined as unknown as ReturnType<typeof import("./fake-ctx").fakeCtx>, notes: [] as { id: string; title: string; text: string; updatedAt: number }[], tasks: {} as Record<string, { id: string; title: string; column: string; done: boolean }[]>,
  calls: [] as { action: string; input: Record<string, unknown> }[], toast: vi.fn(), openView: vi.fn(), settings: {} as Record<string, unknown>, listeners: new Map<string, Set<(value: unknown) => void>>(), refuse: "",
}));
vi.mock("../src/api", () => {
  const ctx = () => it2.fake.ctx, call = (action: string) => (input: unknown) => (worker as unknown as Record<string, (input: unknown, ctx: unknown) => Promise<unknown>>)[action]?.(input, ctx());
  return {
    explain: (e: unknown) => String((e as Error).message),
    api: {
      list: (path = "", includeHidden = false) => call("files.list.v1")({ path, includeHidden }), search: (query: string, path = "") => call("files.search.v1")({ query, path }), read: (path: string, options?: object) => call("files.read.v1")({ path, ...options }),
      write: (path: string, content: string, expectedRevision: string) => call("files.write.v1")({ path, content, expectedRevision }), create: (path: string, content = "") => call("files.create.v1")({ path, content }), rename: (path: string, name: string) => call("files.rename.v1")({ path, name }),
      checkpoints: (path?: string) => call("files.checkpoint.list.v1")(path ? { path } : {}), recent: () => call("files.widget.recent.v1")({ limit: 20 }), bookmarks: () => call("files.bookmark.list.v1")(undefined), trashItem: (path: string) => call("files.trash.v1")({ path }), trash: () => call("files.trash.list.v1")(undefined),
      restoreTrash: (id: string) => call("files.trash.restore.v1")({ id }), copy: (path: string, to?: string) => call("files.copy.v1")(to === undefined ? { path } : { path, to }), move: (path: string, to: string) => call("files.move.v1")({ path, to }),
    },
  };
});
vi.mock("@mini/sdk", () => {
  const at = (path: string) => it2.fake.files.get(path.replace(/^\$\{workspace\}\//, ""));
  return { mini: {
    context: { workspace: "fixture" }, get settings() { return it2.settings; }, view: { params: {}, slot: "full-page" },
    on: (event: string, fn: (value: unknown) => void) => { const all = it2.listeners.get(event) ?? new Set(); it2.listeners.set(event, all.add(fn)); return () => { all.delete(fn); }; },
    handle: () => () => {}, onActive: () => () => {},
    fs: {
      watch: async () => () => {},
      read: async (path: string, opts?: { offset?: number; length?: number }) => { const file = at(path); if (!file) throw new Error("no file"); return opts?.length === undefined ? file.content : { data: file.content.slice(opts.offset, (opts.offset ?? 0) + opts.length), size: file.content.length }; },
      stat: async (path: string) => { const file = at(path); return file ? { exists: true, kind: "file", size: file.content.length, mtime: file.mtime } : { exists: false, kind: "file", size: 0, mtime: 0 }; },
    },
    ui: { setTitle: () => {}, toast: it2.toast, toastError: () => {}, openView: it2.openView }, intents: { send: async () => ({ ok: true }) },
    call: async (action: string, input: Record<string, unknown>) => {
      it2.calls.push({ action, input });
      if (it2.refuse === action) throw new Error("Not allowed.");
      if (action === "notes.search.v1") return { notes: it2.notes.filter((n) => String(input.query).toLowerCase().split(" ").every((w) => n.text.toLowerCase().includes(w))).map((n) => ({ ...n })) };
      if (action === "teamboard.work.tasks.v1") { const tasks = it2.tasks[(input.back as { params: { path: string } }).params.path] ?? []; return { tasks, total: tasks.length }; }
      if (action === "notes.update.v1") {
        const note = it2.notes.find((n) => n.id === input.id);
        if (!note || note.updatedAt !== input.expectedUpdatedAt) throw Object.assign(new Error("changed"), { code: "conflict" });
        note.text = String(input.text); note.updatedAt++;
        return { note: { ...note } };
      }
      throw new Error(`no ${action}`);
    },
    cap: async (capability: string, op: string, args: { entries?: Record<string, unknown> }) => {
      if (capability === "actions.invoke") return { actions: ["notes.search.v1", "notes.update.v1", "teamboard.work.tasks.v1"].map((id) => ({ id })) };
      if (op === "setMany") { for (const [key, value] of Object.entries(args.entries ?? {})) it2.fake.store.set(key, value); return {}; }
      return it2.fake.ctx.cap(capability, op, args);
    },
    kv: { get: async (key: string) => it2.fake.store.get(key), set: async () => {}, getPrefix: async (prefix: string) => [...it2.fake.store].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ key, value })) },
  } };
});
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => { await act(() => render(null, root)); Object.assign(it2, { notes: [], tasks: {}, calls: [], settings: {}, refuse: "" }); it2.toast.mockClear(); it2.openView.mockClear(); });
const settle = async (ms = 0) => { for (let i = 0; i < 25; i++) await act(async () => { await new Promise((done) => setTimeout(done, i ? 0 : ms)); }); };
const ON = { labsFileStory: true };
async function mount(files: Record<string, string>, { settings = ON as Record<string, unknown>, notes = [] as Note[], tasks = {} as typeof it2.tasks } = {}) {
  Object.assign(it2, { settings, notes, tasks, fake: fakeCtx(files) });
  it2.fake.ctx.settings = settings;
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(root.querySelector('[role="listbox"][aria-label="Files and folders"]')).not.toBeNull());
  await settle();
}
const row = (name: string) => [...root.querySelectorAll<HTMLElement>("[data-flip-key]")].find((el) => el.dataset.flipKey === name);
const open = async (name: string) => { await act(() => { row(name)?.click(); }); await settle(); };
const panel = () => root.querySelector<HTMLElement>(".story"), line = () => root.querySelector<HTMLElement>(".story-line");
const about = async () => { await openMore(root, "file"); await press(menuItem("About this file")); await settle(130); };
const said = (box: HTMLElement | null) => box?.querySelector('p[role="status"]')?.textContent;
const button = (box: HTMLElement | null, text: string) => [...(box?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === text) ?? null;
const rows = () => [...(panel()?.querySelectorAll(".story-row") ?? [])].map((r) => r.querySelector(".story-words > span")?.textContent);
const rename = async (name: string, next: string) => {
  await act(() => { row(name)?.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true, cancelable: true })); }); await settle();
  const field = document.body.querySelector<HTMLInputElement>('[role="dialog"] input') as HTMLInputElement;
  await act(() => { field.value = next; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { field.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await settle(); await settle(320);
};
const NOTE = (): Note => ({ id: "n_1", title: "Lisbon plan", text: "Lisbon plan\nPrint [the plan](plan-final-2.pdf) first", updatedAt: 7 });
const FILES = { "plan-final-2.pdf": "%PDF lisbon", "packing.md": "# Packing\n\n- [the plan](plan-final-2.pdf)\n", "other.txt": "nothing" };

it("does nothing at all while the switch is off, and goes when it is switched off", async () => {
  await mount(FILES, { settings: {}, notes: [NOTE()] });
  await open("plan-final-2.pdf");
  await openMore(root, "file");
  expect(menuItem("About this file")).toBeNull();
  await rename("plan-final-2.pdf", "Lisbon.pdf");
  expect(it2.fake.files.has("Lisbon.pdf")).toBe(true);
  expect(line()).toBeNull();
  expect(it2.calls).toEqual([]);
  expect([...it2.fake.store.keys()].filter((key) => key.startsWith("origin:"))).toEqual([]);
  await act(() => { it2.settings = ON; for (const fn of it2.listeners.get("settings") ?? []) fn(ON); }); await settle();
  await open("Lisbon.pdf"); await about();
  expect(panel()).not.toBeNull();
  await act(() => { it2.settings = {}; for (const fn of it2.listeners.get("settings") ?? []) fn({}); }); await settle();
  expect(panel()).toBeNull();
});

it.each(["painted", "batched"] as const)("does not reopen About this file after a %s Off and On", async (kind) => {
  await mount(FILES, { notes: [NOTE()] });
  await open("plan-final-2.pdf");
  await about();
  await vi.waitFor(() => {
    expect(rows()).toContain("In the note “Lisbon plan”");
    expect(panel()?.querySelector(".story-verdict")).not.toBeNull();
    expect(it2.calls.some((call) => call.action === "notes.search.v1")).toBe(true);
  });
  const before = it2.calls.length;
  const say = (settings: Record<string, unknown>) => {
    it2.settings = settings;
    for (const fn of it2.listeners.get("settings") ?? []) fn(settings);
  };
  if (kind === "batched") {
    await act(() => { say({}); say(ON); });
  } else {
    await act(() => say({})); await settle();
    expect(panel()).toBeNull();
    await act(() => say(ON));
  }
  await settle(160);
  expect(panel()).toBeNull();
  expect(it2.calls).toHaveLength(before);

  await about();
  await vi.waitFor(() => {
    expect(rows()).toContain("In the note “Lisbon plan”");
    expect(panel()?.querySelector(".story-verdict")).not.toBeNull();
    expect(it2.calls.length).toBeGreaterThan(before);
  });
  expect(it2.calls.some((call) => call.action === "notes.update.v1")).toBe(false);
  expect(it2.openView).not.toHaveBeenCalled();
  expect([...it2.fake.files.keys()].sort()).toEqual(Object.keys(FILES).sort());
}, 15_000);

it("tells what uses the open file and where it came from, and each line opens its place", async () => {
  await mount(FILES, { notes: [NOTE()], tasks: { "plan-final-2.pdf": [{ id: "t_1", title: "Send lease", column: "To do", done: false }] } });
  it2.fake.store.set(originKey("plan-final-2.pdf"), { path: "plan-final-2.pdf", at: Date.now() - 3 * 86_400_000, url: "https://www.fernhill.example/lisbon", title: "Lisbon in May" });
  await open("plan-final-2.pdf");
  expect(it2.calls).toEqual([]);
  await about();
  expect(rows()?.slice(0, 3)).toEqual(["In the note “Lisbon plan”", "On the task “Send lease”", "In “packing.md”"]);
  expect(rows()?.at(-2)).toMatch(/^Saved from “Lisbon in May” on /);
  expect(panel()?.querySelector(".story-foot")?.textContent).toBe("1 note, 1 task and 1 file point to itLooked in your notes, your tasks and 2 text files.");
  for (const [at, want] of [[0, { app: "dev.mini.notes", params: { noteId: "n_1", line: "1:Print [the plan](plan-final-2.pdf) first" } }], [1, { app: "dev.mini.teamboard", params: { task: "t_1" } }]] as const) {
    await press(panel()?.querySelectorAll<HTMLButtonElement>("button.story-row")[at] ?? null);
    expect(it2.openView).toHaveBeenLastCalledWith(expect.objectContaining(want));
  }
  await press([...(panel()?.querySelectorAll<HTMLButtonElement>("button.story-row") ?? [])].find((b) => b.textContent?.startsWith("Saved from")) ?? null);
  expect(it2.openView).toHaveBeenLastCalledWith(expect.objectContaining({ app: "dev.mini.browser", params: { url: "https://www.fernhill.example/lisbon" } }));
  // It stays open from file to file, as a person goes through them.
  await open("other.txt"); await settle(130);
  expect(panel()?.querySelector(".story-verdict")?.textContent).toBe("Nothing Mini knows of uses it");
  await act(() => { panel()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(panel()).toBeNull();
  await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "i", ctrlKey: true, bubbles: true, cancelable: true })); }); await settle(130);
  expect(panel()?.getAttribute("aria-label")).toBe("About other.txt");
});

it("says so when an app could not be asked, instead of saying that nothing uses it", async () => {
  await mount({ "a.pdf": "1" }); it2.refuse = "notes.search.v1";
  await open("a.pdf"); await about();
  expect(panel()?.querySelector(".story-foot")?.textContent).toBe("Nothing found that uses itLooked in your tasks. Could not look in your notes.");
});

it("after a rename one line offers to update the links, in notes and files, with one Undo", async () => {
  await mount(FILES, { notes: [NOTE()] });
  await open("other.txt");
  await rename("plan-final-2.pdf", "Lisbon plan.pdf");
  expect(said(line())).toBe("“Lisbon plan” and “packing.md” link to “Lisbon plan.pdf” by its old name.");
  await press(button(line(), "Update 2 links")); await settle();
  expect(it2.notes[0]?.text).toBe("Lisbon plan\nPrint [the plan](Lisbon%20plan.pdf) first");
  expect(it2.fake.files.get("packing.md")?.content).toContain("](Lisbon%20plan.pdf)");
  expect(said(line())).toBe("Updated 2 links in 2 places.");
  await press(button(line(), "Undo")); await settle();
  expect(it2.notes[0]?.text).toBe(NOTE().text);
  expect(it2.fake.files.get("packing.md")?.content).toBe(FILES["packing.md"]);
  expect(said(line())).toBe("The links are as they were.");
  await press(button(line(), "Dismiss"));
  expect(line()).toBeNull();
});

it("leaves a note alone that changed in the meantime, and says so", async () => {
  await mount({ "plan-final-2.pdf": "x" }, { notes: [NOTE()] });
  await rename("plan-final-2.pdf", "Lisbon.pdf");
  (it2.notes[0] as Note).text = "Lisbon plan\nplan-final-2 pdf is old";
  await press(button(line(), "Update the link")); await settle();
  expect(it2.notes[0]?.text).toBe("Lisbon plan\nplan-final-2 pdf is old");
  expect(said(line())).toBe("“Lisbon plan” is as it was. It changed in the meantime.");
  expect(button(line(), "Undo")).toBeNull();
  await press(button(line(), "Open the note"));
  expect(it2.openView).toHaveBeenLastCalledWith(expect.objectContaining({ app: "dev.mini.notes" }));
});

it("after a move to Trash it offers to put it back, and says nothing about a file that nothing links to", async () => {
  await mount(FILES, { notes: [NOTE()] });
  await act(() => { row("other.txt")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true })); }); await settle(); await settle(320);
  expect(it2.fake.files.has("other.txt")).toBe(false);
  expect(line()).toBeNull();
  await act(() => { row("plan-final-2.pdf")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true })); }); await settle(); await settle(320);
  expect(said(line())).toBe("“Lisbon plan” and “packing.md” link to “plan-final-2.pdf”, which is in Trash now.");
  expect(button(line(), "Update 2 links")).toBeNull();
  await press(button(line(), "Put it back")); await settle(); await settle(320);
  expect(it2.fake.files.has("plan-final-2.pdf")).toBe(true);
  expect(line()).toBeNull();
});

it("a link with the old name still leads to the file under its new one", async () => {
  await mount(FILES);
  await rename("plan-final-2.pdf", "Lisbon.pdf");
  await act(() => { for (const fn of it2.listeners.get("command") ?? []) fn({ name: "view.params", args: { path: "plan-final-2.pdf" } }); }); await settle();
  const said = root.querySelector(".preview-content");
  expect(said?.textContent).toContain("“plan-final-2.pdf” has another name nowIt is called “Lisbon.pdf”.");
  await press([...(said?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === "Open it") ?? null); await settle();
  expect(root.querySelector(".preview-title h2")?.textContent).toBe("Lisbon.pdf");
});
