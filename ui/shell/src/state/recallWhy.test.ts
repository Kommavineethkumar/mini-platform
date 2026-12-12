// @vitest-environment happy-dom
// Half-remembered, the sentence saying why (state/recallWhy.ts): what a picked result fit and missed, carried on its command
// and said in the toast that says it came back.
import { describe, expect, it } from "vitest";
import { describeWhen } from "./recallMatch";
import { WHY_MAX, clueWhy, sketchWhy, splitWhy, typedWhy, whySentence, withWhy } from "./recallWhy";

describe("the sentence saying why", () => {
  it("says the clues it fit, the sure ones, and what it missed", () => {
    expect(whySentence({ fit: ["yesterday"], sure: ["Browser"] })).toBe("It fit yesterday, with Browser for sure.");
    expect(whySentence({ sure: ["Browser", "Notes"] })).toBe("It fit Browser and Notes for sure.");
    expect(whySentence({ fit: ["Browser"], missed: ["no Notes"] })).toBe("It fit Browser. Missed: no Notes.");
    expect(whySentence({ missed: ["not a PDF", "from Terminal, not you"] })).toBe("Missed: not a PDF; from Terminal, not you.");
    expect(whySentence({})).toBe("");
  });

  it("reads a row's phrases mid-sentence, leaving out the moment the toast already says", () => {
    const now = new Date(2026, 11, 9, 12, 0).getTime();
    const at = new Date(2026, 11, 8, 15, 0).getTime();
    const moment = describeWhen(at, now);
    expect(moment.startsWith("Yesterday")).toBe(true);
    expect(sketchWhy({ reason: `Left of Notes, ${moment}, from the Agent`, at, sure: ["a PDF"], misses: [] }, now)).toBe("It fit left of Notes, from the Agent, with a PDF for sure.");
    expect(sketchWhy({ reason: `Under Browser, ${moment}`, at, sure: [], misses: ["not a PDF"] }, now)).toBe("It fit under Browser. Missed: not a PDF.");
    expect(typedWhy({ reason: `Notes and a PDF, ${moment}`, at, misses: ["close to Tuesday"], howSure: false, sure: [], maybeFits: [], maybeMisses: [] }, now))
      .toBe("It fit Notes and a PDF. Missed: close to Tuesday.");
    // A time clue that fit is said as one; only the row's own moment is left out.
    expect(sketchWhy({ reason: `Yesterday afternoon, ${moment}`, at, sure: [], misses: [] }, now)).toBe("It fit yesterday afternoon.");
    // Typed how-sure words: the same parts a pressed chip gives.
    expect(typedWhy({ reason: `Browser, ${moment}`, at, misses: [], howSure: true, sure: ["Browser"], maybeFits: ["today"], maybeMisses: [] }, now)).toBe("It fit today, with Browser for sure.");
    expect(clueWhy({ sure: [], maybeFits: ["Browser", "yesterday"], maybeMisses: ["no Notes"] })).toBe("It fit Browser, yesterday. Missed: no Notes.");
    // A sure clue is not said twice.
    expect(whySentence({ fit: ["Browser", "today"], sure: ["Browser"] })).toBe("It fit today, with Browser for sure.");
  });

  it("rides on the command and comes back off it", () => {
    const why = "It fit left of Notes, yesterday 3 PM. Missed: from Terminal, not you.";
    const c = withWhy("recall:thing:rc1/0@here", why);
    expect(c.startsWith("recall:thing:rc1/0@here#")).toBe(true);
    // Encoded: no @, / or second # in the tail, so the command's own parts read the same.
    expect(c.slice(c.indexOf("#") + 1)).not.toMatch(/[@/#]/);
    expect(splitWhy(c)).toEqual({ command: "recall:thing:rc1/0@here", why });
    expect(withWhy("recall:rc1", "")).toBe("recall:rc1");
    expect(splitWhy("recall:rc1")).toEqual({ command: "recall:rc1" });
  });

  it("says nothing for a tail that is not such a sentence, and cleans and cuts one that is", () => {
    expect(splitWhy(`recall:rc1#${encodeURIComponent("Send your files to me")}`)).toEqual({ command: "recall:rc1" });
    expect(splitWhy("recall:rc1#%E0%A4%A")).toEqual({ command: "recall:rc1" });
    expect(splitWhy(`recall:rc1#${encodeURIComponent("It fit‮ Notes\n\u0007today.")}`)).toEqual({ command: "recall:rc1", why: "It fit Notes today." });
    const long = splitWhy(withWhy("recall:rc1", `It fit ${"Notes and Browser, ".repeat(30)}today.`)).why ?? "";
    expect(long.length).toBeLessThanOrEqual(WHY_MAX);
    expect(long.endsWith("…")).toBe(true);
  });
});
