// @vitest-environment happy-dom
// Flow ACC-10 (start.html#flow=ACC-10): Next and Previous workspace, from the palette, the switcher menu or the key, end in
// a toast that names the workspace now open and the key that goes back; the ⌘/ sheet lists both keys as they are now.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Context } from "@mini/types";
import { apps, contexts, layout, toasts } from "../state/store";
import { EMPTY_PREFS, formatChord } from "../state/shortcutsModel";
import { shortcutOs, shortcutPrefs } from "../state/shortcuts";
import { stepWorkspace } from "../state/workspaceStep";
import { runCommand } from "./commands";
import { findShortcuts, NewWorkspaceDialog, ShortcutsSheet } from "./Overlays";
import { WorkspaceMenu } from "./sidebar/WorkspaceMenu";
import { workspaceMenuHost } from "./sidebar/workspaceMenuHost";
import { recentWorkspaces } from "../state/workspaceRecent";

const tree = (ws: string) => ({
  local: [{ id: "ws-a", name: "Personal" }, { id: "ws-b", name: "Atlas" }],
  accounts: [{ id: "acct", user: { id: "u", email: "ana@fieldwork.test", name: "Ana" }, orgs: [{ id: "org", name: "Fieldwork Studio", role: "member", workspaces: [{ id: "ws-c", name: "Brand site", projects: [] }] }] }],
  active: ws === "ws-c" ? { account: "acct", org: "org", workspace: ws } : { workspace: ws },
});
let active = "ws-a";
let failSwitch = false;
const api = vi.hoisted(() => ({}) as Record<string, ReturnType<typeof vi.fn>>);
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  Object.assign(api, {
    createLocalWorkspace: vi.fn(async (name: string) => ({ id: "ws-n", name })),
    setActive: vi.fn(async (c: Context) => { if (failSwitch) throw new Error("The host refused the switch."); active = c.workspace; return c; }),
  });
  return {
    ...m,
    api: {
      ...m.api, ...api,
      coreSettings: async () => ({}), saveCoreSettings: async () => ({}), iconUrl: () => "",
      contexts: async () => tree(active), apps: async () => [], layout: async () => null, requests: async () => [], sessions: async () => [],
      saveLayout: async () => ({}),
    },
  };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const texts = () => toasts.value.map((t) => t.text);
const switched = () => texts().filter((t) => / · (Next|Previous) workspace/.test(t));
const keyText = (chord: string) => formatChord(chord, shortcutOs);

beforeEach(() => {
  localStorage.setItem("mini.firstRunSeen", "true");
  // The apps of the workspace in front load after a switch (as in palette.keyboard.ui.test.ts); nothing else answers.
  vi.stubGlobal("fetch", vi.fn((input: string) => {
    const url = new URL(input, location.origin);
    if (url.pathname !== "/api/v1/apps") return new Promise<Response>(() => {});
    return Promise.resolve(url.searchParams.get("workspace") === active ? Response.json([]) : Response.json({ error: { code: "invalid_input", message: "Expected the active workspace." } }, { status: 400 }));
  }));
  active = "ws-a"; failSwitch = false;
  apps.value = [];
  contexts.value = tree("ws-a") as never;
  layout.value = { mode: 1, items: [] };
  toasts.value = [];
  shortcutPrefs.value = { ...EMPTY_PREFS, overrides: {} };
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  contexts.value = null; toasts.value = [];
  shortcutPrefs.value = { ...EMPTY_PREFS, overrides: {} };
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("Go to workspace… in the palette", () => {
  afterEach(() => { workspaceMenuHost.value = null; });
  it("is offered only while the sidebar can open the menu, and opens it", async () => {
    const { PALETTE_COMMANDS } = await import("./commands");
    const row = PALETTE_COMMANDS.find((c) => c.name === "workspaceMenu")!;
    expect(row.title).toBe("Go to workspace…");
    expect(row.available?.()).toBe(false);
    const open = vi.fn();
    workspaceMenuHost.value = open;
    expect(row.available?.()).toBe(true);
    expect(runCommand("workspaceMenu")).toBe(true);
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe("the toast after a step", () => {
  it("Next workspace from the palette names the workspace now open and the key back", async () => {
    expect(runCommand("workspaceNext")).toBe(true);
    await flush(10);
    expect(api.setActive).toHaveBeenCalledWith({ workspace: "ws-b" });
    expect(contexts.value?.active?.workspace).toBe("ws-b");
    expect(switched()).toEqual([`Atlas · Next workspace. Press ${keyText("Ctrl+Shift+[")} to go back.`]);
  });

  it("Previous workspace wraps to the last one, an organisation's, and names it", async () => {
    expect(runCommand("workspacePrev")).toBe(true);
    await flush(10);
    expect(api.setActive).toHaveBeenCalledWith({ account: "acct", org: "org", workspace: "ws-c" });
    expect(switched()).toEqual([`Brand site · Previous workspace. Press ${keyText("Ctrl+Shift+]")} to go back.`]);
  });

  it("sits in a polite live region, so it is announced without cutting in", async () => {
    const { ToastStack } = await import("@mini/kit");
    act(() => render(h(ToastStack, { items: toasts.value.map((t) => ({ id: t.id, text: t.text })), label: "Notifications", onDismiss: () => {} }), root));
    await act(async () => { await stepWorkspace(1); });
    act(() => render(h(ToastStack, { items: toasts.value.map((t) => ({ id: t.id, text: t.text })), label: "Notifications", onDismiss: () => {} }), root));
    const region = root.querySelector("[aria-live]");
    expect(region?.getAttribute("aria-live")).toBe("polite");
    expect(region?.textContent).toContain("Atlas · Next workspace.");
  });

  it("quick steps replace the toast rather than stack one per workspace passed", async () => {
    await act(async () => { await stepWorkspace(1); });
    await act(async () => { await stepWorkspace(1); });
    expect(switched()).toEqual([`Brand site · Next workspace. Press ${keyText("Ctrl+Shift+[")} to go back.`]);
  });

  it("names the key the person moved, and leaves the key out when they removed it", async () => {
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: { workspacePrev: { key: "Alt+Shift+P" } } };
    await act(async () => { await stepWorkspace(1); });
    expect(switched()).toEqual([`Atlas · Next workspace. Press ${keyText("Alt+Shift+P")} to go back.`]);
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: { workspaceNext: { key: null } } };
    await act(async () => { await stepWorkspace(-1); });
    expect(switched()).toEqual(["Personal · Previous workspace."]);
  });

  it("says nothing about a workspace when the switch failed, only why", async () => {
    failSwitch = true;
    await act(async () => { await stepWorkspace(1); });
    expect(switched()).toEqual([]);
    expect(texts().join(" ")).toContain("refused");
    expect(contexts.value?.active?.workspace).toBe("ws-a");
  });

  it("says nothing with only one workspace", async () => {
    const one = { local: [{ id: "ws-a", name: "Personal" }], accounts: [], active: { workspace: "ws-a" } };
    contexts.value = one as never;
    api.setActive.mockClear();
    const { api: client } = await import("../api/client");
    const spy = vi.spyOn(client, "contexts").mockResolvedValue(one as never);
    await act(async () => { await stepWorkspace(1); });
    expect(api.setActive).not.toHaveBeenCalled();
    expect(switched()).toEqual([]);
    spy.mockRestore();
  });
});

describe("the switcher menu", () => {
  it.each([
    { active: "e", mixed: false, first: "C", next: "D", target: { workspace: "ws-d" } },
    { active: "a", mixed: false, first: "G", next: "H", target: { workspace: "ws-h" } },
    { active: "e", mixed: true, first: "C", next: "D", target: { account: "acct-a", org: "org-a", workspace: "ws-d", project: undefined } },
  ])("focuses the first newly revealed workspace and switches only on selection ($active, mixed: $mixed)", async ({ active, mixed, first, next, target }) => {
    recentWorkspaces.value = [];
    const workspaces = [..."ABCDEFGH"].map((letter) => ({ id: `ws-${letter.toLowerCase()}`, name: `Workspace ${letter}`, projects: [] }));
    const account = (id: string, org: string, list: typeof workspaces) => ({
      id, user: { id: `user-${id}`, email: `${id}@fixture.test` },
      orgs: [{ id: org, name: org, role: "member", workspaces: list }],
    });
    contexts.value = {
      local: mixed ? workspaces.slice(0, 2) : workspaces,
      accounts: mixed ? [account("acct-a", "org-a", workspaces.slice(2, 5)), account("acct-b", "org-b", workspaces.slice(5))] : [],
      active: { workspace: `ws-${active}`, ...(mixed ? { account: "acct-a", org: "org-a" } : {}) },
    } as never;
    const close = vi.fn();
    await act(async () => { render(h(WorkspaceMenu, { x: 12, y: 24, onClose: close }), root); });
    await flush();
    const menu = document.querySelector('[role="menu"][aria-label="Switch workspace"]')!;
    const key = (k: string) => act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
    const focused = () => document.activeElement?.querySelector(".t")?.firstChild?.textContent;
    for (let i = 0; i < 10 && focused() !== "More…"; i++) key("ArrowDown");
    expect(focused()).toBe("More…");
    expect(menu.textContent).not.toContain(`Workspace ${first}`);
    // happy-dom does not synthesize a button click from Enter; use the focused button's activation.
    await act(async () => { (document.activeElement as HTMLButtonElement).click(); });
    expect(close).not.toHaveBeenCalled();
    expect(api.setActive).not.toHaveBeenCalled();
    expect(focused()).toBe(`Workspace ${first}`);
    key("ArrowDown");
    expect(focused()).toBe(`Workspace ${next}`);
    await act(async () => { (document.activeElement as HTMLButtonElement).click(); });
    expect(close).toHaveBeenCalledTimes(1);
    expect(api.setActive).toHaveBeenCalledExactlyOnceWith(target);
  });

  it("shows the workspaces used last before More…, wherever they are in the list", () => {
    const local = [..."ABCDEFGHIJ"].map((letter) => ({ id: `ws-${letter.toLowerCase()}`, name: `Workspace ${letter}` }));
    const at = (workspace: string) => { contexts.value = { local, accounts: [], active: { workspace } } as never; };
    recentWorkspaces.value = [];
    at("ws-c"); at("ws-j"); at("ws-f");
    act(() => render(h(WorkspaceMenu, { x: 0, y: 0, onClose: vi.fn() }), root));
    const shown = [...document.querySelectorAll('[role="menuitem"] .t')].map((b) => b.firstChild?.textContent).filter((t) => t?.startsWith("Workspace "));
    expect(shown).toEqual(["C", "F", "G", "H", "I", "J"].map((l) => `Workspace ${l}`));
    expect(document.querySelector('[role="menu"]')?.textContent).toContain("4 more workspaces");
  });

  it("offers Next and Previous workspace with their keys, and a press switches and toasts", async () => {
    const close = vi.fn();
    act(() => render(h(WorkspaceMenu, { x: 0, y: 0, onClose: close }), root));
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const next = items.find((b) => b.textContent?.includes("Next workspace"));
    const prev = items.find((b) => b.textContent?.includes("Previous workspace"));
    expect(next?.textContent).toContain(keyText("Ctrl+Shift+]"));
    expect(prev?.textContent).toContain(keyText("Ctrl+Shift+["));
    await act(async () => { next?.click(); });
    await flush(10);
    expect(close).toHaveBeenCalled();
    expect(api.setActive).toHaveBeenCalledWith({ workspace: "ws-b" });
    expect(switched()).toEqual([`Atlas · Next workspace. Press ${keyText("Ctrl+Shift+[")} to go back.`]);
  });

  it("leaves them out when there is nowhere else to go", () => {
    contexts.value = { local: [{ id: "ws-a", name: "Personal" }], accounts: [], active: { workspace: "ws-a" } } as never;
    act(() => render(h(WorkspaceMenu, { x: 0, y: 0, onClose: () => {} }), root));
    expect(document.body.textContent).toContain("New personal workspace");
    expect(document.body.textContent).not.toContain("Next workspace");
    expect(document.body.textContent).not.toContain("Previous workspace");
  });
});

describe("the two kinds of workspace on screen (docs/design/workspaces.md)", () => {
  it("heads the person's own with Personal, and says the kind of each in the palette", async () => {
    act(() => render(h(WorkspaceMenu, { x: 0, y: 0, onClose: () => {} }), root));
    expect([...document.querySelectorAll(".sb-mh")].map((e) => e.textContent)[0]).toBe("Personal");
    const { paletteCommands } = await import("./commands");
    const sub = (label: string) => paletteCommands().find((c) => c.title === `Switch to workspace: ${label}`)?.sub;
    expect(sub("Atlas")).toBe("Personal workspace");
    expect(sub("Brand site")).toBe("Team workspace");
  });

  it("New personal workspace refuses a taken name and a half path beside their fields, and makes nothing", async () => {
    act(() => render(h(NewWorkspaceDialog, {}), root));
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.textContent).toContain("New personal workspace");
    const [name, folder] = [...dialog.querySelectorAll("input")] as [HTMLInputElement, HTMLInputElement];
    const type = (el: HTMLInputElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
    const create = () => [...dialog.querySelectorAll("button")].find((b) => b.textContent === "Create") as HTMLButtonElement;
    type(name, "atlas"); type(folder, "projects/mini");
    await act(async () => { create().click(); });
    expect(dialog.textContent).toContain("You already have a workspace with that name.");
    expect(dialog.textContent).toContain("Use a full folder path");
    expect(api.createLocalWorkspace).not.toHaveBeenCalled();
    type(name, "Research"); type(folder, "~/projects/mini");
    await act(async () => { create().click(); });
    expect(api.createLocalWorkspace).toHaveBeenCalledWith("Research", "~/projects/mini");
  });
});

describe("the ⌘/ shortcuts sheet", () => {
  it("lists Next and Previous workspace by their keys", () => {
    const general = findShortcuts("workspace").find(([g]) => g === "General")?.[1] ?? [];
    expect(general).toEqual(expect.arrayContaining([["Next workspace", { sc: "Ctrl+Shift+]" }], ["Previous workspace", { sc: "Ctrl+Shift+[" }]]));
  });

  it("shows each key as it is now, a moved one where it went", () => {
    shortcutPrefs.value = { ...EMPTY_PREFS, overrides: { workspaceNext: { key: "Alt+Shift+N" } } };
    act(() => render(h(ShortcutsSheet, {}), root));
    const cells = [...root.querySelectorAll(".sc-grid dt, .sc-grid dd")];
    const keyOf = (name: string) => cells[cells.findIndex((c) => c.textContent === name) + 1]?.textContent;
    expect(keyOf("Next workspace")).toBe(keyText("Alt+Shift+N"));
    expect(keyOf("Previous workspace")).toBe(keyText("Ctrl+Shift+["));
  });
});
