// @vitest-environment happy-dom
// What stands around a list that a press made longer or shorter goes with its rows: useListMotion with a page around it. The page here
// is laid out for real enough (things stack, and a slide moves what it holds), so one rule can be checked everywhere: in the first
// frame after a change, everything that stays is still drawn exactly where it stood. A jump, or a way gone twice, breaks it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, type ComponentChildren, type VNode } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { applyMotion, beforeUnfold, afterUnfold, clearGhosts, Disclosure, useListMotion, useScrollEdges, type ListMotionOptions, type Unfold } from "./index";

const ROW = 40;
interface Played { el: HTMLElement; frames: Keyframe[]; ended: boolean; onfinish: (() => void) | null; oncancel: (() => void) | null; cancel: () => void }
let played: Played[] = [];
let frames: (() => void)[] = [];
let root: HTMLElement;
/** Rows that are wider than the others, all held at the right edge. */
let widths = new Map<string, number>();
const proto = HTMLElement.prototype as unknown as { animate?: unknown };

/** What is out of the flow takes no room; a leaf is 40 px tall, and a fixed box is as tall as it says. */
const heightOf = (el: Element): number => {
  if (el.hasAttribute("data-exit") || (el as HTMLElement).hidden) return 0;
  const h = (el as HTMLElement).dataset.h;
  if (h) return Number(h);
  if (el.hasAttribute("data-fill")) return 600 - topOf(el);
  return el.matches("li, p, h2, button") ? ROW : [...el.children].reduce((sum, c) => sum + heightOf(c), 0);
};
const topOf = (el: Element): number => {
  let y = 0;
  for (let n: Element | null = el; n && n !== root; n = n.parentElement) for (let s = n.previousElementSibling; s; s = s.previousElementSibling) y += heightOf(s);
  return y;
};
/** How far the slides under way, its own and those of what holds it, draw `el` from its place. */
const drawnAt = (el: Element) => {
  let x = 0, y = 0;
  for (let n: Element | null = el; n; n = n.parentElement) {
    const p = played.filter((a) => a.el === n && !a.ended).at(-1), by = /^translate\((-?[\d.]+)px, (-?[\d.]+)px\)$/.exec(String(p?.frames[0]?.transform ?? ""));
    if (by) { x += Number(by[1]); y += Number(by[2]); }
  }
  return { x, y };
};

beforeEach(() => {
  played = []; frames = []; widths = new Map();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => { frames.push(f); return frames.length; });
  proto.animate = function (this: HTMLElement, kf: Keyframe[]) {
    const a: Played = { el: this, frames: kf, ended: false, onfinish: null, oncancel: null, cancel: () => { a.ended = true; a.oncancel?.(); } };
    played.push(a);
    return a;
  };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const by = drawnAt(this), w = widths.get(this.id) ?? 100;
    const left = 100 - w + by.x, top = (this.hasAttribute("data-exit") ? 0 : topOf(this)) + by.y, h = this.hasAttribute("data-exit") ? ROW : heightOf(this);
    return { left, top, right: left + w, bottom: top + h, width: w, height: h, x: left, y: top, toJSON: () => ({}) } as DOMRect;
  });
  root = document.createElement("div");
  document.body.appendChild(root);
  applyMotion("full");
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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const show = (v: VNode) => act(() => { render(v, root); });
const press = () => { root.dispatchEvent(new MouseEvent("click", { bubbles: true })); };
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const spots = () => new Map([...root.querySelectorAll<HTMLElement>("[id]")].filter((n) => !n.closest("[data-exit]")).map((n) => [n.id, n.getBoundingClientRect().top]));
/** Press, draw `next`, and say what is not where it stood, among all that stays. */
const jumped = (next: VNode, but: string[] = []): string[] => {
  const was = spots();
  press(); show(next);
  const now = spots();
  return [...was].filter(([id, y]) => now.has(id) && now.get(id) !== y && !but.includes(id)).map(([id]) => id);
};
const slid = () => played.filter((p) => !p.ended && String(p.frames[0]?.transform).startsWith("translate(")).map((p) => [p.el.id, p.frames[0]?.transform]);

function List({ rows, id = "list", children, ...opts }: { rows: string[]; id?: string; children?: ComponentChildren } & ListMotionOptions) {
  const ref = useRef<HTMLUListElement>(null);
  useListMotion(ref, rows, opts);
  return <ul ref={ref} id={id}>{rows.map((k) => <li key={k} data-flip-key={k} id={k}>{k}</li>)}{children}</ul>;
}

describe("what stands around a list", () => {
  const Page = ({ rows, view }: { rows: string[]; view?: string }) => (
    <main>
      <p id="top" />
      <section><h2 id="name">Links</h2><List rows={rows} view={view}><li id="add" /></List><p id="note" /></section>
      <section id="next"><h2>Next</h2><p id="deep" /></section>
    </main>
  );

  it("follows a row that left or came, at every level, once", () => {
    show(<Page rows={["a", "b", "c"]} />);
    expect(jumped(<Page rows={["a", "c"]} />)).toEqual([]);
    expect(slid()).toEqual([["c", "translate(0px, 40px)"], ["note", "translate(0px, 40px)"], ["next", "translate(0px, 40px)"], ["add", "translate(0px, 40px)"]]);
    expect(jumped(<Page rows={["a", "x", "c"]} />)).toEqual([]);
  });

  it("follows also when so many rows went that the list settles as a whole, and not when it shows another view", () => {
    const many = ["1", "2", "3", "4", "5", "6", "7", "8"];
    show(<Page rows={many} />);
    expect(jumped(<Page rows={[]} />, ["add"])).toEqual([]);
    played = [];
    press(); show(<Page rows={["a"]} view="other" />);
    expect(slid()).toEqual([]);
  });

  it("stays still when nobody pressed, and under reduced motion", () => {
    show(<Page rows={["a", "b"]} />); show(<Page rows={["a"]} />);
    applyMotion("reduced");
    press(); show(<Page rows={["a", "b"]} />);
    expect(slid()).toEqual([]);
  });

  it("lands when what holds it scrolls itself in answer", () => {
    let look = () => {};
    vi.stubGlobal("ResizeObserver", class { constructor(f: () => void) { look = f; } observe() {} disconnect() {} });
    show(<Page rows={["a", "b"]} />);
    const main = root.querySelector("main") as HTMLElement;
    Object.defineProperty(main, "scrollHeight", { configurable: true, value: 900 });
    press(); show(<Page rows={["a"]} />);
    expect(slid().map(([id]) => id)).toContain("next");
    main.scrollTop = 50; look();
    expect(slid().map(([id]) => id)).not.toContain("next");
  });

  it("a scrolled box that takes the room keeps to it, and what it holds slides inside", () => {
    const Side = ({ rows }: { rows: string[] }) => <main><List rows={rows} /><div id="log" data-fill="" style={{ overflowY: "auto" }}><p id="one" /><p id="two" /></div></main>;
    show(<Side rows={["a", "b"]} />);
    expect(jumped(<Side rows={["a"]} />, ["log"])).toEqual([]);
    expect(slid().map(([id]) => id)).toEqual(["one", "two"]);
  });
});

describe("lists that change together go their way once", () => {
  it("one above the other, whichever is drawn first", () => {
    const Inner = ({ rows }: { rows: string[] }) => <section id="card"><h2 id="h">Card</h2><List rows={rows} id="inner" /></section>;
    function Page({ a, b }: { a: string[]; b: string[] }) {
      const ref = useRef<HTMLUListElement>(null);
      useListMotion(ref, a); // Its effect runs after the one of the list below it, which is a component of its own.
      return <main><ul ref={ref} id="outer">{a.map((k) => <li key={k} data-flip-key={k} id={k} />)}</ul><Inner rows={b} /><p id="foot" /></main>;
    }
    show(<Page a={["a", "b", "c"]} b={["x", "y", "z"]} />);
    expect(jumped(<Page a={["a", "c"]} b={["x", "z"]} />)).toEqual([]);
    expect(slid().filter(([id]) => id === "x")).toEqual([]); // The card carries it.
    // The rows that left fade where they stood too, though what holds one of them is on its way.
    expect([...root.querySelectorAll<HTMLElement>("[data-exit]")].map((n) => Number.parseFloat(n.style.top) + drawnAt(n.parentElement as Element).y)).toEqual([40, 200]);
    // Once more while all of that is still on its way.
    expect(jumped(<Page a={["c"]} b={["z"]} />)).toEqual([]);
  });

  it("a group of the same list that only changed place carries its rows; one that grew does not", () => {
    function Groups({ groups }: { groups: Record<string, string[]> }) {
      const ref = useRef<HTMLDivElement>(null);
      useListMotion(ref, Object.values(groups).flat(), { layout: JSON.stringify(groups) });
      return <div ref={ref}>{Object.entries(groups).map(([g, rows]) => <section key={g} id={g}><h2 id={`${g}-name`}>{g}</h2>{rows.map((k) => <li key={k} data-flip-key={k} id={k} />)}</section>)}</div>;
    }
    show(<Groups groups={{ one: ["a", "b"], two: ["c"], three: ["d"] }} />);
    expect(jumped(<Groups groups={{ one: ["a"], two: ["c"], three: ["d"] }} />)).toEqual([]);
    expect(slid().map(([id]) => id)).toEqual(["two", "three"]);
    expect(jumped(<Groups groups={{ one: [], two: ["a", "c"], three: ["d"] }} />, ["two"])).toEqual([]);
  });

  it("a list inside a fold, and one below a part that shows or hides in the same press", () => {
    const Folded = ({ rows }: { rows: string[] }) => <main><Disclosure title="More" defaultOpen><List rows={rows} /></Disclosure><p id="under" /></main>;
    show(<Folded rows={["a", "b"]} />);
    expect(jumped(<Folded rows={["b"]} />)).toEqual([]);
    expect(slid()).toEqual([["b", "translate(0px, 40px)"], ["under", "translate(0px, 40px)"]]);

  });

  // A form that closes over the list its entry lands in: the list is read in the same render, and answered before the form or after it.
  it.each(["list", "form"])("one below a part that hides in the same press, the %s first", (first) => {
    function Page({ form, rows }: { form: boolean; rows: string[] }) {
      const fold = useRef<HTMLDivElement>(null), last = useRef(form), from = useRef<Unfold | null>(null);
      if (last.current !== form && fold.current) from.current = beforeUnfold(fold.current, last.current);
      last.current = form;
      const hide = () => { const was = from.current; from.current = null; if (was) afterUnfold({ ...was, open: form }, []); };
      const list = useRef<HTMLUListElement>(null);
      useLayoutEffect(() => { if (first === "form") hide(); });
      useListMotion(list, rows);
      useLayoutEffect(hide);
      return <main><div ref={fold}>{form && <p />}</div><section id="card"><ul ref={list} id="list">{rows.map((k) => <li key={k} data-flip-key={k} id={k} />)}</ul></section><p id="under" /></main>;
    }
    show(<Page form rows={["a", "b"]} />);
    expect(jumped(<Page form={false} rows={["b"]} />)).toEqual([]);
    act(() => { render(null, root); }); played = [];
    // The same with the list as a component of its own, which is read once the form is gone from the page.
    function Parts({ form, rows }: { form: boolean; rows: string[] }) {
      const fold = useRef<HTMLDivElement>(null), last = useRef(form), from = useRef<Unfold | null>(null);
      if (last.current !== form && fold.current) from.current = beforeUnfold(fold.current, last.current);
      useLayoutEffect(() => { last.current = form; const was = from.current; from.current = null; if (was) afterUnfold({ ...was, open: form }, []); }, [form]);
      return <><div ref={fold}>{form && <p />}</div>{first === "form" ? null : <section id="card"><List rows={rows} /></section>}</>;
    }
    const parts = (form: boolean, rows: string[]) => <main><Parts form={form} rows={rows} />{first === "form" && <section id="card"><List rows={rows} /></section>}<p id="under" /></main>;
    show(parts(true, ["a", "b"]));
    expect(jumped(parts(false, ["b"]))).toEqual([]);
  });
});

describe("rows and their box", () => {
  it("a row held at its right edge that became wider stands still sideways", () => {
    widths = new Map([["b", 60]]);
    show(<List rows={["a", "b"]} />); press(); widths.set("b", 80); show(<List rows={["b"]} />);
    expect(slid()).toEqual([["b", "translate(0px, 40px)"]]);
  });

  it("a box whose rows all fit shows no scroll bar for the ones that are passing its edge", () => {
    const Boxed = ({ rows, bar = "auto" }: { rows: string[]; bar?: string }) => <div id="box" style={{ overflowY: bar }}><List rows={rows} /></div>;
    show(<Boxed rows={["a", "b"]} />); press(); show(<Boxed rows={["b"]} />);
    // The box became shorter and every row was seen in it, so it does not cut them off on the way either.
    expect($("box").style.overflowY).toBe("visible");
    vi.advanceTimersByTime(1000);
    expect($("box").style.overflowY).toBe("auto");
    // It has more than fits: its bar stays.
    Object.defineProperty($("box"), "scrollHeight", { configurable: true, value: 900 });
    press(); show(<Boxed rows={["b", "c"]} />);
    expect($("box").style.overflowY).toBe("auto");
  });

  it("rows are simply there until they were read once, and for one change that is kept still", () => {
    show(<List rows={[]} ready={false} />); press();
    show(<List rows={["a", "b"]} />);
    expect(played).toEqual([]);
    show(<List rows={["b"]} still />);
    expect(played).toEqual([]);
    show(<List rows={["b", "c"]} />);
    expect(played.map((p) => p.el.id)).toEqual(["c"]);
  });

  it("the fade at a scrolled edge waits until the rows came to rest", async () => {
    function Scrolled({ rows }: { rows: string[] }) {
      const ref = useRef<HTMLDivElement>(null);
      useScrollEdges(ref, rows.length);
      // Rows under way reach past the edge of a box that is already short enough.
      return <div id="box" ref={(el) => { ref.current = el; if (el) { Object.defineProperty(el, "clientHeight", { configurable: true, value: 80 }); Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => (played.some((p) => !p.ended) ? 160 : rows.length * ROW) }); } }}><List rows={rows} /></div>;
    }
    const frame = () => { for (const f of frames.splice(0)) f(); };
    show(<Scrolled rows={["a", "b", "c"]} />);
    expect($("box").dataset.more).toBe("below");
    press(); show(<Scrolled rows={["b", "c"]} />); frame();
    for (const p of played.splice(0)) { p.ended = true; p.onfinish?.(); }
    await Promise.resolve(); frame();
    expect($("box").dataset.more).toBeUndefined();
  });
});
