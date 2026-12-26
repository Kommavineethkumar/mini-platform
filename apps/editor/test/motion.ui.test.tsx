// @vitest-environment happy-dom
// What a press on a folder of the tree moves (src/motion.ts): its files come in and the rows under it follow, also when they were read
// a moment later, and a folder that is read again by itself moves nothing. The same for a comment that is opened, or resolved.
import { render } from "preact";
import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommentsPanel } from "../src/comments/Comments";
import type { Desk, Here, Snap } from "../src/comments/desk";
import { Tree, type DirState } from "../src/Tree";
import { useSavedTick } from "../src/motion";

const name = (node: HTMLElement) => node.className || node.querySelector<HTMLElement>("[data-path]")?.dataset.path || "?";
let el: HTMLDivElement;
let played: string[] = [];
const animate = HTMLElement.prototype.animate, rect = HTMLElement.prototype.getBoundingClientRect;
beforeEach(() => {
  el = document.body.appendChild(document.createElement("div"));
  played = [];
  HTMLElement.prototype.animate = function (this: HTMLElement) { played.push(name(this)); return { cancel() {}, onfinish: null, oncancel: null } as unknown as Animation; };
  // Everything stands 20 px under what comes before it in the document, as rows do.
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const y = [...el.querySelectorAll("*")].indexOf(this) * 20;
    return { x: 0, y, left: 0, top: y, right: 100, bottom: y + 20, width: 100, height: 20 } as DOMRect;
  };
});
afterEach(() => { act(() => render(null, el)); el.remove(); HTMLElement.prototype.animate = animate; HTMLElement.prototype.getBoundingClientRect = rect; });

const files = (...names: string[]): DirState => ({ entries: names.map((n) => ({ name: n, kind: "file" }) as never) });
const top: DirState = { entries: [{ name: "src", kind: "dir" }, { name: "a.md", kind: "file" }] as never };
const draw = (dirs: Record<string, DirState>, open: string[]) => act(() => render(
  <Tree dirs={{ "": top, ...dirs }} expanded={new Set(open)} active={null} dirty={new Set()} selectedDir="" onToggle={() => {}} onOpen={() => {}} onSelectDir={() => {}} />, el));
const press = () => act(() => el.querySelector<HTMLElement>('[data-path="src"]')?.click());

describe("a folder of the tree", () => {
  it("brings its files in and slides the rows under it, twice when they have to be read", () => {
    draw({}, []);
    press();
    draw({ src: { loading: true } }, ["src"]);
    expect(played).toEqual(["a.md", "tree-kids"]);
    draw({ src: files("one.ts", "two.ts") }, ["src"]);
    expect(played).toEqual(["a.md", "tree-kids", "a.md", "tree-kids"]);
  });
  it("closed, only the rows under it move", () => {
    draw({ src: files("one.ts") }, ["src"]);
    press();
    draw({ src: files("one.ts") }, []);
    expect(played).toEqual(["a.md"]);
  });
  it("nothing moves for a folder that opens or changes without a press", () => {
    draw({ src: files("one.ts") }, []);
    draw({ src: files("one.ts") }, ["src"]);
    expect(played).toEqual([]);
    press();
    const now = performance.now();
    vi.spyOn(performance, "now").mockReturnValue(now + 60_000);
    draw({ src: files("one.ts", "two.ts") }, ["src"]);
    vi.restoreAllMocks();
    expect(played).toEqual([]);
  });
});

describe("comments on a line", () => {
  const by = { id: "u-sam", name: "Sam" };
  const here = (id: string, line: number): Here => ({
    thread: { id, path: "plan.txt", anchor: { line, to: line, quote: "x", above: [], below: [], alone: true }, first: { key: `t.${id}`, text: id, by, at: 1, edited: false, mine: false, pending: false, to: [], toMe: false }, by, replies: [], suggest: null, applied: [], resolved: null, at: 1, last: 1, task: null, forMe: false },
    line, to: line, changed: false, fresh: 0, upTo: 1, fit: null,
  });
  let snap: Snap, tell = () => {};
  const next = (over: Partial<Snap>) => act(() => { snap = { ...snap, ...over }; tell(); });
  const desk = { snap: () => snap, subscribe: (fn: () => void) => { tell = fn; return () => {}; }, draft: () => "", taskOf: () => null, toggle: (id: string) => next({ active: snap.active === id ? null : id }) } as unknown as Desk;
  const which = () => played.map((c) => c.replace("ed-cm-", ""));
  beforeEach(() => {
    snap = { team: "Studio", loading: false, error: null, offline: false, shut: false, canWrite: false, front: "plan.txt", here: [here("one", 1), here("two", 2), here("three", 3)], others: [], away: null, open: true, tab: "open", active: null, compose: null, busy: false, readers: [], near: false, full: false, clearable: 0, forMe: 0, people: [], board: false, unsent: [], left: [], said: "", asked: 0, focus: null, elsewhere: 0 };
    act(() => render(<CommentsPanel desk={desk} compact={false} looks={null} />, el));
    played = [];
  });
  const cards = () => [...el.querySelectorAll<HTMLElement>(".ed-cm-thread")];

  it("a press opens one: its words come in, and only the comments under it move", () => {
    act(() => cards()[1]?.querySelector("button")?.click());
    expect(which()).toContain("open");
    expect(which().filter((c) => c === "thread")).toHaveLength(1);
  });
  it("one that is resolved by a press gives its place to the next, and one a teammate resolves does not", () => {
    act(() => document.body.click());
    next({ here: snap.here.slice(1) });
    expect(which().filter((c) => c === "thread").length).toBeGreaterThanOrEqual(2);
    played = [];
    const now = performance.now();
    vi.spyOn(performance, "now").mockReturnValue(now + 60_000);
    next({ here: snap.here.slice(1) });
    vi.restoreAllMocks();
    expect(played).toEqual([]);
  });
});

describe("the tick beside Saved", () => {
  function Bar({ saves }: { saves: number }) {
    const app = useRef<HTMLDivElement>(null);
    useSavedTick(app, saves);
    return <div ref={app}><div class="status"><span class="sb saved"><svg /></span></div></div>;
  }
  const ticks: number[] = [];
  beforeEach(() => { ticks.length = 0; (SVGElement.prototype as unknown as { animate: unknown }).animate = () => { ticks.push(1); return {}; }; });
  afterEach(() => { delete (SVGElement.prototype as unknown as { animate?: unknown }).animate; });
  it("pops once for each save the person asked for, and not when the file opens", () => {
    act(() => render(<Bar saves={0} />, el));
    expect(ticks).toHaveLength(0);
    act(() => render(<Bar saves={1} />, el));
    act(() => render(<Bar saves={1} />, el));
    expect(ticks).toHaveLength(1);
    act(() => render(<Bar saves={2} />, el));
    expect(ticks).toHaveLength(2);
  });
});
