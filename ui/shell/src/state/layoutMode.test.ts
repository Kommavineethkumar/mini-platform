// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apps, hideSidebarOnCollapse, layout, sidebarCollapsed, sidebarMode, winW } from "./store";
import { isLayoutMode, layoutMode, parseLayoutMode, surfaceAppFor } from "./layoutModeModel";
import { focusSurface, setLayoutMode } from "./layoutMode";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({ layout: { mode: "terminal" } })) } };
});

const app = (id: string, category?: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { name: id.split(".").pop(), category, capabilities: [], views: [{ id: "main", title: "Main", slots: ["pane"] }] } }) as never;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  winW.value = 1400; sidebarCollapsed.value = false; layoutMode.value = "shell";
  apps.value = [app("dev.mini.browser", "browser"), app("dev.mini.engine.chromium", "browser"), app("dev.mini.agent", "agent"), app("dev.mini.terminal", "developer"), app("dev.mini.editor", "developer", false)];
});
afterEach(() => { layoutMode.value = "shell"; vi.unstubAllGlobals(); });

describe("layout.mode model", () => {
  it("parses and defaults to the shell", () => {
    expect(parseLayoutMode("browser")).toBe("browser");
    expect(parseLayoutMode("nope")).toBe("shell");
    expect(parseLayoutMode(undefined)).toBe("shell");
    expect(isLayoutMode("ide")).toBe(true);
  });
  it("finds each mode's surface, preferring the exact app over engine packs and skipping disabled apps", () => {
    expect(surfaceAppFor("browser", apps.value)?.id).toBe("dev.mini.browser");
    expect(surfaceAppFor("harness", apps.value)?.id).toBe("dev.mini.agent");
    expect(surfaceAppFor("terminal", apps.value)?.id).toBe("dev.mini.terminal");
    expect(surfaceAppFor("ide", apps.value)).toBeNull();
    expect(surfaceAppFor("shell", apps.value)).toBeNull();
  });
  it("never picks an engine pack as the browser surface", () => {
    const pack = (id: string, manifest: object) => ({ id, enabled: true, manifest: { category: "browser", ...manifest } });
    const browserOff = [app("dev.mini.browser", "browser", false), pack("dev.mini.engine.chromium", { engine: { family: "chromium" } }), pack("dev.mini.engine.other", { pack: { type: "engine" } })];
    expect(surfaceAppFor("browser", browserOff as never)).toBeNull();
    expect(surfaceAppFor("browser", [...browserOff, app("dev.example.surf", "browser")] as never)?.id).toBe("dev.example.surf");
  });
});

describe("layout.mode in the shell", () => {
  it("uses the collapse preference at narrow widths without changing the wide layout", () => {
    winW.value = 1000;
    expect(sidebarMode.value).toBe("hidden");
    hideSidebarOnCollapse.value = false;
    try {
      expect(sidebarMode.value).toBe("rail");
      winW.value = 1400;
      expect(sidebarMode.value).toBe("full");
    } finally { hideSidebarOnCollapse.value = true; }
  });
  it("tucks the sidebar away in a focused mode and brings it back for the shell", () => {
    expect(sidebarMode.value).toBe("full");
    layoutMode.value = "browser";
    expect(sidebarMode.value).toBe("hidden");
    layoutMode.value = "shell";
    expect(sidebarMode.value).toBe("full");
  });
  it("opens the mode's app and saves the setting", async () => {
    const { api } = await import("../api/client");
    setLayoutMode("terminal");
    expect(layoutMode.value).toBe("terminal");
    expect(layout.value.items.some((i) => i.appId === "dev.mini.terminal")).toBe(true);
    expect(api.saveCoreSettings).toHaveBeenCalledWith({ "layout.mode": "terminal" });
  });
  it("says so when the mode's app is not installed", () => {
    expect(focusSurface("ide")).toBe(false);
    expect(focusSurface("shell")).toBe(false);
  });
});
