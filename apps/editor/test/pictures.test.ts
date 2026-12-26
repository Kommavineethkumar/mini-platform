// @vitest-environment happy-dom
// Pictures in the Editor: where one is drawn while it is looked at closely, and what an SVG's text says and is given.
import { expect, it } from "vitest";
import { type Box, drawable, fitScale, isPicture, isSvg, kindName, type Look, MOST, movedBy, percent, placed, readPrefs, sizeName, stepFrom, svgBox, WHOLE, zoomedTo } from "../src/pictures/model";
import { svgProblem } from "../src/pictures/source";

const box: Box = { w: 800, h: 600 }, photo: Box = { w: 4000, h: 3000 };

it("knows pictures by their names, and says what they are", () => {
  expect(["a.PNG", "b.jpeg", "c.svg", "d.ts", "png"].map(isPicture)).toEqual([true, true, true, false, false]);
  expect([isSvg("x/a.svg"), isSvg("a.png")]).toEqual([true, false]);
  expect([kindName("a.jpg"), kindName("a.webp")]).toEqual(["JPEG", "WEBP"]);
  expect([sizeName(312), sizeName(4_200), sizeName(51_300), sizeName(2_340_000)]).toEqual(["312 bytes", "4.2 KB", "51 KB", "2.3 MB"]);
});

it("shows all of it, dots no larger than they are and a drawing as large as there is room", () => {
  expect(fitScale(photo, box, false)).toBeCloseTo(0.184, 3);
  expect(fitScale({ w: 24, h: 24 }, box, false)).toBe(1);
  expect(fitScale({ w: 24, h: 24 }, box, true)).toBe(23);
  expect(fitScale(photo, { w: 0, h: 0 }, false)).toBe(0);
  const fit = fitScale(photo, box, false), at = placed(WHOLE, photo, box, fit);
  expect(at.left + at.w / 2).toBeCloseTo(400); expect(at.top + at.h / 2).toBeCloseTo(300);
});

it("keeps the point under the pointer where it is, and the edges outside", () => {
  const fit = fitScale(photo, box, false), at = { x: 200, y: 150 }, was = placed(WHOLE, photo, box, fit), close = zoomedTo(WHOLE, 1, photo, box, fit, at), is = placed(close, photo, box, fit);
  expect((at.x - is.left) / is.w).toBeCloseTo((at.x - was.left) / was.w, 5);
  expect((at.y - is.top) / is.h).toBeCloseTo((at.y - was.top) / was.h, 5);
  const far = placed(movedBy(close, 99_999, 99_999, photo, box, fit), photo, box, fit);
  expect([far.left, far.top].map((n) => Math.round(n) + 0)).toEqual([0, 0]);
  const drag = placed(movedBy(close, -30, 0, photo, box, fit), photo, box, fit);
  expect(drag.left).toBeCloseTo(is.left - 30);
  expect(zoomedTo(close, 1e9, photo, box, fit).scale).toBe(MOST);
  expect(movedBy(WHOLE, 50, 50, photo, box, fit)).toEqual<Look>(WHOLE); // all in sight: nothing to move
});

it("goes in steps people know", () => {
  expect([stepFrom(0.184, 1), stepFrom(1, 1), stepFrom(1, -1), stepFrom(64, 1)]).toEqual([0.25, 1.25, 0.75, 64]);
  expect([percent(0.184), percent(0.055), percent(2)]).toEqual(["18%", "5.5%", "200%"]);
});

it("reads how large an SVG is", () => {
  expect(svgBox('<svg width="24" height="12px">')).toEqual({ w: 24, h: 12 });
  expect(svgBox('<?xml version="1.0"?>\n<svg data-a="x>y" viewBox="0 0 48 24" width="100%">')).toEqual({ w: 48, h: 24 });
  expect(svgBox('<svg viewBox="0,0,48,24" height="1in">')).toEqual({ w: 192, h: 96 });
  expect(svgBox("<svg stroke-width='3'>")).toEqual({ w: 300, h: 150 });
  expect(svgBox("<p>")).toBeUndefined();
});

it("draws one cut out of a page, in a colour that shows, and leaves its lines where they are", () => {
  const cut = '<svg viewBox="0 0 1 1">\n<use xlink:href="#a" fill="currentColor"/>\n</svg>';
  expect(drawable(cut, true)).toBe(cut.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" color="white"'));
  const whole = '<svg xmlns="http://www.w3.org/2000/svg" style="color:red"><path fill="currentColor"/></svg>';
  expect(drawable(whole, false)).toBe(whole);
  expect(drawable("words", false)).toBe("words");
  expect(svgProblem("<p xmlns='http://www.w3.org/1999/xhtml'/>")).toEqual({});
});

it("reads what was kept defensively", () => {
  expect(readPrefs(null)).toEqual({ beside: true, part: 0.5, ground: "checks" });
  expect(readPrefs({ beside: false, part: 7, ground: "dark" })).toEqual({ beside: false, part: 0.5, ground: "dark" });
});
