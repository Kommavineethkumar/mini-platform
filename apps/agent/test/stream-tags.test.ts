// Stream's Lists read #tags by the Notes app's rules (apps/notes/src/core.ts `extractTags`): these cases must agree with it.
import { describe, expect, it } from "vitest";
import { inList, tagCounts, tagsOf } from "../src/core/stream/tags";
// The Notes app's own reader, by path (test only: the app code itself cannot import another app).
import { extractTags as notesExtractTags } from "../../notes/src/core";

describe("stream tags", () => {
  it("reads tags that start a word, lower-cased, each once, in order", () => {
    expect(tagsOf("Plan the #Trip with #work/q3 and #trip again")).toEqual(["trip", "work/q3"]);
    expect(tagsOf("(#idea) and #reading.")).toEqual(["idea", "reading"]);
    expect(tagsOf("Paint the #घर for #அம்மா")).toEqual(["घर", "அம்மா"]);
  });

  it("skips headings, words with a # inside, entities, link fragments and numbers", () => {
    expect(tagsOf("# Heading\nC# and a#b &#39; https://x.com/page#frag #123 ##double")).toEqual([]);
  });

  it("skips code blocks and code spans", () => {
    expect(tagsOf("```\n#notatag\n```\nuse `#nope` but #yes")).toEqual(["yes"]);
    expect(tagsOf("~~~sh\n#a\n~~~\n#b")).toEqual(["b"]);
  });

  it("drops a trailing slash or hyphen", () => {
    expect(tagsOf("#todo- and #area/")).toEqual(["todo", "area"]);
  });

  it("counts tags across entries, most used first then A to Z", () => {
    const entries = [{ tags: ["b", "a"] }, { tags: ["a"] }, { tags: ["c"] }];
    expect(tagCounts(entries)).toEqual([{ tag: "a", count: 2 }, { tag: "b", count: 1 }, { tag: "c", count: 1 }]);
    expect(tagCounts([])).toEqual([]);
  });

  it("filters a list, or keeps all for none", () => {
    const entries = [{ id: 1, tags: ["a"] }, { id: 2, tags: ["b"] }];
    expect(inList(entries, null).map((e) => e.id)).toEqual([1, 2]);
    expect(inList(entries, "A").map((e) => e.id)).toEqual([1]);
    expect(inList(entries, "zzz")).toEqual([]);
  });
});

describe("stream tags agree with Notes", () => {
  it("reads the same tags as the Notes app", () => {
    const samples = [
      "Plan the #Trip with #work/q3 and #trip again", "(#idea) and #reading.", "# Heading\nC# and a#b &#39; https://x.com/page#frag #123 ##double",
      "```\n#notatag\n```\nuse `#nope` but #yes", "~~~sh\n#a\n~~~\n#b", "#todo- and #area/", "mixed #Ünïcode #ok_1 #a-b-c\n> — Source: [T](https://t.com/#x)",
    ];
    for (const s of samples) expect(tagsOf(s)).toEqual(notesExtractTags(s));
  });
});
