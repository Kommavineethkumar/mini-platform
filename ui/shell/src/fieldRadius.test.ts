import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { readCssTree } from "../../kit/src/kitMotion.scan";

// `--r-round` is 50%: a circle on a square, and an oval on anything wide. A text field takes the kit's field radius or `--r-pill`.
const here = dirname(fileURLToPath(import.meta.url));
it("no text field is drawn as an oval", () => {
  const css = [...readCssTree(join(here, "../../kit/src")), ...readCssTree(here)];
  const found = css.flatMap(({ f, text }) => [...text.matchAll(/([^{}]*\.inp)\s*\{([^{}]*)\}/g)]
    .filter((m) => /border-radius:\s*(var\(--r-round\)|50%)/.test(m[2] ?? "")).map((m) => `${f}: ${(m[1] ?? "").trim()}`));
  expect(found).toEqual([]);
});
