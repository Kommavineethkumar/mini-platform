// @vitest-environment happy-dom
// A menu scope (useFocusScope with `menu`) stops on every kind of menu item: `menuitem`, `menuitemradio` and
// `menuitemcheckbox` (a zoom menu of radios, a View menu with a checkbox), and passes over one turned off with
// `aria-disabled="true"` for the arrows and the focus on open, as typeahead already did (CHANGE_REQUESTS RV10c-1).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";
import { useFocusScope } from "./index";

let root: HTMLElement;

function ZoomMenu({ items = "menu" }: { items?: "menu" | "listbox" }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusScope(ref, { menu: true, onEscape: () => {}, ...(items === "listbox" ? { items: "option" as const } : {}) });
  if (items === "listbox") {
    return (
      <div ref={ref} role="listbox">
        <button type="button" role="option">One</button>
        <button type="button" role="menuitem">Not a row of a list</button>
        <button type="button" role="option">Two</button>
      </div>
    );
  }
  return (
    <div ref={ref} role="menu">
      <button type="button" role="menuitem" aria-disabled="true">Actual size</button>
      <button type="button" role="menuitemradio" aria-checked="true">Fit width</button>
      <button type="button" role="menuitemradio" aria-checked="false">Fit page</button>
      <hr />
      <button type="button" role="menuitemcheckbox" aria-checked="false">Two pages</button>
      <button type="button" role="menuitem" disabled>Print</button>
    </div>
  );
}

const key = (k: string) => document.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
const focused = () => document.activeElement?.textContent;

beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

describe("a menu scope walks every kind of menu item", () => {
  it("opens on the first item that is on, and the arrows reach radios and checkboxes", async () => {
    await act(async () => { render(<ZoomMenu />, root); });
    expect(focused()).toBe("Fit width");
    key("ArrowDown");
    expect(focused()).toBe("Fit page");
    key("ArrowDown");
    expect(focused()).toBe("Two pages");
    key("ArrowDown");
    expect(focused()).toBe("Fit width"); // wraps past the disabled and the aria-disabled items
    key("ArrowUp");
    expect(focused()).toBe("Two pages");
    key("Home");
    expect(focused()).toBe("Fit width");
    key("End");
    expect(focused()).toBe("Two pages");
  });

  it("typeahead finds a radio item", async () => {
    await act(async () => { render(<ZoomMenu />, root); });
    key("t");
    expect(focused()).toBe("Two pages");
  });

  it("a list of options walks its options only", async () => {
    await act(async () => { render(<ZoomMenu items="listbox" />, root); });
    expect(focused()).toBe("One");
    key("ArrowDown");
    expect(focused()).toBe("Two");
  });
});
