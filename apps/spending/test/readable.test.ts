import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { unreadable } from "../../../ui/kit/src/testing/readableText";

it("has text that reads on the page, light and dark", () => {
  expect(unreadable(fileURLToPath(new URL("../src", import.meta.url)))).toEqual([]);
});

it("writes a long name under itself instead of cutting it, with larger text or in a narrow window", () => {
  const css = readFileSync(fileURLToPath(new URL("../src/styles.css", import.meta.url)), "utf8");
  expect(css).toMatch(/\.row-line \{[^}]*flex-wrap: wrap/);
  const name = /\.row-name \{([^}]*)\}/.exec(css)?.[1] ?? "";
  expect(name).toContain("line-clamp: 3"); expect(name).not.toContain("nowrap");
});

it("leaves the mark behind the chosen tab to the kit, which calls it “bar” too", () => {
  const css = readFileSync(fileURLToPath(new URL("../src/styles.css", import.meta.url)), "utf8");
  expect(css.match(/(?<!\.bars )\.bar(?![\w-])/g)).toBeNull();
});
