// Every rule's text in briefs.css reads on the page, light and dark, as Board's own styles are held to.
import { resolve } from "node:path";
import { expect, test } from "vitest";
import { unreadable } from "../../kit/src/testing/readableText";

test("every rule's text reads on the page, light and dark", () => {
  expect(unreadable(resolve(import.meta.dirname, "../src"))).toEqual([]);
});
