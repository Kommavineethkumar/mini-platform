// Sheets that load on first use share one page, so a class name of one of them must not be another's: "Things you typed" took the
// columns of a team page's replies, and the sidebar's pieces the head of a page check.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = join(import.meta.dirname, "..");
const sheets = (readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith(".css"));
const classes = (file: string) => new Set(readFileSync(join(src, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").match(/\.[a-z][\w-]*(?=[^{}]*\{)/gi) ?? []);
const own = (file: string, prefix: string) => [...classes(file)].filter((c) => c.startsWith(prefix));

describe("the class names of a sheet that loads on first use", () => {
  it.each([["Typed.css", ".ty-"], ["Pieces.css", ".lp-"]])("%s keeps its own", (name, prefix) => {
    const mine = sheets.find((f) => f.endsWith(name)) ?? "", names = new Set(own(mine, prefix));
    expect(names.size).toBeGreaterThan(5);
    const taken = sheets.filter((f) => f !== mine).flatMap((f) => own(f, prefix).filter((c) => names.has(c)).map((c) => `${f} ${c}`));
    expect(taken).toEqual([]);
  });
});
