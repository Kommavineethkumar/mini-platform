// @vitest-environment happy-dom
// Half-remembered, a kept thing in the sketch (labs.recall; command.html#recall "the table, Tuesday, next to the Atlas
// notes"): "Or a kept thing" places one kept title, file or site beside the question mark, not only its app; typed words
// that name a kept title seed it. Titles show only with "Keep titles too" on. Nothing opens until the person's press.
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
// Three hours ago: budget.csv left of the Groceries note. Two hours ago: q3-pricing.csv left of the Atlas launch notes.
const seed = (keepTitles: boolean) => {
  let r: RecallRecord = emptyRecall;
  const ls: { l: ShellLayout; at: number; id: string; titles: Record<string, string> }[] = [
    { l: { mode: 2, items: [pane("u", "dev.mini.files", { path: "/Users/me/budget.csv" }), pane("m", "dev.mini.notes", { noteId: "n2" })] }, at: Date.now() - 3 * 3_600_000, id: "rc1", titles: { m: "Groceries" } },
    { l: { mode: 2, items: [pane("t", "dev.mini.files", { path: "/Users/me/q3-pricing.csv" }), pane("n", "dev.mini.notes", { noteId: "n1" })] }, at: Date.now() - 2 * 3_600_000, id: "rc2", titles: { n: "Atlas launch notes" } },
  ];
  for (const x of ls) {
    const e = must(captureRecall(x.l, { maxCols: 3, now: x.at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: x.id, title: (i) => x.titles[i.id] }), "entry");
    r = noteRecall(r, e, x.at);
  }
  localStorage.setItem(RECALL_KEY, JSON.stringify(r));
  if (keepTitles) localStorage.setItem(RECALL_TITLES_KEY, "1");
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

describe("Half-remembered: a kept thing in the sketch", () => {
  it("places the Atlas notes beside the thing by hand, finds the table that stood there, and opens it only on a press", async () => {
    seed(true);
    labRecall.value = true;
    await sketchByHand();
    expect(chips("rsk-kept").map((b) => b.textContent)).toEqual(["q3-pricing.csv", "“Atlas launch notes”", "budget.csv", "“Groceries”"]);
    expect(chip("rsk-kept", "“Atlas").getAttribute("aria-label")).toBe("Notes, “Atlas launch notes”");
    await act(async () => { chip("rsk-kept", "“Atlas").click(); });
    await act(async () => { cell(1).click(); });
    expect(root.querySelector(".rcl-count")?.textContent).toContain("“Atlas launch notes” is in the middle.");
    expect(cell(1).getAttribute("aria-label")).toMatch(/^In the middle: “Atlas launch notes” in Notes, maybe/);
    expect(cell(1).querySelector(".rsk-name")?.textContent).toBe("“Atlas launch notes”");
    await act(async () => { chip("rsk-kind", "A table").click(); });
    expect(results()).toEqual(["Open again: Files, q3-pricing.csv", "Open again: Files, budget.csv"]);
    const whys = [...root.querySelectorAll(".rsk .rcl-opt .why")].map((w) => w.textContent ?? "");
    expect(whys[0]).toMatch(/^Left of “Atlas launch notes”, Today/);
    expect(whys[1]).toContain("Missed: Notes, not “Atlas launch notes”");
    // Sure it was the Atlas notes: the other table leaves the list. Nothing has opened.
    await key(cell(1), "s");
    expect(results()).toEqual(["Open again: Files, q3-pricing.csv"]);
    expect(chip("rsk-sure", "“Atlas launch notes”, in the middle").getAttribute("aria-pressed")).toBe("true");
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    await key(must(root.querySelector(".rsk .rcl-list"), "list"), "Enter");
    await flush(10);
    const cols = columns(layout.value);
    expect(cols.map((c) => c.appId)).toEqual(["dev.mini.term", "dev.mini.files"]);
    expect(cols[1]?.params).toEqual({ path: "/Users/me/q3-pricing.csv" });
    const t = must(toasts.value.find((x) => x.text.startsWith("Opened Files, q3-pricing.csv")), "toast");
    act(() => { must(t.onAction, "undo")(); });
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
  });

  it("when nothing is left, one press widens the kept thing to any note, with Put it back", async () => {
    seed(true);
    labRecall.value = true;
    await sketchByHand();
    await act(async () => { chip("rsk-kept", "“Atlas").click(); });
    await act(async () => { cell(1).click(); });
    await act(async () => { chip("rsk-kind", "A table").click(); });
    await act(async () => { must(root.querySelector<HTMLButtonElement>('.rsk .rcl-opt button[aria-label="Not it: Files, q3-pricing.csv"]'), "not it").click(); });
    // Not it on the pricing table, and sure of the Atlas notes: nothing is left.
    await key(cell(1), "s");
    expect(results()).toEqual([]);
    const loosen = must(root.querySelector(".rsk .rcl-loosen"), "loosen line");
    expect(loosen.textContent).toContain("Loosen “Atlas launch notes”, in the middle?");
    // A sure clue is made a maybe first.
    await act(async () => { must(loosen.querySelector("button"), "loosen").click(); });
    expect(results()).toEqual(["Open again: Files, budget.csv"]);
    expect(cell(1).getAttribute("data-level")).toBe("maybe");
    // It was a PDF, not a table: nothing fits, and the kept thing is widened to any note before a clue is taken off.
    await act(async () => { chip("rsk-kind", "A PDF").click(); });
    expect(results()).toEqual([]);
    const widen = must(root.querySelector<HTMLButtonElement>(".rsk .rcl-loosen button"), "widen");
    expect(widen.textContent).toBe("Any Notes");
    await act(async () => { widen.click(); });
    expect(results()).toEqual(["Open again: Files, budget.csv"]);
    expect(cell(1).querySelector(".rsk-name")?.textContent).toBe("Notes");
    expect(root.querySelector(".rcl-count")?.textContent).toContain("Widened “Atlas launch notes” to any Notes.");
    await act(async () => { must(root.querySelector<HTMLButtonElement>(".rsk .rcl-loosened button"), "put back").click(); });
    expect(cell(1).querySelector(".rsk-name")?.textContent).toBe("“Atlas launch notes”");
    expect(results()).toEqual([]);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
  });

  it("typed words that name a kept title seed it, and with Keep titles too off no title is offered", async () => {
    seed(true);
    labRecall.value = true;
    await open("the table next to the atlas notes");
    const row = must(option("Open again: Files, q3-pricing.csv"), "things row");
    await act(async () => { row.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
    await key(field(), "Tab");
    expect(root.querySelector(".rsk")).not.toBeNull();
    expect(cell(1).getAttribute("aria-label")).toMatch(/^In the middle: “Atlas launch notes” in Notes, maybe/);
    expect(results()[0]).toBe("Open again: Files, q3-pricing.csv");
    act(() => render(null, root));
    localStorage.clear(); __resetRecallForTests();
    seed(false);
    await sketchByHand();
    expect(chips("rsk-kept").map((b) => b.textContent)).toEqual(["q3-pricing.csv", "budget.csv"]);
  });
});
