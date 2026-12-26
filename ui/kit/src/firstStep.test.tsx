// @vitest-environment happy-dom
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asksFirstStep, useFirstField } from "./firstStep";

function First({ asked }: { asked?: number }) {
  const box = useRef<HTMLDivElement>(null);
  useFirstField(box, asked);
  return <div ref={box}><button type="button">Add</button><input aria-label="First" /></div>;
}
let root: HTMLElement, focused = true;
const draw = (asked?: number) => act(() => { render(<First asked={asked} />, root); });
const at = () => document.activeElement?.getAttribute("aria-label") ?? "";
const key = (init: KeyboardEventInit) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", init)); });
beforeEach(() => { focused = true; vi.spyOn(document, "hasFocus").mockImplementation(() => focused); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => { render(null, root); }); document.body.replaceChildren(); vi.restoreAllMocks(); });

describe("the first step", () => {
  it("knows when Mini asks for it", () => {
    expect([{ startWith: "first" }, { startWith: "week" }, {}, null, "first"].map(asksFirstStep)).toEqual([true, false, false, false, false]);
  });
  it("puts the keyboard in the first field of a window that has the focus", async () => { await draw(); expect(at()).toBe("First"); });
  it("waits in the background until the person comes, and takes the keyboard from nothing", async () => {
    focused = false; await draw(); expect(at()).toBe("");
    await act(() => { window.dispatchEvent(new Event("focus")); }); expect(at()).toBe("First");
    const other = document.createElement("input"); other.setAttribute("aria-label", "Other"); document.body.append(other); other.focus();
    await key({ key: "a" }); expect(at()).toBe("Other");
  });
  it("brings the keyboard with the first letter typed, not with a shortcut", async () => {
    focused = false; await draw();
    await key({ key: "k", ctrlKey: true }); await key({ key: "Tab" }); expect(at()).toBe("");
    await key({ key: "N" }); expect(at()).toBe("First");
  });
  it("comes back each time it is asked for", async () => {
    focused = false; await draw(1); expect(at()).toBe("First");
    (document.activeElement as HTMLElement).blur(); await draw(2); expect(at()).toBe("First");
  });
});
