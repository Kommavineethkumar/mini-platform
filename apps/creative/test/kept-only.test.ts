// Creative runs in a frame where `localStorage` throws, so a choice put there is gone the next time it opens. What this
// device remembers goes through `onDevice` (src/kept.ts), and nothing else in the app touches `localStorage`.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const SRC = join(__dirname, "../src");

it("keeps what this device remembers through onDevice alone", () => {
  const files = readdirSync(SRC, { recursive: true }).map(String).filter((f) => /\.tsx?$/.test(f) && f !== "kept.ts");
  expect(files.length).toBeGreaterThan(50);
  const code = (f: string) => readFileSync(join(SRC, f), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  expect(files.filter((f) => /\blocalStorage\b/.test(code(f)))).toEqual([]);
});
