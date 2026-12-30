// One thing has one name (docs/dev/SIMPLE_FIRST.md, "Words to retire from the screen"). These names were each used for something
// that already had another name on screen, so a new message must not bring one back. Read from the code: only text between
// quotes, or between tags, with a space in it counts; comments, tests and search words do not.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const REPO = resolve(__dirname, "../../..");
const SKIP = new Set(["node_modules", "dist", "test", "tests", "lab"]);

/** A retired name, and what the screen says instead. */
const RETIRED: readonly { was: RegExp; now: string }[] = [
  { was: /\b(?:the|your|my|Mini's) launcher\b/i, now: "command bar" },
  { was: /\bcommand palette\b/i, now: "command bar" },
  { was: /\b(?:Ask|Full|Read) mode\b/, now: "Ask first, Make changes in Mini (a recipe: Run every step) or Look only" },
  { was: /\bAlways allow…/, now: "Allow for a while…" },
  { was: /(?<![.\w$])organizations?(?![\w:(])(?!\.\w)/i, now: "organisation" },
];

/** Words a search listens for, not words on the screen; and the reader's and importers' lists of other programs' names. */
const LISTENS = /keywords|words:|WORDS|names: \[|alias|@type|new RegExp/i;
const LISTS = new Set(["search.ts", "nav.ts", "appWords.ts", "widgetsFind.ts", "csv.ts", "bring.ts", "bibtex.ts", "scaffold.ts", "sentenceApp.ts", "compareFacts.ts"]);

const TEXT = /"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`|(?<=>)[^<>{}]+(?=[<{])/g;

function retiredName(line: string): string | undefined {
  if (/^\s*(\/\/|\*|\/\*|\{\/\*|import )/.test(line) || LISTENS.test(line)) return undefined;
  for (const [text] of line.replace(/(^|\s)\/\/ .*$/, "").matchAll(TEXT)) {
    if (!text.slice(1, -1).includes(" ")) continue;
    const hit = RETIRED.find((r) => r.was.test(text));
    if (hit) return `${hit.was.exec(text)?.[0]} is ${hit.now}`;
  }
  return undefined;
}

function filesUnder(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) filesUnder(path, out);
    else if (((/\.tsx?$/.test(name) && !/\.(test|fixture)\./.test(name)) || name === "manifest.json") && !LISTS.has(name)) out.push(path);
  }
  return out;
}

describe("one name for one thing", () => {
  it("sees a retired name in text, and not in code or in search words", () => {
    expect(retiredName('toast("Open the launcher first.")')).toContain("command bar");
    expect(retiredName("<p>Your organization set this.</p>")).toContain("organisation");
    expect(retiredName('const a = { keywords: ["the launcher"] };')).toBeUndefined();
    expect(retiredName("// the launcher closes")).toBeUndefined();
    expect(retiredName("budget.organization.available")).toBeUndefined();
  });

  it("is kept in the shell, the kit and every app", () => {
    const found = ["ui/shell/src", "ui/kit/src", "sdk/types", "apps"].flatMap((dir) => filesUnder(join(REPO, dir))).flatMap((file) =>
      readFileSync(file, "utf8").split("\n").flatMap((line, i) => { const why = retiredName(line); return why ? [`${relative(REPO, file)}:${i + 1} ${why}`] : []; }));
    expect(found).toEqual([]);
  }, 60_000); // it reads some thousands of files, which takes a busy computer longer than the usual five seconds
});
