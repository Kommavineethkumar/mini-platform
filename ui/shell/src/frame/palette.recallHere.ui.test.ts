// @vitest-environment happy-dom
// Open here (Half-remembered, labs.recall): the hub's "the answer reopens in the pane you are in". Shift+Return on a
// "Things I had" row, or "Open here" (or Shift+Return) in the sketch, opens the thing in the focused column's place, at its
// width, and Undo on the toast brings that pane back. A pane lent view only, the dock or no focused column is never
// replaced: it opens beside and the toast says why. Nothing opens without the press, and nothing with the lab off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, paletteOpen, paletteSeed, toasts, winW } from "../state/store";
import { columns, type ShellLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { usageInfo } from "../state/usage";
import { labRecall } from "../state/labs";
import { lockedPanes, setLockedPanes } from "../state/paneLocks";
import { RECALL_KEY, captureRecall, emptyRecall, noteRecall } from "../state/layoutRecall";
import { __resetRecallForTests } from "../state/layoutRecallStore";
import { runCommand } from "./commands";
import { Palette } from "./Palette";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), invoke: async () => ({ status: "ok", invocation: "i", output: {} }), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
const NAMES: Record<string, string> = { "dev.mini.reader": "Reader", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.browser": "Browser" };
const PDF = "/Users/me/Downloads/q3-report.pdf";
const must = <T>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
// Two hours ago: the PDF left of Notes.
const seed = () => {
  const at = Date.now() - 2 * 3_600_000;
  const l: ShellLayout = { mode: 2, items: [{ id: "p", appId: "dev.mini.reader", viewId: "main", slot: "pane", params: { path: PDF } }, { id: "n", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] };
  const e = must(captureRecall(l, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: "rc1" }), "entry");
  localStorage.setItem(RECALL_KEY, JSON.stringify(noteRecall(emptyRecall, e, at)));
};
// The person's screen: Browser on the left (focused, a third wide), the Terminal on the right, Notes in the dock.
const SCREEN: ShellLayout = {
  mode: 2,
  items: [
    { id: "w", appId: "dev.mini.browser", viewId: "main", slot: "pane", size: 1, params: { url: "https://atlas.example.com/plan" } },
    { id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane", size: 2 },
    { id: "d", appId: "dev.mini.notes", viewId: "main", slot: "dock", size: 200 },
  ],
};

let root: HTMLElement;
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "palette field");
const option = (text: string) => [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes(text));
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const key = async (el: Element, k: string, shiftKey = false) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true, cancelable: true })); }); };
const ids = () => columns(layout.value).map((c) => c.id);
const appsOnScreen = () => columns(layout.value).map((c) => c.appId);
async function open(query: string, standalone = false) {
  act(() => render(h(Palette, standalone ? { standalone: true } : {}), root));
  await flush();
  const el = field(); el.value = query;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
}
async function selectThingRow() {
  const row = must(option("Open again: Reader, q3-report.pdf"), "things row");
  await act(async () => { row.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 9, 12, 0));
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  __resetRecallForTests();
  seed();
  winW.value = 1400;
  apps.value = [app("dev.mini.reader", "Reader"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal"), app("dev.mini.browser", "Browser")];
  layout.value = SCREEN;
  focusedId.value = "w";
  setLockedPanes(new Set());
  layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  paletteOpen.value = false; paletteSeed.value = ""; labRecall.value = false; apps.value = []; layout.value = { mode: 1, items: [] };
  focusedId.value = null; lockedPanes.value = new Set();
  __resetRecallForTests(); vi.unstubAllGlobals(); vi.clearAllMocks(); vi.useRealTimers();
});

describe("Half-remembered: open here", () => {
  it("does nothing with the lab off", () => {
    expect(runCommand("recallThing:rc1/0@here")).toBe(false);
    expect(runCommand("recall:thing:rc1/0@here")).toBe(false);
    expect(layout.value).toBe(SCREEN);
  });

  it("Shift+Return on a Things I had row opens it in the focused pane's place, at its width, and Undo brings the pane back", async () => {
    labRecall.value = true;
    await open("the pdf left of notes");
    await selectThingRow();
    // The row's hint names both ways before anything is pressed.
    expect(root.querySelector(".rcl-hint")?.textContent).toContain("opens it here, in that pane's place");
    expect(layout.value).toBe(SCREEN);
    await key(field(), "Enter", true);
    await flush();
    const cols = columns(layout.value);
    expect(cols.map((c) => c.appId)).toEqual(["dev.mini.reader", "dev.mini.term"]);
    expect(cols[0]?.params).toEqual({ path: PDF });
    expect(cols[0]?.size).toBe(1);
    expect(focusedId.value).toBe(cols[0]?.id);
    // The dock is left as it was.
    expect(layout.value.items.find((i) => i.slot === "dock")?.id).toBe("d");
    const t = must(toasts.value.find((x) => x.text.startsWith("Opened Reader, q3-report.pdf here, in place of Browser")), "toast");
    expect(t.action).toBe("Undo");
    act(() => { must(t.onAction, "undo")(); });
    expect(ids()).toEqual(["w", "t"]);
    expect(columns(layout.value)[0]?.params).toEqual({ url: "https://atlas.example.com/plan" });
  });

  it("plain Return still opens it beside", async () => {
    labRecall.value = true;
    await open("the pdf left of notes");
    await selectThingRow();
    await key(field(), "Enter");
    await flush();
    expect(appsOnScreen()).toEqual(["dev.mini.browser", "dev.mini.term", "dev.mini.reader"]);
    expect(toasts.value.some((x) => x.text.startsWith("Opened Reader, q3-report.pdf, from"))).toBe(true);
  });

  it("Open here in the sketch, and Shift+Return there, replace the focused pane", async () => {
    labRecall.value = true;
    focusedId.value = "t";
    await open("the pdf left of notes");
    await selectThingRow();
    await key(field(), "Tab");
    expect(root.querySelector(".rsk")).not.toBeNull();
    expect(root.querySelector(".rsk .rcl-foot")?.textContent).toContain("open here");
    const here = must(root.querySelector<HTMLButtonElement>('.rsk .rcl-opt button[aria-label^="Open here"]'), "open here");
    expect(layout.value).toBe(SCREEN);
    await act(async () => { here.click(); });
    await flush();
    expect(appsOnScreen()).toEqual(["dev.mini.browser", "dev.mini.reader"]);
    expect(columns(layout.value)[1]?.size).toBe(2);
    expect(toasts.value.some((x) => x.text.startsWith("Opened Reader, q3-report.pdf here, in place of Terminal"))).toBe(true);

    // Shift+Return on the sketch's list does the same.
    layout.value = SCREEN; focusedId.value = "t"; toasts.value = [];
    await open("the pdf left of notes");
    await selectThingRow();
    await key(field(), "Tab");
    await key(must(root.querySelector(".rsk .rcl-list"), "list"), "Enter", true);
    await flush();
    expect(appsOnScreen()).toEqual(["dev.mini.browser", "dev.mini.reader"]);
  });

  it("a pane lent view only is never replaced: it opens beside and says why", async () => {
    labRecall.value = true;
    setLockedPanes(new Set(["w"]));
    await act(async () => { expect(runCommand("recallThing:rc1/0@here")).toBe(true); });
    await flush();
    expect(appsOnScreen()).toEqual(["dev.mini.browser", "dev.mini.term", "dev.mini.reader"]);
    expect(toasts.value.some((x) => x.text.includes("lent to you view only, so it opened beside it"))).toBe(true);
  });

  it("with the focus in the dock it opens beside and says why", async () => {
    labRecall.value = true;
    focusedId.value = "d";
    await act(async () => { runCommand("recallThing:rc1/0@here"); });
    await flush();
    expect(appsOnScreen()).toEqual(["dev.mini.browser", "dev.mini.term", "dev.mini.reader"]);
    expect(layout.value.items.find((i) => i.slot === "dock")?.id).toBe("d");
    expect(toasts.value.some((x) => x.text.includes("No pane had the focus, so it opened beside."))).toBe(true);
  });

  it("the same thing already open is only focused", async () => {
    labRecall.value = true;
    layout.value = { mode: 2, items: [{ id: "w", appId: "dev.mini.browser", viewId: "main", slot: "pane" }, { id: "r", appId: "dev.mini.reader", viewId: "main", slot: "pane", params: { path: PDF } }] };
    const before = layout.value;
    await act(async () => { runCommand("recallThing:rc1/0@here"); });
    await flush();
    expect(layout.value).toBe(before);
    expect(focusedId.value).toBe("r");
  });

  it("from the floating palette, Shift+Return hands the main window the here command", async () => {
    labRecall.value = false;
    const client = await import("../api/client");
    const settings = vi.spyOn(client.api, "coreSettings").mockResolvedValue({ labs: { recall: true } } as never);
    await open("the pdf left of notes", true);
    await open("the pdf left of notes", true);
    await selectThingRow();
    await key(field(), "Enter", true);
    await flush();
    expect(layout.value).toBe(SCREEN);
    const bridge = await import("../state/desktopBridge");
    expect(bridge.dispatchPalettePayload).toHaveBeenCalledWith({ kind: "command", command: expect.stringMatching(/^recallThing:rc1\/0@here(#|$)/) }); // with the sentence saying why after @here (state/recallWhy.ts)
    settings.mockRestore();
  });
});
