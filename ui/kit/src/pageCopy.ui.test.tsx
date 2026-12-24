// @vitest-environment happy-dom
// Drawing a copy of a part of a page: made of plain boxes in a shadow root, with nothing to press, load or run.
import { afterEach, beforeEach, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { readPageCopy } from "@mini/types/pageCopy";
import { PageCopyView, copyScale, copyText } from "./index";

const raw = { w: 600, h: 100, bg: "rgb(9, 9, 9)", styles: [{ color: "rgb(1, 2, 3)", position: "absolute", left: "40px" }, { "font-weight": "700" }], root: { s: 0, c: ["Out for ", { s: 1, c: ["delivery <b>now</b>"] }, { s: -1, img: "data:image/png;base64,AAAA" }, { s: -1, vb: "0 0 9 9", svg: [{ t: "path", a: { d: "M0 0h1", onload: "x()" } }] }] } };
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("draws the words and the look, scaled to fit, with nothing that can act", () => {
  const copy = readPageCopy(raw);
  if (!copy) throw new Error("no copy");
  act(() => render(<PageCopyView copy={copy} width={300} height={200} label="x" />, root));
  const host = root.querySelector<HTMLElement>(".mini-pagecopy");
  expect(host?.style.width).toBe("300px");
  expect(host?.style.height).toBe("50px");
  const shadow = host?.shadowRoot;
  expect(shadow?.querySelector("b,script,a,button,input,iframe,[onload]")).toBeNull();
  expect(shadow?.textContent).toContain("delivery <b>now</b>");
  expect(shadow?.querySelector("path")?.getAttribute("d")).toBe("M0 0h1");
  const body = shadow?.querySelector<HTMLElement>("div > span");
  expect(body?.style.color).toBe("rgb(1, 2, 3)");
  expect(body?.style.position).toBe("relative"); // where it stood on the page does not matter here
  expect(copyText(copy.root)).toBe("Out for delivery <b>now</b>");
});
it("never draws a part larger than it is, nor too small to read", () => {
  expect([copyScale(100, 300), copyScale(600, 300), copyScale(3000, 300)]).toEqual([1, 0.5, 1 / 3]);
});
