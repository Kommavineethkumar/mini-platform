// @vitest-environment happy-dom
// Half-remembered, the palette's loosen row naming the word (labs.recall; command.html#recall): a typed search whose sure
// name of several words leaves nothing ("definitely the budget pricing table left of notes") gets one row that names the
// word the sketch will offer to take out, and the count it brings back. The row only opens the sketch; the word comes out
// on the person's press there, the rest of the name stays sure, Put it back restores it, and nothing opens on its own.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen, paletteSeed, toasts, winW } from "../state/store";
import { columns, type ShellLayout, type ViewItem } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { usageInfo } from "../state/usage";
import { labRecall } from "../state/labs";
import { RECALL_KEY, captureRecall, emptyRecall, noteRecall, type RecallRecord } from "../state/layoutRecall";
import { __resetRecallForTests } from "../state/layoutRecallStore";
import { Palette } from "./Palette";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), invoke: async () => ({ status: "ok", invocation: "i", output: {} }), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const NAMES: Record<string, string> = { "dev.mini.files": "Files", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal" };
const must = <T>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
// Three tables, each left of a note: budget-q3.csv, budget-q2.csv and pricing-q3.csv.
const seed = () => {
  let r: RecallRecord = emptyRecall;
  const ls: { l: ShellLayout; at: number; id: string }[] = [
    { l: { mode: 2, items: [pane("a", "dev.mini.files", { path: "/Users/me/budget-q3.csv" }), pane("m", "dev.mini.notes", { noteId: "n1" })] }, at: Date.now() - 5 * 3_600_000, id: "rc1" },
    { l: { mode: 2, items: [pane("b", "dev.mini.files", { path: "/Users/me/budget-q2.csv" }), pane("n", "dev.mini.notes", { noteId: "n2" })] }, at: Date.now() - 4 * 3_600_000, id: "rc2" },
    { l: { mode: 2, items: [pane("c", "dev.mini.files", { path: "/Users/me/pricing-q3.csv" }), pane("o", "dev.mini.notes", { noteId: "n3" })] }, at: Date.now() - 3 * 3_600_000, id: "rc3" },
  ];
  for (const x of ls) {
    const e = must(captureRecall(x.l, { maxCols: 3, now: x.at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: x.id }), "entry");
    r = noteRecall(r, e, x.at);
  }
  localStorage.setItem(RECALL_KEY, JSON.stringify(r));
};

let root: HTMLElement;
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "palette field");
const option = (text: string) => [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes(text));
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const chips = (group: string) => [...root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)];
const chip = (group: string, text: string) => must(chips(group).find((b) => b.textContent?.startsWith(text)), `chip ${text}`);
const results = () => [...root.querySelectorAll<HTMLElement>(".rsk .rcl-opt")].map((o) => o.querySelector(".a")?.textContent ?? "");
async function open(query: string) {
  act(() => render(h(Palette, {}), root));
  await flush();
  const el = field(); el.value = query;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 9, 12, 0));
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  __resetRecallForTests();
  winW.value = 1400;
  apps.value = [app("dev.mini.files", "Files"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal")];
  layout.value = { mode: 1, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }] };
  layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  paletteOpen.value = false; paletteSeed.value = ""; labRecall.value = false; apps.value = []; layout.value = { mode: 1, items: [] };
  localStorage.clear(); __resetRecallForTests(); vi.unstubAllGlobals(); vi.clearAllMocks(); vi.useRealTimers();
});

const nameField = () => must(root.querySelector<HTMLInputElement>("#rsk-name"), "name field");
const Q = "definitely the budget pricing table left of notes";

describe("Half-remembered: the palette's loosen row names the word", () => {
  it("shows no row with the lab off", async () => {
    seed();
    await open(Q);
    expect(option("every word")).toBeUndefined();
  });

  it("names the word the sketch will take out, and takes it out only on a press there, with Put it back", async () => {
    seed();
    labRecall.value = true;
    const before = layout.value;
    await open(Q);
    expect(option("Open again")).toBeUndefined();
    const row = must(option("Nothing has every word of “budget pricing” in its name"), "loosen row");
    expect(row.textContent).toContain("Without “pricing”, 2 things come back. Open the sketch to take that word out");
    await act(async () => { row.click(); });
    await flush();
    // The sketch opens on the same words, still sure, offering the same word; nothing is taken out yet.
    expect(nameField().value).toBe("budget pricing");
    expect(chip("rsk-sure", "“budget pricing” in its name").getAttribute("aria-pressed")).toBe("true");
    expect(results()).toEqual([]);
    const loosen = must(root.querySelector(".rsk .rcl-loosen"), "loosen line");
    expect(loosen.textContent).toContain("Take “pricing” out of the name?");
    expect(layout.value).toBe(before);
    await act(async () => { must(loosen.querySelector("button"), "loosen").click(); });
    expect(results().sort()).toEqual(["Open again: Files, budget-q2.csv", "Open again: Files, budget-q3.csv"]);
    expect(nameField().value).toBe("budget");
    expect(chip("rsk-sure", "“budget” in its name").getAttribute("aria-pressed")).toBe("true");
    expect(layout.value).toBe(before);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    const back = must(root.querySelector<HTMLButtonElement>(".rsk .rcl-loosened button"), "put back");
    await act(async () => { back.click(); });
    expect(results()).toEqual([]);
    expect(nameField().value).toBe("budget pricing");
  });

  it("keeps the earlier row when the name was a maybe", async () => {
    seed();
    labRecall.value = true;
    await open("the budget pricing table definitely right of notes");
    expect(option("every word")).toBeUndefined();
  });
});
