// @vitest-environment happy-dom
// A card this person moves to another lane is seen going there: a copy flies above the lanes, the card itself is in its new
// lane from the first frame. Nobody else's move flies, and nothing does under reduced motion.
import { markActed } from "@mini/kit";
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { crossedLanes, useLaneFlight } from "../src/laneFlight";

const lanes = (o: Record<string, string>) => new Map(Object.entries(o));
describe("crossedLanes", () => {
  it("names the cards that are in another lane, never one that came or went", () => {
    expect(crossedLanes(lanes({ a: "ideas", b: "ideas", c: "maybe" }), lanes({ a: "maybe", c: "maybe", d: "ideas" }))).toEqual(["a"]);
  });
  it("names none when more moved than the eye can follow", () => {
    const from = lanes({ a: "1", b: "1", c: "1", d: "1" });
    expect(crossedLanes(from, lanes({ a: "2", b: "2", c: "2", d: "1" }))).toHaveLength(3);
    expect(crossedLanes(from, lanes({ a: "2", b: "2", c: "2", d: "2" }))).toEqual([]);
  });
});

type Lanes = Record<string, string[]>;
let root: HTMLDivElement;
/** Lanes are 300 wide, cards 60 high; a hidden lane has no size. */
const width = 280;
function Board({ is, view = "x", hide }: { is: Lanes; view?: string; hide?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const columns = Object.entries(is).map(([id, cards]) => ({ lane: { id }, cards: cards.map((c) => ({ id: c })) }));
  useLaneFlight(box, columns, view);
  return (
    <div class="work"><div ref={box} class="lanes">
      {columns.map((l, x) => <section key={l.lane.id}><ul ref={(ul) => { if (ul) place(ul, x * 300, 0, 300, 600); }}>
        {l.cards.map((c, y) => <li key={c.id} class="card landed" data-card={c.id} id={c.id} tabIndex={0} ref={(li) => { if (li) place(li, x * 300, y * 60, l.lane.id === hide ? 0 : width, 50); }}>{c.id}</li>)}
      </ul></section>)}
    </div></div>
  );
}
const place = (el: HTMLElement, left: number, top: number, w: number, h: number) => {
  el.getBoundingClientRect = () => ({ left, top, width: w, height: h, right: left + w, bottom: top + h, x: left, y: top, toJSON() {} });
  Object.defineProperty(el, "offsetWidth", { value: w, configurable: true });
};
const show = (is: Lanes, over: { view?: string; hide?: string } = {}) => act(() => render(<Board is={is} {...over} />, root));
const flights = () => [...root.querySelectorAll<HTMLElement>(".card-fly")];
const card = (id: string) => root.querySelector<HTMLElement>(`li[data-card="${id}"]`);

describe("moving a card", () => {
  beforeEach(() => { vi.useFakeTimers(); root = document.body.appendChild(document.createElement("div")); });
  afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); document.documentElement.removeAttribute("data-motion"); });

  it("flies a copy from the old lane while the card is already in the new one, then shows the card", () => {
    show({ ideas: ["a", "b"], maybe: [] });
    markActed();
    show({ ideas: ["b"], maybe: ["a"] });
    const [copy] = flights();
    expect(flights()).toHaveLength(1);
    expect(copy.textContent).toBe("a");
    expect(copy.getAttribute("aria-hidden")).toBe("true");
    expect(copy.hasAttribute("inert")).toBe(true);
    expect(copy.hasAttribute("data-card") || copy.hasAttribute("id") || copy.hasAttribute("tabindex")).toBe(false);
    expect(copy.classList.contains("landed")).toBe(false);
    expect(copy.style.getPropertyValue("--fly-x")).toBe("-300px");
    expect(card("a")?.hasAttribute("data-flying")).toBe(true);
    copy.dispatchEvent(new Event("animationend"));
    expect(flights()).toHaveLength(0);
    expect(card("a")?.hasAttribute("data-flying")).toBe(false);
  });

  it("clears the copy by itself in a window nobody sees", () => {
    show({ ideas: ["a"], maybe: [] });
    markActed();
    show({ ideas: [], maybe: ["a"] });
    vi.advanceTimersByTime(800);
    expect(flights()).toHaveLength(0);
    expect(card("a")?.hasAttribute("data-flying")).toBe(false);
  });

  it("starts where a dragged card was let go", () => {
    show({ ideas: ["a"], maybe: [] });
    const drag = (type: string, clientX: number, clientY: number, on: HTMLElement | null) => on?.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { clientX, clientY }));
    drag("dragstart", 10, 20, card("a"));
    drag("drop", 410, 220, root.querySelectorAll("ul")[1] as HTMLElement);
    show({ ideas: [], maybe: ["a"] });
    const [copy] = flights();
    expect(copy.style.getPropertyValue("--fly-x")).toBe("100px");
    expect(copy.style.getPropertyValue("--fly-y")).toBe("200px");
  });

  it("stays still for a move by someone else, under reduced motion, in another session, or into a lane that is not shown", () => {
    show({ ideas: ["a"], maybe: [] });
    vi.advanceTimersByTime(5000);
    show({ ideas: [], maybe: ["a"] }); // nobody here pressed anything
    expect(flights()).toHaveLength(0);
    document.documentElement.setAttribute("data-motion", "reduced");
    markActed();
    show({ ideas: ["a"], maybe: [] });
    expect(flights()).toHaveLength(0);
    document.documentElement.removeAttribute("data-motion");
    show({ ideas: [], maybe: ["a"] }, { view: "y" });
    expect(flights()).toHaveLength(0);
    show({ ideas: ["a"], maybe: [] }, { view: "y", hide: "ideas" });
    expect(flights()).toHaveLength(0);
    expect(card("a")?.hasAttribute("data-flying")).toBe(false);
  });
});
