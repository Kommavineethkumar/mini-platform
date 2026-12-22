// @vitest-environment happy-dom
// Droplet: the split, bloom and key maths (dropletModel.ts), and the toolbar and menus that draw them (droplet.tsx).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import {
  bloomRect, DROP, Droplet, dropSetKey, guessWidth, iconBlur, moveKey, necks, restRow, rowSize, sheetRect, splitRow,
  type DropItem,
} from "./index";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

describe("restRow", () => {
  it("lays drops left to right, a gap apart, and measures the row", () => {
    expect(restRow([36, 60, 36], 6)).toEqual({ x: [0, 42, 108], w: 144 });
    expect(restRow([])).toEqual({ x: [], w: 0 });
  });
});

describe("splitRow", () => {
  const widths = [36, 36, 64];
  it("at rest puts every drop in its own place", () => {
    const rest = restRow(widths);
    expect(splitRow(widths, 1, 80).map((r) => [r.x, r.w])).toEqual(rest.x.map((x, i) => [x, widths[i]]));
  });
  it("at the start holds every drop inside the bead, in the middle of the row", () => {
    const mid = restRow(widths).w / 2;
    for (const r of splitRow(widths, 0, 80)) {
      expect(r.x + r.w / 2).toBeCloseTo(mid, 6);
      expect(r.w).toBeLessThanOrEqual(80);
    }
  });
  it("lets the middle drop leave before the outer ones", () => {
    const five = [36, 36, 36, 36, 36];
    const mid = restRow(five).w / 2;
    const r = splitRow(five, 0.3, 36);
    const outer = Math.abs((must(r[0]).x + 18) - mid) / Math.abs(18 - mid);
    const inner = Math.abs((must(r[1]).x + 18) - mid) / Math.abs(42 + 18 - mid);
    expect(inner).toBeGreaterThan(outer);
  });
  it("overshoots with a spring that passes 1", () => {
    const at = splitRow([36, 36], 1.05, 36);
    expect(must(at[0]).x).toBeLessThan(0);
  });
});

describe("necks and focus", () => {
  it("shows the joins while splitting and while a sheet swells, and none at rest", () => {
    expect(necks(0)).toBe(1);
    expect(necks(1)).toBe(0);
    expect(necks(1, 0.5)).toBeGreaterThan(0.5);
    expect(necks(1, 1)).toBeCloseTo(0, 6);
  });
  it("brings an icon into focus as it leaves the bead", () => {
    expect(iconBlur(0)).toBe(1);
    expect(iconBlur(1)).toBe(0);
    expect(iconBlur(0.5)).toBeGreaterThan(0);
  });
});

describe("sheetRect and bloomRect", () => {
  const drop = { x: 40, y: 0, w: 36, h: 36 };
  it("opens above the row unless it sits below, and fits its rows", () => {
    const up = sheetRect(drop, 3, false);
    expect(up).toEqual({ x: 40, y: -DROP.space - (3 * DROP.row + 2 * DROP.sheetPad), w: DROP.sheetMin, h: 3 * DROP.row + 2 * DROP.sheetPad });
    expect(sheetRect(drop, 3, true).y).toBe(36 + DROP.space);
  });
  it("stays inside the room it is given", () => {
    expect(sheetRect({ ...drop, x: 200 }, 2, false, { left: -10, right: 300 }).x).toBe(300 - DROP.sheetMin);
    expect(sheetRect({ ...drop, x: -50 }, 2, false, { left: -20, right: 400 }).x).toBe(-20);
  });
  it("swells from the drop to the sheet", () => {
    const sheet = sheetRect(drop, 2, false);
    expect(bloomRect(drop, sheet, 0)).toEqual(drop);
    expect(bloomRect(drop, sheet, 1)).toEqual(sheet);
    expect(bloomRect(drop, sheet, 0.5).w).toBeCloseTo((drop.w + sheet.w) / 2, 6);
  });
});

describe("sizes and keys", () => {
  it("makes an icon drop round and a worded drop a pill", () => {
    expect(guessWidth({ icon: "copy" })).toBe(DROP.size);
    expect(guessWidth({ text: "Done" })).toBeGreaterThan(DROP.size);
    expect(rowSize([{ icon: "copy" }, { icon: "up" }]).w).toBe(2 * DROP.size + DROP.space);
  });
  it("moves along a row or a column, round the ends", () => {
    expect(moveKey("ArrowRight", 2, 3, "row")).toBe(0);
    expect(moveKey("ArrowLeft", 0, 3, "row")).toBe(2);
    expect(moveKey("ArrowDown", 0, 3, "column")).toBe(1);
    expect(moveKey("End", 0, 3, "column")).toBe(2);
    expect(moveKey("ArrowDown", 0, 3, "row")).toBeNull();
    expect(moveKey("x", 0, 3, "row")).toBeNull();
  });
  it("keys a set of drops by which drops, not their state", () => {
    expect(dropSetKey([{ id: "a" }, { id: "b" }])).toBe("a b");
  });
});

describe("Droplet", () => {
  let host: HTMLDivElement;
  beforeEach(() => {
    document.documentElement.setAttribute("data-motion", "reduced");
    host = document.createElement("div");
    document.body.appendChild(host);
  });
  afterEach(() => {
    render(null, host);
    host.remove();
    document.documentElement.removeAttribute("data-motion");
  });

  const draw = (items: DropItem[], extra: Partial<Parameters<typeof Droplet>[0]> = {}) =>
    act(() => { render(<Droplet label="Selection" title="Sticky note" items={items} at={{ x: 10, y: 20 }} {...extra} />, host); });

  it("is a toolbar of drops with one Tab stop, and arrows move between them", () => {
    const dup = vi.fn();
    draw([{ id: "dup", label: "Duplicate", icon: "copy", run: dup }, { id: "front", label: "Bring to front", icon: "up", run: () => {} }, { id: "done", label: "Done", text: "Done", run: () => {} }]);
    const bar = must(host.querySelector('[role="toolbar"]'));
    expect(bar.getAttribute("aria-label")).toBe("Selection");
    const drops = [...bar.querySelectorAll<HTMLButtonElement>("button")];
    expect(drops.map((d) => d.tabIndex)).toEqual([0, -1, -1]);
    expect(drops.map((d) => d.getAttribute("aria-label"))).toEqual(["Duplicate", "Bring to front", null]);
    expect(must(drops[2]).textContent).toBe("Done");
    act(() => { must(drops[0]).focus(); });
    act(() => { must(drops[0]).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(document.activeElement).toBe(drops[1]);
    expect(drops.map((d) => d.tabIndex)).toEqual([-1, 0, -1]);
    act(() => { must(drops[0]).click(); });
    expect(dup).toHaveBeenCalledTimes(1);
  });

  it.each(["Suggest children", "More", "outside", "parked"])("reconciles the toolbar when %s had focus", (caseName) => {
    const run = vi.fn();
    const items: DropItem[] = [
      { id: "dup", label: "Duplicate", icon: "copy", run },
      { id: "front", label: "Bring to front", icon: "up", run },
      { id: "suggest", label: "Suggest children", icon: "up", run },
      { id: "more", label: "More", icon: "more", options: [{ id: "copy", label: "Copy link", run }] },
      { id: "done", label: "Done", text: "Done", run },
    ];
    draw(items);
    const bar = must(host.querySelector('[role="toolbar"]'));
    const suggest = must(bar.querySelector<HTMLButtonElement>('[aria-label="Suggest children"]'));
    const more = must(bar.querySelector<HTMLButtonElement>('[aria-label="More"]'));
    const outside = document.createElement("button");
    host.append(outside);
    act(() => { (caseName === "More" ? more : suggest).focus(); });
    if (caseName === "outside") act(() => { outside.focus(); });
    expect(document.activeElement).toBe(caseName === "More" ? more : caseName === "outside" ? outside : suggest);
    const focus = vi.spyOn(more, "focus");
    if (caseName === "parked") document.documentElement.setAttribute("data-frame-hidden", "");
    try {
      draw(items.filter((item) => item.id !== "suggest"));
      expect(host.querySelector('[role="toolbar"]')).toBe(bar);
      expect(bar.querySelector('[aria-label="More"]')).toBe(more);
      expect(suggest.isConnected).toBe(false);
      if (caseName === "More" || caseName === "Suggest children") {
        expect(document.activeElement).toBe(more);
        expect([...bar.querySelectorAll('button[tabindex="0"]')]).toEqual([more]);
      }
      if (caseName === "outside") expect(document.activeElement).toBe(outside);
      if (caseName !== "Suggest children") expect(focus).not.toHaveBeenCalled();
      if (caseName === "Suggest children") {
        const first = must(bar.querySelector<HTMLButtonElement>('[aria-label="Duplicate"]'));
        const done = must(bar.querySelector<HTMLButtonElement>('[title="Done"]'));
        for (const [key, from, to] of [
          ["ArrowRight", more, done], ["ArrowLeft", done, more], ["Home", more, first],
          ["ArrowLeft", first, done], ["ArrowRight", done, first], ["End", first, done],
        ] as const) {
          act(() => { from.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
          expect(document.activeElement).toBe(to);
          expect([...bar.querySelectorAll('button[tabindex="0"]')]).toEqual([to]);
        }
      }
      expect(run).not.toHaveBeenCalled();
      expect(host.querySelector('[role="menu"]')).toBeNull();
    } finally {
      focus.mockRestore();
      document.documentElement.removeAttribute("data-frame-hidden");
    }
  });

  it("sits at its place with reduced motion, split and in focus", () => {
    draw([{ id: "dup", label: "Duplicate", icon: "copy" }]);
    const root = must(host.querySelector<HTMLElement>(".droplet"));
    expect(root.style.transform).toBe("translate(10px, 20px)");
    expect(root.style.getPropertyValue("--droplet-necks")).toBe("0");
    expect(must(host.querySelector<HTMLElement>(".droplet-drop")).style.opacity).toBe("1");
    expect(must(host.querySelector<HTMLElement>(".droplet-bead")).style.opacity).toBe("0");
  });

  it("swells a drop with choices into a menu, picks with the keyboard and hands focus back", () => {
    const pick = vi.fn();
    const options = [
      { id: "plain", label: "Plain", swatch: "neutral", checked: false, run: () => pick("plain") },
      { id: "green", label: "Green", swatch: "ok", checked: true, run: () => pick("green") },
      { id: "red", label: "Red", swatch: "danger", checked: false, run: () => pick("red") },
    ];
    draw([{ id: "colour", label: "Colour", swatch: "ok", options }, { id: "dup", label: "Duplicate", icon: "copy" }]);
    const colour = must(host.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]'));
    expect(colour.getAttribute("aria-expanded")).toBe("false");
    act(() => { colour.click(); });
    const menu = must(host.querySelector('[role="menu"]'));
    expect(colour.getAttribute("aria-expanded")).toBe("true");
    expect(colour.getAttribute("aria-controls")).toBe(menu.id);
    const rows = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
    expect(rows.map((r) => r.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
    expect(document.activeElement).toBe(rows[1]);
    act(() => { must(rows[1]).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    expect(document.activeElement).toBe(rows[2]);
    act(() => { must(rows[2]).click(); });
    expect(pick).toHaveBeenCalledWith("red");
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(colour);
  });

  it("closes its menu with Escape and keeps the key from the page", () => {
    const page = vi.fn();
    document.addEventListener("keydown", page);
    draw([{ id: "more", label: "More", icon: "more", options: [{ id: "a", label: "Copy link", hint: "⌘L", run: () => {} }] }]);
    const more = must(host.querySelector<HTMLButtonElement>(".droplet-drop"));
    act(() => { more.click(); });
    const row = must(host.querySelector<HTMLElement>('[role="menuitem"]'));
    expect(row.textContent).toContain("⌘L");
    act(() => { row.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(more);
    expect(page).not.toHaveBeenCalled();
    document.removeEventListener("keydown", page);
  });

  it("closes its menu when pressed anywhere else", () => {
    draw([{ id: "more", label: "More", icon: "more", options: [{ id: "a", label: "Copy link", run: () => {} }] }]);
    act(() => { must(host.querySelector<HTMLButtonElement>(".droplet-drop")).click(); });
    expect(host.querySelector('[role="menu"]')).not.toBeNull();
    act(() => { document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });

  it("gathers before running a drop that ends it", () => {
    const done = vi.fn();
    draw([{ id: "done", label: "Done", text: "Done", gather: true, run: done }]);
    act(() => { must(host.querySelector<HTMLButtonElement>(".droplet-drop")).click(); });
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("steps aside while gathered: out of reach, and back where it now is", () => {
    draw([{ id: "dup", label: "Duplicate", icon: "copy" }], { gathered: true });
    const root = must(host.querySelector<HTMLElement>(".droplet"));
    expect(root.hasAttribute("data-gathered")).toBe(true);
    expect(root.hasAttribute("inert")).toBe(true);
    draw([{ id: "dup", label: "Duplicate", icon: "copy" }], { gathered: false, at: { x: 50, y: 60 } });
    expect(root.hasAttribute("inert")).toBe(false);
    expect(root.style.transform).toBe("translate(50px, 60px)");
  });

  it("draws nothing with no drops", () => {
    draw([]);
    expect(host.querySelector(".droplet")).toBeNull();
  });
});
