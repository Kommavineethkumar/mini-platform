// What the app's own style sheets must leave alone.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("leaves the mark under the chosen tab to the kit, which calls it “bar” too", () => {
  const css = ["styles", "practise", "progress"].map((f) => readFileSync(fileURLToPath(new URL(`../src/${f}.css`, import.meta.url)), "utf8")).join("\n");
  expect(css.match(/(?<!\.stack (?:\.top \+ )?)(?<!\.stack \.bar\[data-rest\] \+ )\.bar(?![\w-])/g)).toBeNull();
});

it("leaves the figures after a game as they are once Progress has been opened", () => {
  const css = readFileSync(fileURLToPath(new URL("../src/progress.css", import.meta.url)), "utf8");
  expect(css).toContain(".progress-page .facts");
  expect(css.match(/(?<!\.progress-page )\.facts(?![\w-])/g)).toBeNull();
});
