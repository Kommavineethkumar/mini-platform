// @vitest-environment happy-dom
// Toolbar and ToolbarButton in a DOM: the bar's role, name and orientation; one roving tab stop moved by the arrow keys,
// Home and End (wrapping or not, across groups, skipping nested bars and hidden items, leaving text fields and handled
// keys alone); every button variant and state with its aria; the badge; the overflow arithmetic and hook; and a
// stylesheet that takes every value from tokens.css.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useRef, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { Toolbar, ToolbarButton, ToolbarGroup, ToolbarSeparator, toolbarBadge, toolbarFit, toolbarKey, useToolbarItem, useToolbarOverflow, type ToolbarButtonKind } from "./toolbar";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

const mount = (node: preact.ComponentChild) => { act(() => { render(node, root); }); return root.querySelector<HTMLElement>('[role="toolbar"]')!; };
const buttons = (bar: Element = root) => [...bar.querySelectorAll<HTMLButtonElement>("button")];
const stops = () => buttons().filter((b) => b.tabIndex === 0);
const key = (target: Element, k: string, init: KeyboardEventInit = {}) => {
  const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
  act(() => { target.dispatchEvent(ev); });
  return ev;
};
const focus = (el: HTMLElement) => act(() => { el.focus(); });
const active = () => document.activeElement as HTMLElement;

function Three(props: { loop?: boolean; vertical?: boolean }) {
  return (
    <Toolbar label="Edit" loop={props.loop} orientation={props.vertical ? "vertical" : "horizontal"}>
      <ToolbarButton icon="undo" label="Undo" />
      <ToolbarButton icon="redo" label="Redo" />
      <ToolbarButton icon="trash" label="Delete" />
    </Toolbar>
  );
}

describe("Toolbar", () => {
  it("is a named, oriented toolbar that passes other attributes through", () => {
    const bar = mount(<Toolbar label="Page" class="bb-right" data-testid="band" id="t1"><ToolbarButton icon="refresh" label="Reload" /></Toolbar>);
    expect(bar.getAttribute("aria-label")).toBe("Page");
    expect(bar.getAttribute("aria-orientation")).toBe("horizontal");
    expect(bar.className).toBe("mini-toolbar bb-right");
    expect(bar.dataset.testid).toBe("band");
    expect(bar.id).toBe("t1");
    expect(bar.hasAttribute("data-surface")).toBe(false);
  });

  it("can be named by a heading, be vertical, and draw a surface", () => {
    const bar = mount(<Toolbar labelledBy="h" orientation="vertical" surface><ToolbarButton icon="agent" label="Agent" /></Toolbar>);
    expect(bar.getAttribute("aria-labelledby")).toBe("h");
    expect(bar.hasAttribute("aria-label")).toBe(false);
    expect(bar.getAttribute("aria-orientation")).toBe("vertical");
    expect(bar.hasAttribute("data-surface")).toBe(true);
  });

  it("gives the bar one tab stop, the first item at first", () => {
    mount(<Three />);
    expect(buttons().map((b) => b.tabIndex)).toEqual([0, -1, -1]);
  });

  it("moves with ArrowRight / ArrowLeft, jumps with Home / End, and wraps", () => {
    mount(<Three />);
    const [a, b, c] = buttons();
    focus(a!);
    expect(key(a!, "ArrowRight").defaultPrevented).toBe(true);
    expect(active()).toBe(b);
    expect(stops()).toEqual([b]);
    key(b!, "End"); expect(active()).toBe(c);
    key(c!, "ArrowRight"); expect(active()).toBe(a);
    key(a!, "ArrowLeft"); expect(active()).toBe(c);
    key(c!, "Home"); expect(active()).toBe(a);
    expect(stops()).toEqual([a]);
  });

  it("stops at the ends without loop", () => {
    mount(<Three loop={false} />);
    const [a, , c] = buttons();
    focus(a!);
    expect(key(a!, "ArrowLeft").defaultPrevented).toBe(true);
    expect(active()).toBe(a);
    key(a!, "End");
    key(c!, "ArrowRight");
    expect(active()).toBe(c);
  });

  it("uses ArrowDown / ArrowUp when vertical and leaves ArrowRight / ArrowLeft alone", () => {
    mount(<Three vertical />);
    const [a, b, c] = buttons();
    focus(a!);
    expect(key(a!, "ArrowRight").defaultPrevented).toBe(false);
    expect(active()).toBe(a);
    key(a!, "ArrowDown"); expect(active()).toBe(b);
    key(b!, "ArrowUp"); key(a!, "ArrowUp"); expect(active()).toBe(c);
  });

  it("leaves ArrowUp / ArrowDown to the items of a horizontal bar (a menu button opens with them)", () => {
    mount(<Three />);
    const [a] = buttons();
    focus(a!);
    expect(key(a!, "ArrowDown").defaultPrevented).toBe(false);
    expect(active()).toBe(a);
  });

  it("maps keys for each orientation and mirrors them right to left", () => {
    expect(toolbarKey("ArrowRight", "horizontal")).toBe("ArrowDown");
    expect(toolbarKey("ArrowLeft", "horizontal")).toBe("ArrowUp");
    expect(toolbarKey("ArrowRight", "horizontal", true)).toBe("ArrowUp");
    expect(toolbarKey("ArrowLeft", "horizontal", true)).toBe("ArrowDown");
    expect(toolbarKey("ArrowUp", "horizontal")).toBe("");
    expect(toolbarKey("ArrowDown", "vertical")).toBe("ArrowDown");
    expect(toolbarKey("ArrowLeft", "vertical")).toBe("");
    expect(toolbarKey("Home", "vertical")).toBe("Home");
    expect(toolbarKey("End", "horizontal", true)).toBe("End");
    expect(toolbarKey("a", "horizontal")).toBe("");
  });

  it("ignores keys with modifiers, keys a child handled, and keys typed in a text field", () => {
    const own = vi.fn((e: KeyboardEvent) => { if (e.key === "Home") e.preventDefault(); });
    mount(
      <Toolbar label="Find" onKeyDown={own}>
        <ToolbarButton icon="search" label="Search" />
        <input aria-label="Query" />
        <ToolbarButton icon="x" label="Clear" onKeyDown={(e) => { if (e.key === "ArrowRight") e.preventDefault(); }} />
      </Toolbar>,
    );
    const [a, b] = buttons();
    const input = root.querySelector("input")!;
    focus(a!);
    key(a!, "ArrowRight", { metaKey: true }); expect(active()).toBe(a);
    key(a!, "ArrowRight", { altKey: true }); expect(active()).toBe(a);
    key(a!, "Home"); expect(own).toHaveBeenCalled(); expect(active()).toBe(a);
    focus(b!);
    key(b!, "ArrowRight"); expect(active()).toBe(b);
    focus(input);
    expect(key(input, "ArrowLeft").defaultPrevented).toBe(false);
    expect(key(input, "End").defaultPrevented).toBe(false);
    expect(active()).toBe(input);
  });

  it("hands the tab stop to the item that gets focus or a press", () => {
    mount(<Three />);
    const [, b, c] = buttons();
    focus(b!);
    expect(stops()).toEqual([b]);
    act(() => { c!.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect(stops()).toEqual([c]);
  });

  it("moves the tab stop back to the first item when the current one goes", () => {
    function Host() {
      const [show, setShow] = useState(true);
      return (
        <>
          <button type="button" id="drop" onClick={() => setShow(false)}>drop</button>
          <Toolbar label="Bar">
            <ToolbarButton icon="agent" label="One" />
            {show && <ToolbarButton icon="gear" label="Two" />}
          </Toolbar>
        </>
      );
    }
    act(() => { render(<Host />, root); });
    const bar = root.querySelector<HTMLElement>('[role="toolbar"]')!;
    focus(buttons(bar)[1]!);
    expect(buttons(bar)[1]!.tabIndex).toBe(0);
    act(() => { root.querySelector<HTMLButtonElement>("#drop")!.click(); });
    expect(buttons(bar).map((b) => b.tabIndex)).toEqual([0]);
  });

  it("roves across groups, past separators, and skips hidden items and a nested toolbar's items", () => {
    mount(
      <Toolbar label="Edit widget">
        <ToolbarGroup label="Size">
          <ToolbarButton label="Size S" pressed>S</ToolbarButton>
          <ToolbarButton label="Size M" pressed={false}>M</ToolbarButton>
        </ToolbarGroup>
        <ToolbarSeparator />
        <span hidden><ToolbarButton icon="edit" label="Hidden" /></span>
        <Toolbar label="Inner"><ToolbarButton icon="x" label="Inner" /></Toolbar>
        <ToolbarButton icon="trash" label="Remove" />
      </Toolbar>,
    );
    const group = root.querySelector('[role="group"]')!;
    expect(group.getAttribute("aria-label")).toBe("Size");
    expect(root.querySelector("hr.mini-tb-sep")!.getAttribute("aria-orientation")).toBe("vertical");
    const outer = root.querySelector<HTMLElement>('[role="toolbar"]')!;
    const [s, m, , inner, remove] = buttons(outer);
    expect(inner!.getAttribute("aria-label")).toBe("Inner");
    expect(inner!.tabIndex).toBe(0); // the nested bar keeps its own tab stop
    focus(s!);
    key(s!, "ArrowRight"); expect(active()).toBe(m);
    key(m!, "ArrowRight"); expect(active()).toBe(remove);
    key(remove!, "ArrowRight"); expect(active()).toBe(s);
  });

  it("lays a separator flat in a vertical bar", () => {
    mount(<Toolbar label="Rail" orientation="vertical"><ToolbarButton icon="agent" label="A" /><ToolbarSeparator /><ToolbarButton icon="gear" label="B" /></Toolbar>);
    expect(root.querySelector("hr.mini-tb-sep")!.getAttribute("aria-orientation")).toBe("horizontal");
    expect(root.querySelector("hr.mini-tb-sep")!.hasAttribute("tabindex")).toBe(false);
  });

  it("lets any focusable element join the roving order with useToolbarItem", () => {
    function Custom() { const item = useToolbarItem(); return <select aria-label="Zoom" {...item}><option>100%</option></select>; }
    mount(<Toolbar label="Zoom"><ToolbarButton icon="minus" label="Zoom out" /><Custom /><ToolbarButton icon="plus" label="Zoom in" /></Toolbar>);
    const sel = root.querySelector("select")!;
    expect(sel.tabIndex).toBe(-1);
    const [out, zin] = buttons();
    focus(out!);
    key(out!, "ArrowRight"); expect(active()).toBe(sel);
    focus(zin!);
    key(zin!, "ArrowLeft"); expect(active()).toBe(sel);
    expect(sel.tabIndex).toBe(0);
  });

  it("hands its element to toolbarRef", () => {
    const ref = { current: null as HTMLDivElement | null };
    const fn = vi.fn();
    const bar = mount(<Toolbar label="A" toolbarRef={ref}><ToolbarButton icon="x" label="X" /></Toolbar>);
    expect(ref.current).toBe(bar);
    mount(<Toolbar label="B" toolbarRef={fn}><ToolbarButton icon="x" label="X" /></Toolbar>);
    expect(fn).toHaveBeenCalledWith(root.querySelector('[role="toolbar"]'));
  });

  it("leaves the arrow keys, Home and End to a slider, a spin button and plain-text editing", () => {
    function Zoom() { const item = useToolbarItem(); return <input type="range" aria-label="Zoom" {...item} />; }
    mount(
      <Toolbar label="Zoom">
        <ToolbarButton icon="minus" label="Zoom out" />
        <Zoom />
        <input type="range" aria-label="Not an item" />
        <div role="slider" tabIndex={0} aria-label="Level" aria-valuenow={1} />
        <div role="spinbutton" tabIndex={0} aria-label="Count" aria-valuenow={1} />
        <div contentEditable={"plaintext-only" as never} tabIndex={0} aria-label="Note" />
        <ToolbarButton icon="plus" label="Zoom in" />
      </Toolbar>,
    );
    const controls = [...root.querySelectorAll<HTMLElement>('input, [role="slider"], [role="spinbutton"], [contenteditable]')];
    expect(controls).toHaveLength(5);
    for (const c of controls) {
      focus(c);
      for (const k of ["ArrowRight", "ArrowLeft", "Home", "End"]) {
        expect(key(c, k).defaultPrevented).toBe(false);
        expect(active()).toBe(c);
      }
    }
  });

  it("stops the keys it uses at the bar, so an ancestor's own arrow keys do not act on them too", () => {
    const outer = vi.fn();
    act(() => { render(<div onKeyDown={outer}><Three /></div>, root); });
    const [a, b] = buttons();
    focus(a!);
    key(a!, "ArrowRight");
    expect(active()).toBe(b);
    expect(outer).not.toHaveBeenCalled();
    key(b!, "ArrowDown"); // not the bar's key in a row: it carries on up
    expect(outer).toHaveBeenCalledTimes(1);
  });

  it("moves the tab stop off an item a child hides with its own state", async () => {
    let hide: (h: boolean) => void = () => {};
    function Hideable() {
      const [h, setH] = useState(false);
      hide = setH;
      return <span hidden={h}><ToolbarButton icon="gear" label="Two" /></span>;
    }
    mount(<Toolbar label="Bar"><ToolbarButton icon="agent" label="One" /><Hideable /></Toolbar>);
    const [one, two] = buttons();
    focus(two!);
    expect(stops()).toEqual([two]);
    act(() => { hide(true); });
    await act(async () => { await Promise.resolve(); });
    expect(stops()).toEqual([one]);
  });
});

describe("ToolbarButton", () => {
  it("icon-only: the label is its name and tooltip, drawn as the kit's icon button", () => {
    mount(<Toolbar label="T"><ToolbarButton icon="gear" label="Settings" /></Toolbar>);
    const b = buttons()[0]!;
    expect(b.type).toBe("button");
    expect(b.getAttribute("aria-label")).toBe("Settings");
    expect(b.title).toBe("Settings");
    expect(b.className).toBe("ib mini-tb-btn");
    expect(b.dataset.kind).toBe("ghost");
    expect(b.querySelector("svg")!.getAttribute("width")).toBe("16");
    expect(b.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("text: drawn as the kit's button, named by its text, with an optional icon and title", () => {
    mount(<Toolbar label="T"><ToolbarButton icon="plus" title="Add (⌘N)">Add widget</ToolbarButton></Toolbar>);
    const b = buttons()[0]!;
    expect(b.className).toBe("btn ghost mini-tb-btn");
    expect(b.hasAttribute("aria-label")).toBe(false);
    expect(b.textContent).toBe("Add widget");
    expect(b.title).toBe("Add (⌘N)");
    expect(b.querySelector("svg")).not.toBeNull();
  });

  it("draws every kind and size", () => {
    const kinds: [ToolbarButtonKind, string][] = [["ghost", "btn ghost"], ["plain", "btn"], ["primary", "btn primary"], ["danger", "btn danger"]];
    for (const [kind, cls] of kinds) {
      mount(<Toolbar label="T"><ToolbarButton kind={kind}>Go</ToolbarButton><ToolbarButton kind={kind} size="sm">Go</ToolbarButton><ToolbarButton kind={kind} icon="x" label="X" /></Toolbar>);
      const [md, sm, ib] = buttons();
      expect(md!.className).toBe(`${cls} mini-tb-btn`);
      expect(sm!.className).toBe(`${cls} sm mini-tb-btn`);
      expect([md!.dataset.size, sm!.dataset.size]).toEqual(["md", "sm"]);
      expect(ib!.className).toBe("ib mini-tb-btn");
      expect(ib!.dataset.kind).toBe(kind);
    }
    mount(<Toolbar label="T"><ToolbarButton icon="x" label="X" size="sm" /><ToolbarButton icon="x" label="Y" iconSize={15} /></Toolbar>);
    expect(buttons().map((b) => b.querySelector("svg")!.getAttribute("width"))).toEqual(["14", "15"]);
  });

  it("pressed is a toggle: aria-pressed true and false", () => {
    mount(<Toolbar label="T"><ToolbarButton icon="eye" label="Ghost" pressed /><ToolbarButton icon="eye" label="Skeleton" pressed={false} /><ToolbarButton icon="x" label="Plain" /></Toolbar>);
    expect(buttons().map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false", null]);
  });

  it("selected marks the current one: aria-current and the selected look", () => {
    mount(<Toolbar label="Apps"><ToolbarButton icon="grid" label="Notes" selected /><ToolbarButton icon="grid" label="Mail" /></Toolbar>);
    const [on, off] = buttons();
    expect(on!.getAttribute("aria-current")).toBe("true");
    expect(on!.hasAttribute("data-selected")).toBe(true);
    expect(off!.hasAttribute("aria-current")).toBe(false);
    expect(off!.hasAttribute("data-selected")).toBe(false);
  });

  it("describes a button that opens something, its shortcut and its description", () => {
    mount(<Toolbar label="T"><ToolbarButton icon="more" label="More actions" haspopup="menu" expanded={false} keyshortcuts="Meta+K" describedBy="d1" /></Toolbar>);
    const b = buttons()[0]!;
    expect(b.getAttribute("aria-haspopup")).toBe("menu");
    expect(b.getAttribute("aria-expanded")).toBe("false");
    expect(b.getAttribute("aria-keyshortcuts")).toBe("Meta+K");
    expect(b.getAttribute("aria-describedby")).toBe("d1");
  });

  it("disabled stays focusable in the bar, says so, and ignores presses", () => {
    const click = vi.fn();
    mount(<Toolbar label="T"><ToolbarButton icon="undo" label="Undo" disabled onClick={click} /><ToolbarButton icon="redo" label="Redo" onClick={click} /></Toolbar>);
    const [undo, redo] = buttons();
    expect(undo!.getAttribute("aria-disabled")).toBe("true");
    expect(undo!.disabled).toBe(false);
    act(() => { undo!.click(); });
    expect(click).not.toHaveBeenCalled();
    focus(redo!);
    key(redo!, "ArrowLeft");
    expect(active()).toBe(undo);
    act(() => { redo!.click(); });
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("presses with a click, handing the event on (Enter and Space are the native button's)", () => {
    const click = vi.fn();
    mount(<Toolbar label="T"><ToolbarButton icon="check" label="Done" onClick={click} /></Toolbar>);
    act(() => { buttons()[0]!.click(); });
    expect(click).toHaveBeenCalledTimes(1);
    expect(click.mock.calls[0]![0]).toBeInstanceOf(MouseEvent);
  });

  it("passes other attributes and handlers through, and its element to buttonRef", () => {
    const menu = vi.fn((e: MouseEvent) => e.preventDefault());
    const ref = { current: null as HTMLButtonElement | null };
    mount(<Toolbar label="T"><ToolbarButton icon="grid" label="Clock" id="w1" data-tbwg="w1" class="tb-wg" onContextMenu={menu} buttonRef={ref} /></Toolbar>);
    const b = buttons()[0]!;
    expect(b.id).toBe("w1");
    expect(b.dataset.tbwg).toBe("w1");
    expect(b.className).toBe("ib mini-tb-btn tb-wg");
    act(() => { b.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    expect(menu).toHaveBeenCalled();
    expect(ref.current).toBe(b);
  });

  it("checked makes a radio of a radiogroup, drawn on, in the bar's one roving order", () => {
    const pick = vi.fn();
    mount(
      <Toolbar label="Layout">
        <ToolbarGroup label="Align" radio>
          <ToolbarButton icon="box" label="Left" checked onClick={pick} />
          <ToolbarButton icon="box" label="Right" checked={false} onClick={pick} />
        </ToolbarGroup>
        <ToolbarButton icon="x" label="Close" />
      </Toolbar>,
    );
    expect(root.querySelector(".mini-tb-group")!.getAttribute("role")).toBe("radiogroup");
    const [left, right, close] = buttons();
    expect([left, right].map((b) => [b!.getAttribute("role"), b!.getAttribute("aria-checked"), b!.hasAttribute("aria-pressed")])).toEqual([["radio", "true", false], ["radio", "false", false]]);
    expect(close!.hasAttribute("role")).toBe(false);
    expect(stops()).toEqual([left]);
    focus(left!);
    key(left!, "ArrowRight"); expect(active()).toBe(right);
    act(() => { right!.click(); });
    expect(pick).toHaveBeenCalledTimes(1);
    key(right!, "ArrowRight"); expect(active()).toBe(close);
  });

  it("draws a glyph of the caller's own as an icon-only button, named and titled by its label", () => {
    mount(<Toolbar label="Apps"><ToolbarButton glyph={<img alt="" src="data:," class="app-ic" />} label="Notes" /></Toolbar>);
    const b = buttons()[0]!;
    expect(b.className).toBe("ib mini-tb-btn");
    expect(b.getAttribute("aria-label")).toBe("Notes");
    expect(b.title).toBe("Notes");
    expect(b.querySelector("img.app-ic")).not.toBeNull();
    expect(b.querySelector("svg")).toBeNull();
  });

  it("needs a label to be icon-only (a type error, as IconButton's)", () => {
    // @ts-expect-error an icon-only button without a label has no name
    const bare = <ToolbarButton icon="x" />;
    const text = <ToolbarButton>Go</ToolbarButton>;
    expect([bare.type, text.type]).toEqual([ToolbarButton, ToolbarButton]);
  });

  it("outside a Toolbar keeps the native tab order", () => {
    act(() => { render(<ToolbarButton icon="x" label="Close" />, root); });
    expect(buttons()[0]!.hasAttribute("tabindex")).toBe(false);
  });
});

describe("ToolbarButton badge", () => {
  it("shows a count, hidden from the reader, and adds it to the name", () => {
    mount(<Toolbar label="T"><ToolbarButton icon="more" label="More actions" badge={3} badgeLabel="3 more" /><ToolbarButton icon="bell" label="Alerts" badge={5} /></Toolbar>);
    const [more, alerts] = buttons();
    const badge = more!.querySelector(".mini-tb-badge")!;
    expect(badge.textContent).toBe("3");
    expect(badge.getAttribute("aria-hidden")).toBe("true");
    expect(more!.getAttribute("aria-label")).toBe("More actions, 3 more");
    expect(alerts!.getAttribute("aria-label")).toBe("Alerts, 5");
    expect(more!.title).toBe("More actions");
  });

  it("caps a large count, draws a dot for true, and hides 0 / false", () => {
    mount(
      <Toolbar label="T">
        <ToolbarButton icon="bell" label="A" badge={120} />
        <ToolbarButton icon="bell" label="B" badge badgeLabel="unread" />
        <ToolbarButton icon="bell" label="C" badge />
        <ToolbarButton icon="bell" label="D" badge={0} />
        <ToolbarButton icon="bell" label="E" badge={false} />
      </Toolbar>,
    );
    const [a, b, c, d, e] = buttons();
    expect(a!.querySelector(".mini-tb-badge")!.textContent).toBe("99+");
    expect(a!.getAttribute("aria-label")).toBe("A, 120");
    expect(b!.querySelector(".mini-tb-badge")!.hasAttribute("data-dot")).toBe(true);
    expect(b!.getAttribute("aria-label")).toBe("B, unread");
    expect(c!.getAttribute("aria-label")).toBe("C, new"); // a bare dot never rests on colour alone
    expect(d!.querySelector(".mini-tb-badge")).toBeNull();
    expect(e!.querySelector(".mini-tb-badge")).toBeNull();
  });

  it("speaks a text button's badge through hidden text", () => {
    mount(<Toolbar label="T"><ToolbarButton badge={2} badgeLabel="2 need you">Needs you</ToolbarButton></Toolbar>);
    const b = buttons()[0]!;
    expect(b.hasAttribute("aria-label")).toBe(false);
    expect(b.querySelector(".sr-only")!.textContent).toBe(", 2 need you");
    expect(b.querySelector(".mini-tb-badge")!.textContent).toBe("2");
  });

  it("toolbarBadge", () => {
    expect(toolbarBadge(undefined)).toBeNull();
    expect(toolbarBadge("")).toBeNull();
    expect(toolbarBadge("new")).toEqual({ text: "new", spoken: "new" });
    expect(toolbarBadge(100, "100 more")).toEqual({ text: "99+", spoken: "100 more" });
    expect(toolbarBadge(99)).toEqual({ text: "99", spoken: "99" });
    expect(toolbarBadge(true)).toEqual({ text: "", spoken: "new" });
    expect(toolbarBadge(true, "")).toEqual({ text: "", spoken: "new" });
    expect(toolbarBadge(true, "unread")).toEqual({ text: "", spoken: "unread" });
  });
});

describe("overflow", () => {
  it("toolbarFit: all when they fit, else as many as leave room for More", () => {
    expect(toolbarFit(200, 26, 2, 5)).toBe(5); // 5×26 + 4×2 = 138
    expect(toolbarFit(138, 26, 2, 5)).toBe(5);
    expect(toolbarFit(137, 26, 2, 5)).toBe(3); // (137 − 26) / 28 = 3.96
    expect(toolbarFit(100, 26, 2, 5, 40)).toBe(2);
    expect(toolbarFit(20, 26, 2, 5)).toBe(0);
    expect(toolbarFit(0, 26, 2, 5)).toBe(5); // unmeasured: everything
    expect(toolbarFit(100, 0, 2, 5)).toBe(5);
    expect(toolbarFit(100, 26, 2, 0)).toBe(0);
  });

  it("useToolbarOverflow measures the bar and its items", () => {
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) { return this.getAttribute("role") === "toolbar" ? 100 : 0; });
    const item = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(26);
    try {
      const all = ["a", "b", "c", "d", "e", "f"];
      function Strip() {
        const bar = useRef<HTMLDivElement>(null);
        const fit = useToolbarOverflow(bar, all.length);
        const more = all.length - fit;
        return (
          <Toolbar label="Actions" toolbarRef={bar}>
            {all.slice(0, fit).map((a) => <ToolbarButton key={a} icon="box" label={a} />)}
            {more > 0 && <ToolbarButton icon="more" label="More actions" haspopup="menu" badge={more} badgeLabel={`${more} more`} />}
          </Toolbar>
        );
      }
      act(() => { render(<Strip />, root); });
      // happy-dom has no gap, so (100 − 26) / 26 = 2.8 → 2 fit, 4 under More.
      expect(buttons().map((b) => b.getAttribute("aria-label"))).toEqual(["a", "b", "More actions, 4 more"]);
    } finally { width.mockRestore(); item.mockRestore(); }
  });

  it("useToolbarOverflow lets items back in when they shrink (compact density, smaller text)", () => {
    const observers: { cb: () => void; targets: Element[] }[] = [];
    vi.stubGlobal("ResizeObserver", class {
      o: { cb: () => void; targets: Element[] };
      constructor(cb: () => void) { this.o = { cb, targets: [] }; observers.push(this.o); }
      observe(t: Element) { this.o.targets.push(t); }
      disconnect() { this.o.targets = []; }
    });
    let size = 40;
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) { return this.getAttribute("role") === "toolbar" ? 100 : 0; });
    const item = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => size);
    try {
      function Strip() {
        const bar = useRef<HTMLDivElement>(null);
        const fit = useToolbarOverflow(bar, 6);
        return (
          <Toolbar label="Actions" toolbarRef={bar}>
            {Array.from({ length: fit }, (_, i) => <ToolbarButton key={i} icon="box" label={`i${i}`} />)}
            {fit < 6 && <ToolbarButton icon="more" label="More" />}
          </Toolbar>
        );
      }
      act(() => { render(<Strip />, root); });
      expect(buttons()).toHaveLength(2); // (100 − 40) / 40 → 1, plus More
      const live = observers.filter((o) => o.targets.length > 0);
      expect(live).toHaveLength(1);
      expect(live[0]!.targets.some((t) => t.tagName === "BUTTON")).toBe(true); // the items are watched, not only the bar
      size = 20;
      act(() => { live[0]!.cb(); });
      act(() => { for (const o of observers.filter((x) => x.targets.length > 0)) o.cb(); });
      expect(buttons()).toHaveLength(5); // (100 − 20) / 20 → 4, plus More
    } finally { width.mockRestore(); item.mockRestore(); vi.unstubAllGlobals(); }
  });

  it("useToolbarOverflow keeps everything when nothing is measured", () => {
    function Strip() {
      const bar = useRef<HTMLDivElement>(null);
      const fit = useToolbarOverflow(bar, 4);
      return <Toolbar label="A" toolbarRef={bar}>{Array.from({ length: fit }, (_, i) => <ToolbarButton key={i} icon="box" label={`i${i}`} />)}</Toolbar>;
    }
    act(() => { render(<Strip />, root); });
    expect(buttons()).toHaveLength(4);
  });
});

describe("toolbar.css", () => {
  const css = readFileSync("src/parts/toolbar.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const tokens = readFileSync("src/tokens.css", "utf8");
  const declared = new Set([...tokens.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  const decls = [...css.matchAll(/([\w-]+)\s*:\s*([^;{}]+)[;}]/g)].map((m) => ({ prop: m[1]!, value: m[2]!.trim() }));
  const SYSTEM = /\b(Canvas|CanvasText|Highlight|HighlightText|GrayText|ButtonText|ButtonFace)\b/;

  it("has declarations to check", () => { expect(decls.length).toBeGreaterThan(30); });

  it("takes every value from a token: no colours, lengths, weights, opacities or durations written out", () => {
    const bad = decls.filter(({ prop, value }) => {
      if (prop.startsWith("--")) return true; // defines no tokens of its own
      const rest = value.replace(/var\(--[\w-]+\)/g, "");
      if (/#[0-9a-f]{3,8}\b|\b(rgb|rgba|hsl|hsla|oklch|oklab|color-mix)\(/i.test(rest)) return true;
      if (/\b(white|black|red|gray|grey)\b/i.test(rest)) return true;
      const numbers = rest.replace(/\b1px\b/g, "").match(/-?\d*\.?\d+[a-z%]*/gi) ?? [];
      return numbers.some((n) => !/^-?0(px)?$/.test(n) && n !== "100%");
    });
    expect(bad).toEqual([]);
  });

  it("uses only tokens that tokens.css declares", () => {
    const used = [...css.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(20);
    expect(used.filter((t) => !declared.has(t))).toEqual([]);
  });

  it("writes 1px only for forced-colours hairlines, and system colours only under forced colours", () => {
    const forced = css.slice(css.indexOf("@media (forced-colors: active)"));
    const before = css.slice(0, css.indexOf("@media (forced-colors: active)"));
    expect(before).not.toMatch(/\b1px\b/);
    expect(before).not.toMatch(SYSTEM);
    expect(forced).toMatch(/Highlight/);
    expect(forced).toMatch(/forced-color-adjust: none/);
  });

  it("states sizes from the density tokens, so compact density and a finger resize every item", () => {
    expect(css).toMatch(/\.mini-tb-btn\.ib\[data-size="sm"\][^}]*var\(--hit-sm\)/);
    expect(css).not.toMatch(/\b(min-)?(height|width):\s*[1-9]/);
  });

  /** Splits a selector list at its top-level commas (not those inside :is() or :not()). */
  const split = (list: string): string[] => {
    const out: string[] = []; let depth = 0; let cur = "";
    for (const ch of list) {
      if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; continue; }
      if (ch === "(") depth++;
      if (ch === ")") depth--;
      cur += ch;
    }
    return [...out, cur.trim()];
  };
  const parse = (text: string) => [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sels: split(m[1]!), body: m[2]! }));
  const forcedAt = css.indexOf("@media (forced-colors: active)");
  const rules = parse(css.replace(/@media[^{]*\{/, ""));
  const normal = parse(css.slice(0, forcedAt));
  const forced = parse(css.slice(forcedAt).replace(/^@media[^{]*\{/, ""));
  /** CSS specificity [ids, classes, elements] for the selectors this file writes (:is / :not take their highest argument). */
  const spec = (sel: string): number[] => {
    let s = sel; const out = [0, 0, 0];
    const add = (v: number[]) => { for (let i = 0; i < 3; i++) out[i]! += v[i]!; };
    s = s.replace(/:(is|not|where)\(((?:[^()]|\([^()]*\))*)\)/g, (_, fn: string, args: string) => {
      if (fn !== "where") add(split(args).map((a) => spec(a.trim())).sort((x, y) => x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!).pop()!);
      return " ";
    });
    s = s.replace(/\[[^\]]*\]/g, () => { out[1]!++; return " "; });
    out[0]! += (s.match(/#[\w-]+/g) ?? []).length;
    out[1]! += (s.match(/\.[\w-]+|:(?!:)[\w-]+/g) ?? []).length;
    out[2]! += (s.match(/(^|[\s>+~])[a-z][\w-]*/gi) ?? []).length;
    return out;
  };
  const beats = (a: number[], b: number[]) => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!;

  it("counts specificity the way the browser does", () => {
    expect(spec('.mini-tb-btn[aria-pressed="true"]')).toEqual([0, 2, 0]);
    expect(spec('.mini-tb-btn:is(.ib, .btn)[aria-pressed="true"]')).toEqual([0, 3, 0]);
    expect(spec(".btn.ghost:hover:not(:disabled)")).toEqual([0, 4, 0]);
    expect(spec('.mini-tb-btn[data-kind="primary"] .mini-tb-badge')).toEqual([0, 3, 0]);
    expect(split(".a:is(.b, .c), .d")).toEqual([".a:is(.b, .c)", ".d"]);
  });

  it("keeps the on state on under the pointer: its hover rule outranks the kit's button hovers", () => {
    const on = normal.filter((r) => r.sels.some((x) => x.includes('[aria-pressed="true"]')) && /background/.test(r.body));
    const hovers = on.flatMap((r) => r.sels).filter((x) => x.includes(":hover"));
    expect(hovers.length).toBeGreaterThanOrEqual(2);
    const kit = [".btn.ghost:hover:not(:disabled)", ".btn.danger:hover:not(:disabled)", ".ib:hover:not(:disabled)", ".btn.primary:hover:not(:disabled)"];
    for (const h of hovers) for (const k of kit) expect(beats(spec(h), spec(k))).toBeGreaterThan(0);
    // and comes after the aria-disabled hovers it ties with
    expect(css.indexOf('[aria-pressed="true"]')).toBeGreaterThan(css.lastIndexOf('[aria-disabled="true"]:hover'));
  });

  it("under forced colours, repeats every selector it must outrank, so no author colour survives", () => {
    const forcedSels = new Set(forced.filter((r) => /forced-color-adjust:\s*none/.test(r.body)).flatMap((r) => r.sels));
    const colouredOn = normal.filter((r) => /background|color/.test(r.body)).flatMap((r) => r.sels).filter((x) => /aria-pressed|aria-checked|data-selected/.test(x) && !/aria-disabled/.test(x));
    const badge = normal.filter((r) => /background|color/.test(r.body)).flatMap((r) => r.sels).filter((x) => x.includes("mini-tb-badge"));
    expect(colouredOn.length).toBeGreaterThanOrEqual(5);
    expect(badge.length).toBeGreaterThanOrEqual(3);
    for (const sel of [...colouredOn, ...badge]) expect(forcedSels.has(sel), sel).toBe(true);
  });

  it("draws the floating bar on the regular material, and the on state stronger under Liquid Glass", () => {
    const surface = rules.find((r) => r.sels.includes(".mini-toolbar[data-surface]") && /background/.test(r.body))!.body;
    expect(surface).toMatch(/background:\s*var\(--mat-regular\)/);
    expect(surface).toMatch(/(^|[^-])backdrop-filter:\s*var\(--mat-regular-filter\)/);
    expect(surface).toMatch(/-webkit-backdrop-filter:\s*var\(--mat-regular-filter\)/);
    expect(surface).not.toMatch(/--raised/);
    const liquid = normal.find((r) => r.sels.some((x) => x.startsWith('[data-material="liquid"]') && x.includes("aria-pressed")))!;
    expect(liquid.body).toMatch(/var\(--sel-strong\)/);
  });

  it("gives the count the badge colour pair and a min-height that grows with the text", () => {
    const badge = normal.find((r) => r.sels.length === 1 && r.sels[0] === ".mini-tb-badge")!.body;
    expect(badge).toMatch(/background:\s*var\(--badge-red\)/);
    expect(badge).toMatch(/color:\s*var\(--on-badge\)/);
    expect(badge).toMatch(/min-height:/);
    expect(badge).not.toMatch(/(^|[\s;])height:/);
    expect(badge).not.toMatch(/line-height:\s*var\(--sp-/);
  });

  it("adds no motion of its own (the kit's button transitions already stop under reduced motion)", () => {
    expect(css).not.toMatch(/\b(transition|animation)\s*:/);
  });
});

describe("Toolbar roving={false}", () => {
  const plain = (node: preact.ComponentChild) => { act(() => { render(node, root); }); return root.firstElementChild as HTMLElement; };

  it("keeps every item in the native Tab order and moves nothing on arrow keys", () => {
    const bar = plain(
      <Toolbar roving={false} role="toolbar" label="Edit">
        <ToolbarButton icon="undo" label="Undo" />
        <ToolbarButton icon="redo" label="Redo" />
        <ToolbarButton icon="trash" label="Delete" />
      </Toolbar>,
    );
    const all = buttons(bar);
    expect(all.map((b) => b.getAttribute("tabindex"))).toEqual([null, null, null]);
    all[0]!.focus();
    for (const k of ["ArrowRight", "ArrowDown", "End"]) expect(key(all[0]!, k).defaultPrevented).toBe(false);
    expect(active()).toBe(all[0]);
  });

  it("keeps the role and name it is given, or has none", () => {
    const named = plain(<Toolbar roving={false} role="toolbar" label="Edit dashboard" class="bar-btns" id="b1"><ToolbarButton icon="undo" label="Undo" /></Toolbar>);
    expect(named.getAttribute("role")).toBe("toolbar");
    expect(named.getAttribute("aria-label")).toBe("Edit dashboard");
    expect(named.classList.contains("mini-toolbar") && named.classList.contains("bar-btns") && named.id === "b1").toBe(true);
    const bare = plain(<Toolbar roving={false} label="Ignored"><ToolbarButton icon="undo" label="Undo" /></Toolbar>);
    expect(bare.getAttribute("role")).toBeNull();
    expect(bare.getAttribute("aria-label")).toBeNull();
    expect(bare.classList.contains("mini-toolbar")).toBe(true);
    const group = plain(<Toolbar roving={false} role="group" label="Actions"><ToolbarButton icon="undo" label="Undo" /></Toolbar>);
    expect(group.getAttribute("role")).toBe("group");
    expect(group.getAttribute("aria-orientation")).toBeNull();
  });

  it("passes the bar's own onKeyDown through and still draws the surface", () => {
    const seen: string[] = [];
    const bar = plain(<Toolbar roving={false} role="toolbar" label="Keys" surface onKeyDown={(e) => seen.push(e.key)}><ToolbarButton icon="undo" label="Undo" /></Toolbar>);
    key(buttons(bar)[0]!, "x");
    expect(seen).toEqual(["x"]);
    expect(bar.hasAttribute("data-surface")).toBe(true);
  });

  it("does not make items inside a roving bar roving when nested in it", () => {
    act(() => { render(<Toolbar label="Outer"><ToolbarButton icon="undo" label="Undo" /><Toolbar roving={false} label="Inner"><ToolbarButton icon="redo" label="Redo" /></Toolbar></Toolbar>, root); });
    expect(buttons().find((b) => b.getAttribute("aria-label") === "Redo")!.hasAttribute("tabindex")).toBe(false);
  });
});
