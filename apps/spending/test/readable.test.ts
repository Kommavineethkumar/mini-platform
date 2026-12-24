import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { unreadable } from "../../../ui/kit/src/testing/readableText";

it("has text that reads on the page, light and dark", () => {
  expect(unreadable(fileURLToPath(new URL("../src", import.meta.url)))).toEqual([]);
});
