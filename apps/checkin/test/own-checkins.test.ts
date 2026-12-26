import { expect, it } from "vitest";
import { checkinsMarkdown, ownCheckins } from "../src/ownCheckins";
import type { Update } from "../src/core";

const u = (id: string, createdAt: number, body: string, author?: string): Update => ({ id, createdAt, body, health: "on_track", ...(author ? { author: { id: author, name: author } } : {}) }) as Update;

it("takes only this person's, newest first", () => {
  const feed = [u("a", 1, "x", "user_me"), u("b", 3, "y", "user_you"), u("c", 2, "z", "user_me"), u("d", 4, "?")];
  expect(ownCheckins(feed, "user_me").map((x) => x.id)).toEqual(["c", "a"]);
  expect(ownCheckins(feed, "only-me")).toHaveLength(4);
});

it("writes each under its day, with its parts below that and its words as they were", () => {
  const text = checkinsMarkdown([u("a", 1, "## Completed\n- Ship\n\n```\n# not a heading\n```\n\n## Blockers\nNone")], () => "24 Dec 2026");
  expect(text).toBe("# My check-ins\n\n## 24 Dec 2026, on track\n\n### Completed\n- Ship\n\n```\n# not a heading\n```\n\n### Blockers\nNone\n");
});
