// @vitest-environment happy-dom
// Keyboard commands (P9): the palette reaches workspace search, a workspace by name, a recipe launch and "save as
// recipe" through the same functions as the visible UI. Keyboard only from ⌘K to the end, Escape puts focus back where
// it was, a recipe launch stops at the same confirm step as the layout menu, and no new chord collides with an old one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Context, InvokeRequest } from "@mini/types";
import { apps, contexts, layout, openView, paletteOpen, paletteSeed, toasts } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { recipeLaunchId, recipeSaveOpen, saveCurrentLayout, savedLayouts } from "../state/savedLayouts";
import { usageInfo } from "../state/usage";
import { PALETTE_COMMANDS, paletteCommands, runCommand } from "./commands";
import { Palette } from "./Palette";
import { RecipeLaunchDialog } from "./RecipeLaunchDialog";
import { SHORTCUTS } from "./Overlays";

const A = (id: string, appId: string, appName: string) => ({ id, appId, appName, title: id, sideEffect: "none", input: { type: "object", properties: {} } });
const ACTIONS = [A("browser.tabs.list.v1", "dev.mini.browser", "Browser"), A("editor.files.recent.v1", "dev.mini.editor", "Editor"), A("agent.conversations.search.v1", "dev.mini.agent", "Agent")];
const TABS = { tabs: [{ id: "tab-a", title: "Release notes", url: "https://a.test/release" }] };
const tree = (ws: string) => ({ local: [{ id: "ws-a", name: "Alpha" }, { id: "ws-b", name: "Bravo desk" }], accounts: [], active: { workspace: ws } });
let active = "ws-a";
let failSwitch = false;
const created: string[] = [];
const api = vi.hoisted(() => ({}) as Record<string, ReturnType<typeof vi.fn>>);
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  Object.assign(api, {
    setActive: vi.fn(async (c: Context) => { if (failSwitch) throw new Error("The host refused the switch."); active = c.workspace; return c; }),
    createLocalWorkspace: vi.fn(async (name: string) => { created.push(name); return { id: "ws-new", name }; }),
    saveLayout: vi.fn(async () => ({})),
  });
  return {
    ...m,
    api: {
      ...m.api, ...api,
      actions: async () => ACTIONS, coreSettings: async () => ({}), iconUrl: () => "",
      invoke: async (r: InvokeRequest) => ({ status: "ok", invocation: "i", output: r.action === "browser.tabs.list.v1" ? TABS : {} }),
      usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}),
      contexts: async () => tree(active), apps: async () => apps.peek(), layout: async () => null, requests: async () => [], sessions: async () => [],
    },
  };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;

/** The shell's overlays as Frame draws them, a control that had focus before ⌘K, and a frame per open view. */
function Shell() {
  return h("div", null,
    h("button", { id: "where-i-was" }, "Where I was"),
    layout.value.items.map((i) => h("iframe", { key: i.id, "data-item": i.id, title: i.appId })),
    paletteOpen.value ? h(Palette, {}) : null,
    recipeLaunchId.value ? h(RecipeLaunchDialog, { key: recipeLaunchId.value, id: recipeLaunchId.value }) : null);
}

let root: HTMLElement;
const field = () => root.querySelector<HTMLInputElement>('[role="combobox"]');
const options = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')];
const selected = () => root.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
/** The recipe dialog (any dialog that is not the palette). */
const dialog = () => [...root.querySelectorAll<HTMLElement>('[role="dialog"]')].find((d) => !d.querySelector('[role="combobox"]'));
const opener = () => root.querySelector<HTMLElement>("#where-i-was")!;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const frames = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); }); };
/** A key press on whatever has focus, as a keyboard user makes it. A browser turns Enter on a focused button into a click; happy-dom does not, so that part is done here. */
async function press(key: string, o: KeyboardEventInit = {}) {
  const t = (document.activeElement ?? document.body) as HTMLElement;
  await act(async () => {
    const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o });
    t.dispatchEvent(ev);
    if (key === "Enter" && !ev.defaultPrevented && t instanceof HTMLButtonElement) t.click();
  });
}
/** Typing into the focused field. */
async function typeText(text: string) {
  const el = document.activeElement as HTMLInputElement;
  el.value = text;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
}
/** ⌘K: what Frame's global keys do, from the control that has focus. */
async function cmdK() { await act(async () => { paletteOpen.value = !paletteOpen.value; }); await flush(); }
/** ↓ until the selected option reads `text`; each step is one key press. */
async function arrowTo(text: string) {
  for (let i = 0; i < 40 && !selected()?.textContent?.includes(text); i++) await press("ArrowDown");
  expect(selected()?.textContent).toContain(text);
  expect(field()!.getAttribute("aria-activedescendant")).toBe(selected()!.id);
}

beforeEach(async () => {
  // Not a first run: a true first run now offers a choice instead of opening the first app (state/resumeModel.ts).
  localStorage.setItem("mini.firstRunSeen", "true");
  vi.stubGlobal("fetch", vi.fn((input: string) => {
    const url = new URL(input, location.origin);
    if (url.pathname !== "/api/v1/apps") return new Promise<Response>(() => {});
    return Promise.resolve(url.searchParams.get("workspace") === active
      ? Response.json(apps.peek())
      : Response.json({ error: { code: "invalid_input", message: "Expected the active workspace." } }, { status: 400 }));
  }));
  active = "ws-a"; failSwitch = false; created.length = 0;
  apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.editor", "Editor"), app("dev.mini.agent", "Agent")];
  contexts.value = tree("ws-a") as never;
  layout.value = { mode: 1, items: [] }; layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  savedLayouts.value = [];
  openView({ appId: "dev.mini.editor" });
  saveCurrentLayout({ name: "PR review", recipe: true });
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Shell, {}), root));
  opener().focus();
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  paletteOpen.value = false; paletteSeed.value = ""; recipeLaunchId.value = null; savedLayouts.value = [];
  apps.value = []; contexts.value = null; layout.value = { mode: 1, items: [] };
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("palette entries for the workspace flow", () => {
  it("lists search, every other workspace by name, each recipe and save-as-recipe", () => {
    const names = paletteCommands().filter((c) => c.available()).map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining(["workspaceSearch", "saveRecipe", "workspace:ws-b"]));
    expect(names).not.toContain("workspace:ws-a");
    const recipe = savedLayouts.value[0];
    expect(paletteCommands().find((c) => c.name === `savedLayout:${recipe.id}`)?.title).toBe("New workspace from template: PR review");
  });

  it("each runs the same function the visible UI does", async () => {
    expect(runCommand("workspaceSearch")).toBe(true);
    expect(paletteOpen.value).toBe(true);
    paletteOpen.value = false;

    expect(runCommand("workspace:ws-b")).toBe(true);
    await flush();
    expect(api.setActive).toHaveBeenCalledWith({ workspace: "ws-b" });
    expect(contexts.value?.active?.workspace).toBe("ws-b");

    // Save as template asks for the name first (flow ACC-14): the command opens the name dialog and saves nothing yet.
    const before = savedLayouts.value.length;
    expect(runCommand("saveRecipe")).toBe(true);
    expect(recipeSaveOpen.value).toBe(true);
    expect(savedLayouts.value.length).toBe(before);
    recipeSaveOpen.value = false;

    const recipe = savedLayouts.value.find((s) => s.name === "PR review")!;
    expect(runCommand(`savedLayout:${recipe.id}`)).toBe(true);
    expect(recipeLaunchId.value).toBe(recipe.id);
    expect(api.createLocalWorkspace).not.toHaveBeenCalled();
  });

  it("says a workspace that has gone is gone, and switches nothing", async () => {
    expect(runCommand("workspace:ws-gone")).toBe(false);
    await flush();
    expect(api.setActive).not.toHaveBeenCalled();
    expect(toasts.value.at(-1)?.text).toBe("That workspace no longer exists.");
  });
});

describe("keyboard only", () => {
  it("Escape cancels and puts focus back where it was; so does ⌘K again", async () => {
    await cmdK();
    expect(document.activeElement).toBe(field());
    await typeText("bravo");
    await press("Escape");
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(opener());

    await cmdK();
    expect(document.activeElement).toBe(field());
    await cmdK();
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(opener());
  });

  it("Arrow Down on an empty list keeps a valid selection, so the next Arrow Down moves off the first row that arrives", async () => {
    apps.value = apps.value.filter((a) => (a as { id: string }).id !== "dev.mini.agent"); // else "Ask the agent" is a result
    await cmdK();
    await typeText("Qwxzvk");
    await flush(240);
    expect(options()).toHaveLength(0);
    await press("ArrowDown");
    await act(async () => { apps.value = [...apps.peek(), app("dev.mini.qwxzvk", "Qwxzvk"), app("dev.mini.qwxzvk2", "Qwxzvk Two")]; });
    await flush(240);
    let rows = options();
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows[0].getAttribute("aria-selected")).toBe("true");
    await press("ArrowDown");
    rows = options();
    expect(rows[1].getAttribute("aria-selected")).toBe("true");
  });

  it("an empty result keeps the palette, the query and focus; Enter does nothing", async () => {
    apps.value = apps.value.filter((a) => (a as { id: string }).id !== "dev.mini.agent"); // else "Ask the agent" is a result
    await cmdK();
    await typeText("zzqxv nothing here");
    await flush(240);
    expect(options().length).toBe(0);
    await press("Enter");
    expect(field()?.value).toBe("zzqxv nothing here");
    expect(document.activeElement).toBe(field());
    expect(api.setActive).not.toHaveBeenCalled();
  });

  it.each(["isComposing", "legacy IME keyCode"])("keeps composing selection in search (%s) until a deliberate Enter", async (signal) => {
    const go = "dev.mini.fixture-go";
    const gopher = "dev.mini.fixture-gopher";
    apps.value = [app(go, "Go"), app(gopher, "Gopher")];
    await cmdK();
    await typeText("Go");
    expect(selected()?.id).toBe(`pal-app:${go}`);
    expect(options().some((item) => item.id === `pal-app:${gopher}`)).toBe(true);
    const input = field();
    if (!input) throw new Error("The palette search input is not mounted");
    for (const key of ["ArrowDown", "Enter"]) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, isComposing: signal === "isComposing" });
      if (signal === "legacy IME keyCode") Object.defineProperty(event, "keyCode", { value: 229 });
      act(() => { input.dispatchEvent(event); });
      expect(event.defaultPrevented).toBe(false);
      expect(selected()?.id).toBe(`pal-app:${go}`);
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe("Go");
      expect(layout.value.items.some((item) => item.appId === go || item.appId === gopher)).toBe(false);
    }
    await press("ArrowDown");
    expect(selected()?.id).toBe(`pal-app:${gopher}`);
    await press("ArrowUp");
    await press("Enter");
    await flush();
    expect(field()).toBeNull();
    expect(layout.value.items.filter((item) => item.appId === go)).toHaveLength(1);
    expect(layout.value.items.some((item) => item.appId === gopher)).toBe(false);
  });

  it("search → open: the selection is visible, Enter opens the tab and focus lands in its app", async () => {
    await cmdK();
    await typeText("release");
    await flush(240);
    await arrowTo("Release notes");
    await press("Enter");
    await flush();
    const tab = layout.value.items.find((i) => i.appId === "dev.mini.browser");
    expect(tab?.params).toEqual({ tabId: "tab-a" });
    await frames();
    expect(document.activeElement).toBe(root.querySelector(`iframe[data-item="${tab!.id}"]`));
  });

  it("switches to a workspace by name, and focus lands in the app in front there", async () => {
    await cmdK();
    await typeText("bravo");
    await arrowTo("Switch to workspace: Bravo desk");
    await press("Enter");
    await flush();
    expect(api.setActive).toHaveBeenCalledWith({ workspace: "ws-b" });
    await frames();
    const front = layout.value.items[0];
    expect(document.activeElement).toBe(root.querySelector(`iframe[data-item="${front.id}"]`));
  });

  it("a switch the host refuses says so and leaves focus where it was", async () => {
    failSwitch = true;
    await cmdK();
    await typeText("bravo");
    await arrowTo("Switch to workspace: Bravo desk");
    await press("Enter");
    await flush();
    await frames();
    expect(toasts.value.at(-1)?.text).toContain("refused");
    expect(contexts.value?.active?.workspace).toBe("ws-a");
    expect(document.activeElement).toBe(opener());
  });

  it("a recipe launch stops at the confirm step; Escape there creates nothing and returns focus", async () => {
    await cmdK();
    await typeText("recipe pr review");
    await arrowTo("New workspace from template: PR review");
    await press("Enter");
    await flush();
    expect(field()).toBeNull();
    expect(dialog()?.getAttribute("aria-label")).toBe("New workspace from “PR review”");
    expect((document.activeElement as HTMLElement).closest('[role="dialog"]')).toBe(dialog());
    await typeText("Review PR 1234");
    await press("Enter");
    await flush();
    // The confirm step: focus moves onto its Launch button (not Back, which comes first in the footer, and not the
    // page), and nothing has been created.
    expect(dialog()?.getAttribute("aria-label")).toBe("Start from “PR review”?");
    expect((document.activeElement as HTMLElement).textContent).toBe("Launch");
    expect(dialog()!.contains(document.activeElement)).toBe(true);
    expect(api.createLocalWorkspace).not.toHaveBeenCalled();
    await press("Escape");
    await flush();
    expect(dialog()).toBeUndefined();
    expect(api.createLocalWorkspace).not.toHaveBeenCalled();
    expect(api.setActive).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(opener());
  });

  it("a recipe launch completes from the keyboard only through the confirm step, into the new workspace's app", async () => {
    await cmdK();
    await typeText("recipe pr review");
    await arrowTo("New workspace from template: PR review");
    await press("Enter");
    await flush();
    await typeText("Review PR 1234");
    await press("Enter");
    await flush();
    // Back returns to the form with what was typed, focus in it.
    await arrowFocus("Back");
    await press("Enter");
    await flush();
    expect(dialog()?.getAttribute("aria-label")).toBe("New workspace from “PR review”");
    expect((document.activeElement as HTMLInputElement).value).toBe("Review PR 1234");
    await press("Enter");
    await flush();
    // Back at the confirm step focus is on Launch again: Enter there is the one key that launches.
    expect((document.activeElement as HTMLElement).textContent).toBe("Launch");
    expect(api.createLocalWorkspace).not.toHaveBeenCalled();
    await press("Enter");
    await flush();
    expect(created).toEqual(["Review PR 1234"]);
    expect(api.setActive).toHaveBeenCalledWith({ workspace: "ws-new" });
    expect(dialog()).toBeUndefined();
    await frames();
    expect(document.activeElement).toBe(root.querySelector(`iframe[data-item="${layout.value.items[0].id}"]`));
  });
});

/** Tab (forwards) until the focused button reads `label`, as a keyboard user would. */
async function arrowFocus(label: string) {
  for (let i = 0; i < 8 && (document.activeElement as HTMLElement)?.textContent?.trim() !== label; i++) {
    const d = dialog()!;
    const f = [...d.querySelectorAll<HTMLElement>("button:not([disabled]),input:not([disabled])")];
    const at = f.indexOf(document.activeElement as HTMLElement);
    await press("Tab");
    // happy-dom does not move focus on Tab; the dialog's trap only wraps at the ends. Move it as the browser would.
    if (document.activeElement === f[at] || at < 0) (f[(at + 1) % f.length] ?? f[0]).focus();
  }
  expect((document.activeElement as HTMLElement).textContent?.trim()).toBe(label);
}

describe("no chord collisions", () => {
  it("the new entries are palette entries, not new chords", () => {
    const fresh = paletteCommands().filter((c) => c.name === "workspaceSearch" || c.name === "saveRecipe" || c.name.startsWith("workspace:") || c.name.startsWith("savedLayout:"));
    expect(fresh.length).toBeGreaterThanOrEqual(4);
    expect(fresh.every((c) => c.shortcut === undefined)).toBe(true);
  });

  it("every chord on the ⌘/ sheet and in the palette is used once, and nothing new was bound", () => {
    const sheet = SHORTCUTS.flatMap(([g, rows]) => rows.filter(([, k]) => typeof k === "object" && !Array.isArray(k) && g !== "Arrange" && g !== "Palette").map(([, k]) => (k as { sc: string }).sc));
    expect(new Set(sheet).size).toBe(sheet.length);
    // Chords held elsewhere: the Browser pane's Ctrl+Alt keys, Alt+Shift+Arrow, the desktop's Control+Shift+Space.
    const elsewhere = ["Ctrl+Alt+ArrowLeft", "Ctrl+Alt+ArrowRight", "Alt+Shift+ArrowLeft", "Alt+Shift+ArrowRight", "Ctrl+Shift+Space"];
    const palette = PALETTE_COMMANDS.flatMap((c) => (c.shortcut ? [c.shortcut] : []));
    expect(new Set(palette).size).toBe(palette.length);
    for (const s of palette) expect(elsewhere).not.toContain(s);
    expect(sheet.sort()).toEqual(["Esc", "F6", "Mod+,", "Mod+/", "Mod+1", "Mod+2", "Mod+3", "Mod+K", "Mod+Shift+A", "Mod+Shift+E", "Mod+Shift+L", "Mod+W", "Mod+\\", "Mod+Shift+\\", "Mod+Alt+\\", "Mod+;", "Mod+Shift+;", "Ctrl+Shift+[", "Ctrl+Shift+]"].sort());
  });

  it("the ⌘/ sheet says how to reach each new command", () => {
    const rows = SHORTCUTS.find(([g]) => g === "Workspace")?.[1].map(([n]) => n) ?? [];
    expect(rows).toEqual(expect.arrayContaining(["Search this workspace", "Switch to a workspace by name", "Start a workspace from a template", "Save this workspace as a template"]));
  });
});
