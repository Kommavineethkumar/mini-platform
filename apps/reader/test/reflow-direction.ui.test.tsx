// @vitest-environment happy-dom
// The reading view lets each passage run the way its own words do: Arabic and Hebrew from the right.
import { afterEach, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Reflow } from "../src/Reflow";
import { buildModel, type TextRun } from "../src/reading/model";

const host = document.createElement("div");
afterEach(async () => { await act(async () => { render(null, host); }); });

it("a heading, a paragraph, a list and a cell each say where they begin; code does not", async () => {
  const run = (str: string, y: number, h = 11, x = 72, fontName = "Serif"): TextRun => ({ str, transform: [h, 0, 0, h, x, y], width: str.length * h * 0.45, fontName });
  const model = buildModel([{ pageNumber: 1, label: "1", width: 612, height: 792, items: [
    run("חוזה שכירות", 700, 20), run("השכירות מתחילה באחד במאי ונמשכת שנה אחת, ואפשר להאריך אותה.", 660),
    run("• בית", 620), run("• גן", 604), run("def add(a, b):", 560, 10, 72, "Courier"), run("return a + b", 548, 10, 90, "Courier"),
  ] }]);
  await act(async () => { render(<Reflow model={model} title="חוזה" query="" fontPx={16} lineHeight={1.5} />, host); });
  const dir = (q: string) => [...host.querySelectorAll(q)].map((e) => e.getAttribute("dir"));
  expect(dir("article p, article ul, article .rh, article h1").every((d) => d === "auto")).toBe(true);
  expect([dir("p").length, dir("ul").length, dir("pre")]).toEqual([1, 1, [null]]);
});
