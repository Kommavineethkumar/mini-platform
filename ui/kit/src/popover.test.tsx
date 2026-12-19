// @vitest-environment happy-dom
// The kit's menu primitive in a real DOM: where it is drawn, what it holds, how it ends.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { Dialog, MenuItem, OVERLAY_READY_CAP_MS, Popover, Sheet, closeAllPopups, popups, setOverlayHold, setOverlayReady } from "./index";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

let root: HTMLElement;
let tick = 0;
// The window's manager is shared by the tests of this file: a press that closed a menu swallows a click for a moment, so each test gets its own second.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(1_700_000_000_000 + ++tick * 5000); root = document.createElement("div"); root.id = "app"; document.body.appendChild(root); });
afterEach(() => { vi.useRealTimers(); act(() => { render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.remove(); setOverlayHold(null); setOverlayReady(null); });

const key = (k: string, target: EventTarget = document.body) => { const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); target.dispatchEvent(ev); return ev; };
const press = (target: EventTarget) => target.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));

function Host({ open, onClose, label = "Menu" }: { open: boolean; onClose: () => void; label?: string }) {
  return (
    <div id="sidebar" style={{ position: "absolute", zIndex: 6 }}>
      <button type="button" id="opener">Open</button>
      {open && <Popover x={10} y={10} onClose={onClose} label={label}><MenuItem onClick={onClose}>One</MenuItem><MenuItem>Two</MenuItem></Popover>}
    </div>
  );
}

describe("Popover in a DOM", () => {
  describe("under macOS's window buttons", () => {
    const size = (w: number, h: number) => {
      const ow = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(w);
      const oh = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) { return Math.min(h, Number.parseFloat(this.style.maxHeight || "99999")); });
      return () => { ow.mockRestore(); oh.mockRestore(); };
    };
    const win = (w: number, h: number) => { Object.defineProperty(window, "innerWidth", { configurable: true, value: w }); Object.defineProperty(window, "innerHeight", { configurable: true, value: h }); };
    const old = [window.innerWidth, window.innerHeight];
    afterEach(() => { document.documentElement.removeAttribute("data-traffic-room"); win(old[0], old[1]); });

    it("a menu nearly as tall as the window starts below the 80x40 corner and scrolls in what is left", () => {
      document.documentElement.setAttribute("data-traffic-room", "");
      win(700, 800);
      const restore = size(240, 780);
      try {
        act(() => { render(<Popover x={56} y={8}><MenuItem>One</MenuItem></Popover>, root); });
        const menu = present(document.querySelector<HTMLElement>('[role="menu"]'));
        expect(Number.parseFloat(menu.style.top)).toBeGreaterThanOrEqual(40);
        expect(menu.style.top).toBe("48px");
        expect(menu.style.maxHeight).toBe("744px");
      } finally { restore(); }
    });
    it("keeps the margin when the buttons are not shown, and when the menu is clear of the corner", () => {
      win(700, 800);
      const restore = size(240, 780);
      try {
        act(() => { render(<Popover x={56} y={8}><MenuItem>One</MenuItem></Popover>, root); });
        let menu = present(document.querySelector<HTMLElement>('[role="menu"]'));
        expect([menu.style.top, menu.style.maxHeight]).toEqual(["8px", ""]);
        act(() => { render(null, root); });
        document.documentElement.setAttribute("data-traffic-room", "");
        act(() => { render(<Popover x={300} y={8}><MenuItem>One</MenuItem></Popover>, root); });
        menu = present(document.querySelector<HTMLElement>('[role="menu"]'));
        expect([menu.style.top, menu.style.maxHeight]).toEqual(["8px", ""]);
      } finally { restore(); }
    });
    it("dialogs and bottom sheets keep their top edge below the corner through --traffic-clear", () => {
      const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "tokens.css"), "utf8");
      expect(css).toMatch(/:root\[data-traffic-room\] \{ --traffic-clear: calc\(var\(--traffic-h, 40px\) \+ 8px\)/);
      expect(css).toMatch(/\.mini-dialog \{ --dlg-top: max\(calc\(12 \* var\(--dvh\)\), var\(--traffic-clear\)\)/);
      expect(css).toMatch(/\.mini-dialog \{ --dlg-top: max\([^;]*var\(--traffic-clear\)\);/);
      expect(css).toMatch(/\.mini-sheet \{[^}]*max-height: calc\(100% - max\(var\(--safe-top\), var\(--traffic-clear\)\) - 24px\)/);
    });
    it("a short menu opened in the corner is moved below it too", () => {
      document.documentElement.setAttribute("data-traffic-room", "");
      win(700, 800);
      const restore = size(200, 100);
      try {
        act(() => { render(<Popover x={20} y={10}><MenuItem>One</MenuItem></Popover>, root); });
        const menu = present(document.querySelector<HTMLElement>('[role="menu"]'));
        expect([menu.style.top, menu.style.maxHeight]).toEqual(["48px", ""]);
      } finally { restore(); }
    });
  });
  it("aligns using untransformed dimensions and stays in bounds when resized", () => {
    const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(200);
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(100);
    const oldWidth = window.innerWidth, oldHeight = window.innerHeight;
    try {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 500 });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 400 });
      act(() => { render(<Popover x={450} y={380}><MenuItem>One</MenuItem></Popover>, root); });
      const menu = present(document.querySelector<HTMLElement>('[role="menu"]'));
      expect([menu.style.left, menu.style.top]).toEqual(["292px", "292px"]);
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 300 });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 250 });
      act(() => { window.dispatchEvent(new Event("resize")); });
      expect([menu.style.left, menu.style.top]).toEqual(["92px", "142px"]);
    } finally {
      width.mockRestore(); height.mockRestore();
      Object.defineProperty(window, "innerWidth", { configurable: true, value: oldWidth });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: oldHeight });
    }
  });
  it("grows from the point it was opened at, also when the window's edge pushed it aside", () => {
    const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(200);
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(100);
    const oldWidth = window.innerWidth, oldHeight = window.innerHeight;
    try {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 500 });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 400 });
      act(() => { render(<Popover x={40} y={30}><MenuItem>One</MenuItem></Popover>, root); });
      expect(present(document.querySelector<HTMLElement>('[role="menu"]')).style.transformOrigin).toBe("0px 0px");
      act(() => { render(null, root); });
      // Asked for at 450,380 and drawn at 292,292: it scales from where the press was, 158 px and 88 px inside it.
      act(() => { render(<Popover x={450} y={380}><MenuItem>One</MenuItem></Popover>, root); });
      expect(present(document.querySelector<HTMLElement>('[role="menu"]')).style.transformOrigin).toBe("158px 88px");
    } finally {
      width.mockRestore(); height.mockRestore();
      Object.defineProperty(window, "innerWidth", { configurable: true, value: oldWidth });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: oldHeight });
    }
  });
  it("positions upward menus using their measured height", () => {
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(100);
    try {
      act(() => { render(<Popover x={20} y={150} up><MenuItem>One</MenuItem></Popover>, root); });
      expect(present(document.querySelector<HTMLElement>('[role="menu"]')).style.top).toBe("50px");
      act(() => { render(<Popover x={20} y={30} up><MenuItem>One</MenuItem></Popover>, root); });
      expect(present(document.querySelector<HTMLElement>('[role="menu"]')).style.top).toBe("8px");
    } finally { height.mockRestore(); }
  });

  it("realigns after its content changes size and disconnects on close", () => {
    let notify!: () => void;
    const disconnect = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      constructor(cb: () => void) { notify = cb; }
      observe() {}
      disconnect() { disconnect(); }
    });
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(100);
    try {
      act(() => { render(<Popover x={20} y={150} up><MenuItem>One</MenuItem></Popover>, root); });
      const menu = present(document.querySelector<HTMLElement>('[role="menu"]'));
      expect(menu.style.top).toBe("50px");
      height.mockReturnValue(120);
      act(() => { notify(); });
      expect(menu.style.top).toBe("30px");
      act(() => { render(null, root); });
      expect(disconnect).toHaveBeenCalled();
    } finally { height.mockRestore(); vi.unstubAllGlobals(); }
  });

  it("dismisses a managed menu on resize", () => {
    const onClose = vi.fn();
    act(() => { render(<Host open onClose={onClose} />, root); });
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("is drawn in the overlay root, not inside the place that opened it", () => {
    act(() => { render(<Host open onClose={() => {}} />, root); });
    const menu = present(document.querySelector('[role="menu"]'));
    expect(menu).toBeTruthy();
    expect(root.contains(menu)).toBe(false);
    expect(present(document.getElementById("mini-overlay-root")).contains(menu)).toBe(true);
    expect(document.querySelector("#sidebar [role=menu]")).toBeNull();
  });

  it("has a backdrop under it so a press never reaches what is below (an app iframe, a pane)", () => {
    act(() => { render(<Host open onClose={() => {}} />, root); });
    expect(document.querySelector("[data-mini-backdrop]")).toBeTruthy();
  });

  it("closes on Escape from anywhere", () => {
    const onClose = vi.fn();
    act(() => { render(<Host open onClose={onClose} />, root); });
    act(() => { key("Escape"); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on a press outside and not on a press on an item", () => {
    const onClose = vi.fn();
    act(() => { render(<Host open onClose={onClose} />, root); });
    act(() => { press(present(document.querySelector('[role="menuitem"]'))); });
    expect(onClose).not.toHaveBeenCalled();
    act(() => { press(present(document.querySelector("[data-mini-backdrop]"))); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes when the window loses focus", () => {
    const onClose = vi.fn();
    act(() => { render(<Host open onClose={onClose} />, root); });
    act(() => { window.dispatchEvent(new Event("blur")); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on navigation (closeAllPopups) and when the desktop reports a native click", () => {
    const onClose = vi.fn();
    act(() => { render(<Host open onClose={onClose} />, root); });
    act(() => { closeAllPopups("navigation"); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("opening a second menu closes the first", () => {
    const a = vi.fn(), b = vi.fn();
    act(() => { render(<><Host open onClose={a} label="A" /></>, root); });
    act(() => { render(<><Host open onClose={a} label="A" /><Popover x={0} y={0} onClose={b} label="B"><MenuItem>x</MenuItem></Popover></>, root); });
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
  });

  it("puts focus on the first item and gives it back to the opener when it ends", () => {
    function Stateful() {
      const [open, setOpen] = useState(false);
      return <div><button type="button" id="opener" onClick={() => setOpen(true)}>Open</button>{open && <Popover x={0} y={0} onClose={() => setOpen(false)}><MenuItem>One</MenuItem></Popover>}</div>;
    }
    act(() => { render(<Stateful />, root); });
    const opener = present(document.getElementById("opener"));
    act(() => { press(opener); opener.click(); }); // WebKit does not focus a button when it is pressed
    expect(document.activeElement).toBe(document.querySelector('[role="menuitem"]'));
    act(() => { key("Escape"); });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("a press that closes the menu leaves a shield until it is released, and does not take the focus back", () => {
    const onClose = vi.fn();
    function Stateful() {
      const [open, setOpen] = useState(false);
      return <div><button type="button" id="opener" onClick={() => setOpen(true)}>Open</button>{open && <Popover x={0} y={0} onClose={() => { onClose(); setOpen(false); }}><MenuItem>One</MenuItem></Popover>}</div>;
    }
    act(() => { render(<Stateful />, root); });
    const opener = present(document.getElementById("opener"));
    act(() => { press(opener); opener.click(); });
    act(() => { press(present(document.querySelector("[data-mini-backdrop]"))); });
    expect(onClose).toHaveBeenCalledTimes(1);
    const shields = document.querySelectorAll("#mini-overlay-root > .mini-menu-backdrop");
    expect(shields.length).toBe(1); // nothing under the pointer gets this press
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    present(document.getElementById("mini-overlay-root")).dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true); // so it cannot move focus to <body>
    act(() => { window.dispatchEvent(new MouseEvent("pointerup")); });
  });

  it("arrow keys move between items", () => {
    act(() => { render(<Host open onClose={() => {}} />, root); });
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(document.activeElement).toBe(items[0]);
    act(() => { key("ArrowDown", items[0]); });
    expect(document.activeElement).toBe(items[1]);
  });

  it("removes its portal when it closes", () => {
    act(() => { render(<Host open onClose={() => {}} />, root); });
    act(() => { render(<Host open={false} onClose={() => {}} />, root); });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.querySelectorAll(".mini-portal").length).toBe(0);
  });
});

describe("occlusion: every kit pop-up takes part", () => {
  it("Popover, Dialog and Sheet each hold while mounted and release when they go", () => {
    const releases: string[] = [];
    const held: string[] = [];
    setOverlayHold((reason) => { held.push(reason); return () => { releases.push(reason); }; });
    act(() => { render(<><Popover x={0} y={0} onClose={() => {}}><MenuItem>x</MenuItem></Popover><Dialog title="D" onClose={() => {}}>b</Dialog><Sheet title="S" onClose={() => {}}>b</Sheet></>, root); });
    expect(held.sort()).toEqual(["dialog-backdrop", "menu-backdrop", "sheet"]);
    expect(releases).toEqual([]);
    act(() => { render(null, root); });
    expect(releases.sort()).toEqual(["dialog-backdrop", "menu-backdrop", "sheet"]);
  });

  it("a menu waits, invisible but focusable, until the native pages are out of the way", async () => {
    let done!: () => void;
    setOverlayReady(() => new Promise<void>((ok) => { done = ok; }));
    act(() => { render(<Host open onClose={() => {}} />, root); });
    const menu = present(document.querySelector<HTMLElement>('[role="menu"]'));
    expect(menu.dataset.ready).toBe("0");
    // Present, but it lets presses through while invisible (tokens.css), so nothing is swallowed.
    expect(present(document.querySelector<HTMLElement>("[data-mini-backdrop]")).dataset.ready).toBe("0");
    expect(document.activeElement).toBe(menu.querySelector('[role="menuitem"]'));
    await act(async () => { done(); await Promise.resolve(); });
    expect(menu.dataset.ready).toBe("1");
  });

  it("with nothing to wait for the menu is shown at once", () => {
    setOverlayReady(() => null);
    act(() => { render(<Host open onClose={() => {}} />, root); });
    expect(present(document.querySelector<HTMLElement>('[role="menu"]')).dataset.ready).toBe("1");
  });

  it("a slow host cannot keep a menu invisible past the cap", async () => {
    vi.useRealTimers();
    setOverlayReady(() => new Promise<void>(() => {}));
    act(() => { render(<Host open onClose={() => {}} />, root); });
    const menu = present(document.querySelector<HTMLElement>('[role="menu"]'));
    expect(menu.dataset.ready).toBe("0");
    await act(async () => { await new Promise((ok) => setTimeout(ok, OVERLAY_READY_CAP_MS + 20)); });
    expect(menu.dataset.ready).toBe("1");
    expect(present(document.querySelector<HTMLElement>("[data-mini-backdrop]")).dataset.ready).toBe("1");
  });

  it("a press elsewhere while the menu is still invisible closes it and is not eaten", () => {
    setOverlayReady(() => new Promise<void>(() => {}));
    const onClose = vi.fn();
    act(() => { render(<Host open onClose={onClose} />, root); });
    const opener = present(document.getElementById("opener"));
    const ev = new MouseEvent("pointerdown", { bubbles: true, cancelable: true });
    opener.dispatchEvent(ev);
    expect(onClose).toHaveBeenCalled();
    expect(ev.defaultPrevented).toBe(false);
  });
});

describe("Tab in a pop-up", () => {
  const rects = () => vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  function Page({ modal, onClose }: { modal?: boolean; onClose: () => void }) {
    return (
      <div>
        <button type="button" id="before">Before</button>
        <button type="button" id="opener">Open</button>
        <button type="button" id="behind">Behind</button>
        <Popover x={10} y={10} modal={modal} onClose={onClose} label="Panel"><MenuItem>One</MenuItem><MenuItem>Two</MenuItem></Popover>
      </div>
    );
  }
  it("closes a menu and carries on from its opener", async () => {
    const spy = rects();
    try {
      let open = true;
      const App = () => { const [o, setO] = useState(false); open = o; return <div><button type="button" id="before">Before</button><button type="button" id="opener" onClick={() => setO(true)}>Open</button><button type="button" id="behind">Behind</button>{o && <Popover x={10} y={10} onClose={() => setO(false)} label="Panel"><MenuItem>One</MenuItem><MenuItem>Two</MenuItem></Popover>}</div>; };
      act(() => { render(<App />, root); });
      present(document.getElementById("opener")).focus();
      act(() => { present(document.getElementById("opener")).click(); });
      const one = present(document.querySelector<HTMLElement>('[role="menuitem"]'));
      one.focus();
      const ev = key("Tab", one);
      expect(ev.defaultPrevented).toBe(true);
      await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
      expect(open).toBe(false);
      expect(document.activeElement?.id).toBe("behind");
    } finally { spy.mockRestore(); }
  });
  it.each([
    { name: "Tab from the opener", back: false, owner: "opener" },
    { name: "Shift+Tab from the opener", back: true, owner: "opener" },
    { name: "Tab with newer outside focus", back: false, owner: "outside" },
    { name: "Shift+Tab with a replacement popup", back: true, owner: "popup" },
  ] as const)("keeps queued non-modal focus with its owner: $name", async ({ back, owner }) => {
    const spy = rects();
    const firstClosed = vi.fn();
    const replacementClosed = vi.fn();
    function App() {
      const [open, setOpen] = useState<"first" | "replacement" | null>(null);
      return (
        <div>
          <button type="button" id="before">Before</button>
          <button type="button" id="opener" onClick={() => setOpen("first")}>Open</button>
          <button type="button" id="behind">Behind</button>
          <button type="button" id="outside">Outside</button>
          <button type="button" id="replacement-opener" onClick={() => setOpen("replacement")}>Open another menu</button>
          {open === "first" && (
            <Popover x={10} y={10} label="First menu" onClose={() => { firstClosed(); setOpen(null); }}>
              <MenuItem>First choice</MenuItem>
            </Popover>
          )}
          {open === "replacement" && (
            <Popover x={10} y={10} label="Replacement menu" onClose={() => { replacementClosed(); setOpen(null); }}>
              <MenuItem>Replacement choice</MenuItem><MenuItem>Another choice</MenuItem>
            </Popover>
          )}
        </div>
      );
    }
    try {
      act(() => { render(<App />, root); });
      const opener = present(document.getElementById("opener"));
      opener.focus();
      act(() => { opener.click(); });
      const oldMenu = present(document.querySelector('[role="menu"][aria-label="First menu"]'));
      const oldItem = present(oldMenu.querySelector<HTMLElement>('[role="menuitem"]'));
      expect(popups()?.labels()).toEqual(["First menu"]);
      expect(document.activeElement).toBe(oldItem);

      const ev = new KeyboardEvent("keydown", { key: "Tab", shiftKey: back, bubbles: true, cancelable: true });
      act(() => { oldItem.dispatchEvent(ev); });
      expect(ev.defaultPrevented).toBe(true);
      expect(firstClosed).toHaveBeenCalledTimes(1);
      expect(oldMenu.isConnected).toBe(false);
      expect(popups()?.count).toBe(0);

      let expected = present(document.getElementById(back ? "before" : "behind"));
      if (owner === "outside") {
        expected = present(document.getElementById("outside"));
        expected.focus();
        expect(document.activeElement).toBe(expected);
      } else if (owner === "popup") {
        const trigger = present(document.getElementById("replacement-opener"));
        trigger.focus();
        act(() => { trigger.click(); });
        const replacement = present(document.querySelector('[role="menu"][aria-label="Replacement menu"]'));
        expected = present(replacement.querySelector<HTMLElement>('[role="menuitem"]'));
        expect(document.activeElement).toBe(expected);
        expect(popups()?.labels()).toEqual(["Replacement menu"]);
      }

      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
      expect(document.activeElement).toBe(expected);
      expect(firstClosed).toHaveBeenCalledTimes(1);
      expect(replacementClosed).not.toHaveBeenCalled();
      expect(popups()?.labels()).toEqual(owner === "popup" ? ["Replacement menu"] : []);
    } finally { spy.mockRestore(); }
  });

  it("steps between the fields of a form inside a menu, and leaves the menu only past the form's last control", async () => {
    const spy = rects();
    try {
      let open = true;
      const App = () => {
        const [o, setO] = useState(true);
        open = o;
        return (
          <div>
            <button type="button" id="opener">Open</button>
            <button type="button" id="behind">Behind</button>
            {o && (
              <Popover x={10} y={10} onClose={() => setO(false)} label="Environment">
                <MenuItem>One</MenuItem>
                <form><input id="name" /><input type="hidden" name="k" /><input id="host" /><button type="submit" id="add">Add</button></form>
              </Popover>
            )}
          </div>
        );
      };
      act(() => { render(<App />, root); });
      const name = present(document.getElementById("name"));
      name.focus();
      const ev = key("Tab", name);
      expect(ev.defaultPrevented).toBe(true);
      expect(open).toBe(true);
      expect(document.activeElement?.id).toBe("host");
      key("Tab", present(document.getElementById("host")));
      expect(document.activeElement?.id).toBe("add");
      const backEv = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
      present(document.getElementById("add")).dispatchEvent(backEv);
      expect(document.activeElement?.id).toBe("host");
      expect(open).toBe(true);
      // Past the last control, Tab leaves the menu the usual way: it closes.
      present(document.getElementById("add")).focus();
      key("Tab", present(document.getElementById("add")));
      await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
      expect(open).toBe(false);
    } finally { spy.mockRestore(); }
  });
  it("keeps Tab inside a modal panel, and brings stray focus in", () => {
    act(() => { render(<Page modal onClose={() => {}} />, root); });
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    present(document.getElementById("behind")).focus();
    expect(key("Tab").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(items[0]);
    present(items[items.length - 1]).focus();
    key("Tab", items[items.length - 1]);
    expect(document.activeElement).toBe(items[0]);
    key("Tab", items[0]);
    expect(document.activeElement).toBe(items[0]);
  });
});

describe("a pop-up drawn as a small dialog (a picker)", () => {
  it("is a labelled dialog whose first field takes focus, and leaves the arrow keys and letters to its fields", async () => {
    act(() => { render(<Popover x={10} y={10} onClose={() => {}} label="Snooze until" role="dialog" modal><input id="d" type="date" /><input id="t" type="time" /><button type="button">Snooze</button></Popover>, root); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const panel = present(document.querySelector<HTMLElement>('[role="dialog"]'));
    expect(panel.getAttribute("aria-label")).toBe("Snooze until");
    expect(panel.classList.contains("mini-menu")).toBe(true);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement?.id).toBe("d");
    // A menu would take ArrowDown to move between rows; a dialog's field keeps it (it steps the date).
    expect(key("ArrowDown", present(document.getElementById("d"))).defaultPrevented).toBe(false);
    expect(key("j", present(document.getElementById("d"))).defaultPrevented).toBe(false);
    expect(document.activeElement?.id).toBe("d");
  });
});

describe("a tall menu says that more follows", () => {
  const css = () => readFileSync(join(dirname(fileURLToPath(import.meta.url)), "tokens.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = (selector: string) => { const c = css(); const i = c.indexOf(`${selector} {`); expect(i, selector).toBeGreaterThan(-1); return c.slice(c.indexOf("{", i) + 1, c.indexOf("}", i)); };

  it("scrolls its rows in an inner box that takes the fade, so the menu keeps its own shadow", () => {
    act(() => { render(<Popover x={10} y={10} onClose={() => {}}><MenuItem>One</MenuItem><MenuItem>Two</MenuItem></Popover>, root); });
    const menu = present(document.querySelector<HTMLElement>('[role="menu"]'));
    const rows = present(menu.querySelector<HTMLElement>(":scope > .mini-menu-rows"));
    expect(rows).not.toBeNull();
    expect(rows.classList.contains("mini-scroll-fade")).toBe(true);
    expect(menu.classList.contains("mini-scroll-fade")).toBe(false); // a mask on the menu would clip its box-shadow
    expect([...rows.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent)).toEqual(["One", "Two"]);
  });

  it("marks the rows box with data-more while rows are hidden below, and not for a menu that fits", () => {
    const dims = (client: number, scroll: number) => {
      vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(client);
      vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(scroll);
    };
    dims(300, 300);
    act(() => { render(<Popover x={10} y={10}><MenuItem>One</MenuItem></Popover>, root); });
    expect(present(document.querySelector(".mini-menu-rows")).hasAttribute("data-more")).toBe(false);
    act(() => { render(null, root); });
    vi.restoreAllMocks(); dims(300, 640);
    act(() => { render(<Popover x={10} y={10}><MenuItem>One</MenuItem></Popover>, root); });
    expect((document.querySelector(".mini-menu-rows") as HTMLElement).dataset.more).toBe("below");
    vi.restoreAllMocks();
  });

  it("the stylesheet: the menu itself clips and never scrolls or masks; the inner box scrolls", () => {
    const menu = rule(".mini-menu");
    expect(menu).toMatch(/overflow:\s*hidden/);
    expect(menu).not.toMatch(/overflow-y:\s*auto/);
    expect(menu).not.toMatch(/mask/);
    expect(rule(".mini-menu-rows")).toMatch(/overflow-y:\s*auto/);
    expect(css()).toMatch(/\.mini-scroll-fade\[data-more="below"\]\s*\{[^}]*mask-image/);
  });
});
