// @vitest-environment happy-dom
// The roving grid (NU7) in a DOM: one Tab stop, two-dimensional arrows from the cells' measured boxes, the active card's
// own controls in the Tab order and nobody else's, and a Card that is a button only when it holds no control of its own.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { Card, useRovingGrid, type RovingGridOptions } from "./index";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });

const NAMES = ["Agent", "Browser", "Calendar", "Docs", "Editor", "Files", "Grid"];
const opened: string[] = [];

/** Cells laid out `cols` to a row (as a reflowing CSS grid would), measured through getBoundingClientRect. */
function layOut(cols: number) {
  for (const [i, cell] of [...root.querySelectorAll<HTMLElement>("[data-grid-cell]")].entries()) {
    const box = { left: (i % cols) * 282, top: Math.floor(i / cols) * 136, width: 270, height: 124 };
    vi.spyOn(cell, "getBoundingClientRect").mockReturnValue({ ...box, right: box.left + box.width, bottom: box.top + box.height, x: box.left, y: box.top, toJSON: () => box } as DOMRect);
  }
}

function Grid({ names = NAMES, options }: { names?: string[]; options?: RovingGridOptions }) {
  const grid = useRovingGrid(names.length, options);
  return (
    <div {...grid.props} role="list" aria-label="Apps">
      {names.map((n, i) => (
        <div role="listitem" data-grid-cell key={n}>
          <button type="button" data-grid-focus tabIndex={grid.tabIndex(i)} onClick={() => opened.push(n)}>{n}</button>
          <button type="button" tabIndex={grid.tabIndex(i)} aria-label={`Get ${n}`}>Get</button>
          {n === "Files" && <input aria-label="Rename" tabIndex={grid.tabIndex(i)} />}
        </div>
      ))}
    </div>
  );
}

const mount = (el: ComponentChildren, cols = 3) => { act(() => { render(el, root); }); layOut(cols); };
const key = (k: string, init: KeyboardEventInit = {}, target: Element | null = document.activeElement) => {
  const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
  act(() => { target!.dispatchEvent(ev); });
  return ev;
};
const focused = () => (document.activeElement as HTMLElement | null)?.textContent;
const stops = () => [...root.querySelectorAll<HTMLElement>("button, input")].filter((b) => b.tabIndex === 0).map((b) => b.getAttribute("aria-label") ?? b.textContent);
const cellButton = (name: string) => [...root.querySelectorAll<HTMLElement>("[data-grid-focus]")].find((b) => b.textContent === name)!;
const focus = (name: string) => act(() => { cellButton(name).focus(); });

describe("useRovingGrid", () => {
  it("is one Tab stop: the first card, with its own controls, and no other card's", () => {
    mount(<Grid />);
    expect(stops()).toEqual(["Agent", "Get Agent"]);
  });

  it("moves in two dimensions over the rows it measures", () => {
    mount(<Grid />);
    focus("Agent");
    expect(key("ArrowRight").defaultPrevented).toBe(true);
    expect(focused()).toBe("Browser");
    key("ArrowDown");
    expect(focused()).toBe("Editor");
    key("ArrowDown");
    expect(focused()).toBe("Grid"); // the last row is shorter: its last cell
    key("ArrowUp");
    expect(focused()).toBe("Docs");
    key("ArrowLeft");
    expect(focused()).toBe("Calendar"); // reading order carries on into the row above
    expect(stops()).toEqual(["Calendar", "Get Calendar"]);
  });

  it("follows the layout when the grid reflows to fewer columns", () => {
    mount(<Grid />, 2);
    focus("Browser");
    key("ArrowDown");
    expect(focused()).toBe("Docs");
  });

  it("uses a fixed column count when one is given", () => {
    mount(<Grid options={{ columns: 4 }} />);
    focus("Agent");
    key("ArrowDown");
    expect(focused()).toBe("Editor");
  });

  it("Home and End go to the row's ends, Ctrl or ⌘ with them to the grid's", () => {
    mount(<Grid />);
    focus("Editor");
    key("End");
    expect(focused()).toBe("Files");
    key("Home");
    expect(focused()).toBe("Docs");
    key("End", { ctrlKey: true });
    expect(focused()).toBe("Grid");
    key("Home", { metaKey: true });
    expect(focused()).toBe("Agent");
  });

  it("keeps the key at an edge from scrolling the page, without moving", () => {
    mount(<Grid />);
    focus("Agent");
    expect(key("ArrowUp").defaultPrevented).toBe(true);
    expect(focused()).toBe("Agent");
  });

  it("moves on from a card's own control, and leaves keys typed into a field alone", () => {
    mount(<Grid />);
    act(() => root.querySelector<HTMLElement>('[aria-label="Get Browser"]')!.focus());
    expect(stops()).toEqual(["Browser", "Get Browser"]);
    key("ArrowDown");
    expect(focused()).toBe("Editor");
    key("ArrowRight");
    expect(focused()).toBe("Files");
    const field = root.querySelector<HTMLInputElement>('[aria-label="Rename"]')!;
    act(() => field.focus());
    expect(key("ArrowLeft").defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(field);
  });

  it("lets modified arrows, Tab and other keys through", () => {
    mount(<Grid />);
    focus("Agent");
    for (const [k, init] of [["ArrowRight", { shiftKey: true }], ["ArrowRight", { altKey: true }], ["ArrowRight", { metaKey: true }], ["Tab", {}], ["a", {}]] as const) {
      expect(key(k, init).defaultPrevented).toBe(false);
      expect(focused()).toBe("Agent");
    }
  });

  it("moves the tab stop to a card that is pressed, since WebKit does not focus a clicked button", () => {
    mount(<Grid />);
    act(() => { cellButton("Docs").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
    expect(stops()).toEqual(["Docs", "Get Docs"]);
  });

  it("keeps the tab stop on a card that still exists when the list shrinks", () => {
    mount(<Grid />);
    focus("Grid");
    expect(stops()).toEqual(["Grid", "Get Grid"]);
    mount(<Grid names={NAMES.slice(0, 2)} />);
    expect(stops()).toEqual(["Browser", "Get Browser"]);
  });

  it("presses the focused card's own button, so Enter and Space work as they do on any button", () => {
    mount(<Grid />);
    focus("Calendar");
    const target = document.activeElement as HTMLButtonElement;
    expect(target.tagName).toBe("BUTTON");
    act(() => target.click());
    expect(opened.at(-1)).toBe("Calendar");
  });
});

describe("Card", () => {
  it("is a button when it has an action and nothing focusable inside", () => {
    const click = vi.fn();
    act(() => { render(<Card onClick={click} selected>Workspace</Card>, root); });
    const card = root.querySelector<HTMLElement>(".card")!;
    expect(card.getAttribute("role")).toBe("button");
    expect(card.tabIndex).toBe(0);
    expect(card.getAttribute("aria-current")).toBe("true");
    card.focus();
    expect(key("Enter").defaultPrevented).toBe(true);
    key(" ");
    expect(click).toHaveBeenCalledTimes(2);
    key("a");
    expect(click).toHaveBeenCalledTimes(2);
  });

  it("activates once for an ordinary card key, never for composition or modified keys", () => {
    const click = vi.fn();
    act(() => { render(<Card onClick={click}>Workspace</Card>, root); });
    const card = root.querySelector<HTMLElement>(".card");
    if (!card) throw new Error("Expected a card");
    card.focus();
    expect(key("Enter").defaultPrevented).toBe(true);
    expect(key("Enter", { repeat: true }).defaultPrevented).toBe(true);
    expect(key(" ", { repeat: true }).defaultPrevented).toBe(true);
    expect(click).toHaveBeenCalledTimes(1);
    expect(key("Enter", { isComposing: true }).defaultPrevented).toBe(false);
    expect(key("Enter", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(key(" ", { shiftKey: true }).defaultPrevented).toBe(false);
    expect(click).toHaveBeenCalledTimes(1);
    expect(key(" ").defaultPrevented).toBe(true);
    expect(click).toHaveBeenCalledTimes(2);
  });

  it("stays a plain surface when it holds a control of its own, or has no action", () => {
    act(() => { render(<><Card onClick={() => {}}><button type="button">Open</button></Card><Card>Note</Card></>, root); });
    for (const card of root.querySelectorAll<HTMLElement>(".card")) {
      expect(card.hasAttribute("role")).toBe(false);
      expect(card.hasAttribute("tabindex")).toBe(false);
    }
  });
});
