// @vitest-environment happy-dom
// Materials, not themes in a runtime window (lab `labs.materials`): the window follows that one lab from the host's settings (not
// every lab), wears the material chosen on this device on its root, so its bar, gutter and pane heads match the main window in
// light and dark, and carries none with the lab off. Liquid Glass still wins where it draws the window (frame/materials.css).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import type { ViewItem } from "../state/layout";

vi.mock("../state/events", async (original) => ({
  ...await original<typeof import("../state/events")>(),
  createEventClient: vi.fn(),
}));

const HOST = "http://127.0.0.1:7410";
const mk = (id: string, name: string): InstalledApp => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name, version: "1.0.0", entry: { ui: "ui/index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock", "window"], default: "pane" }], capabilities: [] },
}) as unknown as InstalledApp;

type Mods = {
  store: typeof import("../state/store");
  RuntimeWindow: typeof import("./PopWindow")["RuntimeWindow"];
  signals: typeof import("../state/labSignals");
  materials: typeof import("../state/materialsStore");
  coreSettings: ReturnType<typeof vi.fn>;
};
let m: Mods;
let server: Record<string, unknown> = {};

beforeAll(async () => {
  (window as unknown as { happyDOM: { setURL(u: string): void } }).happyDOM.setURL(`${HOST}/?pop=dev.test.app/main`);
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: HOST, desktop: true, platform: "macos", windowId: "win_3", windows: true, runtimeId: "rt_materials01" });
  (window as unknown as Record<string, unknown>).ipc = { postMessage: () => {} };
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  // Chosen earlier in the main window, kept on this device.
  localStorage.setItem("mini.material.v1", JSON.stringify({ v: 1, choice: "slate", photo: null }));
  const client = await import("../api/client");
  await client.bootstrap();
  vi.spyOn(client.api, "appToken").mockResolvedValue({ token: "app-token", expiresAt: Date.now() + 86_400_000 } as never);
  vi.spyOn(client.api, "settings").mockResolvedValue({} as never);
  const coreSettings = vi.spyOn(client.api, "coreSettings").mockImplementation(async () => ({ ...server }) as never) as unknown as ReturnType<typeof vi.fn>;
  const store = await import("../state/store");
  store.apps.value = [mk("dev.test.app", "Test app")];
  m = { store, RuntimeWindow: (await import("./PopWindow")).RuntimeWindow, signals: await import("../state/labSignals"), materials: await import("../state/materialsStore"), coreSettings };
}, 60_000); // the first import of the whole frame layer is slow on a busy machine

let root: HTMLElement | null = null;
afterEach(() => { const r = root; if (r) { act(() => render(null, r)); r.remove(); root = null; } });

const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const attr = () => document.documentElement.getAttribute("data-chrome-material");
async function show() {
  m.store.layout.value = { mode: 1, items: [{ id: "v_a1", appId: "dev.test.app", viewId: "main", slot: "pane" } as ViewItem] };
  m.store.focusedId.value = "v_a1";
  const r = document.createElement("div");
  root = r;
  document.body.appendChild(r);
  await act(async () => { render(h(m.RuntimeWindow, {}), r); });
  await settle();
  const el = r.querySelector<HTMLElement>(".pop.shell.rt");
  if (!el) throw new Error("no runtime window");
  return el;
}
const settingsChanged = async () => { for (const tap of m.store.eventTaps) tap({ type: "settings.changed", keys: ["labs.materials"] } as never); await settle(); };

describe("a runtime window and the Materials lab", () => {
  it("with the lab off it carries no material, whatever was chosen, and its other labs stay as they were", async () => {
    server = { labs: { materials: false, receipt: true } };
    const el = await show();
    expect(el.querySelector(".pop-bar")).not.toBeNull();
    expect(m.coreSettings).toHaveBeenCalled();
    expect(m.signals.labMaterials.value).toBe(false);
    expect(attr()).toBeNull();
    // It follows only this lab: the Data receipt switch (on at the host) is not read into this window.
    expect(m.signals.labReceipt.value).toBe(false);
  });

  it("wears the chosen material once the lab is turned on, and takes it off again when the lab goes off", async () => {
    await show();
    server = { labs: { materials: true } };
    await settingsChanged();
    expect(m.signals.labMaterials.value).toBe(true);
    expect(attr()).toBe("slate");
    server = { labs: { materials: false } };
    await settingsChanged();
    expect(attr()).toBeNull();
  });

  it("follows a choice made in the main window (this device's storage)", async () => {
    server = { labs: { materials: true } };
    await show();
    await settingsChanged();
    localStorage.setItem("mini.material.v1", JSON.stringify({ v: 1, choice: "linen", photo: null }));
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: "mini.material.v1" })); });
    expect(m.materials.materialState.value.choice).toBe("linen");
    expect(attr()).toBe("linen");
    server = { labs: { materials: false } };
    await settingsChanged();
  });
});

describe("the bar's material rules (frame/materials.css)", () => {
  const css = readFileSync(join(import.meta.dirname, "materials.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = (needle: string) => css.split("}").find((block) => block.includes(needle) && block.includes("{")) ?? "";

  it("the bar speaks in the material's inks, like the sidebar, the top band and the pane heads", () => {
    const inks = rule("--ink: var(--chrome-ink)");
    const selectors = inks.slice(0, inks.indexOf("{")).split(",").map((s) => s.trim());
    expect(selectors).toContain(':root[data-chrome-material]:not([data-material="liquid"]) .shell .pop-bar');
    expect(selectors).toContain(':root[data-chrome-material]:not([data-material="liquid"]) .shell .topband');
    // Glass still wins: every selector steps aside under Liquid Glass.
    expect(selectors.every((s) => s.includes(':not([data-material="liquid"])'))).toBe(true);
    // Only tokens: every value is a --chrome-* custom property.
    const values = inks.slice(inks.indexOf("{") + 1);
    expect(values.match(/#[0-9a-f]{3,8}\b|rgba?\(/i)).toBeNull();
  });

  it("Increase contrast lifts the bar's quiet inks too, Mini's switch and the system's", () => {
    const blocks = css.split("}").filter((b) => b.includes("--muted: var(--chrome-ink2)"));
    expect(blocks.length).toBe(2);
    for (const b of blocks) expect(b).toContain(".shell .pop-bar");
  });
});
