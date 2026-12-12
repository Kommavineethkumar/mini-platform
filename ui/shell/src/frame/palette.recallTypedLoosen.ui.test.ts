// @vitest-environment happy-dom
// Half-remembered, a typed Layouts I had search that nothing fits for sure (labs.recall; command.html#recall; SRC-18). The
// palette shows one row naming the clue the clue form will offer to loosen and how many layouts come back. The row only
// opens the form; the clue changes on the person's press there, with Put it back, and nothing is restored until a pick.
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
const chip = (group: string, text: string) => must([...root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)].find((b) => b.textContent?.startsWith(text)), `chip ${text}`);
const results = () => [...root.querySelectorAll<HTMLElement>(".rcl .rcl-opt")].map((o) => o.querySelector(".a")?.textContent ?? "");
const count = () => root.querySelector(".rcl-count")?.textContent ?? "";
async function typeQuery(text: string) {
  act(() => render(h(Palette, {}), root));
  await flush();
  const el = field(); el.value = text;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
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

describe("Half-remembered: a typed search that nothing fits for sure", () => {
  it("names the clue to loosen, opens the form on a press, and loosens only on the press there", async () => {
    await typeQuery("definitely terminal, definitely today");
    expect([...root.querySelectorAll('[role="option"]')].some((o) => o.textContent?.includes("Bring back this layout"))).toBe(false);
    const row = must(option("Nothing fits “today” for sure"), "loosen row");
    expect(row.textContent).toContain("As a maybe, 3 layouts come back. Open the form to loosen it");
    // Nothing changed or was restored by showing the row.
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    await act(async () => { row.click(); });
    await flush();
    // The form opens on the same words, with the same clue offered.
    expect(results()).toEqual([]);
    const empty = must(root.querySelector<HTMLElement>(".rcl .rcl-empty.rcl-loosen"), "form offer");
    expect(empty.textContent).toContain("Nothing left. Loosen “today”?");
    expect(chip("rcl-sure", "Terminal").getAttribute("aria-pressed")).toBe("true");
    expect(chip("rcl-sure", "Today").getAttribute("aria-pressed")).toBe("true");
    const btn = must(empty.querySelector("button"), "loosen");
    expect(btn.textContent).toBe("Make it a maybe");
    await act(async () => { btn.click(); });
    expect(results()).toHaveLength(3);
    expect(chip("rcl-sure", "Today").getAttribute("aria-pressed")).toBe("false");
    expect(count()).toContain("Made “today” a maybe.");
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    const back = must([...root.querySelectorAll<HTMLButtonElement>(".rcl .rcl-loosened button")].find((b) => b.textContent === "Put it back"), "put back");
    await act(async () => { back.click(); });
    expect(results()).toEqual([]);
    expect(chip("rcl-sure", "Today").getAttribute("aria-pressed")).toBe("true");
  });

  it("shows no such row when something fits, or with the lab off", async () => {
    await typeQuery("definitely terminal");
    expect(option("for sure")).toBeUndefined();
    expect(option("Bring back this layout")).toBeDefined();
    act(() => render(null, root));
    labRecall.value = false;
    await typeQuery("definitely terminal, definitely today");
    expect(option("Nothing fits")).toBeUndefined();
  });
});
