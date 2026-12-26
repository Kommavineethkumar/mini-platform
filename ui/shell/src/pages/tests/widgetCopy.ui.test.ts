// @vitest-environment happy-dom
// "Copy as text" in a widget's own menu, rendered: it copies what the card shows and says so; it is not there while the widget failed,
// has nothing to show, or shows less than all of itself.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "../../frame/AppFrame";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp, WidgetState } from "@mini/types";
import { api, bootstrap } from "../../api/client";
import { TopbarWidgets } from "../../frame/TopbarWidgets";
import { SidebarWidgets } from "../../frame/sidebar/Widgets";
import { presenting } from "../../state/audience";
import { apps, toasts } from "../../state/store";
import { sidebarWidgets, topbarWidgets, widgetStates } from "../../state/widgets";
import { instanceKey } from "../../state/widgetsModel";
import { must } from "../../testSupport";

const ID = "dev.test.board";
const widget = (id: string, title: string, privacy?: string) => ({ id, title, action: "board.read.v1", sizes: ["s", "m"], defaultSize: "m", placements: ["sidebar", "topbar"], ...(privacy ? { privacy } : {}) });
const BOARD = {
  id: ID, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "test", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id: ID, name: "Board", version: "1.0.0", entry: { worker: "w.js" }, views: [{ id: "main", title: "Board", slots: ["full-page"] }], capabilities: [],
    widgets: [widget("open", "My open tasks"), widget("codes", "Codes", "secret")],
    actions: ["board.read.v1"].map((id) => ({ id, title: id, sideEffect: "none", handler: "worker" })) },
} as unknown as InstalledApp;

beforeAll(async () => {
  (window as unknown as Record<string, unknown>).__MINI__ = Object.freeze({ token: "shell-token", hostUrl: "http://127.0.0.1:7410", desktop: false, platform: "linux" });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  await bootstrap();
});

const DATA = { kind: "list", value: 2, subtitle: "open", items: [{ title: "Pay rent", subtitle: "Due today" }, { title: "Call Priya" }], glance: { text: "2 open" } };
let root: HTMLDivElement;
let wrote: ReturnType<typeof vi.fn>;
let state: Partial<WidgetState>;
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [BOARD]; sidebarWidgets.value = []; topbarWidgets.value = []; widgetStates.value = {}; toasts.value = []; presenting.value = false;
  wrote = vi.fn(async () => undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: wrote } });
  state = { status: "ok", data: DATA as never };
  vi.spyOn(api, "widgetWatch").mockResolvedValue(undefined as never);
  vi.spyOn(api, "widgetRead").mockImplementation((async (app: string, w: string, input?: Record<string, unknown>) => ({
    key: instanceKey(app, w, input), appId: app, widget: w, updatedAt: Date.now(), refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true, ...state,
  } as WidgetState)) as never);
});
afterEach(() => { Reflect.deleteProperty(navigator, "clipboard"); act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); apps.value = []; sidebarWidgets.value = []; topbarWidgets.value = []; presenting.value = false; });

const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const show = async () => { await act(async () => { render(h("div", {}, h(SidebarWidgets, {}), h(TopbarWidgets, { visible: true })), root); }); await settle(); };
const click = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).click(); }); await settle(); };
const item = () => [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent?.trim() === "Copy as text");
const openMenu = async () => click(root.querySelector<HTMLElement>(".sw-more"));
const inSidebar = async (id = "open") => { sidebarWidgets.value = [{ id: "a", app: ID, widget: id }]; await show(); await openMenu(); };

describe("Copy as text", () => {
  it("copies what the widget shows from its menu in the sidebar, and says so", async () => {
    await inSidebar();
      await click(item());
    expect(wrote).toHaveBeenCalledWith("My open tasks\n2 open\n- Pay rent · Due today\n- Call Priya");
    expect(toasts.value.at(-1)?.text).toBe("Copied");
    expect(item()).toBeUndefined();
  });

  it("is in the menu of a chip in the top bar", async () => {
    topbarWidgets.value = [{ id: "t", app: ID, widget: "open" }];
    await show();
    await act(async () => { must(root.querySelector("[data-tbwg]")).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    await click(item());
    expect(wrote).toHaveBeenCalledWith(expect.stringContaining("- Pay rent · Due today"));
  });

  it("says when the clipboard refused", async () => {
    wrote.mockRejectedValue(new Error("no"));
    await inSidebar();
    await click(item());
    expect(toasts.value.at(-1)?.text).toBe("Mini could not copy that.");
  });

  it("is not there while Presenting, for a secret widget, a failed one, or one with nothing to show", async () => {
    await inSidebar();
    expect(item()).toBeDefined();
    await act(async () => { presenting.value = true; });
    expect(item()).toBeUndefined();
    presenting.value = false;
    for (const [id, st] of [["codes", state], ["open", { status: "error", error: "x", data: DATA }], ["open", { status: "ok", data: { kind: "empty", empty: { text: "Nothing due." } } }]] as [string, Partial<WidgetState>][]) {
      act(() => { render(null, root); }); widgetStates.value = {}; state = st;
      await inSidebar(id);
      expect(document.querySelector('[role^="menuitem"]')).not.toBeNull();
      expect(item()).toBeUndefined();
    }
  });
});
