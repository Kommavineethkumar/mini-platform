// How an article is set (src/ui/page/setting.ts): what was kept, and keeping the line that is read where it is.
import { expect, it, vi } from "vitest";
vi.mock("@mini/sdk", () => ({ mini: {}, isMiniError: () => false }));
import { isUsual, paperClass, readSetting, sizeOf, USUAL } from "../src/ui/page/setting";

it("reads each part on its own, and a part that makes no sense is as usual", () => {
  expect(readSetting({ face: "clear", lines: "open", width: "wide", paper: "sepia" }, 2)).toEqual({ size: 2, face: "clear", lines: "open", width: "wide", paper: "sepia" });
  expect(readSetting({ face: "comic", paper: "dark", lines: 4 }, "big")).toEqual({ ...USUAL, paper: "dark" });
  for (const raw of [null, undefined, 3, "x", []]) expect(readSetting(raw, undefined)).toEqual(USUAL);
  expect([-9, 9, 1.4, Number.NaN].map(sizeOf)).toEqual([-1, 3, 1, 0]);
});
it("knows the usual look, and which colours of the kit a paper needs", () => {
  expect([isUsual(USUAL), isUsual({ ...USUAL, width: "wide" })]).toEqual([true, false]);
  expect((["mini", "light", "sepia", "dark"] as const).map(paperClass)).toEqual(["", " mini light", " mini light", " mini dark"]);
});
