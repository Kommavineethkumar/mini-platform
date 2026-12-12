// @vitest-environment happy-dom
// Half-remembered, Not it on the palette's typed "Things I had" rows (labs.recall; command.html#recall: "Not it loosens
// your weakest clue instead of starting over"). A selected "Open again" row has Not it in its detail, and Delete at the end
// of the field does the same: the thing is hidden for this search, and (since round sixty-five) only a fingerprint mark is
// kept on this device so it ranks lower next time (palette.recallThingNotItKept.ui.test.ts). A line then
// names what the sketch will offer to loosen; its button only opens the sketch, which keeps the thing hidden and shows the
// same offer. Nothing opens, and the clues change only on a press there.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen, paletteSeed, toasts, winW } from "../state/store";
import { columns, type ShellLayout, type ViewItem } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { usageInfo } from "../state/usage";
import { labRecall } from "../state/labs";
import { THING_NOT_IT_KEY } from "../state/recallThingNotIt";
import { NOT_IT_KEY, RECALL_KEY, captureRecall, emptyRecall, noteRecall, type RecallRecord } from "../state/layoutRecall";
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
const Q = "definitely the budget q3 table left of notes";
const FINAL = "Open again: Files, budget-q3-final.csv";
const PLAIN = "Open again: Files, budget-q3.csv";

let root: HTMLElement;
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "palette field");
const option = (text: string) => [...root.querySelectorAll<HTMLElement>('.pal-list [role="option"]')].find((o) => o.textContent?.includes(text));
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const said = () => root.querySelector(".pal-recall-forgot")?.textContent ?? "";
const offer = () => root.querySelector<HTMLElement>(".pal-recall-thing-notit-offer");
const results = () => [...root.querySelectorAll<HTMLElement>(".rsk .rcl-opt")].map((o) => o.querySelector(".a")?.textContent ?? "");
async function type(query: string) {
  const el = field(); el.value = query;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
}
async function open(query: string) {
  act(() => render(h(Palette, {}), root));
  await flush();
  await type(query);
}
const select = async (text: string) => { await act(async () => { must(option(text), text).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); }); };
const key = async (k: string, shiftKey = false) => { await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true })); }); };
const deleteAtEnd = async () => { const end = field().value.length; field().setSelectionRange(end, end); await key("Delete"); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 9, 12, 0));
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  __resetRecallForTests();
  seed();
  labRecall.value = true;
  winW.value = 1400;
  apps.value = Object.entries(NAMES).map(([id, name]) => app(id, name));
  layout.value = { mode: 1, items: [pane("t", "dev.mini.term")] };
  layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  paletteOpen.value = false; paletteSeed.value = ""; labRecall.value = false; apps.value = []; layout.value = { mode: 1, items: [] };
  localStorage.clear(); __resetRecallForTests(); vi.unstubAllGlobals(); vi.clearAllMocks(); vi.useRealTimers();
});

describe("Half-remembered: Not it on the palette's typed Things I had rows", () => {
  it("Not it hides the thing for this search, keeps only a fingerprint mark, and names the word the sketch will offer to take out", async () => {
    await open(Q);
    expect(option(PLAIN)).toBeDefined();
    await select(FINAL);
    expect(offer()).toBeNull();
    const btn = must(root.querySelector<HTMLButtonElement>('.pal-detail [aria-label="Not it: Files, budget-q3-final.csv"]'), "Not it");
    expect(root.querySelector(".pal-detail .pal-recall-notit")?.textContent).toContain("Hides it for this search.");
    await act(async () => { btn.click(); });
    expect(option(FINAL)).toBeUndefined();
    expect(option(PLAIN)).toBeDefined();
    expect(said()).toContain("Not it, noted. It is hidden for this search and will rank lower next time.");
    // A thing keeps no layout mark; its own mark is a fingerprint, never the file name.
    expect(localStorage.getItem(NOT_IT_KEY)).toBeNull();
    const kept = localStorage.getItem(THING_NOT_IT_KEY) ?? "";
    expect(Object.keys(JSON.parse(kept))).toHaveLength(1);
    expect(kept).not.toContain("budget");
    expect(must(offer(), "offer").textContent).toContain("Not that one? Take “budget” out of the name and 2 more things fit.");
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);

    // The button only opens the sketch: the thing stays hidden there and the sketch offers the same word.
    await act(async () => { must(offer()?.querySelector<HTMLButtonElement>("button"), "open sketch").click(); });
    await flush();
    expect(results()).toEqual([PLAIN]);
    const line = must(root.querySelector<HTMLElement>(".rsk .rsk-notit"), "sketch offer");
    expect(line.textContent).toContain("Not that one? Take “budget” out of the name and 2 more things fit.");
    expect(root.querySelector(".rsk .rcl-count")?.textContent).toContain("stay hidden here");
    // The word comes out only on the press there; the hidden thing stays hidden.
    await act(async () => { must(line.querySelector<HTMLButtonElement>("button"), "Take that word out").click(); });
    expect(results().sort()).toEqual([PLAIN, "Open again: Files, pricing-q3-draft.csv", "Open again: Files, pricing-q3.csv"]);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
  });

  it("Delete at the end of the field says Not it; elsewhere in the field it edits as ever", async () => {
    await open(Q);
    await select(PLAIN);
    field().setSelectionRange(0, 0);
    await key("Delete");
    expect(option(PLAIN)).toBeDefined();
    expect(offer()).toBeNull();
    // Shift+Delete is Forget, never Not it.
    const end = field().value.length;
    field().setSelectionRange(end, end);
    await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", shiftKey: true, bubbles: true })); });
    expect(said()).not.toContain("Not it");
  });

  it("with every row said Not it, the rows go and the line names the weakest clue; new words or a fresh open show them again", async () => {
    await open(Q);
    await select(PLAIN);
    await deleteAtEnd();
    expect(option(PLAIN)).toBeUndefined();
    await select(FINAL);
    await deleteAtEnd();
    expect(option("Open again")).toBeUndefined();
    expect(must(offer(), "offer").textContent).toContain("Nothing left with every word. Take “budget” out of the name?");
    await act(async () => { must(offer()?.querySelector<HTMLButtonElement>("button"), "open sketch").click(); });
    await flush();
    expect(results()).toEqual([]);
    expect(root.querySelector(".rsk .rcl-empty")?.textContent).toContain("Nothing left with every word. Take “budget” out of the name?");
    act(() => render(null, root));
    await open(Q);
    expect(option(PLAIN)).toBeDefined();
    expect(option(FINAL)).toBeDefined();
    expect(offer()).toBeNull();
    // Hidden only under the words it was said under.
    await select(PLAIN);
    await deleteAtEnd();
    expect(offer()).not.toBeNull();
    await type(`${Q} x`);
    expect(offer()).toBeNull();
  });

  it("offers no thing Not it on other rows, and none with the lab off", async () => {
    await open(Q);
    await select("Layouts I had…");
    expect(root.querySelector('.pal-detail [aria-label^="Not it"]')).toBeNull();
    act(() => render(null, root));
    labRecall.value = false;
    await open(Q);
    expect(option("Open again")).toBeUndefined();
    expect(root.querySelector('[aria-label^="Not it"]')).toBeNull();
  });
});
