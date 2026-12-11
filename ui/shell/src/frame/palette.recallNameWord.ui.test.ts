// @vitest-environment happy-dom
// Half-remembered, loosening a name one word at a time (labs.recall; command.html#recall): when a sure name of several
// words leaves nothing, the sketch offers to take out the one word that brings the most back. The words left stay sure,
// the field follows, Put it back restores the word, and nothing opens until the person presses a result.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen, paletteSeed, toasts, winW } from "../state/store";
import { columns, type ShellLayout, type ViewItem } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { usageInfo } from "../state/usage";
import { labRecall } from "../state/labs";
import { RECALL_KEY, RECALL_TITLES_KEY, captureRecall, emptyRecall, noteRecall, type RecallRecord } from "../state/layoutRecall";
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
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
const chips = (group: string) => [...root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)];
const chip = (group: string, text: string) => must(chips(group).find((b) => b.textContent?.startsWith(text)), `chip ${text}`);
const cell = (n: number) => must(root.querySelector<HTMLButtonElement>(`.rsk-cell[data-cell="${n}"]`), `cell ${n}`);
const results = () => [...root.querySelectorAll<HTMLElement>(".rsk .rcl-opt")].map((o) => o.querySelector(".a")?.textContent ?? "");
async function open(query: string) {
  act(() => render(h(Palette, {}), root));
  await flush();
  const el = field(); el.value = query;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
}
async function sketchByHand() {
  await open("layouts i had");
  await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
  const btn = must([...root.querySelectorAll<HTMLButtonElement>(".rcl-modes button")].find((b) => b.textContent === "Sketch where it was"), "mode");
  await act(async () => { btn.click(); });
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
async function typeName(text: string) {
  const el = nameField(); el.value = text;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
}

describe("Half-remembered: loosening a name one word at a time", () => {
  it("takes out only the word that brings things back, keeps the rest sure, and Put it back restores it", async () => {
    seed();
    labRecall.value = true;
    await sketchByHand();
    await act(async () => { chip("rsk-brush", "Notes").click(); });
    await act(async () => { cell(1).click(); });
    await typeName("budget q4");
    await act(async () => { chip("rsk-sure", "“budget q4” in its name").click(); });
    expect(results()).toEqual([]);
    const loosen = must(root.querySelector(".rsk .rcl-loosen"), "loosen line");
    expect(loosen.textContent).toContain("Nothing left with every word. Take “q4” out of the name?");
    const btn = must(loosen.querySelector("button"), "loosen");
    expect(btn.textContent).toBe("Take that word out");
    // Nothing changed before the press.
    expect(nameField().value).toBe("budget q4");
    await act(async () => { btn.click(); });
    expect(results().sort()).toEqual(["Open again: Files, budget-q2.csv", "Open again: Files, budget-q3.csv"]);
    expect(nameField().value).toBe("budget");
    expect(chip("rsk-sure", "“budget” in its name").getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector(".rsk .rcl-count")?.textContent).toContain("Took “q4” out of the name. “budget” stays sure.");
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    const back = must(root.querySelector<HTMLButtonElement>(".rsk .rcl-loosened button"), "put back");
    expect(back.getAttribute("aria-label")).toBe("Put “q4” back");
    await act(async () => { back.click(); });
    expect(results()).toEqual([]);
    expect(nameField().value).toBe("budget q4");
    expect(root.querySelector(".rsk .rcl-count")?.textContent).toContain("Put “q4” back.");
  });

  it("a name of one word that fits nothing is still made a maybe", async () => {
    seed();
    labRecall.value = true;
    await sketchByHand();
    await act(async () => { chip("rsk-brush", "Notes").click(); });
    await act(async () => { cell(1).click(); });
    await typeName("invoice");
    await act(async () => { chip("rsk-sure", "“invoice” in its name").click(); });
    const loosen = must(root.querySelector(".rsk .rcl-loosen"), "loosen line");
    expect(loosen.textContent).toContain("Loosen “invoice” in its name?");
    expect(loosen.querySelector("button")?.textContent).toBe("Make it a maybe");
  });
});
