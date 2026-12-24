import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const src = join(import.meta.dirname, "..");
const css = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".css"));

// The engine paints an opaque box behind a frame whose colour scheme is not its document's. One drawn on the shell's own paper
// must take the shell's scheme, or a light or dark box shows behind it.
it("a see-through app frame takes the shell's colour scheme", () => {
  const wrong = css.flatMap((f) => [...readFileSync(join(src, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]*iframe[^{}]*)\{([^}]*)\}/g)]
    .filter(([, , body]) => /background:\s*transparent/.test(body ?? "") && /color-scheme:\s*normal/.test(body ?? "")).map(([, sel]) => `${f}: ${sel?.trim()}`));
  expect(css.length).toBeGreaterThan(20);
  expect(wrong).toEqual([]);
});
