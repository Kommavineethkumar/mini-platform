// @vitest-environment happy-dom
// Settings › Appearance › Material (lab `labs.materials`): the same tray as Quick Style, next to Look. One shared component and
// one live state: a press here dresses the window and shows Undo in both trays, one radio group with one tab stop each, Glass's
// note while Glass draws the window, and nothing at all while the lab is off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { labMaterials } from "../../state/labSignals";
import { lookPref, setGlassSupported } from "../../state/glass";
import { materialState, materialUndo, resetMaterialsForTests, wireMaterials } from "../../state/materialsStore";
import { setTheme, toasts } from "../../state/store";
import { MaterialSection } from "../../frame/MaterialTray";
import { MaterialSetting } from "./Appearance";

vi.mock("../../frame/readPhoto", () => ({ readPhoto: vi.fn(async () => ({ ok: false, reason: "no canvas here" })) }));

/** The value, or a failed test when it is missing. */
function must<T>(x: T | null | undefined, what = "value"): T {
  if (x === null || x === undefined) throw new Error(`missing ${what}`);
  return x;
}
let page: HTMLElement;
let panel: HTMLElement | null = null;
const attr = () => document.documentElement.getAttribute("data-chrome-material");
const row = () => page.querySelector<HTMLElement>('[data-setting="material"]');
const radios = (root: ParentNode) => [...root.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
const radio = (root: ParentNode, name: string) => must(radios(root).find((b) => b.getAttribute("aria-label") === name), name);
const show = () => act(() => render(h(MaterialSetting, {}), page));

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  resetMaterialsForTests();
  toasts.value = [];
  setTheme("light");
  wireMaterials();
  page = document.createElement("div"); page.className = "settings-page"; document.body.appendChild(page);
});
afterEach(() => {
  vi.unstubAllGlobals();
  act(() => render(null, page)); page.remove();
  if (panel) { act(() => render(null, must(panel))); panel.remove(); panel = null; }
  labMaterials.value = false; resetMaterialsForTests();
  lookPref.value = "classic"; setGlassSupported(false);
});

describe("Settings › Appearance › Material", () => {
  it("is not there while the lab is off, and nothing is worn", () => {
    labMaterials.value = false;
    show();
    expect(row()).toBeNull();
    expect(page.querySelector('[role="radiogroup"]')).toBeNull();
    expect(attr()).toBeNull();
  });

  it("with the lab on: one radio group, one tab stop, the same swatches as Quick Style", () => {
    labMaterials.value = true;
    show();
    const r = must(row(), "material row");
    expect(r.querySelector(".ti")?.textContent).toContain("Material");
    expect(r.querySelectorAll('[role="radiogroup"]')).toHaveLength(1);
    const group = must(r.querySelector<HTMLElement>('[role="radiogroup"]'));
    expect(group.getAttribute("aria-label")).toBe("Material");
    expect(radios(r).map((b) => b.getAttribute("aria-label"))).toEqual(["Plain", "Paper", "Slate", "Linen"]);
    expect(radios(r).map((b) => b.tabIndex)).toEqual([0, -1, -1, -1]);
    // Its own ids, so Quick Style's tray can be open over the page at once.
    expect(group.getAttribute("aria-describedby")).toBe("mt-set-how");
    expect(must(page.querySelector("#mt-set-how")).textContent).toContain("it is the Look above");
    expect(r.querySelector(".mt-set [data-material-tray=\"settings\"]")).not.toBeNull();
  });

  it("a press dresses the window, with the same Undo for ten seconds in the tray and on the toast", () => {
    labMaterials.value = true;
    show();
    act(() => radio(page, "Slate").click());
    expect(attr()).toBe("slate");
    expect(radio(page, "Slate").getAttribute("aria-checked")).toBe("true");
    expect(radio(page, "Slate").tabIndex).toBe(0);
    const u = must(materialUndo.value);
    expect(u.until - Date.now()).toBeGreaterThan(9_000);
    expect(u.until - Date.now()).toBeLessThanOrEqual(10_000);
    expect(toasts.value.at(-1)).toMatchObject({ text: "Slate is on the window.", action: "Undo" });
    const undo = must(page.querySelector<HTMLElement>(".mt-undo"));
    expect(undo.getAttribute("role")).toBe("status");
    // Pressed from the keyboard: the button goes away with the focus on it, which then goes to the swatch.
    const undoButton = must(undo.querySelector<HTMLButtonElement>("button"));
    undoButton.focus();
    act(() => undoButton.click());
    expect(attr()).toBeNull();
    expect(materialState.value.choice).toBe("none");
    expect(page.querySelector(".mt-undo")).toBeNull();
    expect(page.contains(document.activeElement)).toBe(true);
  });

  it("arrow keys move and choose, as in Quick Style", () => {
    labMaterials.value = true;
    show();
    const group = must(page.querySelector<HTMLElement>('[role="radiogroup"]'));
    act(() => { group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(attr()).toBe("paper");
    act(() => { group.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })); });
    expect(attr()).toBe("linen");
  });

  it("shares one state with Quick Style's tray: a choice and its Undo show in both", () => {
    labMaterials.value = true;
    show();
    panel = document.createElement("div"); panel.className = "qs"; document.body.appendChild(panel);
    act(() => render(h(MaterialSection, {}), must(panel)));
    act(() => radio(must(panel), "Linen").click());
    expect(radio(page, "Linen").getAttribute("aria-checked")).toBe("true");
    expect(page.querySelector(".mt-undo")?.textContent).toContain("Linen is on the window.");
    expect(must(panel).querySelector(".mt-undo")?.textContent).toContain("Linen is on the window.");
    // Undo in Settings takes back the change made in Quick Style.
    act(() => must(page.querySelector<HTMLButtonElement>(".mt-undo button")).click());
    expect(attr()).toBeNull();
    expect(must(panel).querySelector(".mt-undo")).toBeNull();
    // Both trays on screen at once: no id is used twice.
    const all = [...document.querySelectorAll("[id]")].map((e) => e.id).filter((id) => id.startsWith("mt-"));
    expect(new Set(all).size).toBe(all.length);
  });

  it("a swatch dragged over the Settings tray itself does not preview; over the window it does", () => {
    labMaterials.value = true;
    show();
    const outside = document.createElement("div"); document.body.appendChild(outside);
    const drag = (type: string, target: EventTarget) => {
      const e = new Event(type, { bubbles: true, cancelable: true }) as DragEvent;
      Object.defineProperty(e, "dataTransfer", { value: { setData: () => {}, getData: () => "", types: [], dropEffect: "none", effectAllowed: "all", files: [] } });
      act(() => { target.dispatchEvent(e); });
      return e;
    };
    drag("dragstart", radio(page, "Paper"));
    drag("dragover", radio(page, "Linen"));
    expect(attr()).toBeNull();
    drag("dragover", outside);
    expect(attr()).toBe("paper");
    drag("drop", outside);
    expect(materialState.value.choice).toBe("paper");
    outside.remove();
  });

  it("says the material waits while Glass draws the window, pointing at Look", () => {
    labMaterials.value = true;
    act(() => { setGlassSupported(true); lookPref.value = "liquid"; });
    show();
    expect(must(page.querySelector("#mt-set-how")).textContent).toBe("Glass is drawing the window now. A material shows once Look is Classic again.");
    act(() => radio(page, "Paper").click());
    expect(materialState.value.choice).toBe("paper"); // kept, and worn once Glass is off
  });
});
