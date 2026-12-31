// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { WORKSPACE } from "@mini/kit/src/workspacePath";
import type { LiveHooks } from "../src/live";

const fixture = vi.hoisted(() => ({
  panes: new Map<string, LiveHooks>(),
  insert: vi.fn(), type: vi.fn(),
  find: vi.fn(async (_id: string, _query: string, _options: unknown, _dir: 1 | -1, _incremental: boolean) => true),
  settings: vi.fn(async () => {}),
  listActions: vi.fn<() => Promise<unknown>>(async () => []),
  sendIntent: vi.fn(),
  spawn: vi.fn<() => Promise<{ id: string }>>(),
  kill: vi.fn<(id: string) => Promise<void>>(),
  sessions: [
    { id: "one", customName: "First terminal", status: "running" },
    { id: "two", customName: "Second terminal", status: "running" },
  ],
  toast: vi.fn<(message: string) => void>(),
  toastError: vi.fn<(message: string) => void>(),
  snapshot: vi.fn<(id: string) => Promise<{ text: string }>>(),
  rename: vi.fn<(id: string, name: string | null) => Promise<void>>(),
  visible: null as null | ((value: boolean) => void),
  profiles: [] as { id: string; name: string }[],
  selection: "", output: null as string | null, focus: vi.fn(),
  /** The pictures a session shows. */
  pictures: [] as unknown[],
  /** What the Editor says is in front, once Terminal asks. */
  front: undefined as unknown, links: 0,
}));

const removeFixtureSession = (id: string) => {
  const index = fixture.sessions.findIndex(s => s.id === id);
  if (index >= 0) fixture.sessions.splice(index, 1);
};

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", settings: {}, view: { slot: "pane" }, visible: true,
    wsUrl: () => "ws://127.0.0.1:1",
    on: () => () => {}, handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => {
      fixture.visible = notify;
      notify(true);
      return () => { fixture.visible = null; };
    },
    pty: { snapshot: fixture.snapshot, rename: fixture.rename, spawn: fixture.spawn, list: async () => [...fixture.sessions],
      kill: (id: string) => fixture.kill.getMockImplementation()
        ? fixture.kill(id)
        : Promise.resolve(removeFixtureSession(id)),
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }) },
    kv: { get: async (key: string) => key === "profiles/v1" ? fixture.profiles : undefined, set: async () => {}, delete: async () => {} },
    actions: { list: fixture.listActions }, intents: { send: fixture.sendIntent }, ui: { setTitle: () => {}, toast: fixture.toast, toastError: fixture.toastError },
    updateSettings: fixture.settings,
    fs: { stat: async (p: string) => (p === WORKSPACE || p === "/work/shop" ? { exists: true, kind: "dir", name: "shop" } : Promise.reject(new Error("forbidden"))) },
    link: { provide: () => ({ publish() {}, signal() {}, close() {} }), consume: (id: string) => {
      if (id === "editor.front") fixture.links++;
      return { on: (what: string, fn: (v: unknown) => void) => { if (id === "editor.front" && what === "state" && fixture.front !== undefined) queueMicrotask(() => fn(fixture.front)); return () => {}; }, close: () => { if (id === "editor.front") fixture.links--; }, call: async () => null };
    } },
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    id = "";
    shown = false;
    constructor(_: HTMLElement, private o: { hooks: LiveHooks }) {}
    bind(id: string) { this.id = id; fixture.panes.set(id, this.o.hooks); }
    term = { getSelection: () => fixture.selection, getSelectionPosition: () => undefined, cols: 80, rows: 24, parser: { registerEscHandler: () => ({ dispose() {} }) } };
    lastOutput() { return fixture.output; }
    pictures = { list: () => fixture.pictures };
    last = { entry: null, output: () => null };
    clear() {}
    fullText() { return ""; }
    insert(text: string) { fixture.insert(this.id, text); }
    type(text: string) { fixture.type(this.id, text); }
    preloadFind() {}
    find(query: string, options: unknown, dir: 1 | -1, incremental: boolean) { return fixture.find(this.id, query, options, dir, incremental); }
    clearFind() {}
    place() {}
    show() { this.shown = true; }
    hide() { this.shown = false; }
    focus() { fixture.focus(this.id); }
    safeFit() {}
    scheduleFit() {}
    dispose() { fixture.panes.delete(this.id); }
  }
  return { ...m, LiveSession: Pane };
});
vi.mock("../src/ptylink", () => ({ PtyLink: class {} }));

const { App } = await import("../src/App");
const root = document.createElement("div");
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove();
  fixture.panes.clear();
  fixture.insert.mockClear(); fixture.type.mockClear();
  fixture.find.mockClear();
  fixture.settings.mockClear();
  fixture.listActions.mockReset();
  fixture.sendIntent.mockReset();
  fixture.toast.mockClear(); fixture.toastError.mockClear();
  fixture.snapshot.mockReset();
  fixture.rename.mockReset();
  fixture.spawn.mockReset();
  fixture.kill.mockReset();
  fixture.sessions.splice(0, fixture.sessions.length,
    { id: "one", customName: "First terminal", status: "running" },
    { id: "two", customName: "Second terminal", status: "running" });
  fixture.profiles = [];
  fixture.pictures = [];
  fixture.selection = ""; fixture.output = null; fixture.focus.mockClear();
  fixture.front = undefined;
});

const labels = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].map(el => el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "");
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(el => el.textContent?.trim() ?? "");
const row = (start: string) => {
  const found = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el => el.textContent?.trim().startsWith(start));
  if (!found) throw new Error(`Missing ${start}: ${rows().join(" | ")}`);
  return found;
};
const button = (label: string) => {
  const found = root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!found) throw new Error(`Missing ${label}: ${labels("button[aria-label]").join(" | ")}`);
  return found;
};
const start = async () => {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
};

it("keeps the bar to New tab, Find and More", async () => {
  await start();
  const bar = labels('[data-mini-region="tab-bar"] button[aria-label]').filter(l => !l.startsWith("Close "));
  expect(bar.some(l => l.startsWith("New tab ("))).toBe(true);
  expect(bar.some(l => l.startsWith("Find in this session"))).toBe(true);
  expect(bar).toContain("More");
  for (const gone of ["Ask the Agent", "Command history", "Snippets (", "Split right ("]) expect(bar.some(l => l.startsWith(gone))).toBe(false);
});

it("reaches a session's pictures from More, the last one first, and steps through them", async () => {
  const shot = (id: number, name: string) => ({ id, name, type: "png", width: 640, height: 480, animated: false, blob: new Blob(["x"]) });
  fixture.pictures = [shot(1, "first.png"), shot(2, "")];
  await start();
  await act(() => button("More").click());
  await act(() => row("More…").click());
  await act(() => row("Pictures in this session…").click());
  await vi.waitFor(() => expect(document.querySelector(".pic-stage")).not.toBeNull());
  const stage = () => document.querySelector<HTMLElement>(".pic-stage")!;
  expect(stage().getAttribute("aria-label")).toBe("Picture, 640 by 480");
  await act(() => { stage().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
  expect(stage().getAttribute("aria-label")).toBe("Picture, first.png, 640 by 480");
  expect(document.querySelector<HTMLButtonElement>('[aria-label="Picture before"]')!.disabled).toBe(true);
  expect(document.querySelector('[role="dialog"]')!.textContent).toContain("640 by 480 pixels, PNG, 1 byte");
});

it("lists the bar's folded tools in More, each one reaching its target", async () => {
  await start();
  await act(() => button("More").click());
  expect(rows()).toEqual(["Split right", "Split down", "Show as chat", "Command history…", "Snippets…", "Export output…", "Terminal profiles…", "Agent commands…", "Keyboard shortcuts", "More…"].map(r => expect.stringContaining(r)));
  await act(() => row("More…").click());
  for (const waits of ["Command insights…", "Themes…", "Highlights…", "Recordings…"]) expect(row(waits)).toBeTruthy();
  expect(rows().some(r => r.startsWith("Pictures"))).toBe(false); // none here
  await act(() => row("Command history…").click());
  await vi.waitFor(() => expect(document.querySelector('[aria-label="Command history"]')).not.toBeNull());
  await act(() => button("More").click());
  await act(() => row("Snippets…").click());
  await vi.waitFor(() => expect(document.querySelector('[aria-label="Snippets"]')).not.toBeNull());
  await act(() => button("More").click());
  await act(() => row("Terminal profiles…").click());
  await vi.waitFor(() => expect(labels('[role="dialog"]').some(l => l.includes("Terminal profiles"))).toBe(true));
});

it("opens a split, and a new tab from the tab's menu, in the folder of the session beside it", async () => {
  fixture.sessions.splice(0, fixture.sessions.length, { id: "one", customName: "First terminal", status: "running", cwd: "/work/site" } as never);
  let n = 0;
  fixture.spawn.mockImplementation(async () => { const id = `new${++n}`; fixture.sessions.push({ id, customName: id, status: "running", cwd: "/work/site" } as never); return { id }; });
  await start();
  await act(() => button("More").click());
  await act(async () => { row("Split right").click(); });
  await vi.waitFor(() => expect(fixture.spawn).toHaveBeenCalledTimes(1));
  expect(fixture.spawn).toHaveBeenLastCalledWith(expect.objectContaining({ cwd: "/work/site" }));
  const tab = root.querySelector<HTMLElement>('[role="tab"]');
  await act(() => { tab?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect((row("New tab in this folder") as HTMLButtonElement).disabled).toBe(false));
  await act(async () => { row("New tab in this folder").click(); });
  await vi.waitFor(() => expect(fixture.spawn).toHaveBeenCalledTimes(2));
});

it("fills the tab with the pane that has the keyboard, and shows every pane again", async () => {
  fixture.sessions.splice(0, fixture.sessions.length, { id: "one", title: "one", status: "running" } as never);
  fixture.spawn.mockImplementation(async () => { fixture.sessions.push({ id: "new", customName: "New", status: "running" }); return { id: "new" }; });
  await start();
  await act(() => fixture.panes.get("one")?.onContextMenu(10, 10));
  expect(rows().some((r) => r.startsWith("Fill the tab"))).toBe(false); // one pane fills it already
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await act(() => button("More").click());
  await act(async () => { row("Split right").click(); });
  await vi.waitFor(() => expect(root.querySelectorAll(".divider")).toHaveLength(1));
  await act(() => fixture.panes.get("new")?.onContextMenu(10, 10));
  await act(async () => { row("Fill the tab with this pane").click(); });
  expect(root.querySelectorAll(".divider")).toHaveLength(0);
  expect(root.querySelector(".tcount")?.textContent).toBe("1/2");
  await act(() => fixture.panes.get("new")?.onContextMenu(10, 10));
  await act(async () => { row("Show every pane").click(); });
  expect(root.querySelectorAll(".divider")).toHaveLength(1);
  expect(root.querySelector(".tcount")?.textContent).toBe("2");
});

it("names a tab after the folder its prompt is in, with the whole title in the tooltip", async () => {
  fixture.sessions.splice(0, fixture.sessions.length, { id: "one", title: "ana@laptop: ~/work/site", status: "running", cwd: "/home/ana/work/site" } as never);
  await start();
  const tab = root.querySelector<HTMLElement>('[role="tab"]');
  await vi.waitFor(() => expect(tab?.getAttribute("title")).toBe("ana@laptop: ~/work/site"));
  expect(tab?.textContent).toBe("site");
});

it("opens a split in the default folder when the host refuses the one beside it", async () => {
  fixture.sessions.splice(0, fixture.sessions.length, { id: "one", customName: "First terminal", status: "running", cwd: "/far/away" } as never);
  fixture.spawn.mockRejectedValueOnce(new Error("no such folder")).mockImplementation(async () => { fixture.sessions.push({ id: "new", customName: "New", status: "running" }); return { id: "new" }; });
  await start();
  await act(() => button("More").click());
  await act(async () => { row("Split right").click(); });
  await vi.waitFor(() => expect(fixture.panes.has("new")).toBe(true));
  expect(fixture.spawn.mock.calls.map((c) => (c as unknown as [{ cwd?: string }])[0].cwd)).toEqual(["/far/away", undefined]);
});

it("has no profile menu with just the default profile; More still reaches Terminal profiles…", async () => {
  await start();
  expect(root.querySelector('button[aria-label="New tab from a profile"]')).toBeNull();
  await act(() => button("More").click());
  expect(row("Terminal profiles…")).toBeTruthy();
});

it("folds Split right per profile behind More… and lands on the first revealed row", async () => {
  fixture.profiles = [{ id: "work", name: "Work" }];
  await start();
  await vi.waitFor(async () => {
    await act(() => button("New tab from a profile").click());
    expect(rows().some(r => r.startsWith("Work"))).toBe(true);
  });
  expect(rows().some(r => r.startsWith("Split right"))).toBe(false);
  await act(() => row("More…").click());
  expect(rows().some(r => r.startsWith("More…"))).toBe(false);
  expect(row("Split right: Work")).toBe(document.activeElement);
});

it("keeps the right-click menu short without a selection, with the rest behind More…", async () => {
  await start();
  await act(() => fixture.panes.get("one")?.onContextMenu(10, 10));
  const rest = rows();
  expect(rest.some(r => r.startsWith("Paste"))).toBe(true);
  expect(rest.some(r => r.startsWith("Find…"))).toBe(true);
  expect(rest.some(r => r.startsWith("More…"))).toBe(true);
  expect(rest.some(r => r.startsWith("Close this pane"))).toBe(true);
  for (const gone of ["Copy", "Ask the Agent", "Clear output", "Command history…", "Snippets…", "Split right", "Split down", "Export output…"]) expect(rest.some(r => r.startsWith(gone))).toBe(false);
  await act(() => row("More…").click());
  for (const shown of ["Clear output", "Command history…", "Snippets…", "Split right", "Split down", "Export output…"]) expect(row(shown)).toBeTruthy();
  expect(row("Clear output")).toBe(document.activeElement);
});

it("offers Copy and Ask the Agent once something is selected", async () => {
  await start();
  await act(() => { fixture.panes.get("one")?.onSelection("some output"); });
  await act(() => fixture.panes.get("one")?.onContextMenu(10, 10));
  expect(row("Copy")).toBeTruthy();
  expect(row("Ask the Agent")).toBeTruthy();
  expect(row("Save selection as snippet…")).toBeTruthy();
});

it("a selection that names lines in files offers them, and the snippet waits behind More", async () => {
  await start();
  await act(() => { fixture.panes.get("one")?.onSelection("src/a.ts(3,1): error TS1: No\nsrc/b.ts(4,1): error TS1: No"); });
  await act(() => fixture.panes.get("one")?.onContextMenu(10, 10));
  await vi.waitFor(() => expect(row("Open the places in this selection").textContent).toContain("2 lines in files"), { timeout: 5000 });
  expect(rows().some((r) => r.startsWith("Save selection"))).toBe(false);
  await act(() => { row("More…").click(); });
  expect(row("Save selection as snippet…")).toBeTruthy();
});

const openSelectionMenu = async () => {
  await act(() => fixture.panes.get("one")?.onSelection("some output"));
  await act(() => fixture.panes.get("one")?.onContextMenu(10, 10));
  const ask = row("Ask the Agent");
  expect(ask).not.toHaveProperty("disabled", true);
  expect(row("Copy")).toBeTruthy();
  expect(row("Save selection as snippet…")).toBeTruthy();
  return ask;
};

it.each([
  { name: "the current list omits the exact Agent app", body: [{ appId: "dev.mini.notes", id: "agent.chat.v1" }], hint: "Agent actions aren’t listed here", pill: false },
  { name: "the current list is empty", body: [], hint: "Agent actions aren’t listed here", pill: false },
  { name: "the current list includes Agent", body: [{ appId: "dev.mini.agent", id: "agent.chat.v1" }], hint: null, pill: true },
  { name: "the body is not a list", body: { actions: [] }, hint: "Couldn’t check the action list", pill: true },
  { name: "the body has an incomplete Agent row", body: [{ appId: "dev.mini.agent" }], hint: "Couldn’t check the action list", pill: true },
])("describes discovery without claiming installation when $name", async ({ body, hint, pill }) => {
  fixture.listActions.mockResolvedValue(body);
  await start();
  const ask = await openSelectionMenu();
  if (hint) expect(ask.textContent).toContain(hint);
  else expect(ask.textContent).not.toMatch(/listed here|check the action list/);
  expect(ask.textContent).not.toContain("not installed");
  expect(fixture.panes.get("one")?.askAvailable?.()).toBe(pill);
  expect(fixture.listActions).toHaveBeenCalledTimes(1);
  expect(fixture.sendIntent).not.toHaveBeenCalled();
});

it("waits for the existing action read before announcing failure in an open menu", async () => {
  let fail!: (reason: unknown) => void;
  fixture.listActions.mockReturnValue(new Promise((_resolve, reject) => { fail = reject; }));
  await start();
  const ask = await openSelectionMenu();
  expect(ask.textContent).not.toMatch(/listed here|check the action list|not installed/);
  await act(async () => { fail(new Error("raw transport detail")); });
  await vi.waitFor(() => expect(row("Ask the Agent").textContent).toContain("Couldn’t check the action list"));
  expect(row("Ask the Agent")).toBe(ask);
  expect(row("Ask the Agent").textContent).not.toContain("raw transport detail");
  expect(fixture.panes.get("one")?.askAvailable?.()).toBe(true);
  expect(fixture.listActions).toHaveBeenCalledTimes(1);
  expect(fixture.sendIntent).not.toHaveBeenCalled();
});

const oneDone = async (code: number) => { await act(async () => { fixture.panes.get("one")?.onCommandStart?.("one"); }); await act(async () => { fixture.panes.get("one")?.onCommandDone?.(code, "one"); }); };

it("sends the last command's output on with Send to…, beside Export output, only once there is one", async () => {
  fixture.sendIntent.mockResolvedValue({ ok: true, handler: "x" });
  await start();
  await act(() => button("More").click());
  expect(rows().some(r => r.startsWith("Send to…"))).toBe(false);
  await act(() => button("More").click());
  await oneDone(0);
  fixture.output = "3 passed\n1 failed";
  await act(() => button("More").click());
  expect(rows()).toContain("Send to…, What the last command printed");
  await act(async () => { row("Send to…").click(); });
  expect(fixture.sendIntent).toHaveBeenCalledExactlyOnceWith({ intent: "share.text", choose: true, data: {
    text: "```\n3 passed\n1 failed\n```", title: "Output from First terminal", back: { view: "main", params: { sessionId: "one", seam: true } },
  } });
  expect(document.querySelector('[role="menu"]')).toBeNull();
});

it("sends only the selection when there is one, from the right-click menu too, and gives the keyboard back when cancelled", async () => {
  fixture.sendIntent.mockResolvedValue({ ok: false, handler: null, status: "cancelled" });
  await start();
  await oneDone(0);
  fixture.output = "everything";
  fixture.selection = "just this";
  await act(() => button("More").click());
  expect(rows()).toContain("Send to…, Only the output you selected");
  await act(() => button("More").click());
  await act(() => fixture.panes.get("one")?.onContextMenu(10, 10));
  expect(rows()).toContain("Send to…");
  expect(rows().at(-1)).toMatch(/^Close this pane/);
  fixture.focus.mockClear();
  await act(async () => { row("Send to…").click(); });
  expect(fixture.sendIntent.mock.calls[0]?.[0]).toMatchObject({ data: { text: "```\njust this\n```" } });
  expect(JSON.stringify(fixture.sendIntent.mock.calls)).not.toContain("everything");
  await vi.waitFor(() => expect(fixture.focus).toHaveBeenLastCalledWith("one"));
  expect(fixture.toastError).not.toHaveBeenCalled();
});

it("looks for a selected word in the files of the workspace, and keeps the menu to ten rows", async () => {
  fixture.sendIntent.mockResolvedValue({ ok: true });
  await start();
  await act(() => fixture.panes.get("one")?.onContextMenu(10, 10));
  expect(rows().some((r) => r.startsWith("Find in files"))).toBe(false);
  await act(() => { fixture.panes.get("one")?.onSelection("totalCents "); });
  await act(() => fixture.panes.get("one")?.onContextMenu(10, 10));
  expect(rows().length).toBeLessThanOrEqual(10);
  await act(async () => { row("Find in files").click(); });
  expect(fixture.sendIntent).toHaveBeenCalledExactlyOnceWith({ intent: "find.text", data: { text: "totalCents" } });
  await act(() => { fixture.panes.get("one")?.onSelection("two\nlines"); });
  await act(() => fixture.panes.get("one")?.onContextMenu(10, 10));
  expect(rows().some((r) => r.startsWith("Find in files"))).toBe(false);
});

const tabMenu = async () => { await act(() => { root.querySelector<HTMLElement>('[role="tab"]')?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); }); await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const inFront = (path: string) => ({ v: 1, file: { path, name: "a.ts", line: 1 } });
it("offers a new tab in the Editor's folder, only when it is another folder, and asks the Editor only while a menu is open", async () => {
  fixture.sessions.splice(0, fixture.sessions.length, { id: "one", customName: "First terminal", status: "running", cwd: "/work/shop/apps" } as never);
  fixture.spawn.mockImplementation(async () => { fixture.sessions.push({ id: "new", customName: "New", status: "running" }); return { id: "new" }; });
  await start();
  expect(fixture.links).toBe(0);
  await tabMenu(); // no Editor is open
  expect(rows().some((r) => r.startsWith("New tab in the Editor"))).toBe(false);
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  fixture.front = inFront("apps/a.ts");
  await tabMenu(); // it is the folder this terminal is in
  expect(rows().some((r) => r.startsWith("New tab in the Editor"))).toBe(false);
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  fixture.front = inFront("apps/cart/src/a.ts");
  await tabMenu();
  expect(row("New tab in the Editor's folder").textContent).toContain("apps/cart/src");
  await act(async () => { row("New tab in the Editor's folder").click(); });
  await vi.waitFor(() => expect(fixture.spawn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cwd: `${WORKSPACE}/apps/cart/src` })));
  expect(fixture.links).toBe(0);
});

it("leaves a tab to follow its shell when its name field was only opened, and names it when something was typed", async () => {
  fixture.sessions.splice(0, 2, { id: "one", customName: "", status: "running", cwd: "/work/shop" } as (typeof fixture.sessions)[number]);
  await start();
  const field = () => root.querySelector<HTMLInputElement>('input[aria-label="Tab name"]');
  const open = async () => { await act(async () => { root.querySelector('[role="tab"]')?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); }); };
  const commit = async (how: Event) => { await act(async () => { field()?.focus(); field()?.dispatchEvent(how); }); await vi.waitFor(() => expect(field()).toBeNull()); };
  await open();
  expect(field()?.value).toBeTruthy();
  await commit(new FocusEvent("focusout", { bubbles: true }));
  await open();
  await commit(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  expect(fixture.rename).not.toHaveBeenCalled();
  await open();
  await act(async () => { const f = field(); if (f) { f.value = "Shop"; f.dispatchEvent(new Event("input", { bubbles: true })); } });
  await commit(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  expect(fixture.rename).toHaveBeenCalledExactlyOnceWith("one", "Shop");
});
