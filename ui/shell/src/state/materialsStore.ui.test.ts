// @vitest-environment happy-dom
// Materials, not themes: the live state. A choice is kept on this device and put on the root (only while the lab is on), a
// drag previews without keeping, Undo puts back exactly what was on, and the toast carries the same Undo.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { labMaterials } from "./labSignals";
import { lookPref, setGlassSupported } from "./glass";
import { toasts } from "./store";
import { MATERIAL_LS, PHOTO_STYLE_ID, derivePhotoMaterial } from "./materials";
import {
  UNDO_MS, applyPhotoMaterial, chooseMaterial, glassCoversMaterial, materialPreview, materialState, materialUndo, previewMaterial, resetMaterialsForTests, undoMaterial, wireMaterials, wornMaterial,
} from "./materialsStore";

const root = () => document.documentElement;
const attr = () => root().getAttribute("data-chrome-material");

/** The value, or a failed test when it is missing. */
function must<T>(x: T | null | undefined, what = "value"): T {
  if (x === null || x === undefined) throw new Error(`missing ${what}`);
  return x;
}
const photo = () => {
  const px = new Uint8ClampedArray(4000 * 4);
  for (let i = 0; i < 4000; i++) px.set([20, 110, 170, 255], i * 4);
  const d = derivePhotoMaterial(px);
  if (!d.ok) throw new Error("no palette");
  return d.material;
};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  resetMaterialsForTests();
  labMaterials.value = true;
  toasts.value = [];
  wireMaterials();
});
afterEach(() => {
  vi.unstubAllGlobals();
  labMaterials.value = false;
  resetMaterialsForTests();
  lookPref.value = "classic"; setGlassSupported(false);
  vi.useRealTimers();
});

describe("choosing a material", () => {
  it("puts it on the root at once and keeps it on this device", () => {
    expect(attr()).toBeNull();
    expect(chooseMaterial("paper")).toBe(true);
    expect(attr()).toBe("paper");
    expect(JSON.parse(must(localStorage.getItem(MATERIAL_LS)))).toEqual({ v: 1, choice: "paper", photo: null });
    expect(chooseMaterial("paper")).toBe(false); // already on: no new undo, no new toast
    expect(toasts.value.length).toBe(1);
    expect(toasts.value[0]).toMatchObject({ text: "Paper is on the window.", action: "Undo" });
  });

  it("the lab off takes the material off the root and keeps the choice for later", () => {
    chooseMaterial("slate");
    labMaterials.value = false;
    expect(attr()).toBeNull();
    expect(wornMaterial.value).toBe("none");
    expect(materialState.value.choice).toBe("slate");
    labMaterials.value = true;
    expect(attr()).toBe("slate");
  });

  it("the lab off after a change leaves no Undo, toast or preview, and an undo cannot write storage", () => {
    chooseMaterial("slate");
    previewMaterial("linen");
    expect(materialUndo.value).not.toBeNull();
    expect(toasts.value.length).toBe(1);
    const before = localStorage.getItem(MATERIAL_LS);
    labMaterials.value = false;
    expect(materialUndo.value).toBeNull();
    expect(materialPreview.value).toBeNull();
    expect(toasts.value.length).toBe(0);
    expect(undoMaterial()).toBe(false);
    expect(localStorage.getItem(MATERIAL_LS)).toBe(before);
  });

  it("Undo puts back exactly what was on, from the tray or the toast, within ten seconds", () => {
    vi.useFakeTimers({ now: 1000 });
    chooseMaterial("linen", 1000);
    chooseMaterial("slate", 2000);
    expect(materialUndo.value).toMatchObject({ before: { choice: "linen" }, label: "Slate is on the window." });
    expect(toasts.value.filter((t) => t.action === "Undo").length).toBe(1); // the older toast went with its undo
    must(must(toasts.value.at(-1)).onAction)();
    expect(attr()).toBe("linen");
    expect(materialUndo.value).toBeNull();
    expect(toasts.value.length).toBe(0);
    expect(undoMaterial()).toBe(false);
    chooseMaterial("paper", Date.now());
    vi.advanceTimersByTime(UNDO_MS + 1);
    expect(materialUndo.value).toBeNull();
    expect(attr()).toBe("paper");
  });

  it("an undo past its time does nothing", () => {
    chooseMaterial("paper", 0);
    expect(undoMaterial(UNDO_MS + 1)).toBe(false);
    expect(attr()).toBe("paper");
  });
});

describe("dragging a swatch", () => {
  it("previews while over the window and keeps nothing until it is dropped", () => {
    chooseMaterial("paper");
    previewMaterial("slate");
    expect(attr()).toBe("slate");
    expect(materialState.value.choice).toBe("paper");
    expect(JSON.parse(must(localStorage.getItem(MATERIAL_LS))).choice).toBe("paper");
    previewMaterial(null);
    expect(attr()).toBe("paper");
  });

  it("a photo swatch with no photo kept cannot preview or apply", () => {
    previewMaterial("photo");
    expect(attr()).toBeNull();
    expect(chooseMaterial("photo")).toBe(false);
  });
});

describe("Theme from a photo", () => {
  it("applies the derived colours as custom properties and keeps only those", () => {
    const m = photo();
    expect(applyPhotoMaterial(m)).toBe(true);
    expect(attr()).toBe("photo");
    const css = must(must(document.getElementById(PHOTO_STYLE_ID)).textContent);
    expect(css).toContain(`--chrome-plane:${m.light.plane}`);
    expect(JSON.parse(must(localStorage.getItem(MATERIAL_LS)))).toEqual({ v: 1, choice: "photo", photo: m });
    // Another material: the photo's colours stay kept (its swatch stays in the tray) and its sheet comes off.
    chooseMaterial("linen");
    expect(document.getElementById(PHOTO_STYLE_ID)).toBeNull();
    expect(materialState.value.photo).toEqual(m);
    expect(chooseMaterial("photo")).toBe(true);
    expect(attr()).toBe("photo");
  });
});

describe("Glass", () => {
  it("is a look, not a material: while it draws the window the tray says the material waits", () => {
    expect(glassCoversMaterial.value).toBe(false);
    setGlassSupported(true); lookPref.value = "liquid";
    expect(glassCoversMaterial.value).toBe(true);
  });
});
