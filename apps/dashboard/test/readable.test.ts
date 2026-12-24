// What a person with low vision gets on the Dashboard: tiles whose words can be read, in light and dark.
import { join } from "node:path";
import { expect, it } from "vitest";
import { unreadable } from "../../../ui/kit/src/testing/readableText";

it("draws no text too faint to read", () => {
  expect(unreadable(join(__dirname, "..", "src"))).toEqual([]);
});
