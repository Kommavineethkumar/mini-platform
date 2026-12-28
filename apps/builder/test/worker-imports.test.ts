import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const src = resolve(__dirname, "../src");
/** What a file loads when it runs: `import type` is gone by then. */
const loads = (file: string) => [...readFileSync(file, "utf8").matchAll(/^(?:import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s+)?"([^"]+)"/gm)].map((m) => m[1] as string);

describe("the worker", () => {
  // Mini's kit brings stylesheets and fonts, which only a page can load: with it in the worker, no app of Mini's builds.
  it("never brings Mini's kit along", () => {
    const from = new Map<string, string | null>([[join(src, "worker.ts"), null]]), brings: string[] = [];
    for (const [file] of from) for (const what of loads(file)) {
      if (what === "@mini/kit") {
        const way: string[] = [];
        for (let f: string | null | undefined = file; f; f = from.get(f)) way.unshift(relative(src, f));
        brings.push(way.join(" > "));
      }
      if (!what.startsWith(".")) continue;
      const at = resolve(dirname(file), what), found = [at, `${at}.ts`, `${at}.tsx`, join(at, "index.ts")].find((f) => /\.tsx?$/.test(f) && existsSync(f));
      if (found && !from.has(found)) from.set(found, file);
    }
    expect(from.size).toBeGreaterThan(20);
    expect(brings).toEqual([]);
  });
});
