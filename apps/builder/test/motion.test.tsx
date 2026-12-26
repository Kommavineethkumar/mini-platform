// @vitest-environment happy-dom
// What Builder's motion is decided by (ui/motion.ts): which steps were finished while the list was on screen, which of two
// nested things settles, and that nothing settles for a change nobody pressed for.
import { personActed } from "@mini/kit";
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BuildSteps } from "../src/ui/BuildProgress";
import { useActedSettle, useCompareGlide, useScreens, useStageSize } from "../src/ui/motion";
import { Thread, type ThreadProps } from "../src/ui/Thread";

const el = document.createElement("div");
let played: string[] = [];
const animate = HTMLElement.prototype.animate;
beforeEach(() => {
  document.body.appendChild(el);
  played = [];
  HTMLElement.prototype.animate = function (this: HTMLElement) { played.push(this.className); return { cancel() {}, finish() {}, onfinish: null, oncancel: null } as unknown as Animation; };
});
afterEach(() => { act(() => render(null, el)); el.remove(); HTMLElement.prototype.animate = animate; });
const press = () => document.body.click();
/** A key in a text box is not a press, so what follows it moves nothing. */
const typeKey = () => { const box = document.createElement("textarea"); el.after(box); box.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true })); box.remove(); };

describe("the steps of a build", () => {
  const ticked = () => [...el.querySelectorAll("[data-ticked]")].map((x) => x.textContent?.replace(/,.*/, ""));
  it("ticks the ones finished on screen, and not one that was done when the list opened", () => {
    act(() => render(<BuildSteps step="writing" />, el));
    expect(ticked()).toEqual([]);
    act(() => render(<BuildSteps step="checking" />, el));
    expect(ticked()).toHaveLength(1);
    // The next line of the same step must not take the mark off, or the tick would be cut short.
    act(() => render(<BuildSteps step="fixing" detail="Fixing 1 of 2" />, el));
    expect(ticked()).toHaveLength(1);
  });
});

describe("a screen and what it shows", () => {
  function Screens({ shown, inside }: { shown: string; inside: string }) {
    const screen = useRef<HTMLDivElement>(null), part = useRef<HTMLDivElement>(null);
    useScreens(screen, shown, part, inside);
    return <div ref={screen} class="screen"><div ref={part}><div class="draftbar" /><div class="page" /></div></div>;
  }
  it("settles the larger one, once, and leaves alone what stands over every page", () => {
    act(() => render(<Screens shown="start" inside="" />, el));
    press();
    act(() => render(<Screens shown="studio" inside="code" />, el));
    expect(played).toEqual(["screen"]);
    act(() => render(<Screens shown="studio" inside="ship" />, el));
    expect(played).toEqual(["screen", "page"]);
  });
});

describe("something that can change by itself", () => {
  function Box({ k }: { k: string }) {
    const ref = useRef<HTMLDivElement>(null);
    useActedSettle(ref, k);
    return <div ref={ref} class="box" />;
  }
  it("settles after a press and not on the first render or when nobody pressed", () => {
    press();
    act(() => render(<Box k="a" />, el));
    expect(played).toEqual([]);
    act(() => render(<Box k="b" />, el));
    expect(played).toEqual(["box"]);
    typeKey();
    expect(personActed()).toBe(false);
    act(() => render(<Box k="c" />, el));
    expect(played).toEqual(["box"]);
  });
});

describe("the chat", () => {
  const show = (p: Partial<ThreadProps>) => act(() => render(<Thread turns={[]} head={-1} onSend={() => {}} onStop={() => {}} {...p} />, el));
  it("settles the message just sent, and not one that started by itself or came with the screen", () => {
    press();
    show({ running: { ask: "First" } });
    expect(played).toEqual([]);
    show({});
    show({ running: { ask: "Second" } });
    expect(played).toEqual(["bd-turn"]);
    show({});
    typeKey();
    show({ running: { ask: "Third" } });
    expect(played).toEqual(["bd-turn"]);
  });
});

const box = (el: HTMLElement, width: () => number) => { el.getBoundingClientRect = () => ({ left: 0, top: 0, width: width(), height: 600, right: width(), bottom: 600, x: 0, y: 0, toJSON() {} }); };

describe("the live app at another size", () => {
  const wide: Record<string, number> = { full: 1000, phone: 375 };
  let now = "full";
  function Stage({ size }: { size: string }) {
    const frame = useRef<HTMLDivElement>(null);
    now = size;
    useStageSize(frame, size);
    return <div class="view"><div ref={(el) => { (frame as { current: HTMLDivElement | null }).current = el; if (el) box(el, () => wide[(el.dataset.size ?? now)]); }} class="app" data-size={size} /></div>;
  }
  const sheets = () => el.querySelectorAll(".bd-stage-sheet").length;
  afterEach(() => { vi.useRealTimers(); document.documentElement.removeAttribute("data-motion"); });

  it("draws the ground from the old size to the new behind the app, and takes that away by itself", () => {
    vi.useFakeTimers();
    act(() => render(<Stage size="full" />, el));
    expect(sheets()).toBe(0);
    press();
    act(() => render(<Stage size="phone" />, el));
    expect(sheets()).toBe(1);
    expect(el.querySelector(".bd-stage-sheet")?.getAttribute("aria-hidden")).toBe("true");
    expect(el.querySelector<HTMLElement>(".app")?.dataset.size).toBe("phone"); // the app itself is there from the first frame
    vi.advanceTimersByTime(2000);
    expect(sheets()).toBe(0);
  });
  it("only fades with reduced motion, and does nothing for a size nobody pressed for", () => {
    act(() => render(<Stage size="full" />, el));
    document.documentElement.setAttribute("data-motion", "reduced");
    press();
    act(() => render(<Stage size="phone" />, el));
    expect(sheets()).toBe(0);
    document.documentElement.removeAttribute("data-motion");
    typeKey();
    act(() => render(<Stage size="full" />, el));
    expect(sheets()).toBe(0);
  });
});

describe("the line between before and now", () => {
  let line: ReturnType<typeof useCompareGlide>;
  function Compare() {
    const app = useRef<HTMLDivElement>(null), bar = useRef<HTMLDivElement>(null);
    line = useCompareGlide(app, bar);
    return <div><div ref={app} class="before" /><div ref={bar} class="line" /></div>;
  }
  it("travels with the earlier version after a press, and lets go when it is taken in hand", () => {
    const cancel = vi.fn();
    HTMLElement.prototype.animate = function (this: HTMLElement) { played.push(this.className); return { cancel, finished: Promise.resolve() } as unknown as Animation; };
    act(() => render(<Compare />, el));
    press();
    line.glide(50, 100);
    expect(played).toEqual(["before", "line"]);
    line.stop();
    expect(cancel).toHaveBeenCalledTimes(2);
    line.glide(100, 100); // already there
    expect(played).toHaveLength(2);
  });
  it("is simply there with reduced motion", () => {
    act(() => render(<Compare />, el));
    press();
    document.documentElement.setAttribute("data-motion", "reduced");
    line.glide(50, 0);
    document.documentElement.removeAttribute("data-motion");
    expect(played).toEqual([]);
  });
});
