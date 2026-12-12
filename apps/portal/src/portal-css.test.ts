import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync(new URL("./portal.css", import.meta.url), "utf8");

it("sizes Portal buttons to the vision with named properties, not bare literals", () => {
  expect(css).toMatch(/--pt-btn-radius:\s*9px/);
  expect(css).toMatch(/--pt-btn-weight:\s*550/);
  const rule = css.match(/\.portal-page \.btn:not\(\.sm\):not\(\.lg\)\s*\{([^}]*)\}/)?.[1] ?? "";
  expect(rule).toContain("min-height: var(--hit-lg)");
  expect(rule).toContain("border: var(--bw) solid var(--hair2)");
  expect(rule).toContain("border-radius: var(--c-btn-r, var(--pt-btn-radius))");
  expect(rule).toContain("font-weight: var(--pt-btn-weight)");
});

it("keeps primary and danger buttons borderless-looking", () => {
  expect(css).toMatch(/\.portal-page \.btn\.primary:not\(\.sm\):not\(\.lg\)[^{]*\{\s*border-color:\s*transparent/);
});
