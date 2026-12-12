// @vitest-environment happy-dom
// Half-remembered, Not it on a thing remembered between searches (labs.recall; command.html#recall: "a wrong guess teaches
// Mini which clue to relax"). Not it on a typed "Open again" row, or on a sketch result, keeps a mark on this device by the
// thing's fingerprint (never its name). The next search lists the thing lower, never leaves it out, and the sketch's line
// says "You said Not it before." Nothing opens; nothing is fetched or sent.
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
import { THING_NOT_IT_KEY } from "../state/recallThingNotIt";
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
// Three tables, each left of a note, the newest last.
const FILES = ["budget-q2.csv", "budget-q3.csv", "budget-q3-final.csv"];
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
const Q = "the budget table left of notes";

let root: HTMLElement;
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "palette field");
const rows = () => [...root.querySelectorAll<HTMLElement>('.pal-list [role="option"]')].map((o) => o.textContent ?? "").filter((t) => t.includes("Open again: "))
  .map((t) => must(/Open again: (Files, [\w.-]+\.csv)/.exec(t)?.[1], "row label"));
const option = (label: string) => [...root.querySelectorAll<HTMLElement>('.pal-list [role="option"]')].find((o) => o.textContent?.includes(`Open again: ${label}`));
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const sketchRows = () => [...root.querySelectorAll<HTMLElement>(".rsk .rcl-opt")].map((o) => ({ a: o.querySelector(".a")?.textContent ?? "", why: o.querySelector(".why")?.textContent ?? "" }));
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
const kept = () => JSON.parse(localStorage.getItem(THING_NOT_IT_KEY) ?? "{}") as Record<string, { n: number }>;
async function open(query: string) {
  act(() => render(h(Palette, {}), root));
  await flush();
  const el = field(); el.value = query;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
}
const select = async (label: string) => { await act(async () => { must(option(label), label).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); }); };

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

describe("Half-remembered: Not it on a thing is remembered between searches", () => {
  it("a typed row's Not it lists the thing lower next time, never leaves it out, and keeps no name", async () => {
    await open(Q);
    const before = rows();
    expect(before).toHaveLength(3);
    const top = must(before[0], "top row");
    await select(top);
    expect(root.querySelector(".pal-detail .pal-recall-notit")?.textContent).toContain("It ranks lower next time.");
    await act(async () => { must(root.querySelector<HTMLButtonElement>(`.pal-detail [aria-label="Not it: ${top}"]`), "Not it").click(); });
    expect(Object.values(kept())).toEqual([expect.objectContaining({ n: 1 })]);
    expect(localStorage.getItem(THING_NOT_IT_KEY)).not.toContain("budget");

    // A fresh search with the same words: still listed, no longer first.
    act(() => render(null, root));
    await open(Q);
    const after = rows();
    expect(after.slice().sort()).toEqual(before.slice().sort());
    expect(after[0]).not.toBe(top);
    expect(after.indexOf(top)).toBeGreaterThan(0);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);

    // The sketch drawn from the same words ranks it lower too, and its line says why.
    await select(must(after[0], "new top"));
    await key(field(), "Tab");
    const sk = sketchRows();
    expect(sk.length).toBe(3);
    expect(sk[0]?.a).not.toBe(`Open again: ${top}`);
    const said = must(sk.find((x) => x.a === `Open again: ${top}`), "marked thing in the sketch");
    expect(said.why).toContain("You said Not it before.");
    expect(sk.filter((x) => x.why.includes("You said Not it before."))).toHaveLength(1);
  });

  it("the sketch's Not it is kept too, and the typed rows list that thing lower next time", async () => {
    await open(Q);
    const before = rows();
    await select(must(before[0], "top row"));
    await key(field(), "Tab");
    const first = must(sketchRows()[0], "first sketch result").a;
    const btn = must([...root.querySelectorAll<HTMLElement>(".rsk .rcl-opt")].find((o) => o.querySelector(".a")?.textContent === first)
      ?.querySelector<HTMLButtonElement>('button[aria-label^="Not it"]'), "Not it in the sketch");
    await act(async () => { btn.click(); });
    expect(root.querySelector(".rsk")?.textContent).toContain("Not it, noted. It is hidden here and will rank lower next time.");
    expect(Object.keys(kept())).toHaveLength(1);
    expect(sketchRows().map((x) => x.a)).not.toContain(first);

    act(() => render(null, root));
    await open(Q);
    const label = first.replace("Open again: ", "");
    expect(rows()).toContain(label);
    expect(rows()[0]).not.toBe(label);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
  });

  it("keeps nothing with the lab off", async () => {
    labRecall.value = false;
    await open(Q);
    expect(rows()).toEqual([]);
    expect(localStorage.getItem(THING_NOT_IT_KEY)).toBeNull();
  });
});
