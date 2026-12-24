// @vitest-environment happy-dom
// Who stands where on a page with several Labs switches on (view/onPage.ts).
import { afterEach, describe, expect, it } from "vitest";
import { marksOn, penUnder } from "../src/view/onPage";

afterEach(() => { document.body.innerHTML = ""; });
const boxed = (el: Element, x: number, y: number, w: number, h: number) => { el.getBoundingClientRect = () => new DOMRect(x, y, w, h); };

describe("what stands on a page", () => {
  it("counts the brackets of notes' quotes among what other tools keep clear of", () => {
    document.body.innerHTML = '<div class="pages"><div class="page"></div><button class="echo-mark"></button></div>';
    const page = document.querySelector<HTMLElement>(".page")!;
    boxed(page, 100, 0, 600, 800);
    boxed(document.querySelector(".echo-mark")!, 130, 200, 20, 60);
    expect(marksOn(page)).toEqual([{ x: 22, y: 192, w: 36, h: 76 }]);
  });
  it("knows a pen line right under a word, a loop round it, and leaves the lines above and below alone", () => {
    const word = { x: 0.3, y: 0.5, w: 0.1, h: 0.02 };
    expect(penUnder(word, [{ x: 0.1, y: 0.521, w: 0.6, h: 0.003 }])).toBe(true);
    expect(penUnder(word, [{ x: 0.28, y: 0.495, w: 0.14, h: 0.03 }])).toBe(true);
    expect(penUnder(word, [{ x: 0.1, y: 0.549, w: 0.6, h: 0.003 }, { x: 0.1, y: 0.493, w: 0.6, h: 0.003 }])).toBe(false);
    expect(penUnder(word, [{ x: 0.5, y: 0.521, w: 0.3, h: 0.003 }])).toBe(false);
  });
});
