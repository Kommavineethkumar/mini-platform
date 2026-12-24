// @vitest-environment happy-dom
// A Mini deep link in the palette (state/openLink.ts, palette/linkRow.ts): the link a teammate copied from Canvas,
// pasted into the bar, ends with Canvas holding the link's view params: as the new view's params when Canvas was
// closed, as a `view.params` command when it was already open. A link Mini cannot use opens nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, paletteOpen, toasts, winH, winW } from "../state/store";
import { emptyLayout, type ViewItem } from "../state/layout";
import { viewParamsCommand } from "../state/viewParams";
import { openUrl } from "../state/openUrl";
import { registerFrame } from "./bridge";
import { Palette } from "./Palette";

const CANVAS = "dev.mini.canvas", NOTES = "dev.mini.notes";
const LINK = "mini://open?app=dev.mini.canvas&view=main&go=s1:2";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

let root: HTMLElement;
let unregister: (() => void) | null = null;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const input = () => must(root.querySelector<HTMLInputElement>(".pal-head input"), "palette input");
const type = async (text: string) => {
  act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
};
const press = async (key: string) => {
  act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
  await flush();
};
const sections = () => [...root.querySelectorAll(".pal-sec")].map((s) => s.textContent);
const selected = () => root.querySelector<HTMLElement>('.pal-item[aria-selected="true"]');
const canvasItems = () => layout.value.items.filter((i) => i.appId === CANVAS);
const show = async () => { act(() => render(h(Palette, {}), root)); await flush(); };

function install(canvasOn = true) {
  const one = (id: string, name: string, enabled: boolean) => ({
    id, enabled, version: "1", scope: { kind: "personal" },
    manifest: { name, entry: { ui: "ui/index.html" }, views: [{ id: "main", title: name, slots: ["full-page", "pane"], default: "pane" }], actions: [] },
  });
  apps.value = [one(CANVAS, "Canvas", canvasOn), one(NOTES, "Notes", true)] as never;
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  install();
  layout.value = emptyLayout();
  focusedId.value = null;
  toasts.value = [];
  winW.value = 1400; winH.value = 900;
  paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  unregister?.(); unregister = null;
  paletteOpen.value = false;
  apps.value = [];
  layout.value = emptyLayout();
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("a Canvas link pasted into the palette", () => {
  it("leads with one row that names the app, and opens nothing until it is pressed", async () => {
    await show();
    await type(LINK);
    expect(sections()[0]).toBe("From a link");
    expect(selected()?.textContent).toContain("Open Canvas at the linked place");
    expect(canvasItems()).toEqual([]);
    expect(paletteOpen.value).toBe(true);
  });

  it("opens Canvas with the link's params when Canvas was closed", async () => {
    await show();
    await type(LINK);
    await press("Enter");
    expect(canvasItems()).toHaveLength(1);
    expect(canvasItems()[0]).toMatchObject({ appId: CANVAS, viewId: "main", params: { go: "s1:2" } });
    expect(paletteOpen.value).toBe(false);
    expect(toasts.value).toEqual([]);
  });

  it("carries a copy board and several shapes through unchanged", async () => {
    await show();
    await type("  mini://open?app=dev.mini.canvas&view=main&go=s1:2,s1:7&board=copy-1  ");
    await press("Enter");
    expect(canvasItems()[0]?.params).toEqual({ go: "s1:2,s1:7", board: "copy-1" });
  });

  it("hands a running Canvas the params as a view.params command, without opening a second one", async () => {
    const open: ViewItem = { id: "c1", appId: CANVAS, viewId: "main", slot: "pane" };
    layout.value = { ...emptyLayout(), items: [open] };
    const win = { postMessage: vi.fn() };
    const reg = registerFrame({ itemId: "c1", appId: CANVAS, win: win as unknown as Window, hostOrigin: "http://localhost", handler: () => {} });
    reg.ctx.ready = true;
    unregister = reg.unregister;
    await show();
    await type(LINK);
    await press("Enter");
    expect(canvasItems()).toHaveLength(1);
    expect(focusedId.value).toBe("c1");
    const sent = win.postMessage.mock.calls.map((c) => c[0]).filter((m) => m?.type === "command");
    expect(sent).toEqual([{ mini: 1, ...viewParamsCommand({ go: "s1:2" }) }]);
  });
});

describe("a link Mini cannot use", () => {
  it.each([
    ["an app that is not installed", "mini://open?app=dev.mini.nothere&view=main", "No app here is called dev.mini.nothere"],
    ["a view the app does not declare", "mini://open?app=dev.mini.canvas&view=admin", "Canvas has no view called admin"],
    ["a param Canvas does not take from a link", "mini://open?app=dev.mini.canvas&go=s1:2&surfaceShape=s1:2", "Canvas does not take"],
    ["a param said twice", "mini://open?app=dev.mini.canvas&go=s1:2&go=s1:3", 'says "go" twice'],
    ["another mini:// address", "mini://elsewhere", "Mini links start with mini://open"],
  ])("says why and opens nothing: %s", async (_what, text, why) => {
    await show();
    await type(text);
    expect(sections()[0]).toBe("From a link");
    expect(selected()?.textContent).toContain(why);
    expect(selected()?.textContent).toContain("Nothing opens.");
    const before = layout.value;
    await press("Enter");
    expect(layout.value).toBe(before);
    expect(paletteOpen.value).toBe(true);
    expect(window.open).not.toHaveBeenCalled();
  });

  it("does not open an app that is switched off", async () => {
    install(false);
    await show();
    await type(LINK);
    expect(selected()?.textContent).toContain("Canvas is switched off here.");
    await press("Enter");
    expect(canvasItems()).toEqual([]);
  });

  beforeEach(() => { vi.stubGlobal("open", vi.fn()); });
});

describe("a Mini link followed from elsewhere in the shell (a quicklink, a bookmark, the Journal)", () => {
  beforeEach(() => { vi.stubGlobal("open", vi.fn()); });

  it("opens the view the link names rather than handing it to the system", () => {
    expect(openUrl(LINK)).toBe(true);
    expect(canvasItems()[0]).toMatchObject({ viewId: "main", params: { go: "s1:2" } });
    expect(window.open).not.toHaveBeenCalled();
  });

  it("refuses a bad one with a notice, and never passes it to the Browser or the system", () => {
    expect(openUrl("mini://open?app=dev.mini.canvas&view=main&go=s1:2&url=https://example.com", NOTES)).toBe(false);
    expect(layout.value.items).toEqual([]);
    expect(toasts.value).toHaveLength(1);
    expect(window.open).not.toHaveBeenCalled();
  });
});
