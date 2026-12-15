import { expect, it } from "vitest";
import { itemCount, jsonKind, kindWord } from "../src/previewWords";

it("names every preview kind in plain words", () => {
  expect(kindWord("markdown")).toBe("Markdown");
  expect(kindWord("csv")).toBe("Table (CSV)");
  expect(kindWord("html")).toBe("Web page");
  expect(kindWord("binary")).toBe("Other file");
  expect(kindWord("oversize")).toBe("Too large to preview");
});

it("counts items with the right plural", () => {
  expect(itemCount(0)).toBe("0 items");
  expect(itemCount(1)).toBe("1 item");
  expect(itemCount(12)).toBe("12 items");
});

it("reads JSON objects and arrays as fields and items", () => {
  expect(jsonKind(false, 3, false)).toBe("3 fields");
  expect(jsonKind(false, 1, false)).toBe("1 field");
  expect(jsonKind(true, 1, false)).toBe("1 item");
  expect(jsonKind(true, 12, true)).toBe("12+ items");
  expect(jsonKind(false, 1, true)).toBe("1+ fields");
});
