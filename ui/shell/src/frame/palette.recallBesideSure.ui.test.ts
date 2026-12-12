// @vitest-environment happy-dom
// "Things I had" with how sure, in the palette (Half-remembered, labs.recall): "the pdf definitely left of notes" says the
// side was sure; "the pdf definitely right of notes" finds nothing for sure, so one row names the clue to loosen and opens
// the sketch, seeded with the same levels, where only a press loosens it, with Put it back. Nothing opens on its own.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen, paletteSeed, toasts, winW } from "../state/store";
import type { ShellLayout } from "../state/layout";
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

describe("Things I had, how sure", () => {
  it("shows no loosen row with the lab off", async () => {
    await open("the pdf definitely right of notes");
    expect(option("for sure")).toBeUndefined();
  });

  it("says which clue was typed as sure on the row", async () => {
    labRecall.value = true;
    await open("the pdf definitely left of notes");
    const row = option("Open again: Reader, q3-report.pdf");
    expect(row?.textContent).toContain("Sure: left of Notes.");
    expect(row?.textContent).toContain("Maybe, fits: a PDF.");
  });

  it("names the sure clue that leaves nothing, and loosens it only on a press in the sketch, with Put it back", async () => {
    labRecall.value = true;
    const before = layout.value;
    await open("the pdf definitely right of notes");
    expect(option("Open again")).toBeUndefined();
    const row = option("Nothing fits “right of Notes” for sure");
    expect(row?.textContent).toContain("As a maybe, 1 thing comes back");
    await act(async () => { must(row, "loosen row").click(); });
    await flush();
    // The sketch opens with the side still sure: nothing is listed, and the one clue to loosen is offered.
    expect(root.textContent).toContain("Nothing fits what you are sure of.");
    expect(root.textContent).toContain("Nothing left. Loosen “Notes, on the left”?");
    // No result offers it (the kept file still shows as a chip to place, under "Or a kept thing").
    expect(root.querySelector(".rsk .rcl-list")?.textContent).not.toContain("q3-report.pdf");
    expect(layout.value).toBe(before);
    const loosen = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Make it a maybe");
    await act(async () => { must(loosen, "loosen button").click(); });
    await flush();
    expect(root.textContent).toContain("Made “Notes, on the left” a maybe.");
    expect(root.textContent).toContain("Reader, q3-report.pdf");
    expect(layout.value).toBe(before);
    const back = [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Put it back");
    await act(async () => { must(back, "put back").click(); });
    await flush();
    expect(root.textContent).toContain("Nothing fits what you are sure of.");
    expect(layout.value).toBe(before);
  });
});
