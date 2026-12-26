// @vitest-environment happy-dom
// Jump to latest: shown only once the thread is scrolled well above its end; pressing it scrolls back down and hides it.
import { Dialog } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it } from "vitest";
import { JumpToLatest, farFromBottom } from "../src/ui/JumpToLatest";

describe("Home", () => {
  it("goes to the start of the answer being read, then to the top of the chat", async () => {
    const box = document.createElement("div"), root = document.createElement("div");
    box.style.overflow = "auto";
    // Three messages: 0 to 300, 300 to 2300 (the long answer) and 2300 to 2500, seen through 400px.
    const spans = [[0, 300], [300, 2300], [2300, 2500]] as const;
    for (const [i, [from, to]] of spans.entries()) {
      const row = document.createElement("div");
      row.dataset.item = `m${i}`;
      const what = document.createElement("div");
      what.getBoundingClientRect = () => new DOMRect(0, 50 + from - box.scrollTop, 600, to - from);
      row.append(document.createElement("h2"), what);
      box.append(row);
    }
    box.getBoundingClientRect = () => new DOMRect(0, 50, 600, 400);
    Object.defineProperty(box, "scrollTo", { value: undefined });
    document.body.append(box, root);
    await act(() => render(<JumpToLatest target={() => box} watch="c" count={3} />, root));
    const home = (at: number) => act(() => {
      const e = new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true });
      Object.defineProperty(e, "timeStamp", { value: at });
      window.dispatchEvent(e);
    });
    box.scrollTop = 1700;
    await home(10_000);
    expect(box.scrollTop).toBe(284);
    await home(20_000); // the answer's start is in view: the message above it is what fills the top
    expect(box.scrollTop).toBe(0);
    box.scrollTop = 1700;
    await home(30_000);
    await home(30_300);
    expect(box.scrollTop).toBe(0);
    await act(() => render(null, root));
    box.remove();
    root.remove();
  });
});

describe("under reduced motion", () => {
  it("jumps are there at once, by the button and by Home, and glide otherwise", async () => {
    const box = document.createElement("div"), root = document.createElement("div"), how: (string | undefined)[] = [];
    Object.defineProperty(box, "scrollHeight", { value: 2300 });
    Object.defineProperty(box, "clientHeight", { value: 400 });
    Object.defineProperty(box, "scrollTo", { value: (o: ScrollToOptions) => { how.push(o.behavior); } });
    document.body.append(box, root);
    const jump = async () => {
      await act(() => render(<JumpToLatest target={() => box} watch="c" count={1} />, root));
      await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true })); });
      await act(() => root.querySelector<HTMLElement>(".ag-jump-latest")?.click());
      await act(() => render(null, root));
    };
    box.scrollTop = 550;
    await jump();
    document.documentElement.dataset.motion = "reduced";
    await jump();
    delete document.documentElement.dataset.motion;
    expect(how).toEqual(["smooth", "smooth", "auto", "auto"]);
    box.remove();
    root.remove();
  });
});

describe("the transcript scroll shortcut's current owner", () => {
  it.each(["modal", "composing End", "composing Home", "retired target"] as const)("does not steal Home or End from %s", async scenario => {
    const box = document.createElement("div"), root = document.createElement("div"), modal = document.createElement("div");
    document.body.append(box, root, modal);
    box.tabIndex = -1;
    Object.defineProperty(box, "scrollHeight", { value: 2300, configurable: true });
    Object.defineProperty(box, "clientHeight", { value: 400, configurable: true });
    Object.defineProperty(box, "scrollTo", { value: undefined, configurable: true });
    box.scrollTop = 550;
    let current: HTMLElement | null = box;
    const target = () => current;
    const pill = () => root.querySelector(".ag-jump-latest");
    const press = async (key: string, from: Element, composing = false) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, isComposing: composing });
      await act(() => { from.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    try {
      await act(() => render(<JumpToLatest target={target} watch="this-thread" count={3} />, root));
      await act(() => render(<JumpToLatest target={target} watch="this-thread" count={4} />, root));
      expect(pill()?.querySelector(".ag-new-badge")?.textContent).toBe("New");
      box.focus();
      let from: HTMLElement = box;
      if (scenario === "modal") {
        await act(() => render(<Dialog title="Separate local review" onClose={() => {}}><button type="button">Review options</button></Dialog>, modal));
        const review = modal.querySelector<HTMLButtonElement>('button:not([aria-label])');
        if (!review) throw new Error("Missing modal control");
        review.focus();
        from = review;
        expect(await press("Home", review)).toBe(false);
      }
      if (scenario === "retired target") current = null;
      expect(await press(scenario === "composing Home" ? "Home" : "End", from, scenario.startsWith("composing"))).toBe(false);
      expect(box.scrollTop).toBe(550);
      expect(pill()?.querySelector(".ag-new-badge")?.textContent).toBe("New");
      expect(document.activeElement).toBe(from);

      current = box;
      if (scenario === "modal") await act(() => render(null, modal));
      box.focus();
      expect(await press("End", box)).toBe(true);
      expect(box.scrollTop).toBe(2300);
      expect(pill()).toBeNull();
    } finally {
      await act(() => { render(null, modal); render(null, root); });
      modal.remove();
      root.remove();
      box.remove();
    }
  });
});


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
