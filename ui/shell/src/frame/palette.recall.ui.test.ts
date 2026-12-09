// @vitest-environment happy-dom
// "Layouts I had" in the palette (Half-remembered, labs.recall): with the lab on, a recorded layout is found by an app name
// or a time word and picking "Bring back this layout" puts it on screen; with the lab off the palette shows no such row.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen, paletteSeed, toasts, winW } from "../state/store";
import { columns, type ShellLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { usageInfo } from "../state/usage";
import { labRecall } from "../state/labs";
import { RECALL_KEY, captureRecall, emptyRecall, noteRecall } from "../state/layoutRecall";
import { __resetRecallForTests } from "../state/layoutRecallStore";
import { Palette } from "./Palette";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), invoke: async () => ({ status: "ok", invocation: "i", output: {} }), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const yesterday = (() => { const d = new Date(); d.setDate(d.getDate() - 1); d.setHours(10, 0, 0, 0); return d.getTime(); })();
const SPLIT: ShellLayout = { mode: 2, items: [{ id: "a", appId: "dev.mini.browser", viewId: "main", slot: "pane" }, { id: "b", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] };
const seed = () => {
  const e = captureRecall(SPLIT, { maxCols: 3, now: yesterday, where: { workspace: "" }, name: (i) => (i.appId === "dev.mini.browser" ? "Browser" : "Notes"), id: "rc1" })!;
  localStorage.setItem(RECALL_KEY, JSON.stringify(noteRecall(emptyRecall, e, yesterday)));
};

let root: HTMLElement;
const field = () => root.querySelector<HTMLInputElement>('[role="combobox"]')!;
const options = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')];
const option = (text: string) => options().find((o) => o.textContent?.includes(text));
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function type(text: string) { const el = field(); el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function open(query: string) { act(() => render(h(Palette, {}), root)); await flush(); await type(query); await flush(); }

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  __resetRecallForTests();
  seed();
  winW.value = 1400;
  apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal")];
  layout.value = { mode: 1, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }] };
  layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  paletteOpen.value = false; paletteSeed.value = ""; labRecall.value = false; apps.value = []; layout.value = { mode: 1, items: [] };
  __resetRecallForTests(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("Layouts I had", () => {
  it("shows nothing with the lab off", async () => {
    await open("browser yesterday");
    expect(option("Bring back this layout")).toBeUndefined();
  });

  it("finds a layout by app and time word and brings it back", async () => {
    labRecall.value = true;
    await open("browser yesterday");
    const row = option("Bring back this layout: Browser, Notes");
    expect(row?.textContent).toContain("Layouts I had");
    expect(row?.textContent).toContain("Yesterday");
    await act(async () => { row!.click(); });
    await flush();
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.browser", "dev.mini.notes"]);
  });
});
