// @vitest-environment happy-dom
// Jump to latest: shown only once the thread is scrolled well above its end; pressing it scrolls back down and hides it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it } from "vitest";
import { JumpToLatest, farFromBottom } from "../src/ui/JumpToLatest";

describe("jump to latest", () => {
  it("counts the thread as far from the bottom only past the threshold", () => {
    expect(farFromBottom({ scrollHeight: 2000, scrollTop: 1600, clientHeight: 400 })).toBe(false);
    expect(farFromBottom({ scrollHeight: 2000, scrollTop: 100, clientHeight: 400 })).toBe(true);
  });

  it("appears when scrolled up and scrolls back down when pressed", async () => {
    const box = document.createElement("div");
    Object.defineProperty(box, "scrollHeight", { value: 2000, configurable: true });
    Object.defineProperty(box, "clientHeight", { value: 400, configurable: true });
    box.scrollTop = 1600;
    const root = document.createElement("div");
    document.body.append(box, root);
    await act(() => render(<JumpToLatest target={() => box} />, root));
    expect(root.querySelector(".ag-jump-latest")).toBeNull();
    box.scrollTop = 0;
    await act(() => { box.dispatchEvent(new Event("scroll")); });
    const btn = root.querySelector<HTMLButtonElement>(".ag-jump-latest");
    expect(btn?.textContent).toContain("Jump to latest");
    (box as unknown as { scrollTo?: unknown }).scrollTo = undefined;
    await act(() => { btn!.click(); });
    expect(box.scrollTop).toBeGreaterThan(0);
    expect(root.querySelector(".ag-jump-latest")).toBeNull();
  });
});

describe("jump to latest: New badge and End key", () => {
  it("wears New when messages arrive below, and End jumps", async () => {
    const box = document.createElement("div");
    Object.defineProperty(box, "scrollHeight", { value: 2000, configurable: true });
    Object.defineProperty(box, "clientHeight", { value: 400, configurable: true });
    box.scrollTop = 0;
    const root = document.createElement("div");
    document.body.append(box, root);
    await act(() => render(<JumpToLatest target={() => box} watch="c" count={3} />, root));
    expect(root.querySelector(".ag-new-badge")).toBeNull();
    await act(() => render(<JumpToLatest target={() => box} watch="c" count={4} />, root));
    expect(root.querySelector(".ag-new-badge")?.textContent).toBe("New");
    (box as unknown as { scrollTo?: unknown }).scrollTo = undefined;
    await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true })); });
    expect(box.scrollTop).toBeGreaterThan(0);
    expect(root.querySelector(".ag-jump-latest")).toBeNull();
  });
});
