// @vitest-environment happy-dom
// Walking the workspace's folders in the launcher, as a person does: a path lists its folder, Tab and Right go in, Backspace
// after a slash goes up, Return opens, and the Actions menu makes, renames and puts away. Typing only ever reads.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, contexts, layout, paletteOpen, toasts, winW } from "../state/store";
import { dispatchPalettePayload, paletteSession } from "../state/desktopBridge";
import { handlePaletteDispatch } from "./commands";
import { Palette } from "./Palette";
import { must } from "../testSupport";
import { WORKSPACE } from "@mini/kit/src/workspacePath";

const FILES = "dev.mini.files", EDITOR = "dev.mini.editor", TERMINAL = "dev.mini.terminal";
const A = (id: string, title: string, sideEffect = "none") => ({ id, appId: FILES, appName: "Files", title, sideEffect, input: { type: "object", properties: {} } });
const ACTIONS = [A("files.list.v1", "List"), A("files.read.v1", "Read"), A("files.search.v1", "Search files"), A("files.create.v1", "Create a file", "local"), A("files.folder.create.v1", "Create a folder", "local"), A("files.rename.v1", "Rename", "local"), A("files.trash.v1", "Move to Trash", "local"), A("files.trash.restore.v1", "Restore", "local")];
let listed = ACTIONS, delay = 0;
const e = (path: string, kind = "file", over: object = {}) => ({ path, name: path.split("/").at(-1), kind, size: 1200, mtime: Date.UTC(2026, 0, 5), hidden: false, blocked: false, ...over });
const DISK: Record<string, unknown[]> = {
  "": [e("README.md"), e("plans", "dir"), e("Docs", "dir"), e(".env", "file", { hidden: true, blocked: true })],
  plans: [e("plans/photo.png"), e("plans/budget.md"), e("plans/2027", "dir")],
  "plans/2027": [e("plans/2027/goals.md")],
  Docs: [],
};
const calls: { action: string; input: Record<string, unknown> }[] = [];
const wrote = () => calls.filter((c) => !/list|read|search/.test(c.action));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => listed, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "",
    invoke: async (r: { action: string; input: Record<string, unknown> }) => {
      calls.push({ action: r.action, input: r.input });
      const ok = (output: unknown) => ({ status: "ok", invocation: "i", output });
      if (r.action === "files.list.v1") { if (delay) await new Promise((x) => setTimeout(x, delay)); const got = DISK[String(r.input.path ?? "")]; if (!got) throw new Error("no such folder"); return ok({ entries: got }); }
      if (r.action === "files.search.v1") return ok({ results: [] });
      if (r.action === "files.trash.v1") return ok({ item: { id: "t_1" } });
      return ok({});
    } } };
});
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } });

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const field = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Search, open or ask"]'));
const group = () => root.querySelector<HTMLElement>('[data-group="launcher:path"]');
const rows = () => [...(group()?.querySelectorAll('[role="option"] .a') ?? [])].map((x) => x.textContent);
const selected = () => root.querySelector('#pal-list [aria-selected="true"] .a')?.textContent;
const type = async (text: string, el: HTMLInputElement = field()) => { el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(10); };
const key = async (k: string, o: KeyboardEventInit = {}) => {
  const el = document.activeElement as HTMLInputElement;
  let took = false;
  await act(async () => { took = !el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
  await flush(10);
  return took;
};
const open = async (typed: string, standalone = false) => { act(() => render(h(Palette, { standalone }), root)); await flush(); field().focus(); await type(typed); };
const menu = () => [...root.querySelectorAll('.lp-actions [role="option"] .t')].map((o) => o.textContent);
const choose = async (words: string) => { await type(words, document.activeElement as HTMLInputElement); await key("Enter"); };
const opened = () => layout.value.items.map((i) => [i.appId, i.params]);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  listed = ACTIONS; delay = 0; calls.length = 0; toasts.value = []; layout.value = { mode: 1, items: [] };
  contexts.value = { active: { workspace: "ws" }, local: [], accounts: [], orgs: [] } as never;
  apps.value = [app(FILES, "Files"), app(EDITOR, "Editor"), app(TERMINAL, "Terminal")] as never;
  paletteSession.value = { shown: true, locked: false, seq: 1 }; paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; apps.value = []; contexts.value = null as never; layout.value = { mode: 1, items: [] }; toasts.value = []; vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe("walking", () => {
  it("a path lists its folder in place of the search, and typing only reads", async () => {
    await open("/");
    expect(rows()).toEqual(["Docs", "plans", "README.md"]);
    expect(root.querySelectorAll("#pal-list [data-group], #pal-list [role=group]").length).toBe(1);
    await type("PLANS/");
    expect(rows()).toEqual(["2027", "budget.md", "photo.png"]);
    await type("plans/bud");
    expect(rows()).toEqual(["budget.md"]);
    expect(wrote()).toEqual([]);
    // Each folder was asked for once.
    expect(calls.filter((c) => c.action === "files.list.v1" && !("path" in c.input)).length).toBe(1);
  });
  it("Tab and Right go in, Backspace after the slash goes up and keeps the folder selected", async () => {
    await open("/");
    await key("ArrowDown");
    expect(await key("Tab")).toBe(true);
    expect([field().value, rows()[0]]).toEqual(["/plans/", "2027"]);
    await key("ArrowRight");
    expect([field().value, rows()]).toEqual(["/plans/2027/", ["goals.md"]]);
    await key("Backspace");
    expect([field().value, selected()]).toEqual(["/plans/", "2027"]);
    await key("Backspace");
    expect([field().value, selected()]).toEqual(["/", "plans"]);
    // At the top the key is the field's own again.
    expect(await key("Backspace")).toBe(false);
  });
  it("Tab finishes a file's name; Backspace in the middle of a name and Right on a file stay the field's", async () => {
    await open("plans/bud");
    expect(await key("ArrowRight")).toBe(false);
    expect(await key("Backspace")).toBe(false);
    await key("Tab");
    expect(field().value).toBe("plans/budget.md");
  });
  it("Return opens a text file in the Editor, a picture and a folder in Files", async () => {
    await open("plans/bud"); await key("Enter");
    expect(opened()).toEqual([[EDITOR, { path: "plans/budget.md" }]]);
    act(() => render(null, root)); layout.value = { mode: 1, items: [] };
    await open("plans/pho"); await key("Enter");
    expect(opened()).toEqual([[FILES, { path: "plans/photo.png" }]]);
    act(() => render(null, root)); layout.value = { mode: 1, items: [] };
    await open("/pla"); await key("Enter");
    expect(opened()).toEqual([[FILES, { folder: "plans" }]]);
  });
  it("the floating launcher hands the folder to the main window", async () => {
    await open("/pla", true); await key("Enter");
    expect(dispatchPalettePayload).toHaveBeenCalledWith({ kind: "view", appId: FILES, params: { folder: "plans" } });
  });
});

describe("a full path pasted from elsewhere", () => {
  beforeEach(() => { contexts.value = { active: { workspace: "ws" }, local: [{ id: "ws", name: "Work", folder: "/Users/pat/work" }], accounts: [], orgs: [] } as never; });
  it("offers that file, whatever line it names, and Return opens it", async () => {
    DISK.plans!.push(e("plans/old-budget.md"));
    await open("/Users/pat/work/plans/budget.md:12:3");
    expect(rows()).toEqual(["budget.md"]);
    await type("file:///Users/pat/work/plans");
    expect(rows()).toEqual(["plans"]);
    await type("~/work/plans/budget.md"); await key("Enter");
    expect(opened()).toEqual([[EDITOR, { path: "plans/budget.md" }]]);
    DISK.plans!.pop();
  });
  it("asks for nothing outside the workspace", async () => {
    await open("/Users/pat/other/plans/budget.md");
    expect(group()).toBeNull();
    await type("/Users/pat/work/../other/a");
    expect(group()).toBeNull();
    expect(calls.filter((c) => c.action === "files.list.v1").every((c) => !("path" in c.input))).toBe(true);
  });
});

describe("a folder named in a sentence", () => {
  it("is found wherever it is, and Return opens it in Files", async () => {
    await open("open the 2027 folder"); await flush(300);
    expect(root.querySelector('[data-group="led:folder"] .a')?.textContent).toBe("2027");
    expect(selected()).toBe("2027");
    await key("Enter");
    expect(opened()).toEqual([[FILES, { folder: "plans/2027" }]]);
  });
  it("forgives a slip, and is not looked for when no folder was asked for", async () => {
    await open("open the palns folder"); await flush(300);
    expect(root.querySelector('[data-group="led:folder"] .a')?.textContent).toBe("plans");
    calls.length = 0;
    await type("open the plans"); await flush(300);
    expect(calls.filter((c) => c.action === "files.list.v1")).toEqual([]);
  });
});

describe("several folders at once", () => {
  it("are picked with Shift and an arrow, and opened side by side", async () => {
    winW.value = 1600;
    await open("/");
    await key("ArrowDown", { shiftKey: true });
    expect([...root.querySelectorAll('#pal-list [aria-selected="true"] .a')].map((x) => x.textContent)).toEqual(["Docs", "plans"]);
    await key("k", { ctrlKey: true });
    expect(menu()[0]).toBe("Open all 2");
    await key("Enter");
    await vi.waitFor(() => expect(opened()).toEqual([[FILES, { folder: "Docs" }], [FILES, { folder: "plans" }]]));
  });
});

describe("words with a slash that are no folder", () => {
  it("are searched for as before: a sum, an address, plain words", async () => {
    await open("10/4");
    expect([group(), selected()]).toEqual([null, "2.5"]);
    await type("https://example.com/plans/");
    expect(selected()).toBe("Open example.com/plans");
    for (const t of ["and/or", "example.com/a", "/summarise", "../plans/", ".env/"]) { await type(t); expect(group(), t).toBeNull(); }
    expect(calls.some((c) => /\.env|\.\./.test(String(c.input.path)))).toBe(false);
  });
  it("nothing of it is shown while Mini is locked, or when Files cannot be read", async () => {
    paletteSession.value = { shown: true, locked: true, seq: 1 };
    await open("/", true);
    expect(group()).toBeNull();
    expect(calls).toEqual([]);
    act(() => render(null, root)); paletteSession.value = { shown: true, locked: false, seq: 2 }; listed = ACTIONS.filter((a) => a.id !== "files.list.v1");
    await open("/");
    expect(group()).toBeNull();
  });
  it("Return does nothing while the folder is on its way", async () => {
    delay = 60;
    await open("/");
    expect(root.querySelectorAll('#pal-list [role="option"]').length).toBe(0);
    expect(root.querySelector(".pal-empty-text")?.textContent).toBe("Looking in that folder…");
    await key("Enter");
    expect(paletteOpen.value).toBe(true);
    await flush(80);
    expect(rows().length).toBe(3);
  });
});

describe("a slow Files", () => {
  it("shows a folder late only for words that begin as a path, never under a search", async () => {
    delay = 900;
    await open("plans/");
    await flush(1000);
    expect(group()).toBeNull();
    await type("plans/b"); await flush(1100);
    expect(group()).toBeNull();
    // A later key finds what came meanwhile.
    await type("plans/bu");
    expect(rows()).toEqual(["budget.md"]);
  });
  it("a folder is read ahead while the selection rests on it", async () => {
    await open("/pla"); await flush(200);
    const before = calls.length; delay = 500;
    await key("Tab");
    expect(rows()[0]).toBe("2027");
    expect(calls.slice(before).filter((c) => c.action === "files.list.v1")).toEqual([]);
  });
});

describe("what can be done there", () => {
  it("a new name is asked for before it is made, filled in with what was typed", async () => {
    await open("plans/ideas.md");
    expect(rows()).toEqual(["New file: plans/ideas.md", "New folder: plans/ideas.md"]);
    await key("Enter");
    expect(wrote()).toEqual([]);
    expect((document.activeElement as HTMLInputElement).value).toBe("plans/ideas.md");
    await key("Enter"); await vi.waitFor(() => expect(wrote().at(-1)).toEqual({ action: "files.create.v1", input: { path: "plans/ideas.md" } }));
  });
  it("a folder's menu, and a rename with its way back", async () => {
    await open("/pla"); await key("k", { ctrlKey: true });
    expect(menu().slice(0, 6)).toEqual(["Open in Files", "Copy its path", "Open in Terminal here", "New file here…", "New folder here…", "Rename…"]);
    expect(menu()).toContain("Move to Trash");
    await choose("rename");
    const name = document.activeElement as HTMLInputElement;
    expect(name.value).toBe("plans");
    await key("Enter");
    expect(root.querySelector('[data-place="form"] [role="alert"]')?.textContent).toBe("That is its name already.");
    await type("ideas", name); await key("Enter");
    expect(wrote()).toEqual([{ action: "files.rename.v1", input: { path: "plans", name: "ideas" } }]);
    const t = must(toasts.value.at(-1));
    expect([t.text, t.action]).toEqual(["Renamed “plans” to “ideas”.", "Undo"]);
    await act(async () => { t.onAction?.(); });
    expect(wrote().at(-1)).toEqual({ action: "files.rename.v1", input: { path: "ideas", name: "plans" } });
  });
  it("Trash says so and is undone from there", async () => {
    await open("plans/bud"); await key("k", { ctrlKey: true }); await choose("trash");
    expect(wrote()).toEqual([{ action: "files.trash.v1", input: { path: "plans/budget.md" } }]);
    const t = must(toasts.value.at(-1));
    expect([t.text, t.action]).toEqual(["Moved “budget.md” to Trash.", "Undo"]);
    await act(async () => { t.onAction?.(); });
    expect(wrote().at(-1)).toEqual({ action: "files.trash.restore.v1", input: { id: "t_1" } });
  });
  it("a terminal opens in the file's folder, and something new is made beside it", async () => {
    await open("plans/bud"); await key("k", { ctrlKey: true }); await choose("terminal");
    expect(opened()).toEqual([[TERMINAL, { intent: "open.terminal", data: { cwd: `${WORKSPACE}/plans` } }]]);
    act(() => render(null, root));
    await open("plans/bud"); await key("k", { ctrlKey: true }); await choose("something new"); await choose("folder");
    await type("old", document.activeElement as HTMLInputElement); await key("Enter");
    await vi.waitFor(() => expect(wrote().at(-1)).toEqual({ action: "files.folder.create.v1", input: { path: "plans/old" } }));
  });
  it("from the floating launcher the main window does it, by name", async () => {
    vi.stubGlobal("__MINI__", { desktop: true });
    await open("/pla", true); await key("k", { ctrlKey: true }); await choose("rename");
    await type("ideas", document.activeElement as HTMLInputElement); await key("Enter");
    expect(wrote()).toEqual([]);
    const sent = vi.mocked(dispatchPalettePayload).mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(sent).toMatchObject({ kind: "hit", verb: "rename", text: "ideas" });
    handlePaletteDispatch(sent);
    await vi.waitFor(() => expect(wrote()).toEqual([{ action: "files.rename.v1", input: { path: "plans", name: "ideas" } }]));
  });
});
