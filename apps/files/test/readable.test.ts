import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { unreadable } from "../../../ui/kit/src/testing/readableText";

test("every rule's text reads on the page, light and dark", () => {
  expect(unreadable(fileURLToPath(new URL("../src", import.meta.url)))).toEqual([]);
});
