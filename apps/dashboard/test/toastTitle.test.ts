import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// The kit names the words of a toast and the title of a dialog `.tt`; a bare `.tt` rule here drew Team today's card round them.
it("Team today's card never styles the kit's own .tt", () => {
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  expect(css).toContain("section.tt {");
  expect(css.match(/(?<![\w.-])\.tt(?![\w-])/g)).toBeNull();
});
