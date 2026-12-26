// All of the Editor's stylesheets end up in one file, whichever view they were written for. A rule on a bare class that the
// kit's dialogs are built of reaches every dialog: `.db { position: absolute }`, meant for the database view, once laid the
// body of each over its title and its Cancel button.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const src = join(import.meta.dirname, "../src"), kit = join(import.meta.dirname, "../../../ui/kit/src/tokens.css");
const noComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const selectors = (css: string) => [...noComments(css).matchAll(/([^{}]+)\{/g)].flatMap((m) => (m[1] ?? "").split(",").map((s) => s.trim()));

it("styles no part of a dialog by its bare class", () => {
  const parts = new Set([...noComments(readFileSync(kit, "utf8")).matchAll(/\.mini-(?:dialog|sheet) (?:> )?\.([a-z]+)\b/g)].map((m) => m[1]));
  expect([...parts]).toEqual(expect.arrayContaining(["dh", "db", "df"]));
  const sheets = readdirSync(src, { recursive: true }).map(String).filter((f) => f.endsWith(".css"));
  expect(sheets.length).toBeGreaterThan(5);
  const bare = sheets.flatMap((f) => selectors(readFileSync(join(src, f), "utf8")).filter((s) => parts.has(/^\.([a-z]+)(?=$|[ :[])/.exec(s)?.[1] ?? "")).map((s) => `${f}: ${s}`));
  expect(bare).toEqual([]);
});
