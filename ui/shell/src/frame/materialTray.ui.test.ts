// @vitest-environment happy-dom
// Quick Style's Material section (frame/MaterialTray.tsx): a radio group of swatches that apply on press or arrow keys, a swatch
// dragged onto the window previews and a drop keeps it, Undo in the tray, Glass named as a look, and Theme from a photo with its
// contrast table and an Apply button that explains why it is off. The photo reader is replaced: happy-dom draws no canvas.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { labMaterials } from "../state/labSignals";
import { lookPref, setGlassSupported } from "../state/glass";
import { materialState, resetMaterialsForTests, wireMaterials } from "../state/materialsStore";
import { setTheme } from "../state/store";
import { MATERIAL_MIME, MaterialSection, MaterialTray } from "./MaterialTray";

const read = vi.hoisted(() => ({ next: null as null | { ok: true; pixels: Uint8ClampedArray } | { ok: false; reason: string } }));
vi.mock("./readPhoto", () => ({ readPhoto: vi.fn(async () => read.next) }));

const solid = (n: number, rgb: [number, number, number]) => { const d = new Uint8ClampedArray(n * 4); for (let i = 0; i < n; i++) d.set([...rgb, 255], i * 4); return d; };

let host: HTMLElement;

/** The value, or a failed test when it is missing. */
function must<T>(x: T | null | undefined, what = "value"): T {
  if (x === null || x === undefined) throw new Error(`missing ${what}`);
  return x;
}
const $ = <T extends HTMLElement = HTMLElement>(s: string) => must(host.querySelector<T>(s), s);
const $$ = <T extends HTMLElement = HTMLButtonElement>(s: string) => [...host.querySelectorAll<T>(s)];
const radio = (name: string) => must($$('[role="radio"]').find((b) => b.getAttribute("aria-label") === name), name);
const attr = () => document.documentElement.getAttribute("data-chrome-material");
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
function dragEvent(type: string, target: EventTarget, o: { relatedTarget?: EventTarget | null } = {}) {
  const e = new Event(type, { bubbles: true, cancelable: true }) as DragEvent;
  const data = new Map<string, string>();
  Object.defineProperty(e, "dataTransfer", { value: { setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? "", types: [...data.keys()], dropEffect: "none", effectAllowed: "all", files: [] } });
  if ("relatedTarget" in o) Object.defineProperty(e, "relatedTarget", { value: o.relatedTarget });
  act(() => { target.dispatchEvent(e); });
  return e;
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  resetMaterialsForTests();
  labMaterials.value = true;
  setTheme("light");
  wireMaterials();
  // The section lives inside the Look panel (.qs); the rest of the window is outside it.
  host = document.createElement("div"); host.className = "qs"; document.body.appendChild(host);
  act(() => render(h(MaterialSection, {}), host));
});
afterEach(() => {
  vi.unstubAllGlobals();
  act(() => render(null, host)); host.remove();
  labMaterials.value = false; resetMaterialsForTests(); read.next = null;
  lookPref.value = "classic"; setGlassSupported(false);
});

describe("the tray", () => {
  it("offers Plain, Paper, Slate and Linen as one radio group with one tab stop", () => {
    const group = $('[role="radiogroup"]');
    expect(group.getAttribute("aria-label")).toBe("Material");
    expect($$('[role="radio"]').map((b) => b.getAttribute("aria-label"))).toEqual(["Plain", "Paper", "Slate", "Linen"]);
    expect($$('[role="radio"]').map((b) => b.tabIndex)).toEqual([0, -1, -1, -1]);
    expect(radio("Paper").title).toBe("Paper: opaque and quiet, with a faint grain.");
    expect(radio("Plain").getAttribute("draggable")).toBeNull();
    expect(radio("Slate").getAttribute("draggable")).toBe("true");
    expect(host.textContent).toContain("Glass is a look, not a material");
  });

  it("a press puts the material on the window, with Undo in the tray", async () => {
    act(() => radio("Paper").click());
    expect(attr()).toBe("paper");
    expect(radio("Paper").getAttribute("aria-checked")).toBe("true");
    const undo = $('.mt-undo');
    expect(undo.getAttribute("role")).toBe("status");
    expect(undo.textContent).toContain("Paper is on the window.");
    act(() => must(undo.querySelector<HTMLButtonElement>("button")).click());
    expect(attr()).toBeNull();
    expect(host.querySelector(".mt-undo")).toBeNull();
  });

  it.each(["quickstyle", "settings"] as const)("Undo focuses the restored selection in %s", (place) => {
    if (place === "settings") act(() => render(h(MaterialTray, { place }), host));
    act(() => radio("Paper").click());
    const button = must($(".mt-undo").querySelector<HTMLButtonElement>("button"));
    act(() => { button.focus(); button.click(); });
    expect(host.querySelector(".mt-undo")).toBeNull();
    expect(document.activeElement).toBe(radio("Plain"));
    expect(radio("Plain").getAttribute("aria-checked")).toBe("true");
    expect(radio("Plain").tabIndex).toBe(0);
  });

  it("leaves focus alone when Undo does not own it", () => {
    act(() => radio("Paper").click());
    const button = must($(".mt-undo").querySelector<HTMLButtonElement>("button"));
    const photo = $(".mt-photo-b");
    act(() => { photo.focus(); button.click(); });
    expect(materialState.value.choice).toBe("none");
    expect(document.activeElement).toBe(photo);
  });

  it("arrow keys move and choose", async () => {
    act(() => radio("Plain").focus());
    act(() => { $('[role="radiogroup"]').dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(attr()).toBe("paper");
    act(() => { $('[role="radiogroup"]').dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })); });
    expect(attr()).toBe("linen");
  });

  it("a swatch dragged over the window previews it; over the panel it does not; dropping on the window keeps it", () => {
    const outside = document.createElement("div"); document.body.appendChild(outside);
    const start = dragEvent("dragstart", radio("Slate"));
    expect(must(start.dataTransfer).getData(MATERIAL_MIME)).toBe("slate");
    const over = dragEvent("dragover", outside);
    expect(over.defaultPrevented).toBe(true); // the window accepts the drop
    expect(attr()).toBe("slate");
    expect(document.documentElement.hasAttribute("data-material-drop")).toBe(true);
    expect(materialState.value.choice).toBe("none"); // a preview, not kept
    dragEvent("dragover", radio("Linen"));
    expect(attr()).toBeNull();
    dragEvent("dragover", outside);
    dragEvent("drop", outside);
    expect(materialState.value.choice).toBe("slate");
    expect(attr()).toBe("slate");
    expect(document.documentElement.hasAttribute("data-material-drop")).toBe(false);
    outside.remove();
  });

  it("a drag that ends anywhere but the window (or with Escape) keeps nothing", () => {
    const outside = document.createElement("div"); document.body.appendChild(outside);
    dragEvent("dragstart", radio("Linen"));
    dragEvent("dragover", outside);
    expect(attr()).toBe("linen");
    dragEvent("dragend", radio("Linen"));
    expect(attr()).toBeNull();
    expect(materialState.value.choice).toBe("none");
    // A plain file drag over the window is not a swatch and is left alone.
    expect(dragEvent("dragover", outside).defaultPrevented).toBe(false);
    outside.remove();
  });

  it("says the material waits while Glass draws the window", () => {
    act(() => { setGlassSupported(true); lookPref.value = "liquid"; });
    expect(host.textContent).toContain("Glass is drawing the window now");
  });
});

describe("Theme from a photo", () => {
  const openPhoto = () => act(() => must($$(".mt-photo-b")[0]).click());
  const pick = async () => {
    const input = $<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input, "files", { value: [new File(["x"], "beach.jpg", { type: "image/jpeg" })], configurable: true });
    act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle(); await settle();
  };
  const apply = () => must($$(".mt-apply button")[0]);

  it("starts with Apply off and saying why, and says the photo stays on this device", () => {
    openPhoto();
    expect($(".mt-photo-b").getAttribute("aria-expanded")).toBe("true");
    expect(host.textContent).toContain("It is read on this device and never uploaded");
    expect(apply().disabled).toBe(true);
    expect($("#mt-why").textContent).toBe("Pick a photo.");
    expect(apply().getAttribute("aria-describedby")).toBe("mt-why");
  });

  it("shows every pair with its ratio and what was nudged, then applies with Undo", async () => {
    read.next = { ok: true, pixels: new Uint8ClampedArray([...solid(3000, [214, 196, 160]), ...solid(800, [20, 110, 170])]) };
    openPhoto();
    await pick();
    const rows = $$<HTMLTableRowElement>(".mt-checks tbody tr");
    expect(rows.length).toBe(12);
    expect($$<HTMLTableCellElement>(".mt-checks thead th").map((t) => t.textContent)).toEqual(["Pair", "Ratio", "Needs", "Result"]);
    expect(rows.every((r) => r.dataset.result !== "fail")).toBe(true);
    expect(must(must(rows[0]).querySelector("th")).textContent).toBe("Text on the sidebar");
    expect(must(must(rows[0]).querySelectorAll("td")[1]).textContent).toBe("4.5:1");
    expect(must(must(rows[0]).querySelectorAll("td")[0]).textContent).toMatch(/^\d+\.\d:1$/);
    expect(apply().disabled).toBe(false);
    expect(host.querySelector("#mt-why")).toBeNull();
    // Dark is checked too, and can be looked at.
    const dark = must($$(".mt-mode button").find((b) => b.textContent === "Dark"));
    act(() => dark.click());
    expect($(".mt-checks caption").textContent).toBe("Contrast checks in Dark");
    act(() => apply().click());
    expect(attr()).toBe("photo");
    expect(radio("Your photo")).toBeTruthy();
    expect(must(host.querySelector(".mt-undo")).textContent).toContain("Your photo's colours are on the window.");
    // Only the colours are kept: no file name, no picture.
    const kept = must(localStorage.getItem("mini.material.v1"));
    expect(kept).not.toContain("beach");
    expect(kept).not.toContain("data:");
  });

  it("a file that is not a picture keeps Apply off and says why", async () => {
    read.next = { ok: false, reason: "This file is not a picture Mini can read. Try a JPEG, PNG, HEIC or WebP photo." };
    openPhoto();
    await pick();
    expect(apply().disabled).toBe(true);
    expect($("#mt-why").textContent).toContain("not a picture");
    expect($("#mt-why").getAttribute("role")).toBe("alert");
  });

  it("too little of a photo keeps Apply off and says why", async () => {
    read.next = { ok: true, pixels: solid(10, [200, 100, 50]) };
    openPhoto();
    await pick();
    expect(apply().disabled).toBe(true);
    expect($("#mt-why").textContent).toContain("not enough of this photo");
    expect(attr()).toBeNull();
  });
});
