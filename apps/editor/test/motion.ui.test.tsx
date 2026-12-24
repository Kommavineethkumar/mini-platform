// @vitest-environment happy-dom
// What a press on a folder of the tree moves (src/motion.ts): its files come in and the rows under it follow, also when they were read
// a moment later, and a folder that is read again by itself moves nothing.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Tree, type DirState } from "../src/Tree";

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
