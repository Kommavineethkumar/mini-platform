// What a person with low vision gets on the Dashboard: tiles whose words can be read, in light and dark.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { unreadable } from "../../../ui/kit/src/testing/readableText";

it("draws no text too faint to read", () => {
  expect(unreadable(join(__dirname, "..", "src"))).toEqual([]);
});

it("a card that cannot go here is dimmed under its label, not with it", () => {
  const sheet = readFileSync(join(__dirname, "../src/styles.css"), "utf8");
  expect(/\n\.cat-ghost\[data-ok="no"\] \{([^}]*)\}/.exec(sheet)?.[1]).toMatch(/opacity: 1;/);
  expect(/\.cat-ghost\[data-ok="no"\] > \* \{([^}]*)\}/.exec(sheet)?.[1]).toMatch(/opacity/);
});
