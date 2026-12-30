import { expect, it } from "vitest";
import { HELD_BACK, TUNING, score } from "./score";

// On 30 December 2026: 67% (tuning) and 49% (held back) got the tool. The floors are well under that, so an app that adds or renames an action does not fail here; a broken search does.
it.each([["tuning", TUNING], ["held back", HELD_BACK]] as const)("loads the tool a request needs (%s)", (name, set) => {
  const s = score(set);
  if (process.env.EVAL_REPORT === "1") console.log(`tool search, ${name}: ${s.tool}% of ${s.of} got the tool, ${s.app}% its app, ${s.loaded} tools a search`);
  expect(s.tool).toBeGreaterThanOrEqual(40);
  expect(s.app).toBeGreaterThanOrEqual(70);
});
