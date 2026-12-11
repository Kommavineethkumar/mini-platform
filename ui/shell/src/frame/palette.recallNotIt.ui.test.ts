// @vitest-environment happy-dom
// Half-remembered, Not it loosens a clue (labs.recall; command.html#recall: "Not it loosens your weakest clue instead of
// starting over"). After "Not it" on a sketch result, while things are still left, one line offers to loosen the sure clue
// that adds the most new things. Nothing changes before the person's press; the press loosens it, with Put it back, and
// nothing opens until a result is pressed.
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
// Five tables, each left of a note.
const FILES = ["budget-q3.csv", "budget-q3-final.csv", "budget-q2.csv", "pricing-q3.csv", "pricing-q3-draft.csv"];
const seed = () => {
  let r: RecallRecord = emptyRecall;
  FILES.forEach((file, k) => {
    const at = Date.now() - (6 - k) * 3_600_000;
    const l: ShellLayout = { mode: 2, items: [pane(`f${k}`, "dev.mini.files", { path: `/Users/me/${file}` }), pane(`n${k}`, "dev.mini.notes", { noteId: `n${k}` })] };
    const e = must(captureRecall(l, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` }), "entry");
    r = noteRecall(r, e, at);
  });
  localStorage.setItem(RECALL_KEY, JSON.stringify(r));
};

let root: HTMLElement;
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "palette field");
const option = (text: string) => [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes(text));
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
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

const offer = () => root.querySelector<HTMLElement>(".rsk .rsk-notit");
const notIt = (label: string) => must([...root.querySelectorAll<HTMLElement>(".rsk .rcl-opt")].find((o) => o.querySelector(".a")?.textContent === label)
  ?.querySelector<HTMLButtonElement>('button[aria-label^="Not it"]'), `Not it on ${label}`);

describe("Half-remembered: Not it loosens a clue", () => {
  it("offers the word to take out after Not it, loosens only on the press, and Put it back restores it", async () => {
    seed();
    labRecall.value = true;
    await sketchByHand();
    await act(async () => { chip("rsk-brush", "Notes").click(); });
    await act(async () => { cell(1).click(); });
    await typeName("budget q3");
    await act(async () => { chip("rsk-sure", "“budget q3” in its name").click(); });
    expect(results().sort()).toEqual(["Open again: Files, budget-q3-final.csv", "Open again: Files, budget-q3.csv"]);
    expect(offer()).toBeNull();
    await act(async () => { notIt("Open again: Files, budget-q3.csv").click(); });
    expect(results()).toEqual(["Open again: Files, budget-q3-final.csv"]);
    const line = must(offer(), "Not it offer");
    expect(line.textContent).toContain("Not that one? Take “budget” out of the name and 2 more things fit.");
    // Nothing changed before the press.
    expect(nameField().value).toBe("budget q3");
    const btn = must(line.querySelector("button"), "loosen");
    expect(btn.textContent).toBe("Take that word out");
    await act(async () => { btn.click(); });
    expect(results().sort()).toEqual(["Open again: Files, budget-q3-final.csv", "Open again: Files, pricing-q3-draft.csv", "Open again: Files, pricing-q3.csv"]);
    expect(nameField().value).toBe("q3");
    expect(chip("rsk-sure", "“q3” in its name").getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector(".rsk .rcl-count")?.textContent).toContain("Took “budget” out of the name. “q3” stays sure.");
    expect(offer()).toBeNull();
    // Nothing opened.
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    const back = must(root.querySelector<HTMLButtonElement>(".rsk .rcl-loosened button[aria-label^='Put']"), "put back");
    await act(async () => { back.click(); });
    expect(nameField().value).toBe("budget q3");
    expect(results()).toEqual(["Open again: Files, budget-q3-final.csv"]);
    // The offer does not come back by itself after Put it back.
    expect(offer()).toBeNull();
  });

  it("makes a sure clue a maybe, and offers nothing for maybe clues", async () => {
    seed();
    labRecall.value = true;
    await sketchByHand();
    await act(async () => { chip("rsk-brush", "Notes").click(); });
    await act(async () => { cell(1).click(); });
    await typeName("q3");
    await act(async () => { notIt(results()[0] ?? "").click(); });
    // Every clue is a maybe: Not it only hides.
    expect(offer()).toBeNull();
    await act(async () => { chip("rsk-sure", "“q3” in its name").click(); });
    await act(async () => { notIt("Open again: Files, pricing-q3.csv").click(); });
    const line = must(offer(), "Not it offer");
    expect(line.textContent).toContain("Not that one? Make “q3” in its name a maybe and 1 more thing fits.");
    await act(async () => { must(line.querySelector("button"), "maybe").click(); });
    expect(chip("rsk-sure", "“q3” in its name").getAttribute("aria-pressed")).toBe("false");
    expect(results()).toContain("Open again: Files, budget-q2.csv");
    expect(root.querySelector(".rsk .rcl-count")?.textContent).toContain("Made “q3” in its name a maybe.");
  });
});
