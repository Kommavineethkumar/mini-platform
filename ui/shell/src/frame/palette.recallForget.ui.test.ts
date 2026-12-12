// @vitest-environment happy-dom
// Half-remembered, Forget this layout in the clue form (labs.recall; command.html#recall: the history's clear-all, one
// layout at a time). Forget on a "Layouts I had" result, or Shift+Delete, takes that layout out of the record on this
// device, says so, and offers Undo while the form is open. Nothing is restored, and nothing goes before the press.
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
const NAMES: Record<string, string> = { "dev.mini.browser": "Browser", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.files": "Files" };
const must = <T>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
const at = (d: number, hour: number) => new Date(2026, 11, d, hour, 0).getTime();
const lay = (...ids: string[]): ShellLayout => ({ mode: ids.length as ShellLayout["mode"], items: ids.map((a, k) => ({ id: `p${k}`, appId: `dev.mini.${a}`, viewId: "main", slot: "pane" as const })) });
const seed = () => {
  let r: RecallRecord = emptyRecall;
  // Oldest first, as the record is kept. Today is 9 December.
  ([[lay("notes", "browser", "term"), at(4, 10)], [lay("browser", "notes"), at(8, 10)], [lay("term", "notes"), at(8, 14)], [lay("browser", "term"), at(8, 16)], [lay("notes", "files"), at(9, 10)]] as const)
    .forEach(([l, t], k) => {
      const e = must(captureRecall(l, { maxCols: 3, now: t, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` }), "entry");
      r = noteRecall(r, e, t);
    });
  localStorage.setItem(RECALL_KEY, JSON.stringify(r));
};

let root: HTMLElement;
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "palette field");
const option = (text: string) => [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes(text));
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const results = () => [...root.querySelectorAll<HTMLElement>(".rcl .rcl-opt")].map((o) => o.querySelector(".a")?.textContent ?? "");
const forgetBtn = (label: string) => must(root.querySelector<HTMLButtonElement>(`.rcl-opt [aria-label="Forget this layout: ${label}"]`), `Forget on ${label}`);
const kept = () => (JSON.parse(localStorage.getItem(RECALL_KEY) ?? "{\"entries\":[]}").entries as { panes: { appId: string }[] }[]).map((e) => e.panes.map((p) => p.appId.replace("dev.mini.", "")).join("+"));
const count = () => root.querySelector(".rcl-count")?.textContent ?? "";
async function openForm() {
  act(() => render(h(Palette, {}), root));
  await flush();
  const el = field(); el.value = "layouts i had";
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
  await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 9, 15, 0));
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  __resetRecallForTests();
  seed();
  labRecall.value = true;
  winW.value = 1400;
  apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal"), app("dev.mini.files", "Files")];
  layout.value = { mode: 1, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }] };
  layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  paletteOpen.value = false; paletteSeed.value = ""; labRecall.value = false; apps.value = []; layout.value = { mode: 1, items: [] };
  localStorage.clear(); __resetRecallForTests(); vi.unstubAllGlobals(); vi.clearAllMocks(); vi.useRealTimers();
});

describe("Half-remembered: Forget this layout in Layouts I had", () => {
  it("forgets only on the press, says so, and Undo puts it back while the form is open", async () => {
    await openForm();
    expect(results()).toContain("Browser, Notes");
    expect(kept()).toContain("browser+notes");
    await act(async () => { forgetBtn("Browser, Notes").click(); });
    expect(results()).not.toContain("Browser, Notes");
    expect(kept()).not.toContain("browser+notes");
    expect(kept()).toHaveLength(4);
    expect(count()).toContain("Forgot Browser, Notes from your layout history.");
    // Nothing was restored.
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    const undo = must(root.querySelector<HTMLButtonElement>('.rcl .rcl-forgot [aria-label="Undo forget: Browser, Notes"]'), "Undo");
    await act(async () => { undo.click(); });
    expect(results()).toContain("Browser, Notes");
    expect(kept()).toContain("browser+notes");
    expect(count()).toContain("Put Browser, Notes back in your layout history.");
    expect(root.querySelector(".rcl .rcl-forgot")).toBeNull();
  });

  it("Shift+Delete forgets the selected layout; Delete alone is still Not it", async () => {
    await openForm();
    const list = must(root.querySelector<HTMLElement>(".rcl .rcl-list"), "list");
    const first = results()[0] ?? "";
    await act(async () => { list.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
    expect(results()).not.toContain(first);
    // Not it only hides it here: it is still kept.
    expect(kept()).toHaveLength(5);
    const second = results()[0] ?? "";
    await act(async () => { list.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", shiftKey: true, bubbles: true })); });
    expect(results()).not.toContain(second);
    expect(kept()).toHaveLength(4);
    expect(count()).toContain(`Forgot ${second} from your layout history.`);
  });

  it("offers no Forget and changes nothing with the lab off", async () => {
    labRecall.value = false;
    const before = localStorage.getItem(RECALL_KEY);
    act(() => render(h(Palette, {}), root));
    await flush();
    const el = field(); el.value = "layouts i had";
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
    expect(option("Layouts I had…")).toBeUndefined();
    expect(root.querySelector(".rcl")).toBeNull();
    expect(localStorage.getItem(RECALL_KEY)).toBe(before);
  });
});
