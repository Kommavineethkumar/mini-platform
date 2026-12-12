// @vitest-environment happy-dom
// "The bar knows the pane" (Labs: labs.bar, command.html#bar): the trade-off "Verb ranking must stay explainable". With the
// lab on, the selected row's detail says why it is where it is; with it off, nothing is added.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, paletteOpen, winH, winW } from "../state/store";
import { emptyLayout, type ViewItem } from "../state/layout";
import { labBar } from "../state/labs";
import { Palette } from "./Palette";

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
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const sections = () => [...root.querySelectorAll(".pal-sec")].map((s) => s.textContent);
const rows = () => [...root.querySelectorAll(".pal-item .tl .a")].map((s) => s.textContent);
const type = async (text: string) => {
  const input = must(root.querySelector<HTMLInputElement>(".pal-head input"), "palette input");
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
    manifest: { name: NAMES[id], views: [{ id: "main", title: NAMES[id] }], actions: must(ACTIONS[id], id).map(([aid, title]) => ({ id: aid, title, sideEffect: "none", handler: "worker" })) },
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

const why = () => root.querySelector<HTMLElement>('[data-testid="pal-why"]');
const selected = () => root.querySelector<HTMLElement>('.pal-item[aria-selected="true"]');
const press = async (key: string) => {
  const input = must(root.querySelector<HTMLInputElement>(".pal-head input"), "palette input");
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
  await flush();
};

describe("why a row is where it is: switch off", () => {
  it("adds nothing to the detail", async () => {
    openPanes();
    paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
    act(() => render(h(Palette, {}), root)); await flush();
    expect(selected()).not.toBeNull();
    expect(why()).toBeNull();
    await type("find");
    expect(why()).toBeNull();
  });
});

describe("why a row is where it is: switch on", () => {
  beforeEach(() => { labBar.value = true; });

  it("says the pane's app offers the leading row", async () => {
    openPanes();
    paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
    act(() => render(h(Palette, {}), root)); await flush();
    expect(sections()[0]).toBe("In Notes");
    expect(selected()?.textContent).toContain("New note");
    expect(why()?.textContent).toBe("Why it's hereNotes offers it, and Notes is the pane you are in.");
    expect(document.getElementById("pal-why")).toBe(why());
  });

  it("follows the selection to a row from another app", async () => {
    openPanes();
    paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
    act(() => render(h(Palette, {}), root)); await flush();
    for (let i = 0; i < 10 && !selected()?.textContent?.includes("Open file"); i++) await press("ArrowDown");
    expect(selected()?.textContent).toContain("Open file");
    expect(why()?.textContent).toContain("With nothing typed, the bar shows a few of each kind; this is under Actions.");
  });

  it("while typing, names the lift and the word that matched", async () => {
    openPanes();
    paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
    act(() => render(h(Palette, {}), root)); await flush();
    await type("find");
    expect(selected()?.textContent).toContain("Find in notes");
    expect(why()?.textContent).toContain("Notes offers it and you are in Notes, so it gets a small lift.");
    expect(why()?.textContent).toContain('Its name starts with "find".');
    await press("ArrowDown");
    expect(selected()?.textContent).toContain("Find file");
    expect(why()?.textContent).toBe('Why it\'s hereIts name starts with "find".');
  });

  it("never changes the order the bar would show without it", async () => {
    openPanes();
    paneBox("n1", { left: 700, top: 50, width: 600, height: 800 });
    act(() => render(h(Palette, {}), root)); await flush();
    expect(rows().slice(0, 5)).toEqual(["New note", "Find in notes", "Recently opened file", "Open file", "Find file"]);
  });
});
