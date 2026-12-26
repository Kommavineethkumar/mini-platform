// @vitest-environment happy-dom
// What a press moves around the page (src/motion.ts): a panel beside it settles in, the other view fades in where it stands, and neither
// happens by itself. And the card that says what a drop does stays up while the pointer crosses the Reader.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRef } from "preact/hooks";
import { dragLeft, useSidePanel, useStageShown } from "../src/motion";

let root: HTMLDivElement, played: string[] = [], clock = 0;
const animate = HTMLElement.prototype.animate;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  played = [];
  clock = performance.now() + 60_000;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  HTMLElement.prototype.animate = function (this: HTMLElement) { played.push(this.className); return { cancel() {}, onfinish: null, oncancel: null } as unknown as Animation; };
});
afterEach(() => { act(() => render(null, root)); root.remove(); HTMLElement.prototype.animate = animate; vi.restoreAllMocks(); });
const press = () => act(() => document.body.click());

describe("around the page", () => {
  function Panel() { const ref = useRef<HTMLElement>(null); useSidePanel(ref); return <aside ref={ref} class="side" />; }
  it("a panel settles in when a press opened it, and is simply there when it opened by itself", () => {
    act(() => render(<Panel />, root));
    expect(played).toEqual([]);
    act(() => render(null, root));
    press();
    act(() => render(<Panel />, root));
    expect(played).toEqual(["side"]);
  });

  function Stage({ shown }: { shown: string }) {
    const ref = useRef<HTMLElement>(null);
    useStageShown(ref, shown);
    return <main ref={ref}><h1 class="sr">Title</h1><div class={shown.split(" ")[0]} /></main>;
  }
  it("the other view fades in after a press: not the hidden heading, not a wait, and not a change that came by itself", () => {
    act(() => render(<Stage shown="pages 1" />, root));
    press();
    act(() => render(<Stage shown="" />, root));
    expect(played).toEqual([]);
    act(() => render(<Stage shown="reflow 1" />, root));
    expect(played).toEqual(["reflow"]);
    clock += 60_000;
    act(() => render(<Stage shown="pages 1" />, root));
    expect(played).toEqual(["reflow"]);
  });

  it("a drag has left only when the pointer is outside, whatever part said so", () => {
    const inside = root.appendChild(document.createElement("p"));
    root.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, x: 0, y: 0 }) as DOMRect;
    expect(dragLeft({ relatedTarget: inside, clientX: 5, clientY: 5 }, root)).toBe(false);
    expect(dragLeft({ relatedTarget: document.body, clientX: 5, clientY: 5 }, root)).toBe(true);
    expect(dragLeft({ relatedTarget: null, clientX: 200, clientY: 100 }, root)).toBe(false);
    expect(dragLeft({ relatedTarget: null, clientX: 0, clientY: 0 }, root)).toBe(true);
    expect(dragLeft({ relatedTarget: null, clientX: 200, clientY: 300 }, root)).toBe(true);
  });
});
