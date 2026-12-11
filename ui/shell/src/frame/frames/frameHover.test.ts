// A frame's hover, press and selected colour changes land at once, the way a native control's do. Fading them over
// 140 to 220 ms made every frame feel a beat behind the pointer. The slower, deliberate swaps (a whole-shell
// background at .3s and up), entrance, spring and layout motion keep their time.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const COLOUR = new Set(["color", "background", "background-color", "border-color", "fill", "stroke", "outline-color", "box-shadow", "all"]);
// opacity is left out on purpose: a hover-revealed close button fades in as reveal motion, not as a state colour change.
const FILES = readdirSync(here, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) => readdirSync(join(here, d.name)).filter((f) => f.endsWith(".css")).map((f) => join(d.name, f)));
// Apps whose hover colour changes were retired from a timed fade too (paths from the repo root's apps/ folder).
const APP_FILES = ["capital/src/styles.css", "island/src/styles.css", "recipes/src/ui/styles.css"].map((f) => join(here, "../../../../../apps", f));

/** Each `property timing` item of every transition declaration, split on top-level commas. */
function transitionItems(css: string): string[] {
  const items: string[] = [];
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(?<![\w-])transition\s*:\s*([^;{}]*)[;}]?/g)) {
    let depth = 0;
    let cur = "";
    for (const ch of m[1]) {
      if (ch === "(") depth++;
      if (ch === ")") depth--;
      if (ch === "," && depth === 0) {
        items.push(cur.trim());
        cur = "";
      } else cur += ch;
    }
    items.push(cur.trim());
  }
  return items;
}

describe("frame colour transitions", () => {
  it("finds the frame stylesheets", () => {
    expect(FILES.length).toBeGreaterThanOrEqual(9);
  });

  it.each([...FILES.map((f) => join(here, f)), ...APP_FILES])("%s has no timed quick colour fade", (file) => {
    const slow = transitionItems(readFileSync(file, "utf8")).filter((item) => {
      const [prop, ...rest] = item.split(/\s+/);
      const quick = /(?<![\w.#-])(\d*\.\d+|\d+)(m?s)\b/.exec(rest.join(" "));
      const seconds = quick ? Number(quick[1]) / (quick[2] === "ms" ? 1000 : 1) : 0;
      return COLOUR.has(prop) && seconds > 0 && seconds < 0.25;
    });
    expect(slow).toEqual([]);
  });

  it("the sweep flags a quick colour fade and passes --t-swap", () => {
    expect(transitionItems("a{transition:color var(--t-swap)}")).toEqual(["color var(--t-swap)"]);
  });

  it("the sweep reads transitions it should flag", () => {
    expect(transitionItems("a{transition:color .15s,transform .4s var(--e)}")).toEqual(["color .15s", "transform .4s var(--e)"]);
  });
});
