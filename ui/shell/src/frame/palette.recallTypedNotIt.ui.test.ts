// @vitest-environment happy-dom
// Half-remembered, Not it on the palette's typed "Layouts I had" rows (labs.recall; command.html#recall: "Not it loosens
// your weakest clue instead of starting over"). A selected "Bring back this layout" row has Not it in its detail, and
// Delete at the end of the field does the same: the layout is hidden for this search and marked on this device so it
// ranks lower next time. A line then names what the clue form will offer to loosen; its button only opens the form, which
// keeps the layout hidden and shows the same offer. Nothing is restored, and the clues change only on a press there.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen, paletteSeed, toasts, winW } from "../state/store";
import { columns, type ShellLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { usageInfo } from "../state/usage";
import { labRecall } from "../state/labs";
import { NOT_IT_KEY, RECALL_KEY, captureRecall, emptyRecall, noteRecall, type RecallRecord } from "../state/layoutRecall";
import { __resetRecallForTests } from "../state/layoutRecallStore";
import { Palette } from "./Palette";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), invoke: async () => ({ status: "ok", invocation: "i", output: {} }), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const NAMES: Record<string, string> = { "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.browser": "Browser", "dev.mini.files": "Files" };
const must = <T>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
const v = (id: string, a: string) => ({ id, appId: `dev.mini.${a}`, viewId: "main", slot: "pane" as const });
const lay = (...ids: string[]): ShellLayout => ({ mode: ids.length as ShellLayout["mode"], items: ids.map((a, k) => v(`p${k}`, a)) });
const seed = () => {
  let r: RecallRecord = emptyRecall;
  const now = Date.now();
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const t0 = today.getTime(), H = 3_600_000;
  ([
    [lay("notes", "browser", "term"), t0 - 5 * 24 * H + 10 * H],
    [lay("browser", "notes"), t0 - 14 * H], // yesterday, 10:00
    [lay("term", "notes"), t0 - 10 * H], // yesterday, 14:00
    [lay("browser", "term"), t0 - 8 * H], // yesterday, 16:00
    [lay("notes", "files"), Math.floor((t0 + now) / 2)], // today
  ] as [ShellLayout, number][]).forEach(([l, t], k) => {
    const e = must(captureRecall(l, { maxCols: 3, now: t, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` }), "entry");
    r = noteRecall(r, e, t);
  });
  localStorage.setItem(RECALL_KEY, JSON.stringify(r));
};
const Q = "definitely notes, definitely yesterday";

let root: HTMLElement;
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "palette field");
const option = (text: string) => [...root.querySelectorAll<HTMLElement>('.pal-list [role="option"]')].find((o) => o.textContent?.includes(text));
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const said = () => root.querySelector(".pal-recall-forgot")?.textContent ?? "";
const offer = () => root.querySelector<HTMLElement>(".pal-recall-notit-offer");
const marks = () => JSON.parse(localStorage.getItem(NOT_IT_KEY) ?? "{}") as Record<string, { n: number }>;
async function type(query: string) {
  const el = field(); el.value = query;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
}
async function open(query: string) {
  act(() => render(h(Palette, {}), root));
  await flush();
  await type(query);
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

describe("Half-remembered: Not it on the palette's typed rows", () => {
  it("Not it hides the row for this search, marks it, and names the clue the form will offer to loosen", async () => {
    await open(Q);
    expect(option("Bring back this layout: Terminal, Notes")).toBeDefined();
    await select("Bring back this layout: Browser, Notes");
    expect(offer()).toBeNull();
    const btn = must(root.querySelector<HTMLButtonElement>('.pal-detail [aria-label="Not it: Browser, Notes"]'), "Not it");
    await act(async () => { btn.click(); });
    expect(option("Bring back this layout: Browser, Notes")).toBeUndefined();
    expect(option("Bring back this layout: Terminal, Notes")).toBeDefined();
    expect(said()).toContain("Not it, noted. It is hidden for this search and will rank lower next time.");
    expect(Object.values(marks()).map((m) => m.n)).toEqual([1]);
    expect(must(offer(), "offer").textContent).toContain("Not that one? Make “yesterday” a maybe and 2 more layouts fit.");
    // Nothing was restored, and the palette is still open.
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);

    // The button only opens the form: the layout stays hidden there and the form offers the same loosening.
    await act(async () => { must(offer()?.querySelector<HTMLButtonElement>("button"), "open form").click(); });
    await flush();
    const form = must(root.querySelector<HTMLElement>(".rcl"), "clue form");
    const rows = [...form.querySelectorAll<HTMLElement>(".rcl-opt .a")].map((x) => x.textContent);
    expect(rows).toEqual(["Terminal, Notes"]);
    expect(must(form.querySelector(".rcl-notit"), "form offer").textContent).toContain("Not that one? Make “yesterday” a maybe and 2 more layouts fit.");
    expect(form.querySelector(".rcl-count")?.textContent).toContain("stay hidden here");
    // The clue changes only on the press there.
    await act(async () => { must(form.querySelector<HTMLButtonElement>(".rcl-notit button"), "Make it a maybe").click(); });
    expect([...form.querySelectorAll<HTMLElement>(".rcl-opt .a")].map((x) => x.textContent)).not.toContain("Browser, Notes");
    expect(form.querySelectorAll(".rcl-opt").length).toBe(3);
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
  });

  it("Delete at the end of the field says Not it; elsewhere in the field it edits as ever", async () => {
    await open(Q);
    await select("Bring back this layout: Terminal, Notes");
    field().setSelectionRange(0, 0);
    await key("Delete");
    expect(option("Bring back this layout: Terminal, Notes")).toBeDefined();
    expect(marks()).toEqual({});
    const end = field().value.length;
    field().setSelectionRange(end, end);
    // Shift+Delete is Forget, never Not it.
    await key("Delete", true);
    expect(marks()).toEqual({});
  });

  it("Delete at the end of the field hides it; the offer goes once the words change and comes back on a fresh open", async () => {
    await open(Q);
    await select("Bring back this layout: Terminal, Notes");
    const end = field().value.length;
    field().setSelectionRange(end, end);
    await key("Delete");
    expect(option("Bring back this layout: Terminal, Notes")).toBeUndefined();
    expect(Object.keys(marks())).toHaveLength(1);
    expect(offer()).not.toBeNull();
    await type(`${Q} x`);
    expect(offer()).toBeNull();
    // A fresh palette: nothing is hidden, but the mark stays, so it ranks lower.
    act(() => render(null, root));
    await open(Q);
    expect(option("Bring back this layout: Terminal, Notes")).toBeDefined();
    expect(offer()).toBeNull();
  });

  it("offers no Not it on other rows, and none with the lab off", async () => {
    await open(Q);
    await select("Layouts I had…");
    expect(root.querySelector('.pal-detail [aria-label^="Not it"]')).toBeNull();
    act(() => render(null, root));
    labRecall.value = false;
    await open(Q);
    expect(option("Bring back this layout")).toBeUndefined();
    expect(root.querySelector('[aria-label^="Not it"]')).toBeNull();
    expect(marks()).toEqual({});
  });
});
