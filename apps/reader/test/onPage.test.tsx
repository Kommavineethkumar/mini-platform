// @vitest-environment happy-dom
// What stands in a page's margins already (src/view/onPage.ts), for the tools that keep clear of it.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { marksOn, penUnder, useMarksOn } from "../src/view/onPage";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => { render(null, host); host.replaceChildren(); vi.restoreAllMocks(); });
const boxes = (at: Record<string, [number, number, number, number]>) => vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return new DOMRect(...(at[this.id] ?? [0, 0, 0, 0])); });

it("finds dots and markers with the room to press them, on this page only", () => {
  boxes({ one: [12, 100, 600, 800], two: [12, 912, 600, 800], marker: [589, 300, 20, 20], dot: [50, 398, 10, 10], far: [50, 1000, 10, 10] });
  host.innerHTML = `<div class="pages"><div class="page" id="one"><div class="note-marks"><button id="marker" class="note-marker"></button><button id="hidden" class="note-marker"></button></div></div><div class="page" id="two"></div><i id="dot" class="studyDot"></i><i id="far" class="studyDot"></i></div>`;
  const page = (id: string) => host.querySelector<HTMLElement>(`#${id}`) as HTMLElement;
  expect(marksOn(page("one"))).toEqual([{ x: 569, y: 192, w: 36, h: 36 }, { x: 30, y: 290, w: 26, h: 26 }]);
  expect(marksOn(page("two"))).toEqual([{ x: 30, y: 80, w: 26, h: 26 }]);
});

it("follows a mark that comes later, keeps its list while nothing changed, and stops with its page", async () => {
  boxes({ one: [0, 0, 600, 800], dot: [50, 398, 10, 10] });
  const seen: unknown[] = [];
  function Page() { seen.push(useMarksOn(() => host.querySelector<HTMLElement>("#one"))); return <div class="page" id="one" />; }
  await act(async () => { render(<div class="pages"><Page /></div>, host); });
  const pages = host.querySelector(".pages") as HTMLElement, frame = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
  expect(seen.at(-1)).toEqual([]);
  const dot = Object.assign(document.createElement("i"), { id: "dot", className: "studyDot" });
  pages.append(dot);
  await frame();
  expect(seen.at(-1)).toEqual([{ x: 42, y: 390, w: 26, h: 26 }]);
  const drawn = seen.length;
  pages.append(document.createElement("i"));
  await frame();
  expect(seen).toHaveLength(drawn);
  dot.remove();
  await frame();
  expect(seen.at(-1)).toEqual([]);
});

it("counts the brackets of notes' quotes among what other tools keep clear of", () => {
  boxes({ one: [100, 0, 600, 800], bracket: [130, 200, 20, 60] });
  host.innerHTML = '<div class="pages"><div class="page" id="one"></div><button id="bracket" class="echo-mark"></button></div>';
  expect(marksOn(host.querySelector<HTMLElement>("#one") as HTMLElement)).toEqual([{ x: 22, y: 192, w: 36, h: 76 }]);
});

it("knows a pen line right under a word or a loop round it, and leaves the lines above and below alone", () => {
  const word = { x: 0.3, y: 0.5, w: 0.1, h: 0.02 };
  expect(penUnder(word, [{ x: 0.1, y: 0.521, w: 0.6, h: 0.003 }])).toBe(true);
  expect(penUnder(word, [{ x: 0.28, y: 0.495, w: 0.14, h: 0.03 }])).toBe(true);
  expect(penUnder(word, [{ x: 0.1, y: 0.549, w: 0.6, h: 0.003 }, { x: 0.1, y: 0.493, w: 0.6, h: 0.003 }])).toBe(false);
  expect(penUnder(word, [{ x: 0.5, y: 0.521, w: 0.3, h: 0.003 }])).toBe(false);
});
