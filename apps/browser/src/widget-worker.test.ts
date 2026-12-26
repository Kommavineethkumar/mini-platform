import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import widgetWorker from "./widget-worker";
import worker from "./worker";

/** Every file of this app that `file` loads when it starts: `import type` and types beside values are gone once it is built. */
function loadedBy(file: string, seen = new Set<string>()): Set<string> {
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const [, what = "", from = ""] of readFileSync(file, "utf8").matchAll(/^(?:import|export)\s+(?!type\b)([^;"]*?)from\s+"(\.[^"]+)"/gm)) {
    const names = /\{([^}]*)\}/.exec(what)?.[1]?.split(",").map((n) => n.trim()).filter(Boolean);
    if (names?.length && names.every((n) => n.startsWith("type "))) continue;
    const next = [".ts", ".tsx"].map((end) => resolve(dirname(file), from + end)).find(existsSync);
    if (next) loadedBy(next, seen);
  }
  return seen;
}

describe("the Browser's widget worker", () => {
  it("has the action of every widget, with the very handlers the large worker has", () => {
    expect(manifest.entry.widgetWorker).toBe("widget-worker.js");
    expect(Object.keys(widgetWorker).sort()).toEqual(manifest.widgets.flatMap((w) => [w.action, ...(w.options ?? []).map((o) => o.from)]).sort());
    expect(worker).toMatchObject(widgetWorker);
  });

  // Mini pauses a widget whose refresh takes more than 50 ms of processor time, and loading the file is counted (docs/CONTRACT.md § 3.7).
  // The lists of words in every language took it past that alone.
  it("loads none of the word lists that made Mini pause the widgets", () => {
    const src = import.meta.dirname, loaded = [...loadedBy(resolve(src, "widget-worker.ts"))].map((f) => relative(src, f));
    expect(loaded).toContain("watch/news.ts");
    for (const slow of ["core/lookAgain.ts", "core/timeWords.ts", "core/tabs.ts", "watch/store.ts", "watch/core/askLanguages.ts", "watch/core/rule.ts", "watch/core/page.ts", "shop/core/money.ts", "shop/core/stockWords.ts", "pageAnswer/core/find.ts"]) {
      expect(existsSync(resolve(src, slow)), slow).toBe(true);
      expect(loaded, `widget-worker.ts loads ${slow}`).not.toContain(slow);
    }
  });
});
