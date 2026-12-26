// The host starts data-worker.ts afresh for each ask, so what it loads is paid for each time. The words of shops and of times in every
// language took five sixths of that, for nothing: this keeps them, and what brings them, out of it.
import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { expect, it } from "vitest";
import { readShopText, sells } from "./noShop";

const SRC = resolve(__dirname, "..");
const IMPORT = /^(?:import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s+)?"(\.[^"]+)"/gmu;

/** Every file it loads, each with the one that asked for it first. As tools/build-esbuild.mjs, it takes noShop.ts for the shop of health.ts. */
function loaded(entry: string): Map<string, string> {
  const by = new Map([[entry, ""]]);
  for (const file of by.keys()) for (const [, path] of readFileSync(file, "utf8").matchAll(IMPORT)) {
    if (/\?raw$/.test(path)) continue;
    const at = file.endsWith("watch/core/health.ts") && path === "./shop" ? resolve(SRC, "siteData/noShop") : resolve(dirname(file), path);
    const found = [at, `${at}.ts`, `${at}.tsx`, `${at}/index.ts`].find((f) => /\.\w+$/.test(f) && existsSync(f));
    if (found && !by.has(found)) by.set(found, file);
  }
  return by;
}

it("loads none of the long lists of words", () => {
  const by = loaded(resolve(SRC, "data-worker.ts")), names = [...by].map(([f, from]) => `${relative(SRC, f)} (from ${relative(SRC, from)})`);
  expect(names.length).toBeGreaterThan(20);
  expect(names.some((n) => n.startsWith("watch/load.ts"))).toBe(true);
  expect(names.filter((n) => /^(?:core\/(?:timeWords|lookAgain)|shop\/core\/(?:stock|stockWords|moneyWords|money|read)|watch\/(?:store|core\/(?:rule|askWords|shop)))\.ts/.test(n))).toEqual([]);
});

it("takes no page for a small shop there", () => {
  expect(sells(readShopText({ url: "https://a.example/", title: "Shoe", lines: ["Shoe", "$20", "Add to cart"] } as never))).toBe(false);
});
