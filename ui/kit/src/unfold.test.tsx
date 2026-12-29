// @vitest-environment happy-dom
// What a fold opens fades in under its heading and what it pushes slides there, as the answer to a press and nothing else:
// the kit's Disclosure, and any native <details> through the listener the kit installs.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, type VNode } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { applyMotion, Disclosure, markActed, uncover, useMakesRoom } from "./index";

const ROW = 40, BODY = 100;
interface Played { el: HTMLElement; frames: Keyframe[]; opts: KeyframeAnimationOptions; ended: boolean; onfinish: (() => void) | null; oncancel: (() => void) | null; cancel: () => void }
let played: Played[] = [];
let frames: (() => void)[] = [];
let looks: (() => void)[] = [];
let root: HTMLElement;
/** Where a row in flight is drawn, away from where it is laid out. */
let drawn = new Map<string, number>();
/** What stands to the side while a fold is open. */
let aside = new Map<string, number>();
const proto = HTMLElement.prototype as unknown as { animate?: unknown };

/** Layout stand-in: leaves stack from the top, a row 40 px and a fold's content 100 px, in document order; what is closed takes no room. */
const heightOf = (el: Element): number => {
  if ((el as HTMLElement).hidden) return 0;
  const d = el.parentElement;
  if (d?.tagName === "DETAILS" && el.tagName !== "SUMMARY") return (d as HTMLDetailsElement).open ? BODY : 0;
  if (el.classList.contains("mini-disc-body")) return BODY;
  if (el.matches("p, summary, .mini-disc-head")) return ROW;
  return [...el.children].reduce((h, c) => h + heightOf(c), 0);
};
const topOf = (el: Element): number => {
  let y = 0;
  for (let n: Element | null = el; n && n !== root; n = n.parentElement) for (let s = n.previousElementSibling; s; s = s.previousElementSibling) y += heightOf(s);
  return y;
};

beforeEach(() => {
  played = []; frames = []; looks = []; drawn = new Map(); aside = new Map();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => { frames.push(f); return frames.length; });
  vi.stubGlobal("ResizeObserver", class { constructor(private f: () => void) {} observe() { looks.push(this.f); } disconnect() {} });
  proto.animate = function (this: HTMLElement, kf: Keyframe[], opts: KeyframeAnimationOptions) {
    const a: Played = { el: this, frames: kf, opts, ended: false, onfinish: null, oncancel: null, cancel: () => { a.ended = true; a.oncancel?.(); } };
    played.push(a);
    return a;
  };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const h = heightOf(this), off = drawn.get(this.id) ?? 0, top = topOf(this) + (played.some((p) => p.el === this && !p.ended) ? off : 0);
    return { left: root.querySelector("details[open]") ? aside.get(this.id) ?? 0 : 0, top, right: 100, bottom: top + h, width: h ? 100 : 0, height: h, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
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
  frame();
  act(() => { render(null, root); });
  root.remove();
  delete proto.animate;
  applyMotion("system");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const show = (v: VNode) => act(() => { render(v, root); });
const frame = () => { for (const f of frames.splice(0)) f(); };
const look = () => { for (const f of looks.splice(0)) f(); };
const $ = (s: string) => root.querySelector(s) as HTMLElement;
/** A press on a heading: the browser toggles the <details> once the click has been heard, then draws a frame. */
const press = (s: string) => { act(() => { $(s).click(); }); frame(); };
const of = (id: string) => played.filter((p) => p.el.id === id);
const last = (id: string) => of(id).at(-1);
const slide = (y: number) => [{ transform: `translate(0px, ${y}px)` }, { transform: "none" }];
const arrives = [{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }];

const Page = ({ open = false }: { open?: boolean }) => (
  <>
    <p id="top">Top</p>
    <div id="card">
      <details id="d" open={open}><summary id="s">More options</summary><div id="in">Inside</div></details>
      <p id="next">Next</p>
    </div>
    <p id="foot">Foot</p>
  </>
);

describe("a native <details>", () => {
  it("what opens fades in under its heading, and what it pushed slides there, in the card and below it", () => {
    show(<Page />); press("#s");
    expect(last("next")?.frames).toEqual(slide(-BODY));
    expect(last("foot")?.frames).toEqual(slide(-BODY));
    expect(last("in")?.frames).toEqual(arrives);
    expect(last("in")?.opts).toMatchObject({ fill: "backwards", delay: 70 });
    // The heading, the card that grew and what stands above did not move.
    expect([...of("s"), ...of("d"), ...of("card"), ...of("top")]).toEqual([]);
  });

  it("in a list that names its ground, what opens is seen only as far as what it pushes has gone, and nothing is painted on the rows", () => {
    const list = document.head.appendChild(document.createElement("style"));
    for (const named of ["black", "none"]) {
      list.textContent = `div, p { --list-ground: ${named}; }`;
      played = [];
      act(() => { render(null, root); });
      show(<Page />); press("#s");
      const [clip, enters] = of("in");
      expect(clip?.frames[0]).toEqual({ offset: 0, clipPath: `inset(-4px -4px ${BODY}px -4px)` });
      expect(clip?.frames.at(-1)).toEqual({ offset: 1, clipPath: "inset(-4px -4px 0px -4px)" });
      expect(clip?.opts).toMatchObject({ duration: last("next")?.opts.duration, easing: last("next")?.opts.easing });
      expect(enters?.frames).toEqual(arrives);
      expect(last("next")?.frames).toEqual(slide(-BODY));
      for (const id of ["next", "foot"]) expect($(`#${id}`).getAttribute("style") ?? "").not.toMatch(/background|z-index/);
    }
    list.remove();
  });

  it("the clip follows the edge of what goes down, and there is none where the two never meet", () => {
    const edge = (f: Keyframe[] | null) => f?.map((k) => [k.offset, Number(/inset\(-4px -4px ([\d.]+)px/.exec(String(k.clipPath))?.[1])]);
    expect(edge(uncover(100, 200, 100, 200))).toEqual([[0, 100], [1, 0]]);
    expect(edge(uncover(140, 180, 100, 200))).toEqual([[0, 40], [0.4, 40], [0.8, 0], [1, 0]]); // the second of three rows
    expect(uncover(100, 200, 200, 300)).toBeNull();
    expect(uncover(100, 200, 180, 120)).toBeNull();
  });

  it("closed again, what was under it slides back up", () => {
    show(<Page open />); press("#s");
    expect(last("next")?.frames).toEqual(slide(BODY));
    expect(last("foot")?.frames).toEqual(slide(BODY));
    expect(of("in")).toEqual([]);
  });

  it("what lands in another place of the row fades in there and slides across nothing", () => {
    aside.set("s", 200).set("next", 200);
    show(<Page />); press("#s");
    expect(last("next")?.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(last("next")?.opts.delay).toBe(70);
    expect(last("s")?.opts.delay).toBe(0);
    expect(last("foot")?.frames).toEqual(slide(-BODY));
  });

  it("with nothing under it, what opens does not wait", () => {
    show(<details><summary id="s">More</summary><div id="in">Inside</div></details>); press("#s");
    expect(last("in")?.opts.delay).toBe(0);
  });

  it("stays still when the press opened nothing: a prevented default, a button in the heading", () => {
    show(<details id="d"><summary id="s">More</summary><div>Inside</div></details>);
    $("#s").addEventListener("click", (e) => { e.preventDefault(); });
    press("#s");
    expect(($("#d") as HTMLDetailsElement).open).toBe(false);
    expect(played).toEqual([]);
  });

  it("stays still on first paint and when code opens it, even just after another press", () => {
    show(<Page open />);
    show(<Page />); markActed(); frame();
    ($("#d") as HTMLDetailsElement).open = true; frame();
    expect(played).toEqual([]);
  });

  it("only the fold that was pressed answers, inside another one", () => {
    show(<details open><summary>Outer</summary><div id="outer"><Page /></div></details>); press("#s");
    expect(last("next")?.frames).toEqual(slide(-BODY));
    expect(of("in")).toHaveLength(1);
    expect(of("outer")).toEqual([]);
  });

  it("a second press carries on from where things are drawn", () => {
    show(<Page />); press("#s");
    drawn.set("next", -30); // it had 30 px to go
    const first = last("next");
    press("#s");
    expect(first?.ended).toBe(true);
    expect(last("next")?.frames).toEqual(slide(BODY - 30));
    expect(of("in").every((p) => p.ended)).toBe(true);
  });

  it("leaves alone what is out of the flow or placed by a transform of its own, as in a virtual list", () => {
    show(<><details><summary id="s">More</summary><div>Inside</div></details><p id="abs" style={{ position: "absolute" }}>a</p><p id="row" style={{ transform: "translateY(80px)" }}>b</p><p id="next">c</p></>);
    press("#s");
    expect([...of("abs"), ...of("row")]).toEqual([]);
    expect(of("next")).toHaveLength(1);
    // A fold inside such a row pushes only what is in the row.
    played = [];
    show(<><div style={{ position: "absolute" }}><details><summary id="s">More</summary><div>Inside</div></details><p id="next">c</p></div><p id="row">b</p></>);
    press("#s");
    expect(of("next")).toHaveLength(1);
    expect(of("row")).toEqual([]);
  });

  it("lands at once when the page scrolls itself to its end, as a chat does", () => {
    show(<Page />);
    const read = (n: string, v: number) => Object.defineProperty(root, n, { configurable: true, value: v });
    read("scrollHeight", 500); read("clientHeight", 300);
    press("#s"); look(); frame();
    expect(played.some((p) => p.ended)).toBe(false);
    root.scrollTop = 100; look();
    expect(played.length).toBeGreaterThan(2);
    expect(played.every((p) => p.ended)).toBe(true);
  });

  it("reduced motion keeps a fade of what opened; off does nothing", () => {
    applyMotion("reduced");
    show(<Page />); press("#s");
    expect(played.map((p) => [p.el.id, p.frames])).toEqual([["in", [{ opacity: 0 }, { opacity: 1 }]]]);
    press("#s"); played = [];
    applyMotion("off");
    press("#s");
    expect(played).toEqual([]);
  });

  it("does nothing in a hidden window", () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    show(<Page />); press("#s");
    expect(played).toEqual([]);
  });
});

describe("Disclosure", () => {
  const Fold = ({ open, ask }: { open?: boolean; ask?: (o: boolean) => void }) => <><Disclosure id="f" title="More" {...(open === undefined ? {} : { open })} {...(ask ? { onToggle: ask } : {})}>Inside</Disclosure><p id="next">Next</p></>;

  it("opens and closes the same way", () => {
    show(<Fold />); expect(played).toEqual([]);
    press("#f-btn");
    expect(last("f-body")?.frames).toEqual(arrives);
    expect(last("next")?.frames).toEqual(slide(-BODY));
    press("#f-btn");
    expect(last("next")?.frames).toEqual(slide(BODY));
    expect(of("f-body")).toHaveLength(1);
  });

  it("controlled: plays when the answer comes with the press, not when code opens it or the answer is late", () => {
    const ask = vi.fn();
    show(<Fold open={false} ask={ask} />); markActed();
    show(<Fold open ask={ask} />);
    expect(played).toEqual([]);
    show(<Fold open={false} ask={ask} />); press("#f-btn");
    expect(ask).toHaveBeenCalledWith(true);
    expect(played).toEqual([]);
    vi.advanceTimersByTime(1000);
    show(<Fold open ask={ask} />);
    expect(played).toEqual([]);
    press("#f-btn"); show(<Fold open={false} ask={ask} />);
    expect(last("next")?.frames).toEqual(slide(BODY));
  });
});

describe("useMakesRoom", () => {
  /** A line before the part and one after it in the box, and a page around the box. */
  function Part({ holds, under = false }: { holds: string; under?: boolean }) {
    const box = useRef<HTMLDivElement>(null);
    useMakesRoom(box, holds, under ? ":scope > .part" : undefined);
    return <>
      <p id="top">Top</p>
      <div ref={box}>{under && <p id="before">Before</p>}{holds && (holds === "two" ? <><p id="one" class="part">1</p><p id="two" class="part">2</p></> : <p id="one" class="part">{holds}</p>)}{under && <footer id="after"><p>After</p></footer>}</div>
      <p id="next">Next</p>
    </>;
  }
  const by = (holds: string, under = false) => { played = []; markActed(); show(<Part holds={holds} under={under} />); };
  const ids = () => played.map((p) => p.el.id);

  it("shown, replaced by something taller, and taken away: the part arrives and what stands under it makes room", () => {
    show(<Part holds="" />); by("one");
    expect(last("one")?.frames).toEqual(arrives);
    expect(last("next")?.frames).toEqual(slide(-ROW));
    by("two");
    expect(ids()).toEqual(["next", "one", "two"]);
    expect(last("next")?.frames).toEqual(slide(-ROW));
    by("");
    expect(ids()).toEqual(["next"]);
    expect(last("next")?.frames).toEqual(slide(2 * ROW));
  });

  it("what else is in the box moves only when it was pushed", () => {
    show(<Part holds="" under />); by("one", true);
    expect(ids().sort()).toEqual(["after", "next", "one"]);
    expect(last("after")?.frames).toEqual(slide(-ROW));
    by("", true);
    expect(ids().sort()).toEqual(["after", "next"]);
  });

  it("the same thing drawn again moves nothing, nor does a change that came by itself", () => {
    show(<Part holds="one" />); by("one");
    expect(played).toEqual([]);
    vi.advanceTimersByTime(5000);
    show(<Part holds="two" />); show(<Part holds="" />);
    expect(played).toEqual([]);
  });

  it("reduced motion keeps a fade of the part; off does nothing", () => {
    show(<Part holds="" />);
    applyMotion("reduced"); by("one");
    expect(played.map((p) => [p.el.id, p.frames])).toEqual([["one", [{ opacity: 0 }, { opacity: 1 }]]]);
    applyMotion("off"); by("two");
    expect(played).toEqual([]);
  });
});

it("a bundle keeps the listener when the app draws no Disclosure", () => {
  const pkg = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../package.json"), "utf8")) as { sideEffects: string[] };
  expect(pkg.sideEffects).toContain("src/unfold.ts");
});
