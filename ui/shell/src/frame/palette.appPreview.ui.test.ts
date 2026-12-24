// @vitest-environment happy-dom
// "The bar knows the pane", app previews (Labs: labs.bar, command.html#bar, LABS-BUILT.md): an app action that declares
// `preview: { kind: "text", template }` shows its sentence, filled from what was typed, in the selected row's detail and,
// with the bar anchored to that app's pane, as a ghost line over the pane. Nothing runs until Return; nothing is asked
// of the app to draw it. Invalid previews and the lab off draw nothing.
import { keyWord } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enterWord } from "@mini/kit";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ActionInfo } from "@mini/types";
import { apps, focusedId, layout, paletteOpen, winH, winW } from "../state/store";
import { emptyLayout, type ViewItem } from "../state/layout";
import { labBar } from "../state/labs";
import type { PaletteItem } from "../state/rank";
import { Palette } from "./Palette";
import { ghostLineBox, rowAppPreview } from "./palette/appPreview";

const FILES = "dev.mini.files", NOTES = "dev.mini.notes";
const CREATE: ActionInfo = {
  id: "notes.create.v1", title: "Create a note", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes",
  input: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  preview: { kind: "text", template: "Creates a note titled “{text}”" },
};
const BROKEN: ActionInfo = {
  id: "notes.broken.v1", title: "Broken preview", sideEffect: "none", handler: "worker", appId: NOTES, appName: "Notes",
  input: { type: "object", properties: {} }, preview: { kind: "text", template: "Uses {missing}" },
};
const REVEAL: ActionInfo = {
  id: "files.reveal.v1", title: "Reveal a path", sideEffect: "none", handler: "worker", appId: FILES, appName: "Files",
  input: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
  preview: { kind: "text", template: "Shows {path} in Files" },
};
const HOST_ACTIONS = [CREATE, BROKEN, REVEAL];
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn(async () => ({ status: "ok" })) }));

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "", invoke } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

let root: HTMLElement;
let els: HTMLElement[] = [];
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const input = () => root.querySelector<HTMLInputElement>(".pal-head input")!;
const selected = () => root.querySelector<HTMLElement>(".pal-item[aria-selected='true']");
const detailText = () => root.querySelector<HTMLElement>(".pal-detail .pal-app-preview-text")?.textContent ?? null;
const ghostLine = () => root.querySelector<HTMLElement>(".pal-scrim .pal-ghost-line");
const type = async (text: string) => { act(() => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
async function select(title: string) {
  for (let i = 0; i < 40 && selected()?.querySelector(".a")?.textContent !== title; i++) {
    act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    await flush();
  }
  expect(selected()?.querySelector(".a")?.textContent).toBe(title);
}

const rect = (x: number, y: number, w: number, hh: number) => ({ left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, x, y, toJSON: () => ({}) }) as DOMRect;
function box(el: HTMLElement, r: [number, number, number, number]) { el.getBoundingClientRect = () => rect(...r); document.body.appendChild(el); els.push(el); return el; }
function pane(id: string, r: [number, number, number, number]) {
  const el = document.createElement("section"); el.className = "pane"; el.dataset.pane = id;
  const body = document.createElement("div"); body.className = "pbody"; body.getBoundingClientRect = () => rect(r[0], r[1] + 34, r[2], r[3] - 34);
  el.appendChild(body);
  return box(el, r);
}
function twoPanes() {
  apps.value = [FILES, NOTES].map((id) => ({ id, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: id === NOTES ? "Notes" : "Files", views: [{ id: "main", title: "Main" }], actions: [] } })) as never;
  const f: ViewItem = { id: "f1", appId: FILES, viewId: "main", slot: "pane" };
  const n: ViewItem = { id: "n1", appId: NOTES, viewId: "main", slot: "pane" };
  layout.value = { mode: 2, items: [f, n] } as never;
  focusedId.value = "n1";
  const area = document.createElement("div"); area.className = "panes"; box(area, [100, 50, 1200, 800]);
  pane("f1", [100, 50, 600, 800]);
  pane("n1", [700, 50, 600, 800]);
}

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
  els = [];
  labBar.value = false; paletteOpen.value = false;
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("bar app previews", () => {
  it("shows the app's sentence in the detail and as a ghost line over its pane, filled live from the form", async () => {
    twoPanes();
    act(() => render(h(Palette, {}), root)); await flush();
    expect(root.querySelector(".palette")!.classList.contains("anchored")).toBe(true);
    await select("Create a note");
    // Nothing typed yet: the placeholder reads as its key.
    expect(detailText()).toBe("Creates a note titled “‹text›”");
    expect(root.querySelector(".pal-app-preview")?.textContent).toContain("Written by Notes");
    const line = ghostLine()!;
    expect(line.dataset.previewAction).toBe("notes.create.v1");
    // Along the bottom of the Notes pane (700,50 600×800), inset like the bar.
    expect([line.style.left, line.style.top, line.style.width].map((v) => parseFloat(v))).toEqual([712, 838, 576]);
    expect(line.querySelector(".pal-ghost-line-cap")?.textContent).toContain("run");
    // Typing in the form fills it (trimmed; the first-line rule is in the shared cases).
    const field = root.querySelector<HTMLInputElement | HTMLTextAreaElement>("#pf_text")!;
    act(() => { field.value = "  Groceries "; field.dispatchEvent(new Event("input", { bubbles: true })); }); await flush();
    expect(detailText()).toBe("Creates a note titled “Groceries”");
    expect(ghostLine()!.querySelector(".pal-ghost-line-text")?.textContent).toBe("Creates a note titled “Groceries”");
    expect(root.querySelector(".pal-ghost-line .pal-app-preview-val")?.textContent).toBe("Groceries");
    // The row's description says it in words.
    const desc = selected()!.getAttribute("aria-describedby")!;
    expect(document.getElementById(desc)?.textContent).toBe(`Preview: Creates a note titled “Groceries”. Nothing runs until you press ${enterWord()}.`);
    // Drawing it ran nothing and asked the app nothing.
    expect(invoke).not.toHaveBeenCalled();
  });

  it("a quick verb's preview is filled from the text typed in the bar", async () => {
    twoPanes();
    act(() => render(h(Palette, {}), root)); await flush();
    await type("Buy milk");
    await select("Save as a note: \"Buy milk\"");
    expect(detailText()).toBe("Creates a note titled “Buy milk”");
    expect(ghostLine()?.textContent).toContain("Creates a note titled “Buy milk”");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("another app's action shows its sentence in the detail only, never over this pane", async () => {
    twoPanes();
    act(() => render(h(Palette, {}), root)); await flush();
    await type("reveal a path");
    await select("Reveal a path");
    expect(detailText()).toBe("Shows ‹path› in Files");
    expect(ghostLine()).toBeNull();
  });

  it("an invalid preview draws nothing", async () => {
    twoPanes();
    act(() => render(h(Palette, {}), root)); await flush();
    await select("Broken preview");
    expect(root.querySelector(".pal-app-preview")).toBeNull();
    expect(ghostLine()).toBeNull();
    expect(selected()!.hasAttribute("aria-describedby")).toBe(false);
  });

  it("with the lab off there is no app preview at all", async () => {
    labBar.value = false;
    twoPanes();
    act(() => render(h(Palette, {}), root)); await flush();
    await type("create a note");
    await select("Create a note");
    expect(root.querySelector(".pal-app-preview")).toBeNull();
    expect(ghostLine()).toBeNull();
    expect(selected()!.hasAttribute("aria-describedby")).toBe(false);
  });
});

describe("rowAppPreview", () => {
  const actionRow = (a: ActionInfo): PaletteItem => ({ id: `action:${a.id}`, kind: "action", title: a.title, sub: a.id, data: a });
  it("fills an action row from its form values and a verb row from its typed input", () => {
    expect(rowAppPreview(actionRow(CREATE), { text: "Plan" })).toMatchObject({ actionId: "notes.create.v1", appId: NOTES, filled: { text: "Creates a note titled “Plan”", complete: true } });
    const verb: PaletteItem = { id: "verb:note", kind: "verb", title: "Save", data: { action: CREATE, input: { text: "Typed" } } };
    expect(rowAppPreview(verb, { text: "ignored" })?.filled.text).toBe("Creates a note titled “Typed”");
  });
  it("is null for rows with no action, no preview, or an invalid one", () => {
    expect(rowAppPreview(undefined, {})).toBeNull();
    expect(rowAppPreview({ id: "page:x", kind: "setting", title: "X", data: { route: "x" } }, {})).toBeNull();
    const { preview: _p, ...plain } = CREATE;
    expect(rowAppPreview(actionRow(plain as ActionInfo), {})).toBeNull();
    expect(rowAppPreview(actionRow(BROKEN), {})).toBeNull();
  });
  it("never prints structured values", () => {
    expect(rowAppPreview(actionRow(CREATE), { text: { secret: "x" } })?.filled.text).toBe("Creates a note titled “‹text›”");
  });
});

describe("ghostLineBox", () => {
  it("sits on the pane's bottom edge, inset from its sides", () => {
    expect(ghostLineBox({ left: 700, top: 50, width: 600, height: 800 })).toEqual({ left: 712, top: 838, width: 576 });
    expect(ghostLineBox({ left: 0, top: 0, width: 10, height: 10 }).width).toBe(0);
  });
});
