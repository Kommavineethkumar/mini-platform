import { expect, it } from "vitest";
import { HELD_BACK, SECOND, TUNING, score } from "./score";

// On 30 December 2026: 76%, 70% and 77% got the tool. The floors are well under that, so an app that adds or renames an
// action does not fail here; a broken search does.
it.each([["tuning", TUNING], ["held back", HELD_BACK], ["second", SECOND]] as const)("loads the tool a request needs (%s)", (name, set) => {
  const s = score(set);
  if (process.env.EVAL_REPORT === "1") console.log(`tool search, ${name}: ${s.tool}% of ${s.of} got the tool, ${s.app}% its app, ${s.loaded} tools a search`);
  expect(s.tool).toBeGreaterThanOrEqual(60);
  expect(s.app).toBeGreaterThanOrEqual(78);
});
