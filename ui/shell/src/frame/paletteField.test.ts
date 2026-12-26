// The command bar's field keeps room for a few words. styles.css loads after palette.css, so what it says of the head wins: the
// scopes once held their place beside the field however little of it was left, and a sentence was cut at its third word.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

it("the field has a width it is not pressed under, so the scopes wrap under it", () => {
  const field = /^\.pal-head input \{([^}]*)\}/m.exec(styles)?.[1] ?? "";
  expect(field).toMatch(/min-width:\s*min\(260px, 40%\)/);
  const css = readFileSync(new URL("./palette.css", import.meta.url), "utf8");
  expect(css).toMatch(/^\.pal-head \{[^}]*flex-wrap: wrap/m);
});
