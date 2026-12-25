import { describe, expect, it } from "vitest";
import { type Note, buildAgentActionPrompt, extractActionItems, clampLimit, newId, previewOf, requireId, searchNotes, snippetFor, sortNotes, tagsOf, titleOf } from "../src/core";

const n = (id: string, text: string, over: Partial<Note> = {}): Note => ({ id, text, pinned: false, createdAt: 1, updatedAt: 1, ...over });

describe("titles and previews", () => {
  it("uses the first non-empty line without markdown markers", () => {
    expect(titleOf("\n\n# Weekly plan\nbody")).toBe("Weekly plan");
    expect(titleOf("- buy milk")).toBe("buy milk");
    expect(titleOf("   ")).toBe("Untitled");
    expect(titleOf("x".repeat(200))).toHaveLength(80);
  });
  it("never cuts an emoji in two: the host refuses a whole answer that holds half of one", () => {
    const half = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
    for (let before = 0; before < 130; before++) {
      const line = `${"a".repeat(before)}${"🎉".repeat(80)} needle`;
      expect([titleOf(line), previewOf(`T\n${line}`), snippetFor(`T\n${line} ${"🎉".repeat(80)}`, ["needle"]), snippetFor(`T\n${line}`, ["none"])].filter((t) => half.test(t))).toEqual([]);
    }
  });
  it("skips blank and marker-only title lines", () => {
    expect(titleOf(`\u00a0\r\n# \n> Finished\n${"more\n".repeat(20_000)}`)).toBe("Finished");
  });
  it("previews the text after the title", () => {
    expect(previewOf("Title\nline one\n\nline two")).toBe("line one line two");
    expect(previewOf("Only a title")).toBe("");
    // What stands behind a figure is drawn under the note, not in a row of the list.
    expect(previewOf("My month\nI spent 12.50[^spent] so far.\n\n[^spent]: [Spending](mini://open?app=dev.mini.spending), as shown there.")).toBe("I spent 12.50 so far.");
    expect(previewOf("T\n" + "word ".repeat(100), 20).endsWith("…")).toBe(true);
    expect(previewOf("\u2028\n# \n  word \t and\n\n another\n")).toBe("word and another");
    expect(previewOf(`T\nprecise\n${"later\n".repeat(20_000)}`, 8)).toBe("precise…");
    expect(previewOf("T\nexact", 5)).toBe("exact");
  });
  it("previews read as plain text, without Markdown marks", () => {
    expect(previewOf("# Launch\n\nBefore **Friday**.\n\n- [x] Pricing\n- [ ] Changelog\n* one\n1. two\n\n> Keep it `quiet`.\n\n## Owners\n\n| Area | Who |\n| --- | :-: |\n| Site | Mira |", 500))
      .toBe("Before Friday. Pricing, Changelog, one, 1. two Keep it quiet. Owners: Area, Who Site, Mira");
    expect(previewOf("T\nSee [the plan](https://example.com/a) and ![a map](m.png), _soon_ or *later*, ~~never~~")).toBe("See the plan and a map, soon or later, never");
    expect(previewOf("T\n```js\nconst a = 1;\n```\n---\nend")).toBe("const a = 1; end");
  });
  it("previews keep what only looks like a mark", () => {
    expect(previewOf("T\n3 * 4 * 5, snake_case_name, a - b, #tag, a | b, x[0] -5")).toBe("3 * 4 * 5, snake_case_name, a - b, #tag, a | b, x[0] -5");
    expect(snippetFor("# Shop\n- [ ] buy **milk**", ["milk"])).toBe("buy milk");
  });
});

describe("tags", () => {
  it("finds distinct inline #tags but not headings or bare numbers", () => {
    expect(tagsOf("# Heading\nShip it #launch and #Q4 (#launch again) #42 #design-review", 5)).toEqual(["launch", "q4", "design-review"]);
    expect(tagsOf("a#b ## two #one #two #three #four")).toEqual(["one", "two", "three"]);
    expect(tagsOf("nothing here")).toEqual([]);
  });
});

describe("sorting", () => {
  it("pins first, then recency or title", () => {
    const notes = [n("n_a", "Banana", { updatedAt: 5 }), n("n_b", "Apple", { updatedAt: 9 }), n("n_c", "Cherry", { pinned: true, updatedAt: 1 })];
    expect(sortNotes(notes).map((x) => x.id)).toEqual(["n_c", "n_b", "n_a"]);
    expect(sortNotes(notes, "title").map((x) => x.id)).toEqual(["n_c", "n_b", "n_a"]);
    expect(sortNotes([n("n_a", "Banana"), n("n_b", "apple")], "title").map((x) => x.id)).toEqual(["n_b", "n_a"]);
  });
});

describe("search", () => {
  const notes = [
    n("n_1", "Groceries\nmilk, eggs, bread"),
    n("n_2", "Milk run plan\ncall the dairy", { updatedAt: 3 }),
    n("n_3", "Ideas\nsomething about bread and milk and more milk", { pinned: true }),
  ];
  it("requires every word, ranks title matches first", () => {
    expect(searchNotes(notes, "milk").map((h) => h.id)).toEqual(["n_2", "n_3", "n_1"]);
    expect(searchNotes(notes, "milk bread").map((h) => h.id)).toEqual(["n_3", "n_1"]);
    expect(searchNotes(notes, "zzz")).toEqual([]);
    expect(searchNotes(notes, "   ")).toEqual([]);
  });
  it("is case-insensitive, has titles and snippets, honours limit", () => {
    const [hit] = searchNotes(notes, "DAIRY");
    expect(hit).toMatchObject({ id: "n_2", title: "Milk run plan" });
    expect(hit.snippet).toContain("dairy");
    expect(searchNotes(notes, "milk", 1)).toHaveLength(1);
  });
  it("counts non-overlapping matches and caps their contribution to rank", () => {
    const matches = [
      n("overlap", "Subject\nAAAAA", { updatedAt: 3 }),
      n("spaced", "Subject\naa aa aa"),
      n("long", `Subject\n${"aa ".repeat(60_000)}`),
      n("recent", `Subject\n${"aa ".repeat(5)}`, { updatedAt: 2 }),
    ];
    expect(searchNotes(matches, "AA").map(({ id }) => id)).toEqual(["recent", "long", "spaced", "overlap"]);
  });
  it("shows the found word near the start of the excerpt, from the text under the title when it is there", () => {
    const note = `Meeting about Friday\n\n${"One more line of plain words. ".repeat(6)}Ana wants the numbers by Friday. Tom checks.`;
    const s = snippetFor(note, ["friday"]);
    expect(s.startsWith("…")).toBe(true);
    expect(s.indexOf("Friday")).toBeLessThan(18);
    expect(s).toContain("Tom checks");
    // Only in the title, which the row shows already: the usual preview.
    expect(snippetFor("Lisbon\n\nPack light.", ["lisbon"])).toBe("Pack light.");
    expect(snippetFor("Lisbon", ["lisbon"])).toBe("Lisbon");
  });
  it("a heading in a preview does not run into what is under it", () => {
    expect(previewOf("Trip\n\n## Before we go\n\n- [ ] Book the hotel\n- Pack\n\n## Why?\nRest")).toBe("Before we go: Book the hotel, Pack Why? Rest");
  });
  it("snippets are centred and ellipsised", () => {
    const s = snippetFor("a".repeat(100) + " needle " + "b".repeat(100), ["needle"]);
    expect(s.startsWith("…") && s.endsWith("…") && s.includes("needle")).toBe(true);
  });
});

describe("validation", () => {
  it("ids", () => {
    expect(newId(1000, () => 0.5)).toMatch(/^n_[a-z0-9]+$/);
    expect(newId(1, () => 0.1)).not.toBe(newId(1, () => 0.2));
    expect(requireId("n_abc1")).toBe("n_abc1");
    for (const bad of ["", "abc", 5, "n_../x", undefined]) expect(() => requireId(bad)).toThrow(/"id"/);
  });
  it("limits", () => {
    expect(clampLimit(undefined, 10, 20)).toBe(10);
    expect(clampLimit(500, 10, 20)).toBe(20);
    expect(clampLimit(3.7, 10, 20)).toBe(3);
    expect(() => clampLimit(0, 10, 20)).toThrow();
    expect(() => clampLimit("3" as unknown, 10, 20)).toThrow();
  });
});

describe("action items", () => {
  it("extracts unchecked list items, including nested and numbered items, in order", () => {
    expect(extractActionItems("# Meeting\n- [ ]  First  \n  * [ ] Nested\n    12. [ ] Numbered\n- [x] Done\n* [X] Also done\n- [ ]\n- [ ]    \n[ ] Not a list\n- [ ]Last")).toEqual(["First", "Nested", "Numbered"]);
  });
  it("extracts every unchecked task the preview shows as a tick box: `+` bullets and `1)` numbers too", () => {
    expect(extractActionItems("+ [ ] Plus\n1) [ ] Paren\n+ [x] Done")).toEqual(["Plus", "Paren"]);
  });
  it("ignores matching fenced code blocks, including longer fences and unclosed fences", () => {
    const markdown = ["- [ ] Before", "````ts", "- [ ] Hidden", "```", "- [ ] Still hidden", "````", "  ~~~markdown", "* [ ] Hidden too", "  ~~~", "1. [ ] After", "~~~", "- [ ] Unclosed"].join("\n");
    expect(extractActionItems(markdown)).toEqual(["Before", "After"]);
    expect(extractActionItems("  \n- [x] Done\r\n")).toEqual([]);
    // Every list marker the preview draws a box for (TASK_LINE) is an action item too.
    expect(extractActionItems("+ [ ] Plus\n1) [ ] Paren\n+ [x] Done")).toEqual(["Plus", "Paren"]);
  });
  it("builds a reviewable prompt for local notes", () => {
    const prompt = buildAgentActionPrompt("Meeting", ["Call Sam", "Write summary"]);
    expect(prompt).toContain('note "Meeting"');
    expect(prompt).toContain("review or create Board tasks");
    expect(prompt).toContain("current workspace and project");
    expect(prompt).toContain("- Call Sam\n- Write summary");
    expect(prompt).not.toContain("Organisation:");
  });
  it("includes available organisation, workspace, and project context", () => {
    const prompt = buildAgentActionPrompt("RFC", ["Review"], { org: "Acme", workspace: "Engineering", project: "Launch" });
    expect(prompt).toContain("Organisation: Acme\nWorkspace: Engineering\nProject: Launch");
    expect(buildAgentActionPrompt("Note", ["Review"], { workspace: "Local" })).not.toContain("Project:");
  });
});

it("a row of the list shows the code of a block, not the marks around it", () => {
  expect(previewOf("isFree\n\n> ```ts\n> const a = 1;\n> ```\n>\n> after")).toBe("const a = 1; after");
  expect(previewOf("Setup\n\n~~~\nmake\n~~~")).toBe("make");
  expect(previewOf("Setup\n\nuse ```x``` here")).toBe("use x here");
});
