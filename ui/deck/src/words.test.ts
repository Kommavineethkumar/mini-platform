import { describe, expect, it } from "vitest";
import type { Item, Slide } from "./index";
import { pptx, WIDE } from "./index";
import { deckWorthy, flow, markdownBlocks, MAX_SLIDES, runsOf, type Block } from "./words";
import { slidesName } from "./save";

const said = (s: Slide): string => s.items.map((i) => (i.kind === "box" && i.text ? (typeof i.text.paragraphs === "string" ? i.text.paragraphs : i.text.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join("\n")) : i.kind === "table" ? [i.head, ...i.rows].map((r) => r.join("|")).join("\n") : "")).filter(Boolean).join("\n");
const bottom = (i: Item): number => (i.kind === "line" ? Math.max(...i.points.map((p) => p.y)) : i.y + i.h);

describe("runsOf", () => {
  it("keeps bold, italic and code, a link's words and a picture's description", () => {
    expect(runsOf("a **b *c*** `d*` [site](https://x.test) ![a cat](cat.png) \\*e")).toEqual([
      { text: "a " }, { text: "b ", bold: true }, { text: "c", bold: true, italic: true }, { text: " " }, { text: "d*", mono: true }, { text: " " }, { text: "site" }, { text: " " }, { text: "a cat" }, { text: " " }, { text: "*" }, { text: "e" },
    ]);
  });
  it("keeps a link's address for a page, when it is one a page may open", () => {
    expect(runsOf("see **[the site](https://x.test/a \"A\")** or [this](javascript:alert(1))", {}, { page: true }).filter((r) => r.text.trim() && !/^(see|or)/.test(r.text.trim())).slice(0, 2))
      .toEqual([{ text: "the site", bold: true, href: "https://x.test/a" }, { text: "this" }]);
  });
  it("leaves a name with underscores and a sum with stars as they are", () => {
    expect(runsOf("my_file_name 2 * 3 * 4")).toEqual([{ text: "my_file_name 2 * 3 * 4" }]);
  });
});

describe("markdownBlocks", () => {
  it("reads for a page: lines end where they were ended, and a quote says it is one", () => {
    expect(markdownBlocks("first\nsecond\n\n> said", { page: true })).toEqual([{ kind: "text", paragraphs: [{ runs: [{ text: "first" }, { text: "\nsecond" }] }, { quote: true, runs: [{ text: "said" }] }] }]);
  });
  it("reads headings, lists with their depth and numbers, tasks, quotes and code", () => {
    const b = markdownBlocks("---\ntags: x\n---\n# One #\n\nfirst\nsecond\n\n- a\n  - b\n    more\n3. c\n- [x] done\n> said\n\n```js\nlet x = 1;\n\n```\n");
    expect(b).toEqual([
      { kind: "heading", level: 1, text: "One" },
      { kind: "text", paragraphs: [
        { runs: [{ text: "first second" }] }, { bullet: true, runs: [{ text: "a" }] }, { bullet: true, level: 1, runs: [{ text: "b more" }] },
        { bullet: 3, runs: [{ text: "c" }] }, { bullet: true, runs: [{ text: "☑ " }, { text: "done" }] }, { runs: [{ text: "said", italic: true }] },
      ] },
      { kind: "text", quiet: true, paragraphs: [{ runs: [{ text: "let x = 1;", mono: true }] }, { runs: [{ text: " ", mono: true }] }] },
    ]);
  });
  it("reads a table with its alignment and a bar inside a cell", () => {
    expect(markdownBlocks("| A | **B** |\n|:-:|--:|\n| 1 \\| 2 | x |\n| 3 |\nafter")).toEqual([
      { kind: "table", head: ["A", "B"], align: ["center", "right"], rows: [["1 | 2", "x"], ["3"]] },
      { kind: "text", paragraphs: [{ runs: [{ text: "after" }] }] },
    ]);
  });
  it("leaves out HTML lines, and ends on a code block that was never closed", () => {
    expect(markdownBlocks("<details>\nhi\n</details>\n```\nx")).toEqual([{ kind: "text", paragraphs: [{ runs: [{ text: "hi" }] }] }, { kind: "text", quiet: true, paragraphs: [{ runs: [{ text: "x", mono: true }] }] }]);
  });
});

describe("deckWorthy", () => {
  it("is for words in sections or with a table, not for a plain answer", () => {
    expect(deckWorthy("Yes, on **Thursday**.")).toBe(false);
    expect(deckWorthy("# Only a title\n\ntext\n\n- a\n- b")).toBe(false);
    expect(deckWorthy("## One\na\n## Two\nb")).toBe(true);
    expect(deckWorthy("| a | b |\n|---|---|\n| 1 | 2 |")).toBe(true);
  });
});

describe("flow", () => {
  it("starts a slide at each heading and says the title once", () => {
    const s = flow("Plan", markdownBlocks("# Plan\n\nIntro.\n\n## Why\n\nBecause.\n\n### Detail\n\nMore.\n\n## How\n\nLike this."));
    expect(s.map((x) => x.title)).toEqual(["Plan", "Why", "How"]);
    expect(said(s[0] as Slide)).toBe("Intro.");
    expect(said(s[1] as Slide)).toBe("Because.\nDetail\nMore.");
  });
  it("opens with a title of its own when the first thing is another heading, and for nothing at all", () => {
    expect(flow("Plan", markdownBlocks("## Why\n\nBecause.")).map((x) => x.title)).toEqual(["Plan", "Why"]);
    expect(flow("Plan", []).map((x) => x.title)).toEqual(["Plan"]);
  });
  it("does not say a note's first plain line twice", () => {
    expect(said(flow("Call Sam", markdownBlocks("Call Sam\n\nAbout the lease."))[0] as Slide)).toBe("About the lease.");
  });
  it("carries on to the next slide, losing nothing and staying on the slide", () => {
    const words = Array.from({ length: 60 }, (_, i) => `- Item ${i} ${"word ".repeat(i % 30)}`.trim()).join("\n"), long = "sentence of words ".repeat(400).trim();
    const table = `| N | What |\n|---|---|\n${Array.from({ length: 50 }, (_, i) => `| ${i} | ${"cell ".repeat(i % 40)} |`).join("\n")}`;
    const s = flow("Long", markdownBlocks(`${words}\n\n${long}\n\n${table}`)), all = s.map(said).join("\n");
    for (let i = 0; i < 60; i++) expect(all).toContain(`Item ${i}`);
    expect(all.match(/sentence/g)).toHaveLength(400);
    expect(s.flatMap((x) => x.items).flatMap((i) => (i.kind === "table" ? i.rows.map((r) => r[0]) : []))).toEqual(Array.from({ length: 50 }, (_, i) => String(i)));
    expect(new Set(s.map((x) => x.title))).toEqual(new Set(["Long"]));
    for (const x of s) for (const i of x.items) expect(bottom(i)).toBeLessThanOrEqual(WIDE.h);
  });
  it("puts figures side by side, five to a row, and fills a bar by its share", () => {
    const items = Array.from({ length: 7 }, (_, i) => ({ value: String(i), label: `n${i}` }));
    const boxes = (flow("N", [{ kind: "numbers", items }, { kind: "bar", share: 0.5 }, { kind: "bar", share: Number.NaN }], { accent: "#c2477d" })[0] as Slide).items;
    const at = (v: string) => boxes.find((b) => b.kind === "box" && b.text?.paragraphs === v) as Item & { x: number; y: number };
    expect(at("4").y).toBe(at("0").y);
    expect(at("5").y).toBeGreaterThan(at("0").y);
    expect(boxes.filter((b) => b.kind === "box" && b.shape === "pill" && b.fill === "#c2477d")).toHaveLength(1);
  });
  it("stops at its limit instead of making a file nobody can open", () => {
    const many: Block[] = Array.from({ length: MAX_SLIDES + 50 }, (_, i) => ({ kind: "heading", level: 1, text: `H${i}` }));
    expect(flow("T", many)).toHaveLength(MAX_SLIDES);
  });
  it("writes lists PowerPoint can go on numbering", () => {
    const file = new TextDecoder().decode(pptx({ title: "L", slides: flow("L", markdownBlocks("1. a\n2. b\n   - c")) }));
    expect(file).toContain('<a:buAutoNum type="arabicPeriod" startAt="2"/>');
    expect(file).toContain('lvl="1"');
  });
});

describe("slidesName", () => {
  it("is the title without what a disk refuses", () => {
    expect(slidesName('Q3: plan / "draft"?')).toBe("Q3 plan draft.pptx");
    expect(slidesName("  ..  ")).toBe("Slides.pptx");
    expect(slidesName("計画")).toBe("計画.pptx");
  });
});
