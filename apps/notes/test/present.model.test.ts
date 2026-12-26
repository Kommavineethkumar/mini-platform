// A note as slides: where it is cut, the layout each slide gets from what is on it, and the words for the speaker only.
import { describe, expect, it } from "vitest";
import { clock, forFile, nameOf, slidesOf } from "../src/present/model";

const kinds = (t: string, o?: { pictures?: boolean }) => slidesOf(t, o).map((s) => `${s.layout}:${nameOf(s)}`);

describe("where a note is cut", () => {
  it("at large headings and rules; the first line is the title and a short line under it its subtitle", () => {
    const s = slidesOf("Q3 plan\n\nWhat we do next\n\n## Why\n- a\n- b\n\n### Small\n- c\n\n---\n\nOne thought.\n\n## End");
    expect(s.map((x) => x.layout)).toEqual(["title", "text", "statement", "section"]);
    expect(s[0]).toMatchObject({ title: "Q3 plan", sub: "What we do next" });
    expect(s.map((x) => x.line)).toEqual([0, 4, 13, 15]);
  });
  it("splits by smaller headings when there are no larger ones, and by both # and ##", () => {
    expect(kinds("# T\n\n### A\nx\n\n### B\ny")).toEqual(["title:T", "statement:A", "statement:B"]);
    expect(kinds("# T\n\n# A\n\n## B\ntext")).toEqual(["title:T", "section:A", "statement:B"]);
  });
  it("a rule by a heading, or two rules, make no empty slide; a rule in code is code", () => {
    expect(kinds("# T\n\n---\n\n---\n## A\nx\n\n---\n")).toEqual(["title:T", "statement:A"]);
    expect(kinds("# T\n\n## A\n```\n---\n# no\n```")).toEqual(["title:T", "code:A"]);
  });
  it("reads settings at the top, an empty note and one that is a single paragraph", () => {
    expect(kinds("---\ntitle: x\ntags: y\n---\n# T")).toEqual(["title:T"]);
    expect(slidesOf("")).toHaveLength(1);
    const long = "A paragraph that is much longer than any title would be, so that it can only be the text of the note itself.";
    expect(slidesOf(long)[0]).toMatchObject({ layout: "statement", title: "", parts: [long] });
  });
});

describe("layouts", () => {
  const one = (body: string, o?: { pictures?: boolean }) => slidesOf(`# T\n\n## A\n${body}`, o)[1];
  it("come from what is on the slide", () => {
    expect(one("- a\n- b\n  - c")?.layout).toBe("list");
    expect(one("> Words.\n\n— Ada")).toMatchObject({ layout: "quote", parts: ["> Words.", "Ada"] });
    expect(one("Before.\n\n| a | b |\n|---|---|\n| 1 | 2 |")?.layout).toBe("table");
    expect(one("```js\nx\n```")?.layout).toBe("code");
    expect(one("![p](Pictures/p.png)")).toMatchObject({ layout: "picture" });
    expect(one("![p](Pictures/p.png)\n\n- a\n- b")).toMatchObject({ layout: "side", parts: ["![p](Pictures/p.png)", "- a\n- b"] });
    expect(one("![p](Pictures/p.png)", { pictures: false })?.layout).toBe("statement");
    expect(one("### Now\n- a\n\n### Later\n- b")).toMatchObject({ layout: "columns", parts: ["### Now\n\n- a", "### Later\n\n- b"] });
    expect(one(Array.from({ length: 9 }, (_, i) => `- item ${i}`).join("\n"))?.parts.map((p) => p.split("\n").length)).toEqual([5, 4]);
  });
});

describe("a slide too full", () => {
  it("goes on under the same title, and every word is on one of them", () => {
    const items = Array.from({ length: 30 }, (_, i) => `- Item ${i} has a good number of words in it, so that it takes one whole line or more`);
    const list = slidesOf(`# T\n\n## Long\n${items.join("\n")}`).slice(1);
    expect(list.length).toBeGreaterThan(2);
    expect(list.every((s) => s.title === "Long" && s.full <= 1)).toBe(true);
    expect(list.map((s) => !!s.more)).toEqual(list.map((_, i) => i > 0));
    expect(list.flatMap((s) => s.parts[0]?.split("\n"))).toEqual(items);
  });
  it("says a table's headings again, and closes code on each", () => {
    const rows = Array.from({ length: 24 }, (_, i) => `| ${i} | x |`), t = slidesOf(`# T\n\n## D\n| n | v |\n|---|---|\n${rows.join("\n")}`).slice(1);
    expect(t.length).toBeGreaterThan(1);
    expect(t.every((s) => s.layout === "table" && s.parts[0]?.startsWith("| n | v |\n|---|---|\n"))).toBe(true);
    expect(t.flatMap((s) => s.parts[0]?.split("\n").slice(2))).toEqual(rows);
    const c = slidesOf(`# T\n\n## C\n\`\`\`js\n${Array.from({ length: 40 }, (_, i) => `l${i}`).join("\n")}\n\`\`\``).slice(1);
    expect(c.length).toBeGreaterThan(1);
    expect(c.every((s) => s.parts[0]?.startsWith("```js\n") && s.parts[0]?.endsWith("\n```"))).toBe(true);
  });
  it("keeps a small heading with what is under it", () => {
    const fill = Array.from({ length: 9 }, (_, i) => `- line ${i} with enough words in it that it is not a short one at all`).join("\n");
    for (const s of slidesOf(`# T\n\n## A\n${fill}\n\n### Next\n${fill}`)) expect(s.parts[0]?.trimEnd().endsWith("### Next") ?? false).toBe(false);
  });
});

describe("for the speaker", () => {
  it("are the words after “Speaker notes:” and comments, on every slide of that heading and never on it", () => {
    const s = slidesOf("# T\n<!-- hello -->\n\n## A\nText here.\n\n**Speaker notes:** Say hi.\n- and this\n\n## B\nx\n<!--\ntwo\nlines\n-->\n");
    expect(s.map((x) => x.notes)).toEqual(["hello", "Say hi.\n- and this", "two\nlines"]);
    expect(JSON.stringify(s.map((x) => [x.title, x.parts]))).not.toMatch(/hello|Say hi|two|Speaker/);
  });
  it("leave the text for a file of slides, each under its heading", () => {
    expect(forFile("# T\n<!-- hello -->\n\n## A\nText.\n\nSpeaker notes: Say hi.\n- more\n\n## B\nx")).toEqual({ text: "# T\n\n\n## A\nText.\n\n\n\n\n## B\nx", notes: [{ title: "T", words: "hello" }, { title: "A", words: "Say hi.\n- more" }] });
    expect(forFile("# T\r\nplain").text).toBe("# T\r\nplain");
  });
  it("a plain “Note:” stays on the slide, and marks of footnotes go with them", () => {
    expect(slidesOf("# T\n\n## A\nNote: bring keys.")[1]?.parts[0]).toBe("Note: bring keys.");
    expect(slidesOf("# T\n\n## A\nSo it is.[^1]\n\n[^1]: a book")[1]?.parts).toEqual(["So it is."]);
  });
  it("keeps a box whole on a slide of words, and gives a diagram the slide", () => {
    const got = slidesOf("T\n\n## Mind\n\n> [!warning] Frost\n> - One\n> - Two\n\n## Way\n\n```mermaid\nflowchart LR\nA --> B\n```");
    expect(got.map((x) => x.layout)).toEqual(["title", "text", "diagram"]);
    expect(got[1]?.parts).toEqual(["> [!warning] Frost\n> - One\n> - Two"]);
  });
});

it("tells the time", () => { expect([0, 65_000, 3_729_000].map(clock)).toEqual(["0:00", "1:05", "1:02:09"]); });
