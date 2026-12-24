import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { unreadable } from "../../../ui/kit/src/testing/readableText";

test("every rule's text reads on the page, light and dark", () => {
  expect(unreadable(fileURLToPath(new URL("../src", import.meta.url)))).toEqual([]);
});

test("a passage left out of the answer keeps readable words", () => {
  const sheet = readFileSync(fileURLToPath(new URL("../src/askfolder/ask.css", import.meta.url)), "utf8");
  for (const m of sheet.matchAll(/\.ask-source\.faded[^{]*\{([^}]*)\}/g)) expect(m[1]).not.toMatch(/opacity/);
});
