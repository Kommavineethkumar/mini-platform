// Two Labs that are on together must not style each other: a class one of them draws with is not another's. Faces' card (who somebody is)
// and a game's card (which one do you keep) were both `face-card`, and with both on an idea battle showed no cards at all.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const SRC = join(import.meta.dirname, "../src");
/** The classes a file gives a look of their own: `.creative-app .name { … }`, also while an attribute of the app says a Lab is on. */
const ownIn = (css: string): string[] => [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(?:^|[},])\s*\.creative-app(?:\[[^\]]*\])?\s+\.([\w-]+)(?=\s*[{,])/g)].map((m) => m[1] as string);
/** Drawn by one part and laid out by another on purpose. */
const SHARED = new Set(["detail-side", "card", "lanes"]);

it("gives every class a look in one stylesheet only", () => {
  const where = new Map<string, Set<string>>();
  for (const f of readdirSync(SRC).filter((n) => n.endsWith(".css"))) for (const c of ownIn(readFileSync(join(SRC, f), "utf8"))) where.set(c, (where.get(c) ?? new Set()).add(f));
  expect(where.size).toBeGreaterThan(300);
  expect([...where].filter(([c, files]) => files.size > 1 && !SHARED.has(c)).map(([c, files]) => `${c}: ${[...files].join(", ")}`)).toEqual([]);
});

it("gives every movement a name of its own: with two of one name, both move as the last one says", () => {
  const all = readdirSync(SRC).filter((n) => n.endsWith(".css")).flatMap((f) => [...readFileSync(join(SRC, f), "utf8").matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1] as string));
  expect(all.length).toBeGreaterThan(200);
  expect(all.filter((n, i) => all.indexOf(n) !== i)).toEqual([]);
});

it("gives a warm-up's panel no class that one of its parts has: a word, a pair and a pen are drawn inside it", () => {
  const panel = readFileSync(join(SRC, "WarmPanel.tsx"), "utf8"), css = readFileSync(join(SRC, "styles.css"), "utf8");
  const parts = ["pair", "poll", "word", "sprint", "pen"].filter((g) => css.includes(`.warm-${g} `));
  expect(parts.length).toBeGreaterThan(2);
  expect(panel).not.toMatch(/<section[^>]*warm-\$\{/);
});
