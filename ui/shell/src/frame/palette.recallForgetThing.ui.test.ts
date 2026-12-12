// @vitest-environment happy-dom
// Half-remembered, Forget this thing in the sketch (labs.recall; command.html#recall: "To forget: this page's Forget
// button"). Forget on a sketch result, or Shift+Delete, takes that one file, site or note out of every layout kept on this
// device, keeps the layouts with only the app there, says so, and offers Undo while the sketch is open. Nothing opens,
// and nothing changes before the press.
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

const forgetBtn = (label: string) => root.querySelector<HTMLButtonElement>(`.rsk .rcl-opt [aria-label="Forget this thing: ${label}"]`);
const storedPaths = () => (JSON.parse(localStorage.getItem(RECALL_KEY) ?? "{\"entries\":[]}").entries as { panes: { params?: { path?: string } }[] }[])
  .map((e) => e.panes[0]?.params?.path?.replace("/Users/me/", "") ?? "-");
const count = () => root.querySelector(".rsk .rcl-count")?.textContent ?? "";
const list = () => must(root.querySelector<HTMLElement>(".rsk [role='listbox']"), "results list");

describe("Half-remembered: Forget this thing in the sketch", () => {
  it("forgets one file from every kept layout on the press, keeps the layouts, and Undo puts it back", async () => {
    seed();
    labRecall.value = true;
    await sketchByHand();
    await act(async () => { chip("rsk-brush", "Notes").click(); });
    await act(async () => { cell(1).click(); });
    await typeName("budget");
    // A maybe name only changes the order: the budget files come first.
    expect(results().slice(0, 3).sort()).toEqual(["Open again: Files, budget-q2.csv", "Open again: Files, budget-q3-final.csv", "Open again: Files, budget-q3.csv"]);
    const before = localStorage.getItem(RECALL_KEY);
    const btn = must(forgetBtn("Files, budget-q3.csv"), "Forget");
    expect(btn.textContent).toBe("Forget");
    // Nothing changed before the press.
    expect(localStorage.getItem(RECALL_KEY)).toBe(before);
    await act(async () => { btn.click(); });
    expect(storedPaths()).toEqual(["-", "budget-q3-final.csv", "budget-q2.csv", "pricing-q3.csv", "pricing-q3-draft.csv"]);
    expect(results()).not.toContain("Open again: Files, budget-q3.csv");
    expect(count()).toContain("Forgot Files, budget-q3.csv from your layout history. Its layout keeps only Files there.");
    // The layouts are all still kept.
    expect(JSON.parse(localStorage.getItem(RECALL_KEY) ?? "{}").entries).toHaveLength(5);
    // The kept thing is no longer offered to place.
    expect(chips("rsk-kept").map((b) => b.textContent)).not.toContain("budget-q3.csv");
    // Nothing opened.
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    const undo = must(root.querySelector<HTMLButtonElement>(".rsk .rsk-forgot button[aria-label='Undo forget: Files, budget-q3.csv']"), "Undo");
    await act(async () => { undo.click(); });
    expect(storedPaths()).toEqual(FILES);
    expect(results()).toContain("Open again: Files, budget-q3.csv");
    expect(count()).toContain("Put Files, budget-q3.csv back in your layout history.");
    expect(root.querySelector(".rsk .rsk-forgot")).toBeNull();
  });

  it("Shift+Delete forgets the result in focus, and Delete alone is still Not it", async () => {
    seed();
    labRecall.value = true;
    await sketchByHand();
    await act(async () => { chip("rsk-brush", "Notes").click(); });
    await act(async () => { cell(1).click(); });
    await typeName("pricing");
    const first = results()[0] ?? "";
    expect(first).toMatch(/^Open again: Files, pricing/);
    await act(async () => { list().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
    // Not it only hides it here: nothing is forgotten.
    expect(results()).not.toContain(first);
    expect(storedPaths()).toEqual(FILES);
    const next = results()[0] ?? "";
    await act(async () => { list().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", shiftKey: true, bubbles: true })); });
    const file = next.replace("Open again: Files, ", "");
    expect(storedPaths()).not.toContain(file);
    expect(storedPaths().filter((p) => p === "-")).toHaveLength(1);
    expect(count()).toContain(`Forgot Files, ${file} from your layout history.`);
  });

  it("offers no Forget for a pane that kept only its app", async () => {
    let r: RecallRecord = emptyRecall;
    const t = Date.now() - 3_600_000;
    const l: ShellLayout = { mode: 2, items: [pane("t", "dev.mini.term"), pane("n", "dev.mini.notes", { noteId: "n1" })] };
    r = noteRecall(r, must(captureRecall(l, { maxCols: 3, now: t, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: "rc0" }), "entry"), t);
    localStorage.setItem(RECALL_KEY, JSON.stringify(r));
    labRecall.value = true;
    await sketchByHand();
    await act(async () => { chip("rsk-brush", "Notes").click(); });
    await act(async () => { cell(1).click(); });
    expect(results()).toEqual(["Open again: Terminal"]);
    expect(root.querySelector(".rsk .rcl-opt button[aria-label^='Forget']")).toBeNull();
    await act(async () => { list().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", shiftKey: true, bubbles: true })); });
    expect(localStorage.getItem(RECALL_KEY)).toBe(JSON.stringify(r));
  });
});
