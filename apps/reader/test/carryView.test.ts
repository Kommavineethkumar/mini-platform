// The line being read goes along between the pages and the reading view: where paragraphs start on a real page, and which one is meant.
import { expect, it } from "vitest";
import { firstAt, startsOf } from "../src/carryView";
import { bytesModel, fixtureModel } from "./pdf-node";
import { synthPdf } from "./synth-pdf";

it("finds how far down its page each paragraph starts, in order", async () => {
  const { doc, model } = await fixtureModel("structured-fixture.pdf");
  const blocks = model?.pages[0]?.blocks ?? [], starts = await startsOf(doc, 1, blocks);
  expect(starts.length).toBeGreaterThan(blocks.length / 2);
  expect(starts.map((s) => s.y)).toEqual([...starts.map((s) => s.y)].sort((a, b) => a - b));
  for (const { y } of starts) { expect(y).toBeGreaterThan(0); expect(y).toBeLessThan(1); }
});
it("means the paragraph the top of the view is in, or the first below it, and none on a page without words", async () => {
  const starts = [{ id: "c", y: 0.6 }, { id: "a", y: 0.1 }, { id: "b", y: 0.3 }];
  expect([0, 0.1, 0.29, 0.31, 0.95].map((y) => firstAt(starts, y))).toEqual(["a", "a", "b", "b", "c"]);
  const { doc } = await bytesModel(synthPdf([{ lines: [""] }]));
  expect(firstAt(await startsOf(doc, 1, []), 0.5)).toBeUndefined();
});
