// @vitest-environment happy-dom
// A numbered list in the reading view keeps room for its longest number, so none is cut at the page's edge.
import { afterEach, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Reflow } from "../src/Reflow";
import type { ReadingModel } from "../src/reading/model";

const host = document.createElement("div");
afterEach(async () => { await act(() => { render(null, host); }); });
const listOf = async (ordered: boolean, numbers?: number[]) => {
  const items = ["one", "two"].map((t) => [{ t }]);
  const model = { pages: [{ pageNumber: 1, label: "1", hasImages: false, text: "", blocks: [{ id: "l", page: 1, ordinal: 0, text: "", type: "list", ordered, items, numbers }] }] } as unknown as ReadingModel;
  await act(() => { render(<Reflow model={model} title="T" query="" fontPx={16} lineHeight={1.5} />, host); });
  return host.querySelector<HTMLElement>(ordered ? "ol" : "ul")?.style.getPropertyValue("--digits");
};

it("has room for the longest number of a list, and none to spare for bullets", async () => {
  expect(await listOf(true)).toBe("1");
  expect(await listOf(true, [9, 10])).toBe("2");
  expect(await listOf(true, [99, 100])).toBe("3");
  expect(await listOf(false)).toBeFalsy();
});
