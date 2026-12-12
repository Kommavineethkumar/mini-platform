// @vitest-environment happy-dom
// "The bar knows the pane", a number and words at once (Labs: labs.bar, command.html#bar: "Type plain words ... the result
// is previewed in the pane before you commit"). Over Focus, "start 25 on the pricing page" makes one row of Session Start
// with 25 in Minutes and "pricing page" in Title; the pane draws its dry run from both, the line names both, a field the
// person changes keeps their edit, and only the person's press runs it. Nothing with the lab off, over another app's pane,
// or in the floating palette.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ActionInfo } from "@mini/types";
import { apps, focusedId, layout, paletteOpen, winH, winW } from "../state/store";
import { emptyLayout, type ViewItem } from "../state/layout";
import { labBar } from "../state/labs";
import { markReady, registerFrame } from "./bridge";
import { Palette } from "./Palette";

const FOCUS = "dev.mini.focus", NOTES = "dev.mini.notes";
const START: ActionInfo = {
  id: "focus.session.start.v1", title: "Session Start", sideEffect: "local", handler: "worker", appId: FOCUS, appName: "Focus",
  input: { type: "object", properties: { title: { type: "string" }, minutes: { type: "integer", minimum: 15, maximum: 180 } } },
  preview: { kind: "text", template: "Starts a private focus block, 25 minutes unless you give the minutes" },
} as ActionInfo;
const SEARCH: ActionInfo = {
  id: "notes.search.v1", title: "Search notes", sideEffect: "none", handler: "worker", appId: NOTES, appName: "Notes",
  input: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  preview: { kind: "text", template: "Lists notes that contain every word of “{query}”." },
} as ActionInfo;
const HOST_ACTIONS = [START, SEARCH];
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn(async () => ({ status: "ok" })) }));

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "", invoke } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

type Posted = { mini: 1; type: string; seq: number; action?: string; input?: Record<string, unknown>; fields?: string[] };
const fakeWin = () => ({ postMessage: vi.fn() }) as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
const posted = (w: { postMessage: ReturnType<typeof vi.fn> }, type: string) => w.postMessage.mock.calls.map(([m]) => m as Posted).filter((m) => m.type === type);

let root: HTMLElement;
let els: HTMLElement[] = [];
let offs: (() => void)[] = [];
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const input = () => root.querySelector(".pal-head input") as HTMLInputElement;
const selected = () => root.querySelector<HTMLElement>(".pal-item[aria-selected='true']");
const field = (id: string) => root.querySelector(`#pf_${id}`) as HTMLInputElement | null;
const wordsGroup = () => root.querySelector<HTMLElement>("[data-group='bar:words']");
const line = () => root.querySelector<HTMLElement>("[data-bar-words='shown']");
const key = async (k: string) => { act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); }); await flush(); };
const type = async (text: string) => { act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };

const rect = (x: number, y: number, w: number, hh: number) => ({ left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, x, y, toJSON: () => ({}) }) as DOMRect;
function box(el: HTMLElement, r: [number, number, number, number]) { el.getBoundingClientRect = () => rect(...r); document.body.appendChild(el); els.push(el); return el; }
function pane(id: string, r: [number, number, number, number]) {
  const el = document.createElement("section"); el.className = "pane"; el.dataset.pane = id;
  const body = document.createElement("div"); body.className = "pbody"; body.getBoundingClientRect = () => rect(r[0], r[1] + 34, r[2], r[3] - 34);
  el.appendChild(body);
  return box(el, r);
}
/** Notes and Focus side by side, `focus` focused, each with a running frame. */
function twoPanes(focus = "n1") {
  apps.value = [NOTES, FOCUS].map((id) => ({ id, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: id === NOTES ? "Notes" : "Focus", views: [{ id: "main", title: "Main" }], actions: [] } })) as never;
  const f: ViewItem = { id: "f1", appId: NOTES, viewId: "main", slot: "pane" };
  const n: ViewItem = { id: "n1", appId: FOCUS, viewId: "main", slot: "pane" };
  layout.value = { mode: 2, items: [f, n] } as never;
  focusedId.value = focus;
  const area = document.createElement("div"); area.className = "panes"; box(area, [100, 50, 1200, 800]);
  pane("f1", [100, 50, 600, 800]);
  pane("n1", [700, 50, 600, 800]);
  const focusWin = fakeWin(), notesWin = fakeWin();
  const rn = registerFrame({ itemId: "n1", appId: FOCUS, win: focusWin, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  const rf = registerFrame({ itemId: "f1", appId: NOTES, win: notesWin, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  markReady(rn.ctx); markReady(rf.ctx);
  offs.push(rn.unregister, rf.unregister);
  return { focusWin, notesWin };
}
const open = async (props: Record<string, unknown> = {}) => { act(() => render(h(Palette, props), root)); await flush(); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = []; layout.value = emptyLayout(); focusedId.value = null;
  winW.value = 1400; winH.value = 900;
  labBar.value = true;
  paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  for (const el of els) el.remove();
  for (const off of offs) off();
  els = []; offs = [];
  labBar.value = false; paletteOpen.value = false;
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("a number and words at once", () => {
  it("fills Minutes and Title from one sentence, the pane draws both, and only Return runs it", async () => {
    const { focusWin, notesWin } = twoPanes();
    await open();
    await type("start 25 on the pricing page");
    expect(wordsGroup()?.getAttribute("aria-label")).toBe("In Focus, with your words");
    expect(selected()?.querySelector(".a")?.textContent).toBe("Session Start: 25 minutes, “pricing page”");
    expect(field("minutes")?.value).toBe("25");
    expect(field("title")?.value).toBe("pricing page");
    expect(line()?.textContent).toBe("Your words fill Minutes: 25 and Title: “pricing page”. Change them here if you mean something else.");
    expect(posted(focusWin, "bar.preview").at(-1)).toMatchObject({ action: "focus.session.start.v1", input: { minutes: 25, title: "pricing page" } });
    // Typing on follows the words into both fields.
    await type("start pricing review for 1 hour");
    expect(selected()?.querySelector(".a")?.textContent).toBe("Session Start: “pricing review”, 60 minutes");
    expect(field("minutes")?.value).toBe("60");
    expect(field("title")?.value).toBe("pricing review");
    expect(line()?.textContent).toBe("Your words fill Title: “pricing review” and Minutes: 60, from “1 hour”. Change them here if you mean something else.");
    expect(posted(focusWin, "bar.preview").at(-1)).toMatchObject({ input: { minutes: 60, title: "pricing review" } });
    expect(posted(notesWin, "bar.preview")).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
    await key("Enter");
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith({ action: "focus.session.start.v1", input: { minutes: 60, title: "pricing review" } });
  });

  it("keeps the person's own edit to one field, and the line then names only the other", async () => {
    twoPanes();
    await open();
    await type("start 25 on pricing");
    const t = field("title");
    if (!t) throw new Error("missing title");
    act(() => { t.value = "Pricing copy"; t.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
    expect(field("minutes")?.value).toBe("25");
    expect(line()?.textContent).toBe("Your words fill Minutes: 25. Change it here if you mean something else.");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("makes no row for a bare number with no joining word, or a number the field would not take", async () => {
    twoPanes();
    await open();
    await type("start 25 pricing");
    expect(wordsGroup()).toBeNull();
    await type("start 5 on pricing");
    expect(wordsGroup()).toBeNull();
  });

  it("offers nothing with the lab off, over another app's pane, or in the floating palette", async () => {
    twoPanes();
    labBar.value = false;
    await open();
    await type("start 25 on pricing");
    expect(wordsGroup()).toBeNull();
    act(() => render(null, root));

    labBar.value = true;
    focusedId.value = "f1";
    await open();
    await type("start 25 on pricing");
    expect(wordsGroup()).toBeNull();
    act(() => render(null, root));

    focusedId.value = "n1";
    await open({ standalone: true });
    await type("start 25 on pricing");
    expect(wordsGroup()).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("a number and words at once, typing on", () => {
  it("changing the words leaves the person's own minutes, changing the number leaves their own title", async () => {
    twoPanes();
    await open();
    await type("start 25 on pricing");
    const m = field("minutes");
    if (!m) throw new Error("missing minutes");
    act(() => { m.value = "40"; m.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
    await type("start 25 on pricing copy");
    expect(field("title")?.value).toBe("pricing copy");
    expect(field("minutes")?.value).toBe("40");
    expect(line()?.textContent).toBe("Your words fill Title: “pricing copy”. Change it here if you mean something else.");
    const t = field("title");
    if (!t) throw new Error("missing title");
    act(() => { t.value = "Mine"; t.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
    await type("start 30 on pricing copy");
    expect(field("minutes")?.value).toBe("30");
    expect(field("title")?.value).toBe("Mine");
    expect(invoke).not.toHaveBeenCalled();
  });
});
