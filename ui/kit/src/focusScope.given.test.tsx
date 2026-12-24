// @vitest-environment happy-dom
// An overlay in an app's frame that may not take focus yet (it was opened from the shell's own bar) goes in when the frame is given
// the keyboard, and only if nothing in the frame has it by then.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { useFocusScope } from "./index";

let root: HTMLElement;
function Overlay() {
  const ref = useRef<HTMLDivElement>(null);
  useFocusScope(ref, { trap: true, first: "input" });
  return <div ref={ref} role="dialog"><button type="button">Close</button><input aria-label="Find" /></div>;
}
const given = () => window.dispatchEvent(new Event("focus"));

beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { vi.restoreAllMocks(); act(() => render(null, root)); root.remove(); });

/** Opens the overlay while the browser refuses focus, as it does in a frame the person has not been in. */
function openRefused() {
  const refuse = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(() => {});
  act(() => render(<Overlay />, root));
  refuse.mockRestore();
  expect(document.activeElement).toBe(document.body);
}

describe("an overlay in a frame that has no keyboard yet", () => {
  it("takes focus where it wanted it once the frame is given the keyboard", () => {
    openRefused();
    given();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Find");
  });

  it("leaves focus where something else has it, and never asks twice", () => {
    openRefused();
    const other = root.querySelector("button") as HTMLButtonElement;
    other.focus();
    given();
    expect(document.activeElement).toBe(other);
    other.blur();
    given();
    expect(document.activeElement).toBe(document.body);
  });

  it("goes in with the first letter typed where the browser still refuses, and not with a shortcut or Tab", () => {
    const type = (init: KeyboardEventInit) => window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
    const stillRefused = () => {
      const refuse = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(() => {});
      act(() => render(<Overlay />, root));
      given();
      refuse.mockRestore();
    };
    stillRefused();
    type({ key: "l" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Find");
    for (const key of [{ key: "f", ctrlKey: true }, { key: " " }]) {
      act(() => render(null, root));
      stillRefused();
      type(key);
      expect(document.activeElement).toBe(document.body);
      type({ key: "l" }); // the first key was not it: the keyboard is the person's to move from here
      expect(document.activeElement).toBe(document.body);
    }
  });

  it("asks for nothing once it is closed", () => {
    openRefused();
    const add = vi.spyOn(window, "removeEventListener");
    act(() => render(null, root));
    expect(add).toHaveBeenCalledWith("focus", expect.any(Function));
    given();
    expect(document.activeElement).toBe(document.body);
  });
});
