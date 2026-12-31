// A button that opens Settings names a page and a row that are there. An unknown page opens General and says nothing, so a
// link that lost its page looks like a button that does the wrong thing ("Manage rules" on a run did).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const root = join(import.meta.dirname, "../../..");
const sources = (dir: string): string[] => readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
  .filter((f) => /\.tsx?$/.test(f) && !f.includes("node_modules") && !/\.test\./.test(f)).map((f) => readFileSync(join(root, dir, f), "utf8"));

it("every Settings page and row that Agent, Recipes and Dashboard open is there", () => {
  const shell = sources("ui/shell/src/pages/settings").join("\n");
  const pages = new Set([.../export type Section = ([^;]+);/.exec(shell)?.[1]?.matchAll(/"([\w-]+)"/g) ?? []].map((m) => m[1]));
  expect(pages.size).toBeGreaterThan(10);
  const links = ["agent", "recipes", "dashboard"].flatMap((app) => sources(`apps/${app}/src`))
    .flatMap((s) => [...s.matchAll(/view: "settings", params: \{ section: "([\w-]+)"(?:, row: "([\w-]+)")?/g)]);
  expect(links.length).toBeGreaterThan(5);
  const lost = links.filter(([, page, row]) => !pages.has(page) || (row !== undefined && !shell.includes(`id="${row}"`))).map(([text]) => text);
  expect(lost).toEqual([]);
});
