// The kit draws every dialog as .dh, .db and .df. A style of the Editor's own that takes one of those names anywhere reaches into
// each dialog: the database view did, and all of them were cut to the height of their title.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

it("no style of the Editor's takes the name of a part of a dialog", () => {
  const src = resolve("src"), files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".css"));
  expect(files.length).toBeGreaterThan(10);
  const taken = files.flatMap((f) => {
    const css = readFileSync(join(src, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    return [...css.matchAll(/([^{};]+)\{/g)].flatMap((m) => (m[1] ?? "").split(",")).map((s) => s.trim()).filter((s) => /\.(dh|db|df)(?![\w-])/.test(s) && !/\.mini-(dialog|sheet)/.test(s)).map((s) => `${f}: ${s}`);
  });
  expect(taken).toEqual([]);
});
