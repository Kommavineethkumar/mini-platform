// @vitest-environment happy-dom
// X8: a focused layout mode shows one pane, full width, with no sibling columns, dock or grips. The layout is not
// changed, so going back to the workspace shows every pane as it was.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Panes, singleSurface } from "./Panes";
import { apps, focusedId, layout, openView, winW } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { setLayoutMode } from "../state/layoutMode";

vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), iconUrl: () => "" } };
});

const app = (id: string, name: string, category: string, slots = ["pane"]) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots }] } }) as never;
const BROWSER = { id: "i-browser", appId: "dev.mini.browser", viewId: "main", slot: "pane" } as const;
const AGENT = { id: "i-agent", appId: "dev.mini.agent", viewId: "main", slot: "pane" } as const;
const TERM = { id: "i-term", appId: "dev.mini.terminal", viewId: "main", slot: "dock", size: 240 } as const;

let root: HTMLElement;
const panes = () => [...root.querySelectorAll<HTMLElement>(".pane")].map((p) => p.dataset.pane);
const esc = (target: EventTarget = window) => act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  winW.value = 1400; layoutMode.value = "shell";
  apps.value = [app("dev.mini.browser", "Browser", "browser"), app("dev.mini.agent", "Agent", "agent"), app("dev.mini.terminal", "Terminal", "developer", ["pane", "dock"])];
  layout.value = { mode: 2, items: [AGENT, BROWSER, TERM] } as never;
  focusedId.value = AGENT.id;
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Panes, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); layoutMode.value = "shell"; layout.value = { mode: 1, items: [] }; apps.value = []; vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("which pane a focused mode shows", () => {
  it("is the focused column, else the mode's app, else the first column; none in the shell", () => {
    const cols = [AGENT, BROWSER] as never[];
    expect(singleSurface("shell", cols, AGENT as never, null)).toBeNull();
    expect(singleSurface("browser", cols, BROWSER as never, "dev.mini.browser")).toBe(BROWSER);
    expect(singleSurface("browser", cols, AGENT as never, "dev.mini.browser")).toBe(AGENT);
    expect(singleSurface("browser", cols, null, "dev.mini.browser")).toBe(BROWSER);
    // Focus on the dock is not a column.
    expect(singleSurface("browser", cols, TERM as never, "dev.mini.browser")).toBe(BROWSER);
    expect(singleSurface("ide", cols, null, null)).toBe(AGENT);
    expect(singleSurface("ide", [], null, null)).toBeNull();
  });
});

describe("single-surface panes", () => {
  it("shows every column, the dock and the grips in the shell", () => {
    expect(panes().sort()).toEqual(["i-agent", "i-browser", "i-term"]);
    expect(root.querySelectorAll(".grip.v")).toHaveLength(1);
    expect(root.querySelectorAll(".grip.h")).toHaveLength(1);
    expect(root.querySelector(".panes")!.getAttribute("aria-label")).toBe("Workspace");
  });

  it("shows only the mode's surface, full width, and restores the layout intact", () => {
    const before = layout.value;
    act(() => setLayoutMode("browser"));
    const grid = root.querySelector<HTMLElement>(".panes")!;
    expect(grid.classList.contains("single")).toBe(true);
    expect(grid.dataset.surface).toBe("browser");
    expect(grid.getAttribute("aria-label")).toBe("Browser mode");
    expect(grid.style.gridTemplateColumns).toBe("minmax(0, 1fr)");
    expect(panes()).toEqual(["i-browser"]);
    expect(root.querySelectorAll(".grip")).toHaveLength(0);
    expect(root.querySelector(".slot-empty")).toBeNull();
    // Nothing was closed, moved or resized for it.
    expect(layout.value).toBe(before);

    act(() => setLayoutMode("shell"));
    expect(panes().sort()).toEqual(["i-agent", "i-browser", "i-term"]);
    expect(root.querySelectorAll(".grip")).toHaveLength(2);
    expect(layout.value).toBe(before);
    expect(layout.value.items.find((i) => i.id === "i-term")!.size).toBe(240);
  });

  it("opens the mode's app beside what is open instead of replacing it", () => {
    act(() => { layout.value = { mode: 1, items: [AGENT] } as never; focusedId.value = AGENT.id; });
    act(() => setLayoutMode("browser"));
    const ids = layout.value.items.map((i) => i.appId);
    expect(ids).toEqual(["dev.mini.agent", "dev.mini.browser"]);
    expect(root.querySelectorAll(".pane")).toHaveLength(1);
    expect(root.querySelector<HTMLElement>(".pane")!.getAttribute("aria-label")).toContain("Browser");
    act(() => setLayoutMode("shell"));
    expect(root.querySelectorAll(".pane")).toHaveLength(2);
  });

  it("follows what the person opens from the palette while focused", () => {
    act(() => setLayoutMode("browser"));
    act(() => { openView({ appId: "dev.mini.agent" }); });
    expect(panes()).toEqual(["i-agent"]);
    expect(layout.value.items).toHaveLength(3);
  });

  it("goes back to the workspace on Escape", () => {
    act(() => setLayoutMode("browser"));
    esc();
    expect(layoutMode.value).toBe("shell");
    expect(panes()).toHaveLength(3);
  });

  it("leaves Escape to a field, a dialog or a chord", () => {
    act(() => setLayoutMode("browser"));
    const field = document.createElement("input"); document.body.appendChild(field);
    esc(field);
    expect(layoutMode.value).toBe("browser");
    field.remove();
    const dialog = document.createElement("div"); dialog.setAttribute("role", "dialog"); document.body.appendChild(dialog);
    esc();
    expect(layoutMode.value).toBe("browser");
    dialog.remove();
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", shiftKey: true, bubbles: true, cancelable: true })); });
    expect(layoutMode.value).toBe("browser");
    // Escape does nothing in the shell.
    act(() => setLayoutMode("shell"));
    esc();
    expect(layoutMode.value).toBe("shell");
  });

  it("offers the way back when the mode has nothing to show", () => {
    act(() => { layout.value = { mode: 1, items: [] }; });
    act(() => { layoutMode.value = "terminal"; });
    expect(root.querySelectorAll(".pane")).toHaveLength(0);
    const empty = root.querySelector<HTMLElement>(".slot-empty")!;
    expect(empty.getAttribute("aria-label")).toBe("Terminal mode");
    const back = [...empty.querySelectorAll("button")].find((b) => b.textContent?.includes("Show workspace"))!;
    act(() => back.click());
    expect(layoutMode.value).toBe("shell");
  });
});
