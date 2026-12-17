// @vitest-environment happy-dom
// Home (outside a text box) goes to the top of the chat, the way End comes back down.
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it } from "vitest";
import { JumpToLatest } from "../src/ui/JumpToLatest";

describe("Home key", () => {
  it("goes to the top of the thread", async () => {
    const box = document.createElement("div");
    Object.defineProperty(box, "scrollHeight", { value: 2000, configurable: true });
    Object.defineProperty(box, "clientHeight", { value: 400, configurable: true });
    (box as unknown as { scrollTo?: unknown }).scrollTo = undefined;
    box.scrollTop = 1600;
    const root = document.createElement("div");
    document.body.append(box, root);
    await act(() => render(<JumpToLatest target={() => box} />, root));
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true })); });
    expect(box.scrollTop).toBe(0);
  });
});
