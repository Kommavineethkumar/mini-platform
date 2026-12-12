// @vitest-environment happy-dom
// Half-remembered, Undo on the palette's typed rows (labs.recall; command.html#recall: "a wrong guess teaches Mini which
// clue to relax"). Round sixty-seven gave the clue form and the sketch Undo right after a Not it or a Take back; the
// palette's typed "Bring back this layout" and "Open again" rows had none. Now the line that says it was noted or taken
// back has Undo while the palette stays open: after Not it the row shows again and its mark is as it was; after Take back
// the mark is back. Only on the person's press; nothing opens, is restored, fetched or sent.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen, paletteSeed, toasts, winW } from "../state/store";
import { columns, type ShellLayout, type ViewItem } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { usageInfo } from "../state/usage";
import { labRecall } from "../state/labs";
import { NOT_IT_KEY, RECALL_KEY, captureRecall, emptyRecall, noteRecall, type RecallRecord } from "../state/layoutRecall";
import { __resetRecallForTests } from "../state/layoutRecallStore";
import { THING_NOT_IT_KEY } from "../state/recallThingNotIt";
import { Palette } from "./Palette";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), invoke: async () => ({ status: "ok", invocation: "i", output: {} }), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const NAMES: Record<string, string> = { "dev.mini.files": "Files", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.browser": "Browser" };
const must = <T>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
// Three tables, each left of a note, and two layouts of other apps beside Notes; the newest last.
const FILES = ["budget-q2.csv", "budget-q3.csv", "budget-q3-final.csv"];
const seed = () => {
  let r: RecallRecord = emptyRecall;
  const layouts: ShellLayout[] = [
    ...FILES.map((file, k): ShellLayout => ({ mode: 2, items: [pane(`f${k}`, "dev.mini.files", { path: `/Users/me/${file}` }), pane(`n${k}`, "dev.mini.notes", { noteId: `n${k}` })] })),
    { mode: 2, items: [pane("b", "dev.mini.browser"), pane("n9", "dev.mini.notes")] },
    { mode: 2, items: [pane("t", "dev.mini.term"), pane("n8", "dev.mini.notes")] },
  ];
  layouts.forEach((l, k) => {
    const at = Date.now() - (6 - k) * 3_600_000;
    const e = must(captureRecall(l, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` }), "entry");
    r = noteRecall(r, e, at);
  });
  localStorage.setItem(RECALL_KEY, JSON.stringify(r));
};
const Q = "the budget table left of notes";

let root: HTMLElement;
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "palette field");
const palRows = (prefix: string) => [...root.querySelectorAll<HTMLElement>('.pal-list [role="option"]')].filter((o) => o.textContent?.includes(prefix));
const thingRows = () => palRows("Open again: ").map((o) => must(/Open again: (Files, [\w.-]+\.csv)/.exec(o.textContent ?? "")?.[1], "row label"));
const option = (text: string) => [...root.querySelectorAll<HTMLElement>('.pal-list [role="option"]')].find((o) => o.textContent?.includes(text));
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
const press = async (sel: string) => { await act(async () => { must(root.querySelector<HTMLButtonElement>(sel), sel).click(); }); };
const thingMarks = () => JSON.parse(localStorage.getItem(THING_NOT_IT_KEY) ?? "{}") as Record<string, { n: number }>;
const layoutMarks = () => JSON.parse(localStorage.getItem(NOT_IT_KEY) ?? "{}") as Record<string, { n: number }>;
async function open(query: string) {
  act(() => render(h(Palette, {}), root));
  await flush();
  const el = field(); el.value = query;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
}
const reopen = async (query: string) => { act(() => render(null, root)); await open(query); };
const select = async (text: string) => { await act(async () => { must(option(text), text).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); }); };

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
  layout.value = { mode: 1, items: [pane("t0", "dev.mini.term")] };
  layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  paletteOpen.value = false; paletteSeed.value = ""; labRecall.value = false; apps.value = []; layout.value = { mode: 1, items: [] };
  localStorage.clear(); __resetRecallForTests(); vi.unstubAllGlobals(); vi.clearAllMocks(); vi.useRealTimers();
});

const said = () => root.querySelector(".pal-recall-notit-said")?.textContent ?? root.querySelector(".pal-recall-forgot")?.textContent ?? "";

describe("Half-remembered: Undo on the palette's typed rows", () => {
  it("Undo right after Not it on an Open again row shows it again, first, with no mark kept", async () => {
    await open(Q);
    const before = thingRows();
    const top = must(before[0], "top row");
    await select(`Open again: ${top}`);
    await press(`.pal-detail [aria-label="Not it: ${top}"]`);
    expect(thingRows()).not.toContain(top);
    expect(Object.keys(thingMarks())).toHaveLength(1);
    expect(said()).toContain("Pressed it by mistake? Undo shows it again.");

    await press(`.pal-recall-notit-said [aria-label="Undo Not it: ${top}"]`);
    expect(thingRows()).toEqual(before);
    expect(thingMarks()).toEqual({});
    expect(localStorage.getItem(THING_NOT_IT_KEY)).toBeNull();
    expect(said()).toContain(`Undid Not it on ${top}. It shows here again.`);
    expect(root.querySelector('.pal-recall-forgot [aria-label^="Undo"]')).toBeNull();
    // Nothing is hidden now, so there is nothing to loosen.
    expect(root.querySelector(".pal-recall-thing-notit-offer")).toBeNull();
    expect(option(`Open again: ${top}`)?.textContent).not.toContain("You said Not it before.");
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
  });

  it("Delete at the end of the field says Not it on a layout row, and Undo sets its earlier mark back", async () => {
    await open("browser notes");
    await select("Bring back this layout: Browser, Notes");
    await press('.pal-detail [aria-label="Not it: Browser, Notes"]');
    expect(Object.values(layoutMarks())).toEqual([expect.objectContaining({ n: 1 })]);

    // A later search: said Not it again, by Delete, so the mark counts twice; Undo puts it back to once.
    await reopen("browser notes");
    await select("Bring back this layout: Browser, Notes");
    const end = field().value.length;
    field().setSelectionRange(end, end);
    await key(field(), "Delete");
    expect(option("Bring back this layout: Browser, Notes")).toBeUndefined();
    expect(Object.values(layoutMarks())).toEqual([expect.objectContaining({ n: 2 })]);
    await press('.pal-recall-notit-said [aria-label="Undo Not it: Browser, Notes"]');
    expect(Object.values(layoutMarks())).toEqual([expect.objectContaining({ n: 1 })]);
    const row = must(option("Bring back this layout: Browser, Notes"), "row shown again");
    expect(row.textContent).toContain("You said Not it before.");
    expect(said()).toContain("Undid Not it on Browser, Notes. It shows here again.");
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
  });

  it("Undo after Take back on a layout row puts the Not it back", async () => {
    await open("browser notes");
    await select("Bring back this layout: Browser, Notes");
    await press('.pal-detail [aria-label="Not it: Browser, Notes"]');
    const kept = layoutMarks();
    await reopen("browser notes");
    await select("Bring back this layout: Browser, Notes");
    await press('.pal-detail [aria-label="Take back Not it: Browser, Notes"]');
    expect(layoutMarks()).toEqual({});
    expect(said()).toContain("Undo puts your Not it back.");
    await press('.pal-recall-notit-said [aria-label="Undo take back: Browser, Notes"]');
    expect(layoutMarks()).toEqual(kept);
    expect(said()).toContain("Your Not it on Browser, Notes stands again.");
    expect(option("Bring back this layout: Browser, Notes")?.textContent).toContain("You said Not it before.");
  });

  it("Undo after Take back on an Open again row puts the Not it back", async () => {
    await open(Q);
    const top = must(thingRows()[0], "top row");
    await select(`Open again: ${top}`);
    await press(`.pal-detail [aria-label="Not it: ${top}"]`);
    const kept = thingMarks();
    await reopen(Q);
    await select(`Open again: ${top}`);
    await press(`.pal-detail [aria-label="Take back Not it: ${top}"]`);
    expect(thingMarks()).toEqual({});
    expect(thingRows()[0]).toBe(top);
    await press(`.pal-recall-notit-said [aria-label="Undo take back: ${top}"]`);
    expect(thingMarks()).toEqual(kept);
    expect(thingRows()[0]).not.toBe(top);
    expect(option(`Open again: ${top}`)?.textContent).toContain("You said Not it before.");
  });

  it("offers no Undo once the lab is off, and changes no mark", async () => {
    await open(Q);
    const top = must(thingRows()[0], "top row");
    await select(`Open again: ${top}`);
    await press(`.pal-detail [aria-label="Not it: ${top}"]`);
    const kept = thingMarks();
    act(() => { labRecall.value = false; });
    await flush();
    expect(root.querySelector('[aria-label^="Undo Not it"]')).toBeNull();
    expect(thingMarks()).toEqual(kept);
  });
});
