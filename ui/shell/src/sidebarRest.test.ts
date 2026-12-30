// An agent's tab, or an app that waits for the person, can stay for days. Its mark may move when it appears, but a movement that never
// ends keeps the whole window being drawn, and the computer awake with it.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "sidebar.css"), "utf8");

it("the agent's mark on a tab and the dot of an app come to rest", () => {
  const rule = css.match(/\n\.app-btn \.dot::after, \.sb-fb::after \{([^}]*)\}/)?.[1] ?? "";
  expect(rule).toMatch(/animation: mini-breathe [^;]*\b\d+ forwards;/);
  expect(rule).not.toMatch(/infinite|will-change/);
});
