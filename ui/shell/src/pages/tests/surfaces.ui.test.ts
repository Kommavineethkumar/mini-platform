// @vitest-environment happy-dom
// Surfaces in the shell, rendered (AK7): the person's picker for one app, the Settings navigation with an app's settings page
// and that page drawn in the Settings layout with a token claimed for its surface, and the Diagnostics section taking the page
// of an app in place of the doorway while the logs stay reachable.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../../frame/AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { AppSurfaces, InstalledApp, SurfaceInfo } from "@mini/types";
import { api, bootstrap } from "../../api/client";
import { apps, appById } from "../../state/store";
import { surfaces } from "../../state/surfaces";
import { SurfacePicker } from "../common/SurfacePicker";
import { SettingsPage } from "../settings";
import { Diagnostics } from "../settings/Diagnostics";

const info = (o: Partial<SurfaceInfo> & { id: string; type: SurfaceInfo["type"] }): SurfaceInfo => ({ title: o.id, privacy: "public", refreshSec: 5, placements: [], placement: null, on: true, defaultOn: true, placed: true, needs: [], ...o });
const APP = "dev.test.notes";
const list = (): AppSurfaces[] => [{ appId: APP, name: "Notes", surfaces: [
  info({ id: "line", title: "Status line", type: "status", placements: ["sidebar-footer", "topbar"], placement: "sidebar-footer", description: "A short line." }),
  info({ id: "pg", title: "Notes settings", type: "settings-page", view: "settings", on: true }),
  info({ id: "diag", title: "Diagnostics", type: "settings-page", view: "settings", section: "diagnostics", on: true }),
] }];
const installed = { id: APP, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id: APP, name: "Notes", version: "1.0.0", entry: { ui: "ui/index.html" }, views: [{ id: "settings", title: "Settings", slots: ["full-page", "settings-page"] }], capabilities: [] } } as unknown as InstalledApp;

// The desktop's injected globals exist before the shell's modules load (as in frame/handshake.ui.test.ts).
// Iframe pages are not loaded in this environment; say so quietly.
beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  (window as unknown as { happyDOM: { settings: Record<string, unknown> } }).happyDOM.settings.handleDisabledFileLoadingAsSuccess = true;
  await bootstrap();
});

// happy-dom gives an iframe no window until its page has loaded; a browser gives it one at once.
const posted = new WeakMap<object, unknown[]>();
Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
  configurable: true,
  get() { let l = posted.get(this); if (!l) posted.set(this, (l = [])); return { postMessage: (d: unknown) => { l.push(d); } }; },
});

let root: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  root = document.createElement("div"); document.body.appendChild(root);
  surfaces.value = list();
  apps.value = [installed];
  vi.spyOn(api, "policy").mockResolvedValue({ warnings: [] } as never);
  vi.spyOn(api, "appToken").mockResolvedValue({ token: "t", expiresAt: Date.now() + 1e8 } as never);
  vi.spyOn(api, "settings").mockResolvedValue({} as never);
  vi.spyOn(api, "surfaces").mockResolvedValue(list());
  vi.spyOn(api, "catalog").mockResolvedValue([] as never);
});
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); apps.value = []; surfaces.value = []; });
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const text = () => root.textContent ?? "";
const props = (params: Record<string, unknown> = {}) => ({ params, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }) as never;

describe("the surface picker", () => {
  it("lists the surfaces the shell draws, switches one off through the host and shows the host's answer", async () => {
    const put = vi.spyOn(api, "setSurface").mockImplementation(async (_id, sid, body) => ({ ...list()[0].surfaces.find((s) => s.id === sid)!, ...body } as SurfaceInfo));
    const toast = vi.fn();
    await act(() => { render(h(SurfacePicker, { appId: APP, toast }), root); });
    expect(text()).toContain("Where it appears");
    for (const t of ["Status line", "Notes settings", "Sidebar footer"]) expect(text(), t).toContain(t);
    expect(root.querySelector("select")?.getAttribute("aria-label")).toBe("Where Status line shows");
    const sw = root.querySelector('button[role="switch"][aria-label="Show Status line"]') as HTMLButtonElement;
    expect(sw.getAttribute("aria-checked")).toBe("true");
    await act(async () => { sw.click(); });
    await settle();
    expect(put).toHaveBeenCalledWith(APP, "line", { on: false });
    expect(root.querySelector('button[role="switch"][aria-label="Show Status line"]')?.getAttribute("aria-checked")).toBe("false");
    expect(toast).toHaveBeenCalledWith("Status line is off");
    expect(surfaces.value[0].surfaces[0].on).toBe(false);
  });

  it("shows nothing for an app with no surfaces", async () => {
    await act(() => { render(h(SurfacePicker, { appId: "dev.other" }), root); });
    expect(root.innerHTML).toBe("");
  });

  it("shows the host's refusal and keeps the old state", async () => {
    vi.spyOn(api, "setSurface").mockRejectedValue(new Error("That surface is not available."));
    await act(() => { render(h(SurfacePicker, { appId: APP }), root); });
    await act(async () => { (root.querySelector('button[role="switch"]') as HTMLButtonElement).click(); });
    await settle();
    expect(text()).toContain("not available");
    expect(surfaces.value[0].surfaces[0].on).toBe(true);
  });
});

describe("the settings-page slot", () => {
  it("adds the app's page to the Settings navigation under Apps, and not the one that replaces a section", async () => {
    await act(() => { render(h(SettingsPage, props()), root); });
    await settle();
    const nav = root.querySelector("nav")!;
    expect(nav.textContent).toContain("Apps");
    expect(nav.textContent).toContain("Notes settings");
    expect(nav.textContent).not.toContain("Notes settings Diagnostics");
    // Diagnostics is a tab under Advanced now: the page that replaces it adds no entry of its own to the side list.
    expect([...nav.querySelectorAll("button")].filter((b) => b.textContent === "Diagnostics")).toHaveLength(0);
    expect([...nav.querySelectorAll("button")].filter((b) => b.textContent === "Advanced")).toHaveLength(1);
  });

  it("draws the page in the Settings layout with a token claimed for its surface", async () => {
    await act(() => { render(h(SettingsPage, props({ section: "page:dev.test.notes/pg" })), root); });
    await settle();
    const host = root.querySelector('[data-testid="surface-page"]') as HTMLElement;
    expect(host.dataset.surface).toBe(`${APP}/pg`);
    expect(host.querySelector("iframe")?.getAttribute("src")).toContain("view=settings");
    expect(api.appToken).toHaveBeenCalledWith(APP, expect.objectContaining({ id: "settings", surface: "pg" }));
  });

  it("says so when the page is gone (the surface is off)", async () => {
    surfaces.value = [{ ...list()[0], surfaces: list()[0].surfaces.map((s) => (s.id === "pg" ? { ...s, on: false } : s)) }];
    vi.spyOn(api, "surfaces").mockResolvedValue(surfaces.value);
    await act(() => { render(h(SettingsPage, props({ section: "page:dev.test.notes/pg" })), root); });
    await settle();
    expect(root.querySelector('[data-testid="surface-page"]')).toBeNull();
    expect(text()).toContain("That page is not available");
  });
});

describe("Settings › Advanced › Diagnostics with an app's page", () => {
  it("draws the page of the app that replaces the section, with the logs below", async () => {
    await act(() => { render(h(Diagnostics, props()), root); });
    await settle();
    expect((root.querySelector('[data-testid="surface-page"]') as HTMLElement).dataset.surface).toBe(`${APP}/diag`);
    expect(text()).not.toContain("Open Diagnostics");
    expect(text()).toContain("Logs");
    expect(appById.value.get(APP)).toBeDefined();
  });

  it("keeps the doorway when no page is on", async () => {
    surfaces.value = [];
    await act(() => { render(h(Diagnostics, props()), root); });
    await settle();
    expect(root.querySelector('[data-testid="surface-page"]')).toBeNull();
    expect(text()).toContain("System Monitor");
    expect(text()).toContain("Logs");
  });
});
