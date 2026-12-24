// @vitest-environment happy-dom
// "Open now" and "New…" through the palette as a person uses them: a name goes to what is open, "go to" lists all of it, its
// Actions menu closes it, and "new" makes things, at once or after a short form.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { contexts, apps, contexts, focusedId, layout, newWorkspaceOpen, openWorkspaceSearch, paletteOpen, paletteSeed, peerWindows, titles, toasts } from "../state/store";
import { parked } from "../state/frames";
import { runtimeBus } from "../state/runtimeBus";
import { usageInfo } from "../state/usage";
import { folderSetup } from "../state/workspaceFolder";
import { dispatchPalettePayload, paletteSession } from "../state/desktopBridge";
import { handlePaletteDispatch } from "./commands";
import { sidebarCreate } from "./sidebar/commands";
import { Palette } from "./Palette";
import { must } from "../testSupport";

const A = (id: string, appId: string, appName: string, title: string, sideEffect = "local", properties: Record<string, unknown> = {}) => ({ id, appId, appName, title, sideEffect, input: { type: "object", properties } });
const ACTIONS = [
  A("notes.create.v1", "dev.mini.notes", "Notes", "Create a note", "local", { text: { type: "string" } }), A("notes.search.v1", "dev.mini.notes", "Notes", "Search notes", "none"),
  A("notes.get.v1", "dev.mini.notes", "Notes", "Read a note", "none"),
  A("teamboard.task.create.v1", "dev.mini.teamboard", "Board", "Create a team board task", "external", { title: { type: "string" } }),
  A("files.create.v1", "dev.mini.files", "Files", "Create a workspace file", "local", { path: { type: "string" } }), A("files.folder.create.v1", "dev.mini.files", "Files", "Create a workspace folder", "local", { path: { type: "string" } }),
];
let notes: unknown[] = [];
const calls: { action: string; input: Record<string, unknown> }[] = [];
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "",
    invoke: async (r: { action: string; input: Record<string, unknown> }) => {
      if (r.action === "notes.search.v1") return { status: "ok", invocation: "i", output: { notes } };
      calls.push(r);
      return { status: "ok", invocation: "i", output: r.action === "notes.create.v1" ? { id: "n9" } : {} };
    } } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn(), sidebarCreate: vi.fn(async () => {}) }));
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));
const app = (id: string, name: string) => ({ id: `dev.mini.${id}`, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock"] }], actions: [] } });
const pane = (id: string, a: string) => ({ id, appId: `dev.mini.${a}`, viewId: "main", slot: "pane" as const });

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
const title = (el: Element | null | undefined) => el?.querySelector(".a")?.textContent ?? "";
const group = (key: string) => [...root.querySelectorAll<HTMLElement>(`[data-group="${key}"] [role="option"]`)];
const open = () => group("launcher:open-now").map((o) => title(o));
const selected = () => title(root.querySelector('[role="option"][aria-selected="true"]'));
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); };
const set = async (el: HTMLInputElement, v: string) => { el.value = v; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const show = async (typed: string, props: { standalone?: boolean } = {}) => { act(() => render(h(Palette, props), root)); await flush(); if (typed) await set(field(), typed); await flush(); };
const menu = async () => { await key("k", { ctrlKey: true, metaKey: false }); return [...root.querySelectorAll<HTMLElement>(".lp-act")]; };
/** What a press does after its code has loaded (makeRun.ts comes with the first one). */
const until = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await flush(20); expect(ok()).toBe(true); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  notes = []; calls.length = 0; toasts.value = []; usageInfo.value = null;
  apps.value = [app("editor", "Editor"), app("notes", "Notes"), app("files", "Files"), app("teamboard", "Board"), app("browser", "Browser"), app("vault", "Vault"), app("terminal", "Terminal")] as never;
  layout.value = { mode: 2, items: [pane("e", "editor"), pane("n", "notes")] };
  titles.value = { e: { title: "budget.ts" }, n: { title: "Q3 plan", subtitle: "Notes" } };
  focusedId.value = "n"; focusedId.value = "e";
  paletteSession.value = { shown: true, locked: false, seq: 1 }; paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); paletteOpen.value = false; paletteSeed.value = ""; apps.value = []; layout.value = { mode: 1, items: [] }; titles.value = {}; parked.value = []; peerWindows.value = []; toasts.value = []; newWorkspaceOpen.value = false;
  vi.clearAllMocks(); vi.unstubAllGlobals();
});

describe("open now", () => {
  it("goes to an open view by the name of what it shows, and opens nothing new", async () => {
    await show("q3");
    expect(open()).toEqual(["Go to Q3 plan · Notes"]);
    expect(selected()).toBe("Go to Q3 plan · Notes");
    expect(root.querySelector(".pal-foot-main")?.textContent).toContain("Go to it");
    await key("Enter");
    expect([focusedId.value, layout.value.items.map((i) => i.id), paletteOpen.value]).toEqual(["n", ["e", "n"], false]);
  });

  it("adds nothing with nothing typed, for the view in front, or while Mini is locked", async () => {
    await show("");
    expect(open()).toEqual([]);
    await set(field(), "budget"); expect(open()).toEqual([]);
    act(() => render(null, root));
    paletteSession.value = { shown: true, locked: true, seq: 2 };
    await show("q3", { standalone: true });
    expect(open()).toEqual([]);
  });

  it("brings back a view that waits hidden, behind what is on screen", async () => {
    layout.value = { mode: 1, items: [pane("e", "editor")] };
    parked.value = [{ item: pane("t", "terminal"), lastActive: 5 }];
    await show("terminal");
    expect([open(), group("launcher:open-now")[0]?.textContent]).toEqual([["Go to Terminal"], expect.stringContaining("Behind Editor")]);
    await key("Enter");
    expect(layout.value.items.map((i) => i.appId)).toEqual(["dev.mini.terminal"]);
  });

  it("lists everything open for go to, the last one used first, so Return goes back to it", async () => {
    parked.value = [{ item: pane("t", "terminal"), lastActive: 5 }];
    act(() => openWorkspaceSearch("go to "));
    await show("");
    expect(open()).toEqual(["Q3 plan · Notes", "Terminal", "budget.ts · Editor"]);
    expect(selected()).toBe("Q3 plan · Notes");
    await key("Enter");
    expect(focusedId.value).toBe("n");
  });

  it("names a private tab and the Vault by the app alone", async () => {
    layout.value = { mode: 3, items: [pane("e", "editor"), pane("b", "browser"), pane("v", "vault")] };
    titles.value = { b: { title: "Private tab", subtitle: "Private · 2 tabs" }, v: { title: "Chase login", subtitle: "Vault" } };
    await show("go to");
    expect(open()).toEqual(expect.arrayContaining(["Browser", "Vault"]));
    expect(root.querySelector('[data-group="launcher:open-now"]')?.textContent).not.toMatch(/Chase|rivate/);
    await set(field(), "chase"); expect(open()).toEqual([]);
  });

  it("goes to another window", async () => {
    peerWindows.value = [{ windowId: "w2", title: "Studio", views: [{ appId: "dev.mini.files", viewId: "main" }], focusedAt: 1 }];
    const focus = vi.spyOn(runtimeBus(), "focus");
    await show("files");
    expect(group("launcher:open-now")[0]?.textContent).toContain("In the other window");
    await key("Enter");
    expect(focus).toHaveBeenCalledWith("w2");
    expect(layout.value.items).toHaveLength(2);
  });

  it("lists an open note once, with what Notes can do with it, and closing last", async () => {
    notes = [{ id: "n1", title: "Q3 plan", text: "" }];
    await show("q3 plan"); await flush(260);
    expect([...root.querySelectorAll('[role="option"]')].map((o) => title(o)).filter((t) => t.includes("Q3 plan") && !/ask|save|add/i.test(t))).toEqual(["Go to Q3 plan · Notes"]);
    const rows = await menu(), said = rows.map((r) => r.querySelector(".t")?.textContent);
    expect(said[0]).toBe("Go to it");
    expect(said).toEqual(expect.arrayContaining(["Move it to a new window", "Copy its text"]));
    expect(said.slice(-2)).toEqual(["Close all others", "Close it"]);
    expect(rows.at(-1)?.className).toContain("danger");
    await act(async () => { must(rows.at(-1)).click(); }); await flush();
    expect(layout.value.items.map((i) => i.id)).toEqual(["e"]);
    const t = must(toasts.value.at(-1));
    expect([t.text, t.action]).toEqual(["Closed Q3 plan · Notes.", "Undo"]);
    // Its notice may still be up in another workspace: nothing of this one is opened there.
    const here = contexts.value;
    contexts.value = { active: { workspace: "elsewhere" }, local: [], accounts: [], orgs: [] } as never;
    const there = layout.value.items.length;
    act(() => t.onAction?.()); await flush();
    expect(layout.value.items).toHaveLength(there);
    expect(toasts.value.at(-1)?.text).toBe("That can no longer be undone from here.");
    contexts.value = here;
    act(() => t.onAction?.()); await flush();
    expect(layout.value.items.map((i) => i.appId)).toEqual(["dev.mini.editor", "dev.mini.notes"]);
  });

  it("asks before it closes all the others", async () => {
    await show("q3");
    const rows = await menu();
    await act(async () => { must(rows.find((r) => r.textContent?.includes("Close all others"))).click(); }); await flush();
    expect(layout.value.items).toHaveLength(2);
    const ask = must(root.querySelector<HTMLElement>('[data-place="ask"]:not([hidden])'));
    expect(ask.textContent).toContain("One other view closes in this window. Q3 plan · Notes stays.");
    await act(async () => { must([...ask.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Close it"))).click(); }); await flush();
    expect(layout.value.items.map((i) => i.id)).toEqual(["n"]);
  });

  it("is left out of the floating launcher, which has no views to go to", async () => {
    await show("q3", { standalone: true });
    expect(open()).toEqual([]);
  });
});

describe("new", () => {
  const made = () => group("launcher:make").map((o) => title(o));
  it("lists what can be made, once each, and the rest under one row that opens in place", async () => {
    await show("new");
    expect(made().slice(0, 3)).toEqual(["New note", "New board task", "New terminal"]);
    expect(made().at(-1)).toBe("More to make");
    expect([...root.querySelectorAll('[role="option"]')].map((o) => title(o))).not.toContain("Create a note");
    await act(async () => { must(group("launcher:make").at(-1)).click(); }); await flush();
    expect(made()).toEqual(expect.arrayContaining(["New folder", "New workspace", "New snippet", "New command…"]));
    expect(field().value).toBe("new");
  });

  it("starts an empty note, and one with a name is made and shown", async () => {
    await show("new note"); await key("Enter");
    await until(() => (layout.value.items.find((i) => i.appId === "dev.mini.notes")?.params as { fresh?: boolean } | undefined)?.fresh === true);
    act(() => render(null, root)); paletteOpen.value = true;
    await show("new note Groceries"); await key("Enter");
    await until(() => (layout.value.items.find((i) => i.appId === "dev.mini.notes")?.params as { noteId?: string } | undefined)?.noteId === "n9");
    expect(calls).toEqual([{ action: "notes.create.v1", input: { text: "Groceries" } }]);
    expect(toasts.value.at(-1)?.text).toBe("Made the note “Groceries”.");
  });

  it("makes a file in its folder and opens it, and asks for a name when there is none", async () => {
    await show("new file"); await key("Enter");
    const input = must(root.querySelector<HTMLInputElement>('[data-place="form"] input'));
    await set(input, "../out.md"); await key("Enter");
    expect(root.querySelector('[data-place="form"]')?.textContent).toContain("Use a name inside this workspace");
    expect(calls).toEqual([]);
    await set(input, "notes/todo.md"); await key("Enter");
    await until(() => calls.length === 2);
    expect(calls).toEqual([{ action: "files.folder.create.v1", input: { path: "notes" } }, { action: "files.create.v1", input: { path: "notes/todo.md" } }]);
    await until(() => (layout.value.items.find((i) => i.appId === "dev.mini.editor")?.params as { path?: string } | undefined)?.path === "notes/todo.md");
  });

  it("asks before it adds a task the others can see", async () => {
    await show("new task Groceries");
    expect(selected()).toBe("New board task: Groceries");
    await key("Enter");
    expect(calls).toEqual([]);
    expect(root.querySelector(".pal-confirm")).not.toBeNull();
    await act(async () => { must([...root.querySelectorAll<HTMLButtonElement>(".pal-confirm button")][0]).click(); }); await flush();
    expect(calls).toEqual([{ action: "teamboard.task.create.v1", input: { title: "Groceries" } }]);
  });

  it("opens the form for a snippet with the name in it, and starts a terminal the way its own plus does", async () => {
    await show("new snippet Address"); await key("Enter");
    expect(root.querySelector<HTMLInputElement>('[aria-label="Snippet name"]')?.value).toBe("Address");
    act(() => render(null, root)); paletteOpen.value = true;
    await show("new terminal"); await key("Enter");
    await until(() => vi.mocked(sidebarCreate).mock.calls.length === 1);
    expect(sidebarCreate).toHaveBeenCalledWith("dev.mini.terminal");
  });

  it("opens the workspace's settings when it has no folder for a file yet", async () => {
    handlePaletteDispatch({ kind: "make", make: "choose-folder" });
    await until(() => toasts.value.length > 0);
    expect(layout.value.items.some((i) => i.appId === "core" && i.viewId === "settings")).toBe(true);
    expect(toasts.value.at(-1)?.text).toBe("Give this workspace a folder first. New files go in it.");
  });
  it("asks for a folder over what is open, then makes the file it was asked for", async () => {
    contexts.value = { local: [{ id: "local:ws_1", name: "Personal" }], accounts: [], active: { workspace: "local:ws_1" } } as never;
    const open = layout.value.items.length;
    handlePaletteDispatch({ kind: "make", make: "choose-folder", next: "file", name: "plan.md" });
    await until(() => folderSetup.value !== null);
    expect([layout.value.items.length, calls]).toEqual([open, []]);
    folderSetup.value?.then?.();
    await until(() => calls.length > 0);
    expect(calls).toEqual([{ action: "files.create.v1", input: { path: "plan.md" } }]);
    folderSetup.value = null; contexts.value = null;
  });

  const creative = () => layout.value.items.find((i) => i.appId === "dev.mini.creative");
  it("opens Creative with the name and the kind of a session, and starts none", async () => {
    apps.value = [...apps.value, app("creative", "Creative")] as never;
    await show("new brainstorm Pricing ideas");
    expect(made()).toEqual(["New brainstorm: Pricing ideas"]);
    expect(selected()).toBe("New brainstorm: Pricing ideas");
    await key("Enter");
    await until(() => !!creative());
    expect(creative()?.params).toEqual({ begin: { title: "Pricing ideas", kind: "brainstorm" } });
    expect([calls, vi.mocked(sidebarCreate).mock.calls]).toEqual([[], []]);
  });

  it("takes a session from the floating launcher with one of four kinds and a short name, and nothing else", async () => {
    apps.value = [...apps.value, app("creative", "Creative")] as never;
    await show("new retro Week 52", { standalone: true }); await key("Enter");
    const pick = { kind: "make", make: "session", name: "Retro Week 52", session: "review" };
    expect(dispatchPalettePayload).toHaveBeenCalledWith(pick);
    expect(creative()).toBeUndefined();
    handlePaletteDispatch(pick);
    await until(() => !!creative());
    expect(creative()?.params).toEqual({ begin: { title: "Retro Week 52", kind: "review" } });
    handlePaletteDispatch({ kind: "make", make: "session", name: "x".repeat(500), session: "party", params: { session: "s1" } });
    await until(() => JSON.stringify(creative()?.params).includes("xxx"));
    expect(creative()?.params).toEqual({ begin: { title: "x".repeat(120) } });
  });

  it("is handed to the main window from the floating launcher", async () => {
    await show("new note Groceries", { standalone: true }); await key("Enter");
    const pick = { kind: "make", make: "note", name: "Groceries" };
    expect(dispatchPalettePayload).toHaveBeenCalledWith(pick);
    expect(calls).toEqual([]);
    handlePaletteDispatch(pick);
    await until(() => calls.length === 1);
    expect(calls[0]).toEqual({ action: "notes.create.v1", input: { text: "Groceries" } });
    handlePaletteDispatch({ kind: "make", make: "workspace" });
    await until(() => newWorkspaceOpen.value);
  });
});
