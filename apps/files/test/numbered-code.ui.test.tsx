// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { lineInView } from "../src/handoff/lineInView";
import { codeParts, NumberedCode } from "../src/NumberedCode";

let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });
const lines = (n: number) => Array.from({ length: n }, (_, i) => (i === 1 ? "a long line that wraps" : `line ${i + 1}`)).join("\n");

it("keeps each number on its own line, and the text whole", () => {
  act(() => render(<NumberedCode text={"first\n\nthird"} />, root));
  expect([...root.querySelectorAll(".code-line")].map((l) => l.textContent)).toEqual(["first\n", "\n", "third"]);
  expect(root.textContent).toBe("first\n\nthird");
});

it("holds every line in its own element, all of the text as it was, in parts that count on from each other", () => {
  const text = `${lines(250)}\n`;
  expect(codeParts(text).map((p) => [p.above, p.lines.length])).toEqual([[0, 100], [100, 100], [200, 51]]);
  act(() => render(<NumberedCode text={text} />, root));
  expect(root.querySelector(".code")?.textContent).toBe(text);
  expect([...root.querySelectorAll<HTMLElement>(".code-part")].map((p) => p.style.counterReset)).toEqual(["line 0", "line 100", "line 200"]);
  expect(root.querySelector<HTMLElement>(".code")?.style.getPropertyValue("--digits")).toBe("3");
});

it("gives the first line of each part its number, as the parts do not count on by themselves once the browser may skip them", () => {
  // happy-dom drops a property it does not know, so what is asked for is looked at.
  const styled: unknown[] = [];
  const tree = (node: unknown): void => { const v = node as { props?: { class?: string; style?: { counterSet?: string }; children?: unknown } } | unknown[] | null; if (Array.isArray(v)) v.forEach(tree); else if (v?.props) { if (v.props.class === "code-line" && v.props.style) styled.push(v.props.style.counterSet); tree(v.props.children); } };
  let drawn: unknown;
  const Look = () => { drawn = NumberedCode({ text: lines(250) }); return drawn as never; };
  act(() => render(<Look />, root));
  tree(drawn);
  expect(styled).toEqual(["line 1", "line 101", "line 201"]);
});

it("draws the number with the line, so a line that wraps keeps the ones after it beside their own", () => {
  const css = readFileSync(resolve(import.meta.dirname, "../src/styles.css"), "utf8");
  expect(css).toMatch(/\.code-line\s*\{[^}]*counter-increment:\s*line/);
  expect(css).toMatch(/\.code-line::before\s*\{[^}]*content:\s*counter\(line\)/);
  expect(css).toMatch(/\.code-part\s*\{[^}]*content-visibility:\s*auto/);
});

it("still says which line is in sight or picked, for the Editor to open at", () => {
  act(() => render(<div class="pane numbered-code"><NumberedCode text={lines(250)} /></div>, root));
  const pane = root.querySelector(".pane") as HTMLElement, all = [...root.querySelectorAll(".code-line")];
  // Line 2 takes three rows, every other one.
  const topOf = (i: number) => i * 20 + (i > 1 ? 40 : 0) - pane.scrollTop;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const box = (top: number, bottom: number) => ({ top, bottom, height: bottom - top }) as DOMRect;
    if (this === pane) return box(0, 400);
    const i = all.indexOf(this);
    if (i >= 0) return box(topOf(i), topOf(i + 1));
    const at = [...root.querySelectorAll(".code-part")].indexOf(this);
    return at < 0 ? box(0, 0) : box(topOf(at * 100), topOf(Math.min(250, at * 100 + 100)));
  });
  expect(lineInView(root)).toBeUndefined();
  pane.scrollTop = 120 * 20 + 40;
  expect(lineInView(root)).toBe(121);
  const words = all[207]?.firstChild as Text, range = document.createRange();
  range.setStart(words, 1); range.setEnd(words, 3);
  document.getSelection()?.removeAllRanges(); document.getSelection()?.addRange(range);
  expect(lineInView(root)).toBe(208);
  document.getSelection()?.removeAllRanges();
});
