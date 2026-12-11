// @vitest-environment happy-dom
// Half-remembered, Not it loosens a clue in the clue form (labs.recall; command.html#recall: "Not it loosens your weakest
// clue instead of starting over"). After "Not it" on a "Layouts I had" result, while layouts are still left, one line
// offers to make the sure clue that adds the most layouts a maybe. Nothing changes before the person's press; the press
// loosens it, with Put it back, and nothing is restored until a layout is picked.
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
const offer = () => root.querySelector<HTMLElement>(".rcl .rcl-notit");
const notIt = (label: string) => must(root.querySelector<HTMLButtonElement>(`.rcl-opt [aria-label="Not it: ${label}"]`), `Not it on ${label}`);
const count = () => root.querySelector(".rcl-count")?.textContent ?? "";
async function openForm() {
  act(() => render(h(Palette, {}), root));
  await flush();
  const el = field(); el.value = "layouts i had";
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
  await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
}
async function sureOfNotesYesterday() {
  await act(async () => { chip("rcl-apps", "Notes").click(); });
  await act(async () => { chip("rcl-when", "Yesterday").click(); });
  await act(async () => { chip("rcl-sure", "Notes").click(); });
  await act(async () => { chip("rcl-sure", "Yesterday").click(); });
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

describe("Half-remembered: Not it loosens a clue in Layouts I had", () => {
  it("offers the clue to loosen after Not it, loosens only on the press, and Put it back restores it", async () => {
    await openForm();
    await sureOfNotesYesterday();
    expect(results().sort()).toEqual(["Browser, Notes", "Terminal, Notes"]);
    expect(offer()).toBeNull();
    await act(async () => { notIt("Browser, Notes").click(); });
    expect(results()).toEqual(["Terminal, Notes"]);
    const line = must(offer(), "Not it offer");
    expect(line.textContent).toContain("Not that one? Make “yesterday” a maybe and 2 more layouts fit.");
    // Nothing changed before the press.
    expect(chip("rcl-sure", "Yesterday").getAttribute("aria-pressed")).toBe("true");
    const btn = must(line.querySelector("button"), "loosen");
    expect(btn.textContent).toBe("Make it a maybe");
    await act(async () => { btn.click(); });
    expect(results()).toEqual(["Terminal, Notes", "Notes, Files", "Notes, Browser, Terminal"]);
    expect(chip("rcl-sure", "Yesterday").getAttribute("aria-pressed")).toBe("false");
    expect(chip("rcl-sure", "Notes").getAttribute("aria-pressed")).toBe("true");
    expect(count()).toContain("Made “yesterday” a maybe.");
    expect(offer()).toBeNull();
    // Nothing was restored.
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    const back = must([...root.querySelectorAll<HTMLButtonElement>(".rcl .rcl-loosened button")].find((b) => b.textContent === "Put it back"), "put back");
    await act(async () => { back.click(); });
    expect(results()).toEqual(["Terminal, Notes"]);
    expect(chip("rcl-sure", "Yesterday").getAttribute("aria-pressed")).toBe("true");
    // The offer does not come back by itself after Put it back.
    expect(offer()).toBeNull();
  });

  it("offers nothing for maybe clues, and goes away when the clues change", async () => {
    await openForm();
    await act(async () => { chip("rcl-apps", "Notes").click(); });
    await act(async () => { chip("rcl-when", "Yesterday").click(); });
    await act(async () => { notIt("Notes, Files").click(); });
    // Every clue is a maybe: Not it only hides.
    expect(offer()).toBeNull();
    await act(async () => { chip("rcl-sure", "Notes").click(); });
    await act(async () => { notIt("Terminal, Notes").click(); });
    expect(must(offer(), "offer").textContent).toContain("Not that one? Make “Notes” a maybe and 1 more layout fits.");
    // Changing a clue by hand takes the offer away.
    await act(async () => { chip("rcl-when", "Yesterday").click(); });
    expect(offer()).toBeNull();
  });
});
