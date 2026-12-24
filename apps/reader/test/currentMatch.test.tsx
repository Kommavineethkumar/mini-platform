// @vitest-environment happy-dom
// Find in the reading view: the match it is at looks different from the others, and comes into sight in a long paragraph.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { bringCurrent, markCurrent, Spans, READING_LINE } from "../src/Reflow";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => { render(null, host); });

const words = (el: Element) => [...el.querySelectorAll("mark.hit.current")].map((m) => m.textContent);

describe("the match Find is at", () => {
  it("is the one asked for in its block, whole when it runs over two styles", () => {
    render(<>
      <p data-block-id="a"><Spans query="soil" spans={[{ t: "soil and " }, { t: "so", b: true }, { t: "il, then soil" }]} /></p>
      <p data-block-id="b"><Spans query="soil" spans={[{ t: "more soil" }]} /></p>
    </>, host);
    markCurrent(host, { blockId: "a", nth: 1 });
    expect(words(host)).toEqual(["so", "il"]);
    markCurrent(host, { blockId: "a", nth: 2 });
    expect(words(host)).toEqual(["soil"]);
    markCurrent(host, { blockId: "b", nth: 0 });
    expect(host.querySelector("mark.current")?.closest("p")?.dataset.blockId).toBe("b");
    markCurrent(host, null);
    expect(words(host)).toEqual([]);
  });

  it("is brought up the pane only when it is under its foot", () => {
    render(<p data-block-id="a"><Spans query="soil" spans={[{ t: "soil" }]} /></p>, host);
    markCurrent(host, { blockId: "a", nth: 0 });
    const block = host.querySelector("p"), mark = host.querySelector("mark");
    if (!block || !mark) throw new Error("Expected a match");
    host.getBoundingClientRect = () => ({ top: 0, bottom: 600, height: 600 }) as DOMRect;
    const at = (top: number) => { mark.getBoundingClientRect = () => ({ top, bottom: top + 20, height: 20 }) as DOMRect; };
    host.scrollTop = 0;
    at(READING_LINE);
    bringCurrent(host, block);
    expect(host.scrollTop).toBe(0);
    at(900);
    bringCurrent(host, block);
    expect(host.scrollTop).toBe(700);
  });
});

it("styles the Pages list's rows by their list, so a switch's knob keeps its own size", () => {
  const css = readFileSync(`${process.cwd()}/src/styles.css`, "utf8");
  expect(css).toContain(".thumbs > .thumb {");
  expect(css).not.toMatch(/(^|,)\s*\.thumb(?![\w-])/m);
});
