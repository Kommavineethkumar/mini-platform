// @vitest-environment happy-dom
// The kit's listbox in a real DOM: a field that opens a list whose rows can carry a face and a second line.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { BotAvatar, Listbox, type ListboxOption, MenuItem, Popover, setOverlayHold, setOverlayReady } from "./index";

let root: HTMLElement;
let tick = 0;
// The window's popup manager is shared by the tests of this file: a press that closed a list swallows a click for a moment, so each test gets its own second.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(1_700_000_000_000 + ++tick * 5000); root = document.createElement("div"); root.id = "app"; document.body.appendChild(root); });
afterEach(() => { vi.useRealTimers(); act(() => { render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.remove(); setOverlayHold(null); setOverlayReady(null); });

const key = (k: string, target: EventTarget = document.activeElement ?? document.body) => { const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); act(() => { target.dispatchEvent(ev); }); return ev; };
const click = (el: Element | null | undefined) => { if (!el) throw new Error("nothing to click"); act(() => { (el as HTMLElement).focus(); (el as HTMLElement).click(); }); };

const OPTIONS: ListboxOption<string>[] = [
  { value: "", label: "No bot" },
  { value: "b1", label: "Scout", sub: "Finds what changed", lead: <BotAvatar seed="b1" glyph="S" size="sm" /> },
  { value: "b2", label: "Ledger", sub: "Keeps the books", lead: <BotAvatar seed="b2" hue={120} size="sm" /> },
  { value: "b3", label: "Relay", disabled: true },
];

const picked = vi.fn();
function Host({ start = "b1", disabled, invalid, hint, label = "Bot", ariaLabel, placeholder }: { start?: string; disabled?: boolean; invalid?: boolean; hint?: string; label?: string; ariaLabel?: string; placeholder?: string }) {
  const [v, setV] = useState(start);
  return <Listbox label={label || undefined} ariaLabel={ariaLabel} value={v} options={OPTIONS} onChange={(x) => { picked(x); setV(x); }} disabled={disabled} invalid={invalid} hint={hint} placeholder={placeholder} />;
}
const mount = (props: Parameters<typeof Host>[0] = {}) => { picked.mockClear(); act(() => { render(<Host {...props} />, root); }); };
const field = () => { const b = root.querySelector<HTMLButtonElement>("button.mini-listbox"); if (!b) throw new Error("no listbox field"); return b; };
const list = () => document.querySelector<HTMLElement>('[role="listbox"]');
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
const names = (id: string | null) => (id ?? "").split(" ").filter(Boolean).map((x) => document.getElementById(x)?.textContent ?? "");

describe("Listbox", () => {
  it("closed, shows the chosen option with its face and is named by its label and its value", () => {
    mount();
    const b = field();
    expect(b.getAttribute("aria-haspopup")).toBe("listbox");
    expect(b.getAttribute("aria-expanded")).toBe("false");
    expect(b.type).toBe("button");
    expect(b.querySelector(".mini-bot")).not.toBeNull();
    expect(names(b.getAttribute("aria-labelledby"))).toEqual(["Bot", "Scout"]);
    expect(root.querySelector("label")?.getAttribute("for")).toBe(b.id);
    expect(list()).toBeNull();
  });

  it("without a visible label, the name it is given carries the value too", () => {
    mount({ label: "", ariaLabel: "Voice target", start: "b2" });
    expect(field().getAttribute("aria-label")).toBe("Voice target: Ledger");
    expect(field().hasAttribute("aria-labelledby")).toBe(false);
  });

  it("opens a list with one row per option, each with its face, its name and its second line", () => {
    mount();
    click(field());
    expect(field().getAttribute("aria-expanded")).toBe("true");
    expect(list()?.getAttribute("aria-label")).toBe("Bot");
    expect(rows().map((r) => r.querySelector(".t")?.textContent)).toEqual(["No bot", "Scout", "Ledger", "Relay"]);
    expect(rows().map((r) => r.querySelector(".mini-opt-sub")?.textContent ?? null)).toEqual([null, "Finds what changed", "Keeps the books", null]);
    expect(rows().map((r) => r.querySelector(".mini-bot") !== null)).toEqual([false, true, true, false]);
    expect(rows().map((r) => r.getAttribute("aria-selected"))).toEqual(["false", "true", "false", "false"]);
  });

  it("in a panel, opens over it: a choice closes the list and the panel stays", () => {
    const closed = vi.fn();
    act(() => { render(<Popover role="dialog" x={10} y={10} label="Panel" onClose={closed}><Host /></Popover>, root); });
    const b = document.querySelector<HTMLButtonElement>('[role="dialog"] button.mini-listbox');
    click(b);
    expect(rows()).toHaveLength(4);
    click(rows()[2]);
    expect(list()).toBeNull();
    expect(closed).not.toHaveBeenCalled();
    expect(picked).toHaveBeenLastCalledWith("b2");
    expect(document.activeElement).toBe(b);
  });

  it("puts focus on the chosen row when it opens", () => {
    mount();
    click(field());
    expect(rows()).toHaveLength(4);
    expect(document.activeElement).toBe(rows()[1]);
  });

  it("puts focus on the first row when nothing is chosen", () => {
    mount({ start: "gone" });
    click(field());
    expect(rows()).toHaveLength(4);
    expect(document.activeElement).toBe(rows()[0]);
  });

  it("moves with the arrow keys, Home and End, and by typing a name", () => {
    mount();
    click(field());
    key("ArrowDown");
    expect(document.activeElement).toBe(rows()[2]);
    key("Home");
    expect(document.activeElement).toBe(rows()[0]);
    key("End");
    expect(document.activeElement).toBe(rows()[2]); // the last row is disabled, so the keys skip it
    key("ArrowUp");
    expect(document.activeElement).toBe(rows()[1]);
    key("l");
    expect(document.activeElement).toBe(rows()[2]);
  });

  it("choosing a row tells the caller, closes the list and puts focus back on the field", () => {
    mount();
    click(field());
    click(rows()[2]);
    expect(picked).toHaveBeenCalledTimes(1);
    expect(picked).toHaveBeenCalledWith("b2");
    expect(list()).toBeNull();
    expect(field().getAttribute("aria-expanded")).toBe("false");
    expect(names(field().getAttribute("aria-labelledby"))).toEqual(["Bot", "Ledger"]);
    expect(document.activeElement).toBe(field());
  });

  it("choosing the row already chosen closes the list without telling the caller", () => {
    mount();
    click(field());
    click(rows()[1]);
    expect(picked).not.toHaveBeenCalled();
    expect(list()).toBeNull();
  });

  it("Escape closes the list, changes nothing and puts focus back on the field", () => {
    mount();
    click(field());
    key("ArrowDown");
    key("Escape");
    expect(list()).toBeNull();
    expect(picked).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field());
  });

  it("opens from the keyboard with the arrow keys", () => {
    mount();
    act(() => { field().focus(); });
    const ev = key("ArrowDown", field());
    expect(ev.defaultPrevented).toBe(true);
    expect(list()).not.toBeNull();
    key("Escape");
    key("ArrowUp", field());
    expect(list()).not.toBeNull();
  });

  it("a row that is turned off cannot be chosen", () => {
    mount();
    click(field());
    const off = rows()[3];
    expect(off?.hasAttribute("disabled")).toBe(true);
    act(() => { off?.click(); });
    expect(picked).not.toHaveBeenCalled();
  });

  it("turned off, it does not open", () => {
    mount({ disabled: true });
    expect(field().disabled).toBe(true);
    act(() => { field().click(); });
    expect(list()).toBeNull();
  });

  it("shows the placeholder when the value is none of the options", () => {
    mount({ start: "gone", placeholder: "Pick a bot" });
    expect(field().querySelector(".t")?.textContent).toBe("Pick a bot");
    expect(field().querySelector(".mini-bot")).toBeNull();
  });

  it("carries the hint and the invalid mark to the field", () => {
    mount({ invalid: true, hint: "Runs the recipe" });
    expect(field().getAttribute("aria-invalid")).toBe("true");
    expect(names(field().getAttribute("aria-describedby"))).toEqual(["Runs the recipe"]);
    mount();
    expect(field().hasAttribute("aria-invalid")).toBe(false);
    expect(field().hasAttribute("aria-describedby")).toBe(false);
  });
});

describe("Popover with a role", () => {
  it("is still a menu unless it is told to be a list", () => {
    act(() => { render(<Popover x={1} y={1}><MenuItem>One</MenuItem></Popover>, root); });
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    expect(document.querySelector('[role="listbox"]')).toBeNull();
  });

  it("opens no narrower than its rows were said to need", () => {
    const width = (menuWidth?: number) => {
      act(() => { render(<Listbox ariaLabel="Hand to" value="" options={OPTIONS} onChange={() => {}} width={150} menuWidth={menuWidth} />, root); });
      click(field());
      const w = list()?.style.width;
      act(() => { render(null, root); });
      return w;
    };
    expect([width(), width(380), width(100)]).toEqual(["220px", "380px", "220px"]);
  });
});
