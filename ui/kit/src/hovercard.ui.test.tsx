// @vitest-environment happy-dom
// The card as a row uses it (useHoverCard + HoverCard): what opens it, what it is anchored to, what closes it, and what a card
// opening costs the other rows. Timing itself is in hoverIntent.test.ts; placement is in hovercard.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { HOVER_CLOSE_MS, HOVER_OPEN_MS, HOVER_SWITCH_MS, HoverCard, dismissHoverCard, useHoverCard } from "./index";

const renders: Record<string, number> = {};
function Row({ id }: { id: string }) {
  const hc = useHoverCard({ id, disabled: false });
  renders[id] = (renders[id] ?? 0) + 1;
  return (
    <div>
      <button type="button" id={`row-${id}`} aria-describedby={hc.describedBy} {...hc.props}>{id}</button>
      {hc.open && hc.anchor && hc.describedBy && <HoverCard anchor={hc.anchor} id={hc.describedBy}><span>{`card ${id}`}</span></HoverCard>}
    </div>
  );
}
const List = ({ n }: { n: number }) => <div data-n={n}><Row id="a" /><Row id="b" /><Row id="c" /></div>;

let root: HTMLElement;
let tick = 0;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000 + ++tick * 60_000);
  for (const k of Object.keys(renders)) delete renders[k];
  root = document.createElement("div");
  document.body.appendChild(root);
  // Layout does not exist here: give each row its own box so a card's place says which row it sits beside.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const i = ["row-a", "row-b", "row-c"].indexOf(this.id);
    return { x: 8, y: 100 + i * 40, width: 240, height: 28, top: 100 + i * 40, left: 8, right: 248, bottom: 128 + i * 40, toJSON: () => ({}) } as DOMRect;
  });
  Object.defineProperty(window, "innerWidth", { value: 1000, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
});
afterEach(() => {
  act(() => { dismissHoverCard(); render(null, root); });
  root.remove();
  document.getElementById("mini-overlay-root")?.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const row = (id: string) => root.querySelector<HTMLElement>(`#row-${id}`) as HTMLElement;
const card = () => document.querySelector<HTMLElement>(".mini-hovercard");
const enter = (id: string) => act(() => { row(id).dispatchEvent(new Event("pointerenter")); });
const leave = (id: string) => act(() => { row(id).dispatchEvent(new Event("pointerleave")); });
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const mount = (n = 0) => act(() => { render(<List n={n} />, root); });

describe("a row's card", () => {
  it("beside a row, opens past the buttons the row shows at its end, not over them", () => {
    const boxes: Record<string, [number, number]> = { line: [8, 266], "row-a": [8, 207] };
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const [left, right] = boxes[this.id] ?? [0, 0];
      return { x: left, y: 100, width: right - left, height: 28, top: 100, left, right, bottom: 128, toJSON: () => ({}) } as DOMRect;
    });
    const Beside = () => {
      const hc = useHoverCard({ id: "a", disabled: false });
      return (
        <div id="line" data-rest-scope="">
          <button id="row-a" type="button" {...hc.props}>a</button><button type="button">Close</button>
          {hc.open && hc.anchor && hc.describedBy && <HoverCard anchor={hc.anchor} id={hc.describedBy} beside>card a</HoverCard>}
        </div>
      );
    };
    act(() => { render(<Beside />, root); });
    enter("a");
    wait(HOVER_OPEN_MS);
    expect(card()?.style.left).toBe("274px");
  });

  it("opens after the pointer rests, sits below its row, and names itself on the row", () => {
    mount();
    enter("a");
    wait(HOVER_OPEN_MS - 1);
    expect(card()).toBeNull();
    wait(1);
    expect(card()?.textContent).toBe("card a");
    expect(card()?.style.top).toBe("136px");
    expect(row("a").getAttribute("aria-describedby")).toBe(card()?.id);
    expect(card()?.getAttribute("role")).toBe("tooltip");
  });

  it("stays on its own row while the pointer is on its way to the next one", () => {
    mount();
    enter("a");
    wait(HOVER_OPEN_MS);
    expect(card()?.style.top).toBe("136px");
    leave("a");
    enter("b");
    mount(1); // the list redraws before b's card opens
    expect(card()?.textContent).toBe("card a");
    expect(card()?.style.top).toBe("136px");
  });

  it("hands over to the next row without a gap", () => {
    mount();
    enter("a");
    wait(HOVER_OPEN_MS);
    leave("a");
    enter("b");
    wait(HOVER_SWITCH_MS);
    expect(document.querySelectorAll(".mini-hovercard")).toHaveLength(1);
    expect(card()?.textContent).toBe("card b");
    expect(card()?.style.top).toBe("176px");
  });

  it("closes after the pointer leaves its row", () => {
    mount();
    enter("a");
    wait(HOVER_OPEN_MS);
    leave("a");
    wait(HOVER_CLOSE_MS - 1);
    expect(card()).not.toBeNull();
    wait(1);
    expect(card()).toBeNull();
  });

  it("stays open while the pointer is on the card, and closes after it leaves the card", () => {
    mount();
    enter("a");
    wait(HOVER_OPEN_MS);
    leave("a");
    act(() => { card()?.dispatchEvent(new Event("pointerenter")); }); // the card lies over row b: the pointer reaches it first
    wait(HOVER_CLOSE_MS * 4);
    expect(card()?.textContent).toBe("card a");
    act(() => { card()?.dispatchEvent(new Event("pointerleave")); });
    wait(HOVER_CLOSE_MS - 1);
    expect(card()).not.toBeNull();
    wait(1);
    expect(card()).toBeNull();
  });

  it("does not swap to the row under it while the pointer is on the card", () => {
    mount();
    enter("a");
    wait(HOVER_OPEN_MS);
    leave("a");
    act(() => { card()?.dispatchEvent(new Event("pointerenter")); });
    wait(HOVER_SWITCH_MS * 2);
    expect(card()?.textContent).toBe("card a");
  });

  it("a key press still closes it while the pointer is on the card", () => {
    mount();
    enter("a");
    wait(HOVER_OPEN_MS);
    act(() => { card()?.dispatchEvent(new Event("pointerenter")); });
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(card()).toBeNull();
  });

  it("does not redraw the other rows when one card opens and closes", () => {
    mount();
    const before = { ...renders };
    enter("a");
    wait(HOVER_OPEN_MS);
    leave("a");
    wait(HOVER_CLOSE_MS);
    expect(renders.b).toBe(before.b);
    expect(renders.c).toBe(before.c);
    expect(renders.a).toBeGreaterThan(before.a ?? 0);
  });
});

describe("what closes it", () => {
  it("a key press closes an open card", () => {
    mount();
    enter("a");
    wait(HOVER_OPEN_MS);
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(card()).toBeNull();
  });

  it("a key press, a click or a scroll also cancels a card that has not opened yet", () => {
    for (const type of ["keydown", "pointerdown", "wheel"]) {
      mount();
      enter("a");
      wait(HOVER_OPEN_MS - 100);
      act(() => { window.dispatchEvent(new Event(type)); });
      wait(1000);
      expect(card(), type).toBeNull();
      leave("a");
    }
  });

  it("takes its listeners off the window again when it closes", () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    mount();
    enter("a");
    wait(HOVER_OPEN_MS);
    leave("a");
    wait(HOVER_CLOSE_MS);
    expect(card()).toBeNull();
    const added = add.mock.calls.filter((c) => c[0] === "keydown").map((c) => c[1]);
    const removed = remove.mock.calls.filter((c) => c[0] === "keydown").map((c) => c[1]);
    expect(added.length).toBeGreaterThan(0);
    for (const fn of added) expect(removed).toContain(fn);
  });
});

describe("a card that grows while it is open", () => {
  function Growing({ fits }: { fits: string }) {
    const hc = useHoverCard({ id: "g", disabled: false });
    return <><button type="button" id="row-a" {...hc.props}>g</button>{hc.open && hc.anchor && hc.describedBy && <HoverCard anchor={hc.anchor} id={hc.describedBy} fits={fits}>{fits}</HoverCard>}</>;
  }
  const height = (h: number) => Object.defineProperty(HTMLElement.prototype, "offsetHeight", { value: h, configurable: true });
  const show = (fits: string) => act(() => { render(<Growing fits={fits} />, root); });
  afterEach(() => { Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight"); });

  it("is placed again where it fits", () => {
    Object.defineProperty(window, "innerHeight", { value: 220, configurable: true });
    height(40); show("small"); enter("a"); wait(HOVER_OPEN_MS);
    expect(card()?.style.top).toBe("136px");
    height(80); show("large");
    expect(card()?.style.top).toBe("12px"); // above the row: below it no longer has the room
  });

  it("stays, moved up into the window, when no clear place is left", () => {
    Object.defineProperty(window, "innerHeight", { value: 220, configurable: true });
    height(40); show("small"); enter("a"); wait(HOVER_OPEN_MS);
    Object.defineProperty(window, "innerWidth", { value: 300, configurable: true });
    height(150); show("huge");
    expect(card()?.textContent).toBe("huge");
    expect(card()?.style.top).toBe("62px");
  });
});
