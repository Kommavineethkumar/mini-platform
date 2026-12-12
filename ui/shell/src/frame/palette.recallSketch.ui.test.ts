// @vitest-environment happy-dom
// The sketch (Half-remembered, labs.recall): "Sketch where it was" in the clue form. Tab on a "Things I had" row opens it
// drawn from the typed words; placing apps on the miniature screen and saying what it was narrows the list; a press opens
// that one view beside the pane you are in, with Undo. From the floating palette the main window opens it.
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
import { runCommand } from "./commands";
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
// Two hours ago: the PDF left of Notes. An hour ago: Notes left of a web page.
const seed = () => {
  let r: RecallRecord = emptyRecall;
  const ls: { l: ShellLayout; at: number; id: string }[] = [
    { l: { mode: 2, items: [{ id: "p", appId: "dev.mini.reader", viewId: "main", slot: "pane", params: { path: PDF } }, { id: "n", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] }, at: Date.now() - 2 * 3_600_000, id: "rc1" },
    { l: { mode: 2, items: [{ id: "n", appId: "dev.mini.notes", viewId: "main", slot: "pane" }, { id: "w", appId: "dev.mini.browser", viewId: "main", slot: "pane", params: { url: "https://atlas.example.com/plan" } }] }, at: Date.now() - 3_600_000, id: "rc2" },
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
const chip = (group: string, text: string) => must([...root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)].find((b) => b.textContent?.startsWith(text)), `chip ${text}`);
const cell = (n: number) => must(root.querySelector<HTMLButtonElement>(`.rsk-cell[data-cell="${n}"]`), `cell ${n}`);
const results = () => [...root.querySelectorAll<HTMLElement>(".rsk .rcl-opt")].map((o) => o.querySelector(".a")?.textContent ?? "");
async function open(query: string, standalone = false) {
  act(() => render(h(Palette, standalone ? { standalone: true } : {}), root));
  await flush();
  const el = field(); el.value = query;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
}

beforeEach(() => {
  // Midday, so "two hours ago" is still today whenever the suite runs; only the clock is held, timers run as usual.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 9, 12, 0));
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  __resetRecallForTests();
  seed();
  winW.value = 1400;
  apps.value = [app("dev.mini.reader", "Reader"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal"), app("dev.mini.browser", "Browser")];
  layout.value = { mode: 1, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }] };
  layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  paletteOpen.value = false; paletteSeed.value = ""; labRecall.value = false; apps.value = []; layout.value = { mode: 1, items: [] };
  __resetRecallForTests(); vi.unstubAllGlobals(); vi.clearAllMocks(); vi.useRealTimers();
});

describe("Half-remembered: sketch where it was", () => {
  it("does nothing with the lab off", async () => {
    expect(runCommand("recall:thing:rc1/0")).toBe(false);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
  });

  it("puts the sketch away when the lab goes off under it", async () => {
    labRecall.value = true;
    await open("the pdf left of notes");
    const row = must(option("Open again: Reader, q3-report.pdf"), "things row");
    await act(async () => { row.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
    await key(field(), "Tab");
    expect(root.querySelector(".rsk")).not.toBeNull();
    await act(async () => { labRecall.value = false; });
    await flush();
    expect(root.querySelector(".rsk")).toBeNull();
    expect(option("Open again: Reader, q3-report.pdf")).toBeUndefined();
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
  });

  it("Tab on a Things I had row opens the sketch drawn from the words, and a press opens the thing beside, with Undo", async () => {
    labRecall.value = true;
    await open("the pdf left of notes");
    const row = must(option("Open again: Reader, q3-report.pdf"), "things row");
    await act(async () => { row.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
    await key(field(), "Tab");
    expect(root.querySelector(".rsk")).not.toBeNull();
    // The thing on the left, Notes beside it, a PDF: the screen says so to a screen reader too.
    expect(cell(0).getAttribute("aria-label")).toMatch(/^On the left: the thing, a pdf/);
    expect(cell(1).getAttribute("aria-label")).toMatch(/^In the middle: Notes, maybe/);
    expect(chip("rsk-kind", "A PDF").getAttribute("aria-pressed")).toBe("true");
    expect(results()[0]).toBe("Open again: Reader, q3-report.pdf");
    // Two hours ago is yesterday when this runs just after midnight; the relation is what is being checked.
    expect(root.querySelector(".rsk .rcl-opt .why")?.textContent).toMatch(/^Left of Notes, (Today|Yesterday)/);
    // Nothing has changed yet.
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    await key(must(root.querySelector(".rsk .rcl-list"), "list"), "Enter");
    await flush();
    const cols = columns(layout.value);
    expect(cols.map((c) => c.appId)).toEqual(["dev.mini.term", "dev.mini.reader"]);
    expect(cols[1]?.params).toEqual({ path: PDF });
    const t = must(toasts.value.find((x) => x.text.startsWith("Opened Reader, q3-report.pdf")), "toast");
    expect(t.action).toBe("Undo");
    act(() => { must(t.onAction, "undo")(); });
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
  });

  it("drawn by hand: Notes on the left, the thing beside it, a PDF; a sure side filters and loosens with Put it back", async () => {
    labRecall.value = true;
    await open("layouts i had");
    await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
    const sketchBtn = must([...root.querySelectorAll<HTMLButtonElement>(".rcl-modes button")].find((b) => b.textContent === "Sketch where it was"), "mode");
    await act(async () => { sketchBtn.click(); });
    expect(root.querySelector(".rcl-count")?.textContent).toContain("Put an app beside the question mark");
    // The thing to the middle, then Notes on the left.
    await act(async () => { cell(1).click(); });
    await act(async () => { chip("rsk-brush", "Notes").click(); });
    await act(async () => { cell(0).click(); });
    // The thing's own cell takes no app.
    await act(async () => { cell(1).click(); });
    expect(root.querySelector(".rcl-count")?.textContent).toContain("The thing is there.");
    // Notes left of the thing: the web page that stood right of Notes.
    expect(results()).toEqual(["Open again: Browser, atlas.example.com"]);
    // It was a PDF: the PDF shows, though it stood left of Notes, and says which clue it missed.
    await act(async () => { chip("rsk-kind", "A PDF").click(); });
    expect(results()).toEqual(["Open again: Reader, q3-report.pdf"]);
    expect(root.querySelector(".rsk .rcl-opt .why")?.textContent).toContain("Missed: left of Notes, not right");
    // Sure Notes was on the left: the PDF leaves the list.
    await key(cell(0), "s");
    expect(cell(0).getAttribute("data-level")).toBe("sure");
    expect(results()).toEqual([]);
    expect(root.querySelector(".rcl-count")?.textContent).toContain("Nothing fits what you are sure of.");
    // One press makes that clue a maybe again, and Put it back undoes it.
    expect(root.querySelector(".rsk .rcl-loosen")?.textContent).toContain("Loosen “Notes, on the left”?");
    await act(async () => { must([...root.querySelectorAll<HTMLButtonElement>(".rsk .rcl-loosen button")][0], "loosen").click(); });
    expect(results()).toEqual(["Open again: Reader, q3-report.pdf"]);
    expect(cell(0).getAttribute("data-level")).toBe("maybe");
    await act(async () => { must([...root.querySelectorAll<HTMLButtonElement>(".rsk .rcl-loosened button")][0], "put back").click(); });
    expect(results()).toEqual([]);
    // Not it hides a result for this sketch.
    await act(async () => { chip("rsk-kind", "A PDF").click(); });
    await act(async () => { must(root.querySelector<HTMLButtonElement>('.rsk .rcl-opt button[aria-label^="Not it"]'), "not it").click(); });
    expect(results()).toEqual([]);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
  });

  it("from the floating palette, the main window opens it", async () => {
    labRecall.value = false;
    const client = await import("../api/client");
    const settings = vi.spyOn(client.api, "coreSettings").mockResolvedValue({ labs: { recall: true } } as never);
    await open("the pdf left of notes", true);
    expect(labRecall.value).toBe(true);
    await open("the pdf left of notes", true);
    await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
    expect(root.querySelector(".rsk")).not.toBeNull();
    await key(must(root.querySelector(".rsk .rcl-list"), "list"), "Enter");
    await flush();
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    const bridge = await import("../state/desktopBridge");
    // The command carries the sentence saying why (state/recallWhy.ts) after a "#".
    expect(bridge.dispatchPalettePayload).toHaveBeenCalledWith({ kind: "command", command: expect.stringMatching(/^recall:thing:rc1\/0(#|$)/) });
    settings.mockRestore();
  });
});
