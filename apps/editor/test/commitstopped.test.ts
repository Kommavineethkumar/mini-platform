// What a check said when it stopped a commit, in words (src/commit/stopped.ts). Pure.
import { describe, expect, it } from "vitest";
import { changedWords, placesWords, rulesIn, stoppedAsk, stoppedBy } from "../src/commit/stopped";

describe("which check it was", () => {
  it("goes by whether git had written the message down, and only without that by the words", () => {
    expect([stoppedBy(true, "no"), stoppedBy(false, "commitlint")]).toEqual(["message", "files"]);
    expect([stoppedBy(null, "✖   type may not be empty [type-empty]"), stoppedBy(null, "husky - commit-msg script failed"), stoppedBy(null, "src/a.ts:1:1: error: no")]).toEqual(["message", "message", "files"]);
  });
  it("the rules a message broke, without the count and the names of the rules", () => {
    expect(rulesIn("⧗   input: x\n✖   subject may not be empty [subject-empty]\n✖   type may not be empty [type-empty]\n\n✖   found 2 problems, 0 warnings\nⓘ   Get help: https://x")).toEqual(["subject may not be empty", "type may not be empty"]);
    expect(rulesIn("Start with a ticket")).toEqual([]);
  });
});

it("counts places and files as a person says it", () => {
  expect(placesWords([{ file: "src/a.ts" }])).toBe("1 place in src/a.ts");
  expect(placesWords([{ file: "src/a.ts" }, { file: "b.ts" }, { file: "b.ts" }])).toBe("3 places in 2 files");
  expect(changedWords(["src/a.ts"], 1)).toBe("a.ts changed while the check ran. It needs to go into the commit too.");
  expect(changedWords(["src/a.ts", "b.ts", "c.ts"], 3)).toBe("a.ts and 2 more changed while the check ran. They need to go into the commit too.");
  expect(changedWords(["src/a.ts"], 0)).toBe("a.ts changed while the check ran. It is ticked, so its new text goes into the commit. Try the commit again.");
});

it("a check that stopped the sending is asked about without a commit", () => {
  const { data } = stoppedAsk("tests failed: 2", undefined);
  expect(data.prompt).toContain("stopped me from sending my commits");
  expect(data.attachments.map((a) => a.title)).toEqual(["What the check said"]);
});
