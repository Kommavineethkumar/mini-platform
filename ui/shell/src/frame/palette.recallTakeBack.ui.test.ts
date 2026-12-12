// @vitest-environment happy-dom
// Half-remembered, take back a Not it (labs.recall; command.html#recall: "a wrong guess teaches Mini which clue to relax",
// and "every result says which clues matched"). Right after a Not it in the clue form or the sketch, Undo shows the result
// again with its mark as it was. A result said Not it in an earlier search says so on the clue form, the sketch and the
// palette's typed rows, and Take back (a button, or T in the lists) takes the mark off this device, with Undo in the lists.
// Nothing is restored, opened, fetched or sent.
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
const opts = (sel: string) => [...root.querySelectorAll<HTMLElement>(`${sel} .rcl-opt`)].map((o) => ({ el: o, a: o.querySelector(".a")?.textContent ?? "", why: o.querySelector(".why")?.textContent ?? "" }));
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

describe("Half-remembered: take back a Not it", () => {
  it("a typed Open again row says it was said Not it before, and Take back lets it rank first again", async () => {
    await open(Q);
    const before = thingRows();
    const top = must(before[0], "top row");
    await select(`Open again: ${top}`);
    await press(`.pal-detail [aria-label="Not it: ${top}"]`);
    expect(Object.keys(thingMarks())).toHaveLength(1);

    await reopen(Q);
    expect(thingRows()[0]).not.toBe(top);
    const marked = must(option(`Open again: ${top}`), "marked row");
    expect(marked.textContent).toContain("You said Not it before.");
    expect(palRows("Open again: ").filter((o) => o.textContent?.includes("You said Not it before."))).toHaveLength(1);
    await select(`Open again: ${top}`);
    expect(root.querySelector(".pal-detail .pal-recall-notit")?.textContent).toContain("You said Not it before, so it ranks lower.");
    await press(`.pal-detail [aria-label="Take back Not it: ${top}"]`);
    expect(thingMarks()).toEqual({});
    expect(localStorage.getItem(THING_NOT_IT_KEY)).toBeNull();
    expect(root.querySelector(".pal-recall-forgot")?.textContent).toContain(`Took back your Not it on ${top}. It ranks as before.`);
    expect(thingRows()).toEqual(before);
    expect(option(`Open again: ${top}`)?.textContent).not.toContain("You said Not it before.");
    // Nothing opened.
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
  });

  it("in the sketch, Undo right after Not it shows the thing again with no mark kept", async () => {
    await open(Q);
    await select(`Open again: ${must(thingRows()[0], "top")}`);
    await key(field(), "Tab");
    const first = must(opts(".rsk")[0], "first sketch result").a;
    const label = first.replace("Open again: ", "");
    await press(`.rsk .rcl-opt [aria-label="Not it: ${label}"]`);
    expect(opts(".rsk").map((x) => x.a)).not.toContain(first);
    expect(Object.keys(thingMarks())).toHaveLength(1);
    expect(root.querySelector(".rsk-takeback")?.textContent).toContain("Pressed it by mistake? Undo shows it again.");
    await press(`.rsk-takeback [aria-label="Undo Not it: ${label}"]`);
    expect(opts(".rsk")[0]?.a).toBe(first);
    expect(opts(".rsk")[0]?.why).not.toContain("You said Not it before.");
    expect(thingMarks()).toEqual({});
    expect(root.querySelector(".rsk .rcl-count")?.textContent).toContain(`Undid Not it on ${label}. It shows here again.`);
    expect(root.querySelector(".rsk-takeback")).toBeNull();
  });

  it("in the sketch, T takes back a Not it from an earlier search, and Undo puts it back", async () => {
    await open(Q);
    const top = must(thingRows()[0], "top");
    await select(`Open again: ${top}`);
    await press(`.pal-detail [aria-label="Not it: ${top}"]`);
    await reopen(Q);
    await select(`Open again: ${must(thingRows()[0], "new top")}`);
    await key(field(), "Tab");
    const marked = must(opts(".rsk").find((x) => x.a === `Open again: ${top}`), "marked result");
    expect(marked.why).toContain("You said Not it before.");
    expect(marked.el.querySelector(`[aria-label="Take back Not it: ${top}"]`)).not.toBeNull();
    // Select it, then T on the list.
    await act(async () => { marked.el.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
    expect(root.querySelector(".rsk")?.querySelector(".rcl-foot")?.textContent).toContain("take back");
    await key(must(root.querySelector(".rsk .rcl-list"), "list"), "t");
    expect(thingMarks()).toEqual({});
    expect(opts(".rsk")[0]?.a).toBe(`Open again: ${top}`);
    expect(root.querySelector(".rsk .rcl-count")?.textContent).toContain(`Took back your Not it on ${top}. It ranks as before.`);
    await press(`.rsk-takeback [aria-label="Undo take back: ${top}"]`);
    expect(Object.values(thingMarks())).toEqual([expect.objectContaining({ n: 1 })]);
    expect(opts(".rsk").find((x) => x.a === `Open again: ${top}`)?.why).toContain("You said Not it before.");
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
  });

  it("in Layouts I had, Undo after Not it shows the layout again, and Take back clears a mark from before", async () => {
    await open("layouts i had");
    await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
    const names = () => opts(".rcl").map((x) => x.a);
    expect(names()).toContain("Browser, Notes");
    await press('.rcl-opt [aria-label="Not it: Browser, Notes"]');
    expect(names()).not.toContain("Browser, Notes");
    expect(Object.keys(layoutMarks())).toHaveLength(1);
    await press('.rcl-takeback [aria-label="Undo Not it: Browser, Notes"]');
    expect(names()).toContain("Browser, Notes");
    expect(layoutMarks()).toEqual({});

    // Said again, then read in a later search: it says so, and Take back clears it.
    await press('.rcl-opt [aria-label="Not it: Browser, Notes"]');
    await reopen("layouts i had");
    await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
    const marked = must(opts(".rcl").find((x) => x.a === "Browser, Notes"), "marked layout");
    expect(marked.why).toContain("You said Not it before.");
    await press('.rcl-opt [aria-label="Take back Not it: Browser, Notes"]');
    expect(layoutMarks()).toEqual({});
    expect(opts(".rcl").find((x) => x.a === "Browser, Notes")?.why ?? "").not.toContain("You said Not it before.");
    expect(root.querySelector(".rcl .rcl-count")?.textContent).toContain("Took back your Not it on Browser, Notes. It ranks as before.");
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
  });

  it("a typed Layouts I had row says it was said Not it before, and Take back clears the mark", async () => {
    await open("browser notes");
    await select("Bring back this layout: Browser, Notes");
    await press('.pal-detail [aria-label="Not it: Browser, Notes"]');
    await reopen("browser notes");
    const row = must(option("Bring back this layout: Browser, Notes"), "row");
    expect(row.textContent).toContain("You said Not it before.");
    await select("Bring back this layout: Browser, Notes");
    await press('.pal-detail [aria-label="Take back Not it: Browser, Notes"]');
    expect(layoutMarks()).toEqual({});
    expect(option("Bring back this layout: Browser, Notes")?.textContent).not.toContain("You said Not it before.");
    expect(root.querySelector(".pal-detail [aria-label=\"Take back Not it: Browser, Notes\"]")).toBeNull();
  });

  it("offers no Take back and keeps nothing with the lab off", async () => {
    labRecall.value = false;
    await open(Q);
    expect(thingRows()).toEqual([]);
    expect(root.querySelector('[aria-label^="Take back Not it"]')).toBeNull();
    expect(localStorage.getItem(THING_NOT_IT_KEY)).toBeNull();
  });
});
