// With Mini's larger text a pane holds fewer words, so the Browser's own pages change to their narrow layout sooner. Their container
// queries are in em for that: an em there is the container's own text, 13px at the normal size.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

/** These give a picture's or a paper's place, whose own text has a size of its own. */
const IN_PX = ["ReaderProgress.css: reader-top 1040px", "styles.css: 900px", "styles.css: 820px"];

it("the Browser's own pages turn narrow by the size of their text", () => {
  const found: string[] = [];
  for (const file of readdirSync(import.meta.dirname).filter((f) => f.endsWith(".css")))
    for (const m of readFileSync(join(import.meta.dirname, file), "utf8").matchAll(/@container ([a-z-]+ )?\((?:max|min)-width: ([\d.]+px)\)/g)) found.push(`${file}: ${m[1] ?? ""}${m[2]}`);
  expect(found.sort()).toEqual(IN_PX.sort());
});

it("Page updates takes the narrow rows of Read later", () => {
  expect(readFileSync(join(import.meta.dirname, "PageUpdates.css"), "utf8")).toMatch(/\.pu-page \{ container: read-later page-updates \/ inline-size; \}/);
});
