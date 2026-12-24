// The main button's fill (Allow, Continue, Choose file) must not depend on kit tokens an older Mini does not have: a `var()` with
// no value drops the whole declaration, which leaves white words on nothing.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it("keeps the main button filled where Mini has no sheen or shadow token", () => {
  const css = readFileSync(resolve(__dirname, "styles.css"), "utf8");
  const rule = /^body \.btn\.primary:not\(:disabled\) \{([^}]*)\}/m.exec(css)?.[1] ?? "";
  expect(rule).toContain("var(--ink-fill)");
  expect(rule).toContain("var(--fill-sheen, none)");
  expect(rule).toContain("var(--fill-shadow, none)");
});
