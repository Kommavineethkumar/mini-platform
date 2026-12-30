// @vitest-environment happy-dom
// useListMotion: what the person adds, removes, pins or moves is followed by the eye; anything else is simply there.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { applyMotion, clearGhosts, keptOrder, LIST_FEW, markActed, personActed, Table, useListMotion, useMakesRoom, type ListMotionOptions } from "./index";

const ROW = 40;
interface Played { el: HTMLElement; frames: Keyframe[]; opts: KeyframeAnimationOptions; onfinish: (() => void) | null; oncancel: (() => void) | null; cancel: () => void }
let played: Played[] = [];
let root: HTMLElement;
const proto = HTMLElement.prototype as unknown as { animate?: unknown };

beforeEach(() => {
  played = [];
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  proto.animate = function (this: HTMLElement, frames: Keyframe[], opts: KeyframeAnimationOptions) {
    const a: Played = { el: this, frames, opts, onfinish: null, oncancel: null, cancel: () => a.oncancel?.() };
    played.push(a);
    return a;
  };
  // Layout stand-in: a row is 40 px tall, at its index among the rows of the list.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const rows = [...document.querySelectorAll("[data-flip-key]")];
    const top = Math.max(0, rows.indexOf(this)) * ROW;
    return { left: 0, top, right: 100, bottom: top + ROW, width: 100, height: ROW, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  });
  root = document.createElement("div");
  document.body.appendChild(root);
  applyMotion("full");
  // Nothing pressed lately: a key typed in a text box clears the mark a test before this one left.
  const box = document.createElement("input");
  root.append(box);
  box.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
  box.remove();
});
afterEach(() => {
  clearGhosts();
  act(() => { render(null, root); });
  root.remove();
  delete proto.animate;
  applyMotion("system");
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function List({ rows, ...opts }: { rows: string[] } & ListMotionOptions) {
  const ref = useRef<HTMLUListElement>(null);
  useListMotion(ref, rows, opts);
  return <ul ref={ref}>{rows.map((k) => <li key={k} data-flip-key={k} id={k}>{k}</li>)}</ul>;
}
const show = (rows: string[], opts: ListMotionOptions = {}) => act(() => { render(<List rows={rows} {...opts} />, root); });
const press = () => { root.dispatchEvent(new MouseEvent("click", { bubbles: true })); };
const of = (id: string) => played.filter((p) => p.el.id === id);
const copies = () => [...root.querySelectorAll<HTMLElement>("[data-exit]")];

describe("useListMotion", () => {
  it("a removed row fades where it stood and the ones under it slide up", () => {
    show(["a", "b", "c"]); press(); show(["a", "c"]);
    expect(of("a")).toEqual([]);
    expect(of("c")[0]?.frames[0]).toEqual({ transform: "translate(0px, 40px)" });
    expect(copies().map((n) => n.textContent)).toEqual(["b"]);
    const copy = copies()[0] as HTMLElement;
    expect(copy.hasAttribute("inert")).toBe(true);
    expect(copy.getAttribute("aria-hidden")).toBe("true");
    expect(copy.id).toBe("");
    expect(copy.style.position).toBe("absolute");
  });

  it("the copy of a removed row still shows what its selects had chosen", () => {
    const Rows = ({ rows }: { rows: string[] }) => {
      const ref = useRef<HTMLUListElement>(null);
      useListMotion(ref, rows);
      return <ul ref={ref}>{rows.map((k) => <li key={k} data-flip-key={k}><select><option>one</option><option>two</option></select></li>)}</ul>;
    };
    act(() => { render(<Rows rows={["a", "b"]} />, root); });
    (root.querySelectorAll("select")[1] as HTMLSelectElement).selectedIndex = 1;
    press();
    act(() => { render(<Rows rows={["a"]} />, root); });
    expect(copies()[0]?.querySelector("select")?.selectedIndex).toBe(1);
  });

  it("a row that leaves a box which a fold has set moving is put where it was seen, not that far off it again", () => {
    const Page = ({ open, rows }: { open: boolean; rows: string[] }) => {
      const fold = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null);
      useMakesRoom(fold, open ? "open" : "");
      useListMotion(list, rows);
      return <div><div ref={fold}>{open && <p>more</p>}</div><section><ul ref={list}>{rows.map((k) => <li key={k} data-flip-key={k}>{k}</li>)}</ul></section></div>;
    };
    // 30 px further down once the fold is open, and drawn where it stood from the moment that the fold slides it.
    let slid = false;
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
      const top = this.closest("section") ? 100 + (document.querySelector("p") && !slid ? 30 : 0) : 0;
      return { left: 0, top, right: 100, bottom: top + ROW, width: 100, height: ROW, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    });
    act(() => { render(<Page open={false} rows={["a", "b"]} />, root); });
    press();
    const real = proto.animate as (f: Keyframe[], o: KeyframeAnimationOptions) => unknown;
    proto.animate = function (this: HTMLElement, f: Keyframe[], o: KeyframeAnimationOptions) { if (this.tagName === "SECTION") slid = true; return real.call(this, f, o); };
    act(() => { render(<Page open rows={["a"]} />, root); });
    expect(slid).toBe(true);
    expect(copies()).toHaveLength(1);
    expect(Number.parseFloat(copies()[0]?.style.top ?? "x")).toBe(0);
  });

  it("a table's removed row fades as a table of its own, its cells as wide as they were", () => {
    const box = vi.mocked(HTMLElement.prototype.getBoundingClientRect), place = box.getMockImplementation() as (this: HTMLElement) => DOMRect;
    const widths = [70, 20, 10];
    box.mockImplementation(function (this: HTMLElement) {
      const r = place.call(this);
      return this.tagName === "TD" ? { ...r, width: widths[[...(this.parentElement as HTMLElement).children].indexOf(this)] as number } : r;
    });
    function Grid({ rows }: { rows: string[] }) {
      const ref = useRef<HTMLDivElement>(null);
      useListMotion(ref, rows, { selector: "tbody tr" });
      return <div ref={ref}>{rows.length ? <div class="fit"><table class="tbl" aria-label="Things" id="t"><tbody>{rows.map((k) => <tr key={k} data-flip-key={k} id={k}><td>{k}</td><td>on</td><td><button type="button">Remove</button></td></tr>)}</tbody></table></div> : <p>Nothing here</p>}</div>;
    }
    const grid = (rows: string[]) => act(() => { render(<Grid rows={rows} />, root); });
    grid(["a", "b", "c"]); press(); grid(["a", "c"]);
    expect(of("c")[0]?.frames[0]).toEqual({ transform: "translate(0px, 40px)" });
    const [copy, ...more] = copies() as HTMLTableElement[];
    expect(more).toEqual([]);
    expect(copy?.tagName).toBe("TABLE");
    expect(copy?.className).toBe("tbl");
    expect(copy?.id).toBe("");
    expect(copy?.parentElement?.className).toBe("fit");
    expect(copy?.style.tableLayout).toBe("fixed");
    expect(copy?.style.width).toBe("100px");
    expect(copy?.getAttribute("aria-hidden")).toBe("true");
    expect(copy?.hasAttribute("inert")).toBe(true);
    expect(copy?.querySelectorAll("tr").length).toBe(1);
    expect([...(copy?.querySelectorAll("td") ?? [])].map((n) => n.style.width)).toEqual(["70px", "20px", "10px"]);
    // Rows of the table itself: the copy is beside it, not in it, and the next change does not take it for one of them.
    expect([...root.querySelectorAll("table:not([data-exit]) tr")].map((n) => n.id)).toEqual(["a", "c"]);
    press(); grid([]);
    // The table went with its last rows: their copies stand in the list, still in the table's own look.
    expect(copies().filter((n) => n.className === "tbl").map((n) => n.textContent)).toEqual(["aonRemove", "conRemove"]);
    vi.advanceTimersByTime(2000);
    expect(copies()).toEqual([]);
  });

  it("a table that numbers its rows shows the one that left, not the one that took its element", () => {
    function Numbered({ rows }: { rows: string[] }) {
      const ref = useRef<HTMLDivElement>(null);
      useListMotion(ref, rows, { selector: "tbody tr" });
      return <div ref={ref}><Table rows={rows} columns={[{ key: "n", title: "Name", render: (r) => r }]} /></div>;
    }
    const numbered = (rows: string[]) => act(() => { render(<Numbered rows={rows} />, root); });
    numbered(["Ann", "Ben", "Cy"]); press(); numbered(["Ann", "Cy"]);
    expect(copies().map((n) => n.textContent)).toEqual(["Ben"]);
  });

  it("a new row settles in and the ones under it make room", () => {
    show(["a", "c"]); press(); show(["a", "b", "c"]);
    expect(of("b")[0]?.frames[0]).toMatchObject({ opacity: 0 });
    expect(of("b")[0]?.opts.fill).toBe("backwards");
    expect(of("c")[0]?.frames[0]).toEqual({ transform: "translate(0px, -40px)" });
  });

  it("a row that overtakes the others travels above them, and leaves no style behind", () => {
    show(["a", "b", "c", "d"]); press(); show(["c", "a", "b", "d"]);
    const c = root.querySelector<HTMLElement>("#c") as HTMLElement;
    expect(of("c")[0]?.frames[0]).toEqual({ transform: "translate(0px, 80px)" });
    expect(c.style.zIndex).toBe("1");
    expect(root.querySelector<HTMLElement>("#a")?.style.zIndex).toBe("");
    of("c")[0]?.onfinish?.();
    expect(c.getAttribute("style") ?? "").toBe("");
  });

  it("on a ground that is seen through, a row that overtakes the others fades in at its new place: no colour covers what it would pass", () => {
    const list = document.head.appendChild(document.createElement("style"));
    list.textContent = "li { --list-ground: none; }";
    show(["a", "b", "c", "d"]); press(); show(["c", "a", "b", "d"]);
    expect(of("c")[0]?.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(root.querySelector("#c")?.getAttribute("style") ?? "").not.toMatch(/background|z-index/);
    expect(of("a")[0]?.frames[0]).toEqual({ transform: "translate(0px, -40px)" });
    list.remove();
  });

  it("stays still when the person did nothing here: a sync, an agent, another window", () => {
    show(["a", "b", "c"]); show(["a", "c"]);
    expect(played).toEqual([]);
    expect(copies()).toEqual([]);
    press(); vi.advanceTimersByTime(5000); show(["a"]);
    expect(played).toEqual([]);
  });

  it("stays still while someone types, even just after a press", () => {
    show(["a", "b", "c"]); press();
    const input = document.createElement("input");
    root.append(input);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "b", bubbles: true }));
    show(["b"]);
    expect(played).toEqual([]);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(personActed()).toBe(true);
    input.remove();
  });

  it("another view, a sort or a flood of rows settles the list as a whole", () => {
    const settled = () => { const p = played.splice(0); expect(p.map((x) => x.el.tagName)).toEqual(["UL"]); expect(copies()).toEqual([]); };
    show(["a", "b"], { view: "all" }); press(); show(["b"], { view: "pinned" });
    settled();
    press(); show(["b", ...Array.from({ length: LIST_FEW + 1 }, (_, i) => `n${i}`)], { view: "pinned" });
    settled();
    show(["a", "b", "c", "d", "e", "f"], { view: "sorted" }); played.length = 0;
    press(); show(["f", "e", "d", "c", "b", "a"], { view: "sorted" });
    settled();
  });

  it("a row that opens moves only the rows it pushes", () => {
    let open = false;
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
      const i = ["a", "b", "c"].indexOf(this.id), top = Math.max(0, i) * ROW + (open && i > 0 ? 100 : 0);
      return { left: 0, top, right: 100, bottom: top + ROW, width: 100, height: ROW, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    });
    show(["a", "b", "c"], { layout: "" }); press();
    // The old places are read while rendering and the new ones after; in between, the opened row grew.
    const read = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
    const place = read.getMockImplementation() as (this: HTMLElement) => DOMRect;
    let reads = 0;
    read.mockImplementation(function (this: HTMLElement) { if (++reads > 3) open = true; return place.call(this); });
    show(["a", "b", "c"], { layout: "a" });
    expect(of("a")).toEqual([]);
    expect(of("b")[0]?.frames[0]).toEqual({ transform: "translate(0px, -100px)" });
    expect(of("c")[0]?.frames[0]).toEqual({ transform: "translate(0px, -100px)" });
  });

  it("columns that are scrolled go sideways only", () => {
    let beside = false, reads = 0;
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
      const left = beside ? 40 : 0, top = beside ? -1600 : 0; // The page is scrolled anew by the time the new places are read.
      return { left, top, right: left + 100, bottom: top + 9000, width: 100, height: 9000, x: left, y: top, toJSON: () => ({}) } as DOMRect;
    });
    show(["a"], { layout: "", aside: true }); press();
    const read = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
    const place = read.getMockImplementation() as (this: HTMLElement) => DOMRect;
    read.mockImplementation(function (this: HTMLElement) { if (++reads > 1) beside = true; return place.call(this); });
    show(["a"], { layout: "beside", aside: true });
    expect(of("a")[0]?.frames[0]).toEqual({ transform: "translate(-40px, 0px)" });
  });

  it("a list that scrolls to the row it is about slides none of the others the way it scrolled", () => {
    // 4 rows of 40 px in a box of 120: the new one at the end is brought into sight in the same frame.
    const box = () => root.querySelector("ul") as HTMLElement;
    let top = 0;
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
      const y = Math.max(0, [...document.querySelectorAll("[data-flip-key]")].indexOf(this)) * ROW - (this.tagName === "LI" ? top : 0);
      return { left: 0, top: y, right: 100, bottom: y + ROW, width: 100, height: ROW, x: 0, y, toJSON: () => ({}) } as DOMRect;
    });
    const scrolls = (to: () => number) => {
      Object.defineProperty(box(), "scrollTop", { configurable: true, get: () => top });
      Object.defineProperty(box(), "clientHeight", { configurable: true, value: 120 });
      Object.defineProperty(box(), "scrollHeight", { configurable: true, get: () => box().querySelectorAll("li").length * ROW });
      // Once the rows are drawn the box is somewhere else.
      const add = box().insertBefore.bind(box());
      box().insertBefore = ((n: Node, ref: Node | null) => { const r = add(n, ref); top = to(); return r; }) as never;
    };
    show(["a", "b", "c", "d"]); scrolls(() => 80); press(); show(["a", "b", "c", "d", "e"]);
    for (const k of ["a", "b", "c", "d"]) expect(of(k)).toEqual([]);
    expect(of("e")[0]?.frames[0]).toMatchObject({ opacity: 0 });
  });

  it("a list at the foot of a column does not cut off the rows that come down into its room, and one that was scrolled still does", () => {
    // The list ends at 200 and is as tall as its rows; `hidden` px of them were scrolled out at its top before.
    let hidden = 0;
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
      const rows = [...document.querySelectorAll("ul > [data-flip-key]")], tall = rows.length * ROW, i = rows.indexOf(this);
      const y = i < 0 ? 200 - tall + (rows.length > 2 ? hidden : 0) : 200 - tall + i * ROW, h = i < 0 ? 200 - y : ROW;
      return { left: 0, top: y, right: 100, bottom: y + h, width: 100, height: h, x: 0, y, toJSON: () => ({}) } as DOMRect;
    });
    const box = () => root.querySelector("ul") as HTMLElement;
    show(["a", "b", "c"]);
    box().style.overflowY = "auto";
    press(); show(["a", "c"]);
    expect(of("a")[0]?.frames[0]).toEqual({ transform: "translate(0px, -40px)" });
    expect(box().style.overflowY).toBe("visible");
    vi.advanceTimersByTime(2000);
    expect([box().style.overflowX, box().style.overflowY]).toEqual(["", "auto"]);
    act(() => { render(null, root); });
    hidden = 20;
    show(["a", "b", "c"]);
    box().style.overflowY = "auto";
    press(); show(["a", "c"]);
    expect(box().style.overflowY).toBe("hidden");
  });

  it("reduced motion keeps the fades and slides nothing; off does nothing", () => {
    applyMotion("reduced");
    show(["a", "b", "c"]); press(); show(["a", "c", "d"]);
    expect(of("c")).toEqual([]);
    expect(of("d")[0]?.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(copies()).toHaveLength(1);
    clearGhosts(); played.length = 0;
    applyMotion("off");
    press(); show(["a"]);
    expect(played).toEqual([]);
    expect(copies()).toEqual([]);
  });

  it("everything ends by itself when the window never says so", () => {
    show(["a", "b", "c"]); press(); show(["c", "a"]);
    expect(copies()).toHaveLength(1);
    vi.advanceTimersByTime(2000);
    expect(copies()).toEqual([]);
    expect(root.querySelector<HTMLElement>("#c")?.getAttribute("style") ?? "").toBe("");
  });

  it("the middle button, which closes a tab, is a press; the right one only asks for a menu", () => {
    const aux = (button: number) => { root.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button })); };
    show(["a", "b", "c"]); aux(2);
    expect(personActed()).toBe(false);
    aux(1); show(["a", "c"]);
    expect(of("c")[0]?.frames[0]).toEqual({ transform: "translate(0px, 40px)" });
  });

  it("a press the shell draws counts once it is marked", () => {
    show(["a", "b"]); markActed(); show(["b"]);
    expect(of("b")).toHaveLength(1);
  });
});

describe("keptOrder", () => {
  it("names the fewest rows as the ones that moved", () => {
    expect([...keptOrder(["a", "b", "c", "d"], ["d", "a", "b", "c"])].sort()).toEqual(["a", "b", "c"]);
    expect([...keptOrder(["a", "b", "c"], ["b", "c", "x", "a"])].sort()).toEqual(["b", "c"]);
    expect([...keptOrder([], ["a"])]).toEqual([]);
  });
});
