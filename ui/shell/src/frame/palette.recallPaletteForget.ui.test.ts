// @vitest-environment happy-dom
// Half-remembered, Forget on the palette's typed rows (labs.recall; command.html#recall: "To forget: this page's Forget
// button"). A selected "Bring back this layout" row has Forget in its detail, and Shift+Delete does the same: every kept
// time of that layout comes off this device. A selected "Open again" row forgets that one thing out of every layout that
// held it. A line says what went, with Undo while the palette is open. Nothing is restored or opened, nothing changes
// before the press, and the floating palette reads the record again first so it keeps what the main window noted.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen, paletteSeed, toasts, winW } from "../state/store";
import { columns, type ShellLayout } from "../state/layout";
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
const NAMES: Record<string, string> = { "dev.mini.reader": "Reader", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.browser": "Browser" };
const PDF = "/Users/me/Downloads/q3-report.pdf";
const must = <T>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
const entry = (l: ShellLayout, at: number, id: string) => must(captureRecall(l, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id }), "entry");
const v = (id: string, a: string, params?: Record<string, unknown>) => ({ id, appId: `dev.mini.${a}`, viewId: "main", slot: "pane" as const, ...(params ? { params } : {}) });
const seed = () => {
  let r: RecallRecord = emptyRecall;
  const now = Date.now();
  // The report left of Notes twice (hours apart), Browser beside Notes, and the Terminal beside Notes.
  ([
    [{ mode: 2, items: [v("p", "reader", { path: PDF }), v("n", "notes")] }, now - 30 * 3_600_000, "rc1"],
    [{ mode: 2, items: [v("b", "browser"), v("n", "notes")] }, now - 20 * 3_600_000, "rc2"],
    [{ mode: 2, items: [v("t", "term"), v("n", "notes")] }, now - 10 * 3_600_000, "rc3"],
    [{ mode: 2, items: [v("p", "reader", { path: PDF }), v("n", "notes")] }, now - 2 * 3_600_000, "rc4"],
  ] as [ShellLayout, number, string][]).forEach(([l, t, id]) => { r = noteRecall(r, entry(l, t, id), t); });
  localStorage.setItem(RECALL_KEY, JSON.stringify(r));
};
const stored = (): RecallRecord => JSON.parse(localStorage.getItem(RECALL_KEY) ?? "{\"entries\":[]}") as RecallRecord;
const keptApps = () => stored().entries.map((e) => e.panes.map((p) => p.appId.replace("dev.mini.", "")).join("+"));
const keptPaths = () => stored().entries.flatMap((e) => e.panes.map((p) => (p.params as { path?: string } | undefined)?.path ?? "-"));

let root: HTMLElement;
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "palette field");
const option = (text: string) => [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes(text));
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const forgotLine = () => root.querySelector(".pal-recall-forgot")?.textContent ?? "";
async function open(query: string, standalone = false) {
  act(() => render(h(Palette, { standalone }), root));
  await flush();
  const el = field(); el.value = query;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
}
const select = async (text: string) => { await act(async () => { must(option(text), text).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); }); };
const key = async (k: string, shiftKey = false) => { await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true })); }); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  __resetRecallForTests();
  seed();
  labRecall.value = true;
  winW.value = 1400;
  apps.value = Object.entries(NAMES).map(([id, name]) => app(id, name));
  layout.value = { mode: 1, items: [v("t", "term")] };
  layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  paletteOpen.value = false; paletteSeed.value = ""; labRecall.value = false; apps.value = []; layout.value = { mode: 1, items: [] };
  localStorage.clear(); __resetRecallForTests(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("Half-remembered: Forget on the palette's typed rows", () => {
  it("Forget on a Layouts I had row takes that layout off this device, says so, and Undo puts it back", async () => {
    await open("browser notes");
    await select("Bring back this layout: Browser, Notes");
    expect(keptApps()).toContain("browser+notes");
    const btn = must(root.querySelector<HTMLButtonElement>('.pal-detail [aria-label="Forget this layout: Browser, Notes"]'), "Forget");
    await act(async () => { btn.click(); });
    expect(keptApps()).not.toContain("browser+notes");
    expect(keptApps()).toHaveLength(3);
    expect(option("Bring back this layout: Browser, Notes")).toBeUndefined();
    expect(forgotLine()).toContain("Forgot Browser, Notes from your layout history.");
    // Nothing was restored, and the palette is still open.
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    expect(field()).not.toBeNull();
    const undo = must(root.querySelector<HTMLButtonElement>('.pal-recall-forgot [aria-label="Undo forget: Browser, Notes"]'), "Undo");
    await act(async () => { undo.click(); });
    expect(keptApps()).toContain("browser+notes");
    expect(option("Bring back this layout: Browser, Notes")).toBeDefined();
    expect(forgotLine()).toContain("Put Browser, Notes back in your layout history.");
    expect(root.querySelector('.pal-recall-forgot [aria-label^="Undo forget"]')).toBeNull();
  });

  it("Shift+Delete on an Open again row forgets that thing in every layout that held it; Delete alone changes nothing", async () => {
    await open("the pdf left of notes");
    await select("Open again: Reader, q3-report.pdf");
    expect(root.querySelector('.pal-detail [aria-label="Forget this thing: Reader, q3-report.pdf"]')).not.toBeNull();
    // Delete inside the field edits it as ever (at the end of the field it says Not it, which hides the row for this
    // search and keeps nothing either; palette.recallTypedThingNotIt.ui.test.ts).
    field().setSelectionRange(0, 0);
    await key("Delete");
    expect(keptPaths().filter((p) => p === PDF)).toHaveLength(2);
    await key("Delete", true);
    expect(keptPaths()).not.toContain(PDF);
    // The layouts stay, with only Reader where it stood.
    expect(keptApps()).toEqual(["reader+notes", "browser+notes", "term+notes", "reader+notes"]);
    expect(forgotLine()).toContain("Forgot Reader, q3-report.pdf from your layout history (in 2 layouts). Those layouts keep only Reader there.");
    expect(option("Open again: Reader, q3-report.pdf")).toBeUndefined();
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    await act(async () => { must(root.querySelector<HTMLButtonElement>('.pal-recall-forgot [aria-label="Undo forget: Reader, q3-report.pdf"]'), "Undo").click(); });
    expect(keptPaths().filter((p) => p === PDF)).toHaveLength(2);
  });

  it("offers no Forget on rows that are not a kept layout or thing", async () => {
    await open("browser notes");
    await select("Layouts I had…");
    expect(root.querySelector('.pal-detail [aria-label^="Forget this"]')).toBeNull();
    const before = localStorage.getItem(RECALL_KEY);
    await key("Delete", true);
    expect(localStorage.getItem(RECALL_KEY)).toBe(before);
  });

  it("the floating palette forgets without restoring anything and keeps a layout the main window noted meanwhile", async () => {
    labRecall.value = false;
    const client = await import("../api/client");
    const settings = vi.spyOn(client.api, "coreSettings").mockResolvedValue({ labs: { recall: true } } as never);
    await open("browser notes", true);
    expect(labRecall.value).toBe(true);
    await select("Bring back this layout: Browser, Notes");
    // While it was open, the main window noted the Browser alone.
    const t = Date.now() - 60_000;
    localStorage.setItem(RECALL_KEY, JSON.stringify(noteRecall(stored(), entry({ mode: 1, items: [v("b", "browser")] }, t, "rc5"), t)));
    await key("Delete", true);
    expect(keptApps()).toEqual(["reader+notes", "term+notes", "reader+notes", "browser"]);
    const bridge = await import("../state/desktopBridge");
    expect(bridge.dispatchPalettePayload).not.toHaveBeenCalled();
    expect(bridge.closeFloatingPalette).not.toHaveBeenCalled();
    settings.mockRestore();
  });

  it("shows no Forget and changes nothing with the lab off", async () => {
    labRecall.value = false;
    const before = localStorage.getItem(RECALL_KEY);
    await open("browser notes");
    expect(option("Bring back this layout")).toBeUndefined();
    expect(root.querySelector('[aria-label^="Forget this"]')).toBeNull();
    await key("Delete", true);
    expect(localStorage.getItem(RECALL_KEY)).toBe(before);
  });
});
