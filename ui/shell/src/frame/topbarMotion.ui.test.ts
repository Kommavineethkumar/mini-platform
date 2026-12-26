// @vitest-environment happy-dom
// The top bar's motion (docs/design/design-system/motion.md § 5): what a press opens in its menus makes room, another view's name and
// buttons fade in, a long press on an app's button shows a spinner and then a tick, and what stands left of a chip that goes slides over.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { markActed } from "@mini/kit";
import { api } from "../api/client";
import { Frame } from "./Frame";
import { apps, connection, focusedId, layout, winW } from "../state/store";
import { presenting } from "../state/audience";
import { finished, running } from "../state/topbarActions";
import { savedLayouts, type SavedLayout } from "../state/savedLayouts";
import { statusItems, type ShownStatus } from "../state/status";
import { setPaneMotionTouched } from "./paneSettle";
import { pushed, rightEdges } from "./bandSlide";
import { must } from "../testSupport";
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("./Panes", () => ({ Panes: () => null, isInteracting: () => false, ViewBody: () => null, PaneHeader: () => null, dropHoverSignal: { value: null }, startSoloMove: () => {}, arrange: vi.fn(), arrangeOps: { can: () => ({ ok: true }) } }));
vi.mock("./layer/FrameLayer", () => ({ FrameLayer: () => null }));

const app = (id: string, name: string) => ({
  id, enabled: true, scope: { kind: "local" },
  manifest: {
    name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, surface: "pane" }],
    actions: [{ id: "sync.v1", title: "Sync", sideEffect: "local", handler: "worker" }], topbar: { actions: [{ id: "sync", title: "Sync", icon: "refresh", action: "sync.v1", shortcut: "Mod+Shift+Y" }] },
  },
});
const show = (id: string, appId: string) => { layout.value = { mode: 1, items: [{ id, appId, viewId: "main", slot: "pane" }] } as never; focusedId.value = id; };

let root: HTMLElement;
let played: { el: HTMLElement; frames: Keyframe[] }[];
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  played = [];
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: Keyframe[]) { played.push({ el: this, frames }); return { cancel() {}, finish() {}, addEventListener() {}, finished: Promise.resolve() } as unknown as Animation; } as never;
  apps.value = [app("dev.test.one", "One"), app("dev.test.two", "Two")] as never;
  winW.value = 1400;
  show("v1", "dev.test.one");
  setPaneMotionTouched(true);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); document.getElementById("mini-overlay-root")?.remove();
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
  delete document.documentElement.dataset.motion;
  setPaneMotionTouched(false);
  connection.value = "online"; presenting.value = false; statusItems.value = {}; savedLayouts.value = []; finished.value = null; running.value = new Set();
  apps.value = []; layout.value = { mode: 1, items: [] } as never; focusedId.value = null;
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});
const mount = () => { act(() => render(h(Frame, {}), root)); played.length = 0; };
const band = () => must(root.querySelector<HTMLElement>(".topband"), "top band");
const faded = (sel: string) => played.some((p) => p.el.matches(sel) && p.frames[0]?.opacity === 0);

describe("another view in front", () => {
  it("fades its name and its buttons in, and never as the window starts", () => {
    act(() => render(h(Frame, {}), root));
    expect(faded(".tb-title")).toBe(false);
    act(() => show("v2", "dev.test.two"));
    expect([faded(".tb-title"), faded(".tb-view"), faded(".tb-acts")]).toEqual([true, true, true]);
  });
  it("leaves the app's own buttons alone when the same app shows another view, and everything before the window was used", () => {
    mount();
    act(() => show("v3", "dev.test.one"));
    expect([faded(".tb-title"), faded(".tb-acts")]).toEqual([true, false]);
    played.length = 0; setPaneMotionTouched(false);
    act(() => show("v2", "dev.test.two"));
    expect(faded(".tb-title")).toBe(false);
  });
});

describe("an app's own button", () => {
  const button = () => must(band().querySelector<HTMLElement>('[data-tbact="sync"]'), "Sync");
  const glyph = () => (button().querySelector(".tb-ag-i.ok") ? "tick" : button().querySelector(".mini-spin") ? "spinner" : "icon");
  const press = async (ms: number, status = "ok") => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    vi.spyOn(api, "invoke").mockImplementation(() => new Promise((r) => setTimeout(() => r((status === "ok" ? { status } : { status, error: { message: "No" } }) as never), ms)));
    await act(async () => { button().click(); });
  };
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  it("shows a spinner after a second, a tick when it is done, and its icon again", async () => {
    mount();
    await press(1500);
    await pass(900); expect(glyph()).toBe("icon");
    await pass(200); expect(glyph()).toBe("spinner");
    await pass(500); expect(glyph()).toBe("tick");
    expect(band().querySelector('.tb-acts [role="status"]')?.textContent).toBe("Sync: done");
    await pass(1700); expect(glyph()).toBe("icon");
  });
  it("adds nothing for a quick one, and no tick for one that was refused", async () => {
    mount();
    await press(200); await pass(300); expect(glyph()).toBe("icon");
    await press(1500, "denied"); await pass(1600); expect(glyph()).toBe("icon");
  });
  it("says its shortcut in its tooltip", () => {
    mount();
    expect(button().getAttribute("title") ?? "").toMatch(/^Sync \(/);
    expect(button().getAttribute("aria-keyshortcuts")).toBeTruthy();
  });
});

describe("the layout menu", () => {
  const menu = () => must(document.querySelector<HTMLElement>('[role="menu"][aria-label="Arrange and saved layouts"]'), "menu");
  const row = (words: RegExp) => must([...menu().querySelectorAll<HTMLElement>("button")].find((b) => words.test(b.getAttribute("aria-label") ?? b.textContent ?? "")), String(words));
  beforeEach(() => { vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(8, 8, 200, 24)); savedLayouts.value = [1, 2].map((n) => ({ id: `s${n}`, name: `Layout ${n}`, kind: "structure", mode: 1, weights: [1], createdAt: n }) as unknown as SavedLayout); });
  it("opens More… and the save form in place, and keeps the keyboard's landing", () => {
    mount();
    act(() => must(band().querySelector<HTMLElement>(".lp-btn"), "layouts").click());
    played.length = 0;
    act(() => { markActed(); row(/^More/).click(); });
    expect(played.some((p) => p.el.classList.contains("lp-grid"))).toBe(true);
    expect(document.activeElement?.classList.contains("lp-preset")).toBe(true);
    act(() => { markActed(); row(/^Save this layout/).click(); });
    expect(played.some((p) => p.el.classList.contains("lp-save"))).toBe(true);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Layout name");
  });
  it("moves nothing when motion is off", () => {
    document.documentElement.dataset.motion = "reduced"; document.documentElement.dataset.motionOff = "";
    mount();
    act(() => must(band().querySelector<HTMLElement>(".lp-btn"), "layouts").click());
    played.length = 0;
    act(() => { markActed(); row(/^More/).click(); });
    expect(played).toEqual([]);
    delete document.documentElement.dataset.motionOff;
  });
});

describe("the status slot", () => {
  it("draws progress as a share of its ring, and says the connection is being made again with a spinner", () => {
    statusItems.value = { "dev.test.one": { appId: "dev.test.one", icon: "clock", text: "Sync", at: 1, progress: 0.25 } as ShownStatus };
    mount();
    const ring = must(band().querySelector(".tb-now-it .now-ring-a"), "ring"), whole = Number.parseFloat(ring.getAttribute("stroke-dasharray") ?? "");
    expect(Number(ring.getAttribute("stroke-dashoffset")) / whole).toBeCloseTo(0.75);
    act(() => { connection.value = "reconnecting"; });
    const conn = must(band().querySelector(".conn"), "connection");
    expect(conn.textContent).toBe("Reconnecting…");
    expect(conn.querySelector('.mini-spin[aria-hidden="true"]')).not.toBeNull();
  });
});

describe("what a chip pushes", () => {
  const at = (left: number, width: number) => { const el = document.createElement("div"); for (const [k, v] of Object.entries({ offsetLeft: left, offsetWidth: width, offsetParent: document.body })) Object.defineProperty(el, k, { value: v, configurable: true }); return el; };
  it("is read from the right edge the group keeps, so what stands right of the chip does not move", () => {
    const group = at(500, 300), acts = at(500, 60), chip = at(560, 90), last = at(740, 60);
    group.append(acts, chip, last);
    const before = rightEdges(group);
    chip.remove();
    Object.defineProperty(group, "offsetLeft", { value: 590 }); Object.defineProperty(group, "offsetWidth", { value: 210 }); Object.defineProperty(acts, "offsetLeft", { value: 590 });
    expect(pushed(before, rightEdges(group))).toEqual([[acts, -90]]);
  });
});
