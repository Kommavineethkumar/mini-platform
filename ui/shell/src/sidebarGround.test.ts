import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync(new URL("./sidebar.css", import.meta.url), "utf8");

// The kit covers words in its lists with the ground the list names (kit/src/lift.ts). A sidebar that shows the wallpaper has none: the colour
// that stood for it was drawn as a black patch on the rows under an app that was opened.
it("names no ground for the sidebar's lists where the window is seen through", () => {
  const rule = /:root:is\(\.mini-vibrant, \[data-material="liquid"\]\) :is\(([^)]*)\) \{ --list-ground: none; \}/.exec(css);
  expect(rule?.[1]?.split(",").map((s) => s.trim())).toEqual([".sb-scroll", ".sb-openapps", ".sb-pins", ".sb-lays-list"]);
  const named = [...css.matchAll(/([^{}]*)\{[^{}]*--list-ground:\s*(?!none)/g)].flatMap((m) => m[1]?.match(/\.sb-[a-z-]+/g) ?? []);
  expect(named.length).toBeGreaterThan(0);
  for (const s of named) expect(rule?.[1]).toContain(s); // each list that names one is let off there
});
