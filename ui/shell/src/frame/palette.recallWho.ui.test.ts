// @vitest-environment happy-dom
// Who, in the sketch (Half-remembered, labs.recall): the Who row offers Me, the Agent and the apps that sent something kept in
// the layout record; a maybe only reorders and says it in the reason, a sure one leaves out the rest; typed words ("from
// the Agent") seed it. Nothing opens until a press, and then beside the pane you are in, with Undo.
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
const NAMES: Record<string, string> = { "dev.mini.agent": "Agent", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.browser": "Browser" };
const SENT = "https://atlas.example.com/plan", MINE = "https://news.example.org/today";
const must = <T>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
// Three hours ago: a page the Agent sent (the host stamped `from` on its intent) left of Notes. An hour ago: a page the person
// opened left of Notes.
const seed = () => {
  let r: RecallRecord = emptyRecall;
  const ls: { l: ShellLayout; at: number; id: string }[] = [
    { l: { mode: 2, items: [{ id: "w", appId: "dev.mini.browser", viewId: "main", slot: "pane", params: { url: SENT, intent: "open.url", from: "dev.mini.agent", data: { url: SENT } } }, { id: "n", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] }, at: Date.now() - 3 * 3_600_000, id: "rc1" },
    { l: { mode: 2, items: [{ id: "w", appId: "dev.mini.browser", viewId: "main", slot: "pane", params: { url: MINE } }, { id: "n", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] }, at: Date.now() - 3_600_000, id: "rc2" },
  ];
  for (const x of ls) {
    const e = must(captureRecall(x.l, { maxCols: 3, now: x.at, where: { workspace: "" }, who: true, name: (i) => NAMES[i.appId] ?? i.appId, id: x.id }), "entry");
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
  apps.value = [app("dev.mini.agent", "Agent"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal"), app("dev.mini.browser", "Browser")];
  layout.value = { mode: 1, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }] };
  layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  paletteOpen.value = false; paletteSeed.value = ""; labRecall.value = false; apps.value = []; layout.value = { mode: 1, items: [] };
  __resetRecallForTests(); vi.unstubAllGlobals(); vi.clearAllMocks(); vi.useRealTimers();
});

const why = () => [...root.querySelectorAll<HTMLElement>(".rsk .rcl-opt .why")].map((o) => o.textContent ?? "");
async function sketch(query = "layouts i had") {
  await open(query);
  await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
  const mode = [...root.querySelectorAll<HTMLButtonElement>(".rcl-modes button")].find((b) => b.textContent === "Sketch where it was");
  if (mode) await act(async () => { mode.click(); });
  expect(root.querySelector(".rsk")).not.toBeNull();
}

describe("Half-remembered: who, in the sketch", () => {
  it("offers Me and the Agent; a maybe reorders and says so, a sure one filters; a press opens it beside, with Undo", async () => {
    labRecall.value = true;
    await sketch();
    const who = [...root.querySelectorAll<HTMLButtonElement>('[data-group="rsk-who"] .rcl-chip')].map((b) => b.textContent);
    expect(who).toEqual(["Me", "The Agent"]);
    // Notes on the right of the thing: both pages, the newer first.
    await act(async () => { chip("rsk-brush", "Notes").click(); });
    await act(async () => { cell(1).click(); });
    expect(results()).toEqual(["Open again: Browser, news.example.org", "Open again: Browser, atlas.example.com"]);
    // The Agent sent it, maybe: the Agent's page first, saying so; the other still shows, saying what it missed.
    await act(async () => { chip("rsk-who", "The Agent").click(); });
    expect(results()).toEqual(["Open again: Browser, atlas.example.com", "Open again: Browser, news.example.org"]);
    expect(why()[0]).toMatch(/, from the Agent$/);
    expect(why()[1]).toContain("Missed: you opened it, not the Agent");
    // Sure: only the Agent's page, and the How sure row names it.
    await key(chip("rsk-who", "The Agent"), "s");
    expect(chip("rsk-who", "The Agent").getAttribute("data-level")).toBe("sure");
    expect(results()).toEqual(["Open again: Browser, atlas.example.com"]);
    expect(why()[0]).toContain("Sure: from the Agent");
    expect(chip("rsk-sure", "The Agent").getAttribute("aria-pressed")).toBe("true");
    // Me instead: the clue keeps its level, so only the person's own page.
    await act(async () => { chip("rsk-who", "Me").click(); });
    expect(chip("rsk-who", "Me").getAttribute("data-level")).toBe("sure");
    expect(results()).toEqual(["Open again: Browser, news.example.org"]);
    expect(why()[0]).toContain("Sure: you opened it");
    // Nothing changed until the press.
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    await key(must(root.querySelector(".rsk .rcl-list"), "list"), "Enter");
    await flush();
    const cols = columns(layout.value);
    expect(cols.map((c) => c.appId)).toEqual(["dev.mini.term", "dev.mini.browser"]);
    expect(cols[1]?.params).toEqual({ url: MINE });
    const t = must(toasts.value.find((x) => x.text.startsWith("Opened Browser")), "toast");
    expect(t.action).toBe("Undo");
    act(() => { must(t.onAction, "undo")(); });
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
  });

  it("typed words seed the Who row, sure when typed so, and the sender is not read as the neighbour", async () => {
    labRecall.value = true;
    await sketch("the page definitely from the agent left of notes");
    expect(chip("rsk-who", "The Agent").getAttribute("aria-pressed")).toBe("true");
    expect(chip("rsk-who", "The Agent").getAttribute("data-level")).toBe("sure");
    expect(cell(1).getAttribute("aria-label")).toMatch(/^In the middle: Notes/);
    expect(results()).toEqual(["Open again: Browser, atlas.example.com"]);
  });
});
