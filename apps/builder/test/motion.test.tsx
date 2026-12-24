// @vitest-environment happy-dom
// What Builder's motion is decided by (ui/motion.ts): which steps were finished while the list was on screen, which of two
// nested things settles, and that nothing settles for a change nobody pressed for.
import { personActed } from "@mini/kit";
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BuildSteps } from "../src/ui/BuildProgress";
import { useActedSettle, useScreens } from "../src/ui/motion";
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
