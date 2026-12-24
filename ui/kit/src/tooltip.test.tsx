// @vitest-environment happy-dom
// The kit tooltip for icon-only controls (design 7.6): when it opens and closes, what it says, where it sits, and when it
// gives way to the OS title (a native page under it, a disabled control, the default mode).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { IconButton, TOOLTIP_REST_MS, TOOLTIP_SKIP_MS, formatShortcut, setTooltipMode, setTooltipObstacles, shortcutTitle } from "./index";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

const here = dirname(fileURLToPath(import.meta.url));
let root: HTMLElement;
let tick = 0;
beforeEach(() => {
  // The "closed a moment ago" state is module-wide: each test starts a clear minute after the last one.
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000 + ++tick * 60_000);
  setTooltipMode("kit");
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  document.getElementById("mini-overlay-root")?.remove();
  setTooltipObstacles(null);
  setTooltipMode("native");
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const tip = () => document.querySelector<HTMLElement>('[role="tooltip"]');
const tips = () => document.querySelectorAll('[role="tooltip"]');
const btn = (label: string) => present(root.querySelector<HTMLElement>(`button[aria-label="${label}"]`));
const wait = (ms: number) => { act(() => { vi.advanceTimersByTime(ms); }); };
const fire = (el: Element, type: string, init: Record<string, unknown> = {}) => { act(() => { el.dispatchEvent(new PointerEvent(type, { bubbles: type !== "pointerenter" && type !== "pointerleave", pointerType: "mouse", ...init })); }); };
const enter = (el: Element, pointerType = "mouse") => fire(el, "pointerenter", { pointerType });
const leave = (el: Element) => fire(el, "pointerleave");
const key = (el: Element, k: string) => { const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); act(() => { el.dispatchEvent(ev); }); return ev; };
const focusVisible = (on: boolean) => {
  const real = Element.prototype.matches;
  vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, sel: string) { return sel === ":focus-visible" ? on : real.call(this, sel); });
};
const focusIn = (el: HTMLElement) => { act(() => { el.focus(); }); };
const row = () => (
  <div>
    <IconButton icon="plus" label="Add" shortcut="Mod+K" />
    <IconButton icon="x" label="Close" />
    <IconButton icon="search" label="Find" />
  </div>
);
const mount = (ui = row()) => { act(() => { render(ui, root); }); };

describe("timing constants", () => {
  it("the rest is 500 ms and the skip window is 300 ms", () => {
    expect(TOOLTIP_REST_MS).toBe(500);
    expect(TOOLTIP_SKIP_MS).toBe(300);
  });
});

describe("opening", () => {
  it("opens after the rest, with the label and the shortcut as keycaps", () => {
    mount();
    enter(btn("Add"));
    wait(TOOLTIP_REST_MS - 1);
    expect(tip()).toBeNull();
    wait(1);
    const t = present(tip());
    expect(t.textContent).toContain("Add");
    expect(present(t.querySelector("kbd, .kbd")).textContent).toBe(formatShortcut("Mod+K"));
    expect(t.classList.contains("mini-tooltip")).toBe(true);
    expect(t.parentElement?.closest("#mini-overlay-root")).not.toBeNull();
  });

  it("links by aria-describedby and leaves aria-label as the name", () => {
    mount();
    const b = btn("Add");
    expect(b.getAttribute("aria-describedby")).toBeNull();
    enter(b);
    wait(TOOLTIP_REST_MS);
    expect(b.getAttribute("aria-describedby")).toBe(present(tip()).id);
    expect(b.getAttribute("aria-label")).toBe("Add");
    leave(b);
    expect(b.getAttribute("aria-describedby")).toBeNull();
  });

  it("opens at once on keyboard focus, not on pointer focus", () => {
    mount();
    focusVisible(true);
    focusIn(btn("Add"));
    expect(tip()).not.toBeNull();
    act(() => { btn("Add").blur(); });
    expect(tip()).toBeNull();
    focusVisible(false);
    focusIn(btn("Add"));
    wait(TOOLTIP_REST_MS * 2);
    expect(tip()).toBeNull();
  });

  it("does not open for a touch pointer", () => {
    mount();
    enter(btn("Add"), "touch");
    wait(TOOLTIP_REST_MS * 2);
    expect(tip()).toBeNull();
    enter(btn("Close"), "pen");
    wait(TOOLTIP_REST_MS);
    expect(tip()).not.toBeNull();
  });

  it("a second control within 300 ms of the first closing opens at once; after that it waits again", () => {
    mount();
    enter(btn("Add"));
    wait(TOOLTIP_REST_MS);
    leave(btn("Add"));
    wait(TOOLTIP_SKIP_MS - 1);
    enter(btn("Close"));
    expect(present(tip()).textContent).toContain("Close");
    leave(btn("Close"));
    wait(TOOLTIP_SKIP_MS + 1);
    enter(btn("Find"));
    expect(tip()).toBeNull();
    wait(TOOLTIP_REST_MS - 1);
    expect(tip()).toBeNull();
    wait(1);
    expect(present(tip()).textContent).toContain("Find");
  });

  it("shows one at a time when the pointer crosses three buttons", () => {
    mount();
    enter(btn("Add"));
    wait(TOOLTIP_REST_MS);
    expect(tips().length).toBe(1);
    leave(btn("Add")); enter(btn("Close"));
    expect(tips().length).toBe(1);
    leave(btn("Close")); enter(btn("Find"));
    expect(tips().length).toBe(1);
    expect(present(tip()).textContent).toContain("Find");
    // crossing faster than the rest: nothing opens for the two it passed over
    leave(btn("Find"));
    wait(TOOLTIP_SKIP_MS + 1);
    enter(btn("Add")); wait(100); leave(btn("Add")); enter(btn("Close")); wait(100); leave(btn("Close"));
    wait(TOOLTIP_REST_MS * 2);
    expect(tips().length).toBe(0);
  });

  it("a control that owns an open menu, or was just pressed, shows none until the pointer leaves and returns", () => {
    act(() => { render(<IconButton icon="plus" label="Menu" expanded />, root); });
    enter(btn("Menu"));
    wait(TOOLTIP_REST_MS);
    expect(tip()).toBeNull();
    mount();
    enter(btn("Add"));
    wait(TOOLTIP_REST_MS);
    expect(tip()).not.toBeNull();
    fire(btn("Add"), "pointerdown");
    expect(tip()).toBeNull();
    wait(TOOLTIP_REST_MS * 2);
    expect(tip()).toBeNull();
    leave(btn("Add"));
    enter(btn("Add"));
    wait(TOOLTIP_REST_MS);
    expect(tip()).not.toBeNull();
  });
});

describe("closing", () => {
  const open = () => { mount(); enter(btn("Add")); wait(TOOLTIP_REST_MS); expect(tip()).not.toBeNull(); };
  it("closes on pointer leave", () => { open(); leave(btn("Add")); expect(tip()).toBeNull(); });
  it("closes on pointer down", () => { open(); fire(btn("Add"), "pointerdown"); expect(tip()).toBeNull(); });
  it("closes on blur", () => { open(); focusVisible(true); focusIn(btn("Add")); act(() => { btn("Add").blur(); }); expect(tip()).toBeNull(); });
  it("closes on scroll of the window or anything in it, and on resize", () => {
    open(); act(() => { document.body.dispatchEvent(new Event("scroll")); }); expect(tip()).toBeNull();
    open2(); act(() => { window.dispatchEvent(new Event("resize")); }); expect(tip()).toBeNull();
    function open2() { leave(btn("Add")); enter(btn("Add")); wait(TOOLTIP_SKIP_MS); wait(TOOLTIP_REST_MS); expect(tip()).not.toBeNull(); }
  });
  it("closes on Escape, which still bubbles to whatever is behind it", () => {
    open();
    const seen = vi.fn();
    document.addEventListener("keydown", seen);
    const ev = key(btn("Add"), "Escape");
    document.removeEventListener("keydown", seen);
    expect(tip()).toBeNull();
    expect(seen).toHaveBeenCalledTimes(1);
    expect(ev.defaultPrevented).toBe(false);
  });
  it("closes on Escape when the pointer rests on the button and focus is elsewhere", () => {
    open();
    const ev = key(document.body, "Escape");
    expect(tip()).toBeNull();
    expect(ev.defaultPrevented).toBe(false);
  });
  it("leaves no timer running when its control unmounts, and removes an open tooltip", () => {
    mount();
    enter(btn("Add"));
    act(() => { render(null, root); });
    expect(vi.getTimerCount()).toBe(0);
    wait(TOOLTIP_REST_MS * 2);
    expect(tip()).toBeNull();
    mount();
    enter(btn("Add"));
    wait(TOOLTIP_REST_MS);
    expect(tip()).not.toBeNull();
    act(() => { render(null, root); });
    expect(tip()).toBeNull();
    expect(document.querySelector(".mini-portal")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("modes and disabled controls", () => {
  it("a disabled IconButton has a title and never a kit tooltip", () => {
    act(() => { render(<IconButton icon="plus" label="Add" shortcut="Mod+K" disabled />, root); });
    const b = btn("Add");
    expect(b.getAttribute("title")).toBe(shortcutTitle("Add", "Mod+K"));
    enter(b);
    wait(TOOLTIP_REST_MS * 2);
    expect(tip()).toBeNull();
    focusVisible(true);
    focusIn(b);
    expect(tip()).toBeNull();
  });
  it("native mode: IconButton has title and no kit tooltip; kit mode: no title attribute", () => {
    setTooltipMode("native");
    mount();
    expect(btn("Add").getAttribute("title")).toBe(shortcutTitle("Add", "Mod+K"));
    // A tip that is only the name is there under the pointer, not as a second name for a screen reader.
    expect(btn("Close").hasAttribute("title")).toBe(false);
    act(() => { btn("Close").dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", bubbles: true })); });
    expect(btn("Close").getAttribute("title")).toBe("Close");
    enter(btn("Add"));
    wait(TOOLTIP_REST_MS * 2);
    expect(tip()).toBeNull();
    setTooltipMode("kit");
    act(() => { render(null, root); });
    mount();
    expect(btn("Add").hasAttribute("title")).toBe(false);
    expect(btn("Add").getAttribute("aria-label")).toBe("Add");
  });
  it("kit mode: a button that goes from disabled to enabled loses its title, and gets it back when it is disabled again", () => {
    const ui = (disabled: boolean) => <IconButton icon="plus" label="Add" shortcut="Mod+K" disabled={disabled} />;
    act(() => { render(ui(true), root); });
    expect(btn("Add").getAttribute("title")).toBe(shortcutTitle("Add", "Mod+K"));
    act(() => { render(ui(false), root); });
    expect(btn("Add").hasAttribute("title")).toBe(false);
    // enabled again, it is a kit tooltip: the pointer rests and it opens
    enter(btn("Add"));
    wait(TOOLTIP_REST_MS);
    expect(tip()).not.toBeNull();
    leave(btn("Add"));
    act(() => { render(ui(true), root); });
    expect(btn("Add").getAttribute("title")).toBe(shortcutTitle("Add", "Mod+K"));
    expect(tip()).toBeNull();
    act(() => { render(ui(false), root); });
    expect(btn("Add").hasAttribute("title")).toBe(false);
  });
  it("the same with a plain label, and for a button that was never hovered", () => {
    const ui = (disabled: boolean) => <IconButton icon="x" label="Close" disabled={disabled} />;
    act(() => { render(ui(true), root); });
    expect(btn("Close").getAttribute("title")).toBe("Close");
    act(() => { render(ui(false), root); });
    expect(btn("Close").hasAttribute("title")).toBe(false);
    act(() => { render(ui(true), root); });
    expect(btn("Close").getAttribute("title")).toBe("Close");
  });
  it("an explicit title still wins as the text of the tooltip", () => {
    act(() => { render(<IconButton icon="plus" label="Add" title="Add a thing" />, root); });
    enter(btn("Add"));
    wait(TOOLTIP_REST_MS);
    expect(present(tip()).textContent).toContain("Add a thing");
  });
});

describe("placement", () => {
  const stage = (anchor: { left: number; top: number; width: number; height: number }, tipSize = { w: 80, h: 24 }, win = { w: 1000, h: 800 }) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: win.w });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: win.h });
    const r = { ...anchor, right: anchor.left + anchor.width, bottom: anchor.top + anchor.height, x: anchor.left, y: anchor.top, toJSON() { return this; } };
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return (this.getAttribute("role") === "tooltip" ? { left: 0, top: 0, width: tipSize.w, height: tipSize.h, right: tipSize.w, bottom: tipSize.h, x: 0, y: 0, toJSON() { return this; } } : r) as DOMRect;
    });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(tipSize.w);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(tipSize.h);
  };
  const shown = () => { enter(btn("Add")); wait(TOOLTIP_REST_MS); const t = present(tip()); return { left: Number.parseFloat(t.style.left), top: Number.parseFloat(t.style.top), t }; };

  it("sits centred 6 px below the anchor, position: fixed in the overlay host", () => {
    stage({ left: 100, top: 50, width: 20, height: 20 });
    mount();
    const { left, top, t } = shown();
    expect(left).toBe(70);
    expect(top).toBe(76);
    expect(t.closest("#mini-overlay-root")).not.toBeNull();
  });
  it("flips above when it would leave the bottom of the viewport", () => {
    stage({ left: 100, top: 770, width: 20, height: 20 });
    mount();
    expect(shown().top).toBe(770 - 6 - 24);
  });
  it("on a menu's row it sits beside the menu, level with the row, so it never lies over the next row", () => {
    stage({ left: 100, top: 50, width: 20, height: 20 });
    act(() => { render(<div class="mini-menu"><IconButton icon="more" label="Add" /></div>, root); });
    // The stub gives the menu the row's own box: 6 px past its right edge, middles level.
    expect(shown()).toMatchObject({ left: 126, top: 48 });
    leave(btn("Add"));
    wait(TOOLTIP_SKIP_MS + 1);
    // No room on the right: the left side.
    stage({ left: 960, top: 50, width: 20, height: 20 });
    expect(shown()).toMatchObject({ left: 960 - 6 - 80, top: 48 });
  });
  it("clamps 8 px from the side edges", () => {
    stage({ left: 0, top: 50, width: 20, height: 20 });
    mount();
    expect(shown().left).toBe(8);
    leave(btn("Add"));
    stage({ left: 980, top: 50, width: 20, height: 20 });
    wait(TOOLTIP_SKIP_MS + 1);
    enter(btn("Add"));
    wait(TOOLTIP_REST_MS);
    expect(Number.parseFloat(present(tip()).style.left)).toBe(1000 - 80 - 8);
  });
});

describe("over a native page (obstacles)", () => {
  const rect = (x: number, y: number, w: number, h: number) => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON() { return this; } }) as DOMRect;
  const stage = () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1000 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.getAttribute("role") === "tooltip" ? rect(0, 0, 80, 24) : rect(100, 50, 20, 20);
    });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(80);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(24);
  };
  it("an obstacle under the placed box: no kit tooltip, the title carries the label and shortcut, and goes on leave", () => {
    stage();
    setTooltipObstacles(() => [rect(0, 60, 1000, 700)]);
    mount();
    const b = btn("Add");
    enter(b);
    wait(TOOLTIP_REST_MS);
    expect(document.querySelector(".mini-tooltip")).toBeNull();
    expect(b.getAttribute("title")).toBe(shortcutTitle("Add", "Mod+K"));
    expect(b.hasAttribute("aria-describedby")).toBe(false);
    leave(b);
    expect(b.hasAttribute("title")).toBe(false);
  });
  it("the title also goes on blur and on Escape", () => {
    stage();
    setTooltipObstacles(() => [rect(0, 60, 1000, 700)]);
    mount();
    focusVisible(true);
    focusIn(btn("Add"));
    expect(btn("Add").getAttribute("title")).toBe(shortcutTitle("Add", "Mod+K"));
    key(btn("Add"), "Escape");
    expect(btn("Add").hasAttribute("title")).toBe(false);
    act(() => { btn("Add").blur(); });
    focusIn(btn("Add"));
    expect(btn("Add").hasAttribute("title")).toBe(true);
    act(() => { btn("Add").blur(); });
    expect(btn("Add").hasAttribute("title")).toBe(false);
  });
  it("an obstacle the placed box misses: the kit tooltip opens and there is no title", () => {
    stage();
    setTooltipObstacles(() => [rect(0, 400, 1000, 300)]);
    mount();
    enter(btn("Add"));
    wait(TOOLTIP_REST_MS);
    expect(document.querySelector(".mini-tooltip")).not.toBeNull();
    expect(btn("Add").hasAttribute("title")).toBe(false);
  });
  it("a control that owns an open menu gets no hidden bubble and no title, whether or not an obstacle is under the box", () => {
    stage();
    for (const obstacle of [rect(0, 60, 1000, 700), rect(0, 400, 1000, 300)]) {
      setTooltipObstacles(() => [obstacle]);
      act(() => { render(<IconButton icon="plus" label="Menu" expanded />, root); });
      const b = btn("Menu");
      expect(b.getAttribute("aria-expanded")).toBe("true");
      enter(b);
      expect(document.querySelector(".mini-tooltip")).toBeNull();
      expect(b.hasAttribute("title")).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
      wait(TOOLTIP_REST_MS * 2);
      expect(document.querySelector(".mini-tooltip")).toBeNull();
      expect(b.hasAttribute("title")).toBe(false);
      focusVisible(true);
      focusIn(b);
      expect(document.querySelector(".mini-tooltip")).toBeNull();
      expect(b.hasAttribute("title")).toBe(false);
      leave(b);
      act(() => { b.blur(); render(null, root); });
      vi.restoreAllMocks();
      stage();
    }
  });
  it("asks for the obstacles at most twice per hover: when the pointer arrives and when it is about to show, never on a timer or a move", () => {
    stage();
    const get = vi.fn(() => []);
    setTooltipObstacles(get);
    mount();
    enter(btn("Add"));
    expect(get).toHaveBeenCalledTimes(1);
    wait(TOOLTIP_REST_MS - 1);
    expect(get).toHaveBeenCalledTimes(1);
    wait(1);
    expect(get).toHaveBeenCalledTimes(2);
    act(() => { window.dispatchEvent(new Event("pointermove")); });
    wait(5000);
    expect(get).toHaveBeenCalledTimes(2);
  });
});

describe("over a native page: decided when the pointer arrives", () => {
  const rect = (x: number, y: number, w: number, h: number) => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h, toJSON() { return this; } }) as DOMRect;
  const stage = () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1000 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("mini-tooltip") ? rect(0, 0, 80, 24) : rect(100, 50, 20, 20);
    });
  };
  const covering = () => [rect(0, 60, 1000, 700)];
  const missing = () => [rect(0, 400, 1000, 300)];
  const bubble = () => document.querySelector<HTMLElement>(".mini-tooltip");

  it("an intersecting obstacle: the title is on the anchor at once, no bubble at 0 ms nor after the rest, no timer", () => {
    stage();
    setTooltipObstacles(covering);
    mount();
    const b = btn("Add");
    enter(b);
    expect(b.getAttribute("title")).toBe(shortcutTitle("Add", "Mod+K"));
    expect(bubble()).toBeNull();
    expect(b.hasAttribute("aria-describedby")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    wait(TOOLTIP_REST_MS * 2);
    expect(bubble()).toBeNull();
    expect(b.getAttribute("title")).toBe(shortcutTitle("Add", "Mod+K"));
    leave(b);
    expect(b.hasAttribute("title")).toBe(false);
  });
  it("a non-intersecting obstacle: a hidden bubble waits, invisible to assistive technology and to the pointer, and is shown at the rest", () => {
    stage();
    setTooltipObstacles(missing);
    mount();
    const b = btn("Add");
    enter(b);
    const hidden = present(bubble());
    expect(hidden.getAttribute("data-ready")).toBe("0");
    expect(hidden.getAttribute("aria-hidden")).toBe("true");
    expect(hidden.hasAttribute("role")).toBe(false);
    expect(tip()).toBeNull();
    expect(b.hasAttribute("aria-describedby")).toBe(false);
    expect(b.hasAttribute("title")).toBe(false);
    wait(TOOLTIP_REST_MS - 1);
    expect(tip()).toBeNull();
    expect(b.hasAttribute("aria-describedby")).toBe(false);
    wait(1);
    const shown = present(tip());
    expect(shown).toBe(hidden);
    expect(shown.hasAttribute("aria-hidden")).toBe(false);
    expect(shown.hasAttribute("data-ready")).toBe(false);
    expect(b.getAttribute("aria-describedby")).toBe(shown.id);
    expect(b.hasAttribute("title")).toBe(false);
  });
  it("a getter that returns no rects mounts nothing before the rest", () => {
    stage();
    setTooltipObstacles(() => []);
    mount();
    enter(btn("Add"));
    expect(bubble()).toBeNull();
    wait(TOOLTIP_REST_MS - 1);
    expect(bubble()).toBeNull();
    wait(1);
    expect(tip()).not.toBeNull();
  });
  it("leaving before the rest removes the hidden bubble and leaves no timer", () => {
    stage();
    setTooltipObstacles(missing);
    mount();
    enter(btn("Add"));
    expect(bubble()).not.toBeNull();
    leave(btn("Add"));
    expect(bubble()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("an obstacle that appears between the arrival and the show triggers the backstop", () => {
    stage();
    let list = missing();
    setTooltipObstacles(() => list);
    mount();
    const b = btn("Add");
    enter(b);
    expect(bubble()).not.toBeNull();
    list = covering();
    wait(TOOLTIP_REST_MS);
    expect(bubble()).toBeNull();
    expect(b.getAttribute("title")).toBe(shortcutTitle("Add", "Mod+K"));
    expect(b.hasAttribute("aria-describedby")).toBe(false);
  });
  it("inside the skip window the bubble is shown at once, after the same placement test", () => {
    stage();
    setTooltipObstacles(missing);
    mount();
    enter(btn("Add")); wait(TOOLTIP_REST_MS); leave(btn("Add"));
    wait(TOOLTIP_SKIP_MS - 1);
    enter(btn("Close"));
    expect(present(tip()).textContent).toContain("Close");
    leave(btn("Close"));
    setTooltipObstacles(covering);
    enter(btn("Find"));
    expect(bubble()).toBeNull();
    expect(btn("Find").getAttribute("title")).toBe("Find");
  });
});

describe("any key closes it", () => {
  const open = () => { mount(); enter(btn("Add")); wait(TOOLTIP_REST_MS); expect(tip()).not.toBeNull(); };
  it("a non-special key (b with the meta key) closes it, is not stopped, and it stays closed until the pointer leaves and returns", () => {
    open();
    const seen = vi.fn();
    document.addEventListener("keydown", seen);
    const ev = new KeyboardEvent("keydown", { key: "b", metaKey: true, bubbles: true, cancelable: true });
    act(() => { document.body.dispatchEvent(ev); });
    document.removeEventListener("keydown", seen);
    expect(tip()).toBeNull();
    expect(seen).toHaveBeenCalledTimes(1);
    expect(ev.defaultPrevented).toBe(false);
    wait(TOOLTIP_REST_MS * 2);
    expect(tip()).toBeNull();
    leave(btn("Add"));
    enter(btn("Add"));
    wait(TOOLTIP_REST_MS);
    expect(tip()).not.toBeNull();
  });
  it("keeps exactly one keydown listener while open", () => {
    // Spy before anything mounts, on the window and on elements, so a listener on the button or anywhere else is counted too.
    const onWindow = vi.spyOn(window, "addEventListener");
    const onAny = vi.spyOn(HTMLElement.prototype, "addEventListener");
    open();
    const keydowns = (spy: typeof onWindow) => spy.mock.calls.filter(([type]) => type === "keydown").length;
    expect(keydowns(onWindow)).toBe(1);
    expect(onAny.mock.calls.length).toBeGreaterThan(0); // the spy sees the button's own pointer and focus listeners
    expect(keydowns(onAny)).toBe(0);
  });
  it("a key closes a hidden-mounted bubble and a pending rest, and the title that stands in for it", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1000 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    setTooltipObstacles(() => [{ x: 0, y: 400, left: 0, top: 400, width: 1, height: 1, right: 1, bottom: 401, toJSON() { return this; } } as DOMRect]);
    mount();
    enter(btn("Add"));
    expect(document.querySelector(".mini-tooltip")).not.toBeNull();
    key(document.body, "x");
    expect(document.querySelector(".mini-tooltip")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    wait(TOOLTIP_REST_MS * 2);
    expect(tip()).toBeNull();
  });
});

describe("one pending tooltip at a time", () => {
  it("focus on B while A's rest is pending: A never replaces B", () => {
    mount();
    enter(btn("Add"));
    wait(TOOLTIP_REST_MS - 100);
    focusVisible(true);
    focusIn(btn("Close"));
    expect(present(tip()).textContent).toContain("Close");
    wait(TOOLTIP_REST_MS * 2);
    expect(tips().length).toBe(1);
    expect(present(tip()).textContent).toContain("Close");
    expect(vi.getTimerCount()).toBe(0);
  });
  it("a hidden bubble of A goes when B starts", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1000 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    setTooltipObstacles(() => [{ x: 0, y: 700, left: 0, top: 700, width: 1, height: 1, right: 1, bottom: 701, toJSON() { return this; } } as DOMRect]);
    mount();
    enter(btn("Add"));
    expect(document.querySelectorAll(".mini-tooltip").length).toBe(1);
    focusVisible(true);
    focusIn(btn("Close"));
    expect(document.querySelectorAll(".mini-tooltip").length).toBe(1);
    expect(present(tip()).textContent).toContain("Close");
    wait(TOOLTIP_REST_MS * 2);
    expect(tips().length).toBe(1);
    expect(present(tip()).textContent).toContain("Close");
  });
});

describe("what the description adds", () => {
  const open = (ui: preact.JSX.Element) => { act(() => { render(ui, root); }); enter(btn("Close")); wait(TOOLTIP_REST_MS); expect(tip()).not.toBeNull(); };
  it("a tooltip that only repeats the name: role tooltip, no aria-describedby", () => {
    open(<IconButton icon="x" label="Close" />);
    expect(btn("Close").hasAttribute("aria-describedby")).toBe(false);
    expect(present(tip()).getAttribute("role")).toBe("tooltip");
  });
  it("a title equal to the label adds nothing either", () => {
    open(<IconButton icon="x" label="Close" title="Close" />);
    expect(btn("Close").hasAttribute("aria-describedby")).toBe(false);
  });
  it("a shortcut adds something: aria-describedby points at the tooltip", () => {
    open(<IconButton icon="x" label="Close" shortcut="Esc" />);
    expect(btn("Close").getAttribute("aria-describedby")).toBe(present(tip()).id);
  });
  it("a title that differs from the label adds something", () => {
    open(<IconButton icon="x" label="Close" title="Close this panel" />);
    expect(btn("Close").getAttribute("aria-describedby")).toBe(present(tip()).id);
  });
});

describe("source and styles", () => {
  const src = readFileSync(join(here, "tooltip.tsx"), "utf8");
  const css = readFileSync(join(here, "tooltip.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  it("the tooltip module never imports or calls the occlusion state", () => {
    expect(src).not.toMatch(/from "[^"]*(overlay|occlusion)"/);
    expect(src).not.toMatch(/\b(useOverlayHold|holdOverlay|useOverlayReady|setOverlayHold|setOverlayReady|occlude)\b/);
  });
  it("has no fade at motion reduced or off", () => {
    expect(css).toMatch(/:root\[data-motion="reduced"\]\s+\.mini-tooltip\s*\{[^}]*transition:\s*none/);
    expect(css).toMatch(/:root:not\(\[data-motion="full"\]\)\s+\.mini-tooltip\s*\{[^}]*transition:\s*none/);
    // off cuts --dur-fast to 1 ms (motion.css), which the transition reads
    expect(css).toMatch(/transition:\s*opacity var\(--dur-fast\)/);
  });
  it("fades opacity only: no transform, no filter, no blur", () => {
    expect(css).not.toMatch(/transform|translate|scale|filter|blur/);
  });
  it("stays opaque: the raised colour over the solid ground, not a material", () => {
    // --raised alone is a 6% tint under Liquid Glass; --ground-solid is opaque in every look.
    expect(css).toMatch(/background-color:\s*var\(--ground-solid\);\s*background-image:\s*linear-gradient\(var\(--raised\), var\(--raised\)\)/);
    expect(css).not.toMatch(/background:\s*var\(--raised\)/);
    expect(css).not.toMatch(/--mat-|backdrop/);
    const tokens = readFileSync(join(here, "tokens.css"), "utf8");
    const liquid = [...tokens.matchAll(/\[data-material="liquid"\][^{]*\{([^}]*)\}/g)].map((m) => m[1] ?? "").filter((b) => b.includes("--raised:"));
    expect(liquid.length).toBe(2);
    for (const block of liquid) expect(block).toMatch(/--ground-solid:#[0-9a-f]{6};/);
  });
});

describe("Tab", () => {
  it("moving focus from one icon button to the next closes the first tooltip, opens the second, and the Tab keydown is untouched", () => {
    mount();
    focusVisible(true);
    focusIn(btn("Add"));
    expect(tips().length).toBe(1);
    expect(tip()?.textContent).toContain("Add");
    const seen = vi.fn();
    document.addEventListener("keydown", seen);
    const ev = key(btn("Add"), "Tab");
    document.removeEventListener("keydown", seen);
    // The key closes the first tooltip; the browser then moves focus.
    expect(tips().length).toBe(0);
    act(() => { btn("Add").blur(); });
    focusIn(btn("Close"));
    expect(tips().length).toBe(1);
    expect(tip()?.textContent).toContain("Close");
    expect(seen).toHaveBeenCalledTimes(1);
    expect(ev.defaultPrevented).toBe(false);
  });
});
