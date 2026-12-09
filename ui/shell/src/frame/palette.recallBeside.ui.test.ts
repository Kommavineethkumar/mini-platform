// @vitest-environment happy-dom
// "Things I had" in the palette (Half-remembered, labs.recall): "the pdf left of notes" finds the one view that stood
// there, and picking "Open again" opens it beside the pane you are in, with its kept file, and Undo puts things back.
// With the lab off there is no such row.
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
import { runCommand } from "./commands";
import { Palette } from "./Palette";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), invoke: async () => ({ status: "ok", invocation: "i", output: {} }), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const NAMES: Record<string, string> = { "dev.mini.reader": "Reader", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal" };
const PDF = "/Users/me/Downloads/q3-report.pdf";
const must = <T>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
const seed = () => {
  const at = Date.now() - 2 * 3_600_000;
  const l: ShellLayout = { mode: 2, items: [{ id: "p", appId: "dev.mini.reader", viewId: "main", slot: "pane", params: { path: PDF } }, { id: "n", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] };
  const e = captureRecall(l, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: "rc1" });
  if (!e) throw new Error("no recall entry");
  localStorage.setItem(RECALL_KEY, JSON.stringify(noteRecall(emptyRecall, e, at)));
};

let root: HTMLElement;
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "palette field");
const option = (text: string) => [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes(text));
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function open(query: string) {
  act(() => render(h(Palette, {}), root));
  await flush();
  const el = field(); el.value = query;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  __resetRecallForTests();
  seed();
  winW.value = 1400;
  apps.value = [app("dev.mini.reader", "Reader"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal")];
  layout.value = { mode: 1, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }] };
  layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  paletteOpen.value = false; paletteSeed.value = ""; labRecall.value = false; apps.value = []; layout.value = { mode: 1, items: [] };
  __resetRecallForTests(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("Things I had", () => {
  it("shows nothing with the lab off", async () => {
    await open("the pdf left of notes");
    expect(option("Open again")).toBeUndefined();
    expect(runCommand("recallThing:rc1/0")).toBe(false);
  });

  it("finds the thing by what stood beside it and opens it beside the pane you are in, with Undo", async () => {
    labRecall.value = true;
    await open("the pdf left of notes");
    const row = option("Open again: Reader, q3-report.pdf");
    expect(row?.textContent).toContain("Things I had");
    expect(row?.textContent).toContain("Left of Notes");
    await act(async () => { must(row, "row").click(); });
    await flush();
    const cols = columns(layout.value);
    expect(cols.map((c) => c.appId)).toEqual(["dev.mini.term", "dev.mini.reader"]);
    expect(cols[1]?.params).toEqual({ path: PDF });
    const t = toasts.value.find((x) => x.text.startsWith("Opened Reader, q3-report.pdf"));
    expect(t?.action).toBe("Undo");
    act(() => { must(must(t, "toast").onAction, "toast action")(); });
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
  });

  it("only focuses the thing when it is already open", async () => {
    labRecall.value = true;
    layout.value = { mode: 2, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }, { id: "r", appId: "dev.mini.reader", viewId: "main", slot: "pane", params: { path: PDF } }] };
    const before = layout.value;
    await act(async () => { expect(runCommand("recallThing:rc1/0")).toBe(true); });
    await flush();
    expect(columns(layout.value).map((c) => c.id)).toEqual(columns(before).map((c) => c.id));
    expect(toasts.value.some((x) => x.text === "Reader, q3-report.pdf is already open.")).toBe(true);
  });

  it("says so when the app is gone", async () => {
    labRecall.value = true;
    apps.value = [app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal")];
    await act(async () => { runCommand("recallThing:rc1/0"); });
    await flush();
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    expect(toasts.value.some((x) => /not installed/.test(x.text))).toBe(true);
  });
});
