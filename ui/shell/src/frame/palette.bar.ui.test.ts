// @vitest-environment happy-dom
// "The bar knows the pane" (Labs: labs.bar, command.html#bar, screen 07): with the lab on, ⌘K opens over the focused pane
// and lists that app's own commands first; with it off, the palette is exactly as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, paletteOpen, winH, winW } from "../state/store";
import { emptyLayout, type ViewItem } from "../state/layout";
import { labBar } from "../state/labs";
import { barAnchorPane } from "./Panes";
import { Palette } from "./Palette";
import { BAR_BOOST, BAR_MIN_PANE, barPlacement, leadWithApp } from "./palette/bar";

const FILES = "dev.mini.files", NOTES = "dev.mini.notes";
const ACTIONS: Record<string, [string, string][]> = {
  [FILES]: [["files.open", "Open file"], ["files.find", "Find file"]],
  [NOTES]: [["notes.new", "New note"], ["notes.find", "Find in notes"], ["notes.recent", "Recently opened file"]],
};
const NAMES: Record<string, string> = { [FILES]: "Files", [NOTES]: "Notes" };
const HOST_ACTIONS = Object.entries(ACTIONS).flatMap(([appId, list]) => list.map(([id, title]) => ({ id, title, sideEffect: "none", handler: "worker", appId, appName: NAMES[appId] })));

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

let root: HTMLElement;
let paneEls: HTMLElement[] = [];
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const palette = () => root.querySelector<HTMLElement>(".palette")!;
const sections = () => [...root.querySelectorAll(".pal-sec")].map((s) => s.textContent);
const rows = () => [...root.querySelectorAll(".pal-item .tl .a")].map((s) => s.textContent);
const type = async (text: string) => {
  const input = root.querySelector<HTMLInputElement>(".pal-head input")!;
  act(() => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
};

/** A pane box on screen, as Panes.tsx draws it (section.pane[data-pane] > .pbody under its header). */
function paneBox(id: string, r: { left: number; top: number; width: number; height: number; head?: number }) {
  const el = document.createElement("section");
  el.className = "pane";
  el.dataset.pane = id;
  const body = document.createElement("div");
  body.className = "pbody";
  el.appendChild(body);
  const rect = (x: number, y: number, w: number, hh: number) => ({ left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, x, y, toJSON: () => ({}) }) as DOMRect;
  el.getBoundingClientRect = () => rect(r.left, r.top, r.width, r.height);
  const head = r.head ?? 34;
  body.getBoundingClientRect = () => rect(r.left, r.top + head, r.width, r.height - head);
  document.body.appendChild(el);
  paneEls.push(el);
}

function openPanes(focus: string | null = "n1") {
  apps.value = Object.keys(ACTIONS).map((id) => ({
    id, enabled: true, version: "1", scope: { kind: "personal" },
    manifest: { name: NAMES[id], views: [{ id: "main", title: NAMES[id] }], actions: ACTIONS[id]!.map(([aid, title]) => ({ id: aid, title, sideEffect: "none", handler: "worker" })) },
  })) as never;
  const files: ViewItem = { id: "f1", appId: FILES, viewId: "main", slot: "pane" };
  const notes: ViewItem = { id: "n1", appId: NOTES, viewId: "main", slot: "pane" };
  layout.value = { mode: 2, items: [files, notes] } as never;
  focusedId.value = focus;
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [];
  layout.value = emptyLayout();
  focusedId.value = null;
  winW.value = 1400; winH.value = 900;
  labBar.value = false;
  paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  for (const el of paneEls) el.remove();
  paneEls = [];
  labBar.value = false;
  paletteOpen.value = false;
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("the bar knows the pane: switch off", () => {
  it("stays window-centred and keeps today's order, with a focused pane on screen", async () => {
    openPanes();
    paneBox("f1", { left: 100, top: 50, width: 600, height: 800 });
    paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
    act(() => render(h(Palette, {}), root)); await flush();
    expect(palette().classList.contains("anchored")).toBe(false);
    expect(palette().getAttribute("style")).toBeNull();
    expect(palette().getAttribute("aria-label")).toBe("Command palette");
    expect(root.querySelector(".pal-bar-tail")).toBeNull();
    expect(sections()[0]).toBe("Actions");
    expect(sections()).not.toContain("In Notes");
    expect(rows().slice(0, 3)).toEqual(["Open file", "Find file", "New note"]); // three of each kind until something is typed
    expect(barAnchorPane.value).toBeNull();
    await type("find");
    expect(rows().slice(0, 2)).toEqual(["Find file", "Find in notes"]);
  });
});

describe("the bar knows the pane: switch on", () => {
  beforeEach(() => { labBar.value = true; });

  it("opens over the focused pane: centred on it, under its header, and names it", async () => {
    openPanes();
    paneBox("f1", { left: 100, top: 50, width: 600, height: 800 });
    paneBox("n1", { left: 700, top: 50, width: 600, height: 800, head: 30 });
    act(() => render(h(Palette, {}), root)); await flush();
    const p = palette();
    expect(p.classList.contains("anchored")).toBe(true);
    // centre 700 + 300 = 1000; width min(640, 600 - 24) = 576; top = body top (50 + 30) + 6
    expect(p.style.left).toBe("1000px");
    expect(p.style.width).toBe("576px");
    expect(p.style.getPropertyValue("--pal-top")).toBe("86px");
    expect(p.getAttribute("aria-label")).toBe("Command bar for Notes");
    expect(root.querySelector(".pal-anchor")?.textContent).toBe("in Notes");
    expect(root.querySelector<HTMLElement>(".pal-bar-tail")?.style.left).toBe("288px");
    expect(barAnchorPane.value).toBe("n1");
    act(() => render(null, root));
    expect(barAnchorPane.value).toBeNull();
  });

  it("lists the focused app's own commands first under its name, then everything else as before", async () => {
    openPanes();
    paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
    act(() => render(h(Palette, {}), root)); await flush();
    expect(sections().slice(0, 2)).toEqual(["In Notes", "Actions"]);
    expect(rows().slice(0, 5)).toEqual(["New note", "Find in notes", "Recently opened file", "Open file", "Find file"]);
    // the app's rows are not listed twice
    expect(rows().filter((r) => r === "New note")).toHaveLength(1);
  });

  it("follows focus to another pane", async () => {
    openPanes();
    paneBox("f1", { left: 100, top: 50, width: 600, height: 800 });
    paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
    act(() => render(h(Palette, {}), root)); await flush();
    act(() => { focusedId.value = "f1"; }); await flush();
    expect(palette().style.left).toBe("400px");
    expect(sections()[0]).toBe("In Files");
    expect(rows().slice(0, 2)).toEqual(["Open file", "Find file"]);
    expect(barAnchorPane.value).toBe("f1");
  });

  it("typing gives the app's own commands a boost, not a pin", async () => {
    openPanes();
    paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
    act(() => render(h(Palette, {}), root)); await flush();
    // "Find in notes" (80 + boost) beats "Find file" (80): the app's section leads
    await type("find");
    expect(sections()[0]).toBe("In Notes");
    expect(rows().slice(0, 2)).toEqual(["Find in notes", "Find file"]);
    // "Open file" matches clearly better than Notes' "Recently opened file", even with the boost: today's order
    await type("open file");
    expect(sections()).not.toContain("In Notes");
    expect(rows().slice(0, 2)).toEqual(["Open file", "Recently opened file"]);
  });

  it("stays centred with no pane on screen", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    expect(palette().classList.contains("anchored")).toBe(false);
    expect(palette().getAttribute("style")).toBeNull();
    expect(root.querySelector(".pal-anchor")).toBeNull();
    expect(barAnchorPane.value).toBeNull();
  });

  it("stays centred when the focused pane is too narrow, but still lists its app's commands first", async () => {
    openPanes();
    paneBox("n1", { left: 1000, top: 50, width: BAR_MIN_PANE - 1, height: 800 });
    act(() => render(h(Palette, {}), root)); await flush();
    expect(palette().classList.contains("anchored")).toBe(false);
    expect(sections()[0]).toBe("In Notes");
  });

  it("is never anchored in the floating palette window", async () => {
    openPanes();
    paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
    act(() => render(h(Palette, { standalone: true }), root)); await flush();
    expect(palette().classList.contains("anchored")).toBe(false);
    expect(sections()).not.toContain("In Notes");
  });
});

describe("barPlacement", () => {
  const win = { w: 1200, h: 800 };
  it("centres on the pane, under its body's top", () => {
    expect(barPlacement({ left: 0, top: 40, width: 800, height: 700, bodyTop: 74 }, win)).toEqual({ centre: 400, top: 80, width: 640, tail: 320 });
  });
  it("clamps to the window and moves the pointer to stay over the pane", () => {
    const p = barPlacement({ left: 700, top: 40, width: 700, height: 700 }, win)!;
    expect(p.width).toBe(640);
    expect(p.centre).toBe(1200 - 8 - 320);
    expect(p.tail).toBeGreaterThan(320);
    expect(barPlacement({ left: 0, top: 790, width: 800, height: 10 }, win)!.top).toBe(800 - 260);
  });
  it("grows with a wide pane and with larger text, and never past the pane", () => {
    const wide = { w: 2600, h: 1300 };
    const at = (width: number, scale?: number) => barPlacement({ left: 0, top: 40, width, height: 1200 }, wide, scale)?.width;
    expect([at(900), at(1200), at(2300)]).toEqual([640, 744, 860]);
    expect(at(1200, 1.25)).toBe(930);
    expect(at(700, 1.5)).toBe(700 - 24);
  });
  it("falls back to centred (null) without a pane or for a narrow one", () => {
    expect(barPlacement(null, win)).toBeNull();
    expect(barPlacement({ left: 0, top: 0, width: BAR_MIN_PANE - 1, height: 500 }, win)).toBeNull();
    expect(barPlacement({ left: 0, top: 0, width: 600, height: 0 }, win)).toBeNull();
  });
});

describe("leadWithApp", () => {
  const act1 = (id: string, appId: string, title: string) => ({ id: `action:${id}`, kind: "action" as const, title, data: { id, appId } });
  const groups = () => [
    { kind: "calc" as const, title: "Calculator", items: [{ id: "calc", kind: "calc" as const, title: "4" }] },
    { kind: "action" as const, title: "Actions", items: [act1("a", "x", "A"), act1("b", "me", "B")] },
  ];
  it("keeps the calculation on top and puts the app's section after it", () => {
    const out = leadWithApp(groups(), { appId: "me", title: "In Me", score: () => 50 });
    expect(out.map((g) => g.title)).toEqual(["Calculator", "In Me", "Actions"]);
    expect(out[2]!.items.map((i) => i.id)).toEqual(["action:a"]);
  });
  it("leads with the app's launcher command, before its action of the same score, and leaves other apps' commands where they are", () => {
    const cmd = (appId: string, title: string) => ({ id: `launch:${appId}/x`, kind: "launch" as const, title, data: { from: "app", appId, appName: appId, command: { id: "x", title, mode: "screen" } } });
    const g = [{ kind: "action" as const, title: "Actions", items: [act1("b", "me", "Tick a habit")] }, { kind: "launch" as const, title: "Commands", items: [cmd("me", "Tick a habit"), cmd("other", "Tick a box")] }];
    const out = leadWithApp(g, { appId: "me", title: "In Me", score: () => 50 });
    expect(out.map((x) => [x.title, x.items.map((i) => i.id)])).toEqual([["In Me", ["launch:me/x", "action:b"]], ["Commands", ["launch:other/x"]]]);
  });
  it("leaves the groups alone when another row beats the app's best by more than the boost", () => {
    const g = groups();
    expect(leadWithApp(g, { appId: "me", title: "In Me", score: (i) => (i.id === "action:a" ? 50 + BAR_BOOST + 1 : 50) })).toBe(g);
  });
});
