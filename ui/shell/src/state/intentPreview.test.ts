// A text in the "Send to…" chooser reads as what it is: a list as a list, code as code, a link as its words.
import { describe, expect, it } from "vitest";
import { plainInline, readText } from "./intentPreview";

describe("a text in the chooser", () => {
  it("shows a list as a list, done and open, without its brackets", () => {
    expect(readText("## Trip\n\n- [ ] Book [the tram](https://a.example/t)\n- [x] Hotel **paid**\n* Pack\n2. Then _leave_\n", "Trip")).toEqual({
      lines: [{ text: "Book the tram", mark: "todo" }, { text: "Hotel paid", mark: "done" }, { text: "Pack", mark: "item" }, { text: "Then leave", mark: "step", n: "2." }],
    });
    expect(readText(Array.from({ length: 12 }, (_, i) => `- [ ] Thing ${i}`).join("\n")).size).toBe("12 items");
  });

  it("shows code as written, without its fences or the indent every line shares", () => {
    const code = (...t: string[]) => t.map((text) => ({ text, mark: "code" }));
    const text = "```ts\n    const a = [1, 2];\n    if (a.length) {\n      run(a);\n    }\n```\n";
    expect(readText(text)).toEqual({ lines: code("const a = [1, 2];", "if (a.length) {", "  run(a);", "}") });
    expect(readText(`# Helper\n\n\`\`\`\n${"x = 1\n".repeat(9)}\`\`\``, "Helper")).toEqual({ lines: code("x = 1", "x = 1", "x = 1", "x = 1"), size: "9 lines of code" });
    expect(readText("Run this:\n```\nnpm i\n```").lines).toEqual([{ text: "Run this:" }, ...code("npm i")]);
    expect(readText("{\n  \"a\": [1]\n}", "package.json")).toEqual({ lines: code("{", "  \"a\": [1]", "}") });
  });

  it("shows a table by its cells and leaves out what only lays a page out", () => {
    expect(readText("---\ntitle: X\ntags: a\n---\n| Day | Where |\n| --- | :-: |\n| Mon | Porto |\n\n---\n> [!note] Quiet\n").lines).toEqual([{ text: "Day · Where" }, { text: "Mon · Porto" }, { text: "Quiet" }]);
  });

  it("reads links, notes and marks as words, and leaves plain words alone", () => {
    expect(plainInline("See [[Budget|the budget]], [[Plan]] and ![a map](m.png) at <https://a.example/x>")).toBe("See the budget, Plan and a map at https://a.example/x");
    expect(plainInline("`run()` is ~~old~~ *new* and 2 * 3 * 4 with snake_case_name")).toBe("run() is old new and 2 * 3 * 4 with snake_case_name");
    expect(plainInline("Pick [one] or \\*none\\*")).toBe("Pick [one] or *none*");
  });

  it("says nothing of an empty text, and stays small for a huge one", () => {
    expect(readText(" \n\n")).toEqual({ lines: [] });
    const huge = readText(`${"[".repeat(200_000)}`);
    expect(huge.lines[0]?.text.length).toBeLessThanOrEqual(260);
    const t = Date.now();
    readText("*_`".repeat(100_000)); readText("| ".repeat(50_000)); readText("(".repeat(100_000));
    expect(Date.now() - t).toBeLessThan(500);
  });
});
