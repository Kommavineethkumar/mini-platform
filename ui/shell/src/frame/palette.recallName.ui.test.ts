// @vitest-environment happy-dom
// Half-remembered, words in its name (labs.recall; command.html#recall): the sketch's "Words in its name" field reads the
// words against each view's kept file name, site or title (titles only with "Keep titles too" on). A maybe reorders, a
// sure name leaves out what misses it, typed words seed the field, and nothing opens until the person's press.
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

const nameField = () => must(root.querySelector<HTMLInputElement>("#rsk-name"), "name field");
async function typeName(text: string) {
  const el = nameField(); el.value = text;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
}

describe("Half-remembered: words in its name", () => {
  it("a typed word reorders the tables, sure leaves out the other, and only a press opens it", async () => {
    seed(false);
    labRecall.value = true;
    await sketchByHand();
    await act(async () => { chip("rsk-brush", "Notes").click(); });
    await act(async () => { cell(1).click(); });
    await act(async () => { chip("rsk-kind", "A table").click(); });
    expect(results()).toEqual(["Open again: Files, q3-pricing.csv", "Open again: Files, budget.csv"]);
    expect(root.querySelector("#rsk-name-hint")?.textContent).toContain("Titles are kept only with Keep titles too on.");
    await typeName("budget");
    expect(results()).toEqual(["Open again: Files, budget.csv", "Open again: Files, q3-pricing.csv"]);
    const whys = [...root.querySelectorAll(".rsk .rcl-opt .why")].map((w) => w.textContent ?? "");
    expect(whys[1]).toContain("Missed: no “budget” in its name");
    // Sure of the name, from the How sure row: the pricing table leaves the list.
    await act(async () => { chip("rsk-sure", "“budget” in its name").click(); });
    expect(results()).toEqual(["Open again: Files, budget.csv"]);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    // Return in the field moves to the things; Return there opens it beside, with Undo.
    await key(nameField(), "Enter");
    expect(document.activeElement).toBe(root.querySelector(".rsk .rcl-list"));
    await key(must(root.querySelector(".rsk .rcl-list"), "list"), "Enter");
    await flush(10);
    const cols = columns(layout.value);
    expect(cols.map((c) => c.appId)).toEqual(["dev.mini.term", "dev.mini.files"]);
    expect(cols[1]?.params).toEqual({ path: "/Users/me/budget.csv" });
  });

  it("a sure name that fits nothing is loosened to a maybe on a press, and the field follows Put it back", async () => {
    seed(false);
    labRecall.value = true;
    await sketchByHand();
    await act(async () => { chip("rsk-brush", "Notes").click(); });
    await act(async () => { cell(1).click(); });
    await typeName("invoice");
    await act(async () => { chip("rsk-sure", "“invoice” in its name").click(); });
    expect(results()).toEqual([]);
    const loosen = must(root.querySelector(".rsk .rcl-loosen"), "loosen line");
    expect(loosen.textContent).toContain("Loosen “invoice” in its name?");
    await act(async () => { must(loosen.querySelector("button"), "loosen").click(); });
    expect(results().length).toBe(2);
    expect(nameField().value).toBe("invoice");
    await act(async () => { must(root.querySelector<HTMLButtonElement>(".rsk .rcl-loosened button"), "put back").click(); });
    expect(results()).toEqual([]);
    // Clearing the field takes the clue off.
    await typeName("");
    expect(results().length).toBe(2);
    expect(chips("rsk-sure").some((b) => b.textContent?.includes("in its name"))).toBe(false);
  });

  it("typed words that name a kept title seed the field, sure when said so, with Keep titles too on", async () => {
    seed(true);
    labRecall.value = true;
    await open("definitely the pricing table next to the groceries note");
    const row = must(option("Open again: Files"), "things row");
    await act(async () => { row.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
    await key(field(), "Tab");
    expect(root.querySelector(".rsk")).not.toBeNull();
    expect(nameField().value).toBe("pricing");
    expect(root.querySelector("#rsk-name-hint")?.textContent).toBe("Read against kept titles, file names and sites.");
    expect(chip("rsk-sure", "“pricing” in its name").getAttribute("aria-pressed")).toBe("true");
    expect(results()[0]).toBe("Open again: Files, q3-pricing.csv");
  });
});
