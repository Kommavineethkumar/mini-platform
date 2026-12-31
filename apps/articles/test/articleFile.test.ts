import { expect, it } from "vitest";
import { articleFile } from "../src/core/articleFile";
import type { Block, Span } from "../src/core/types";

const p = (...spans: Span[]): Block => ({ t: "p", spans });
const li = (text: string, depth = 0, n?: number): Block => ({ t: "li", spans: [{ text }], depth, ordered: n !== undefined, ...(n ? { n } : {}) });
const file = (blocks: Block[], title = "The limpet") => articleFile({ title, url: "https://tide.example/limpet", blocks });
const body = (...blocks: Block[]) => file(blocks).text.split("\n\n").slice(2).join("\n\n");

it("begins with the title, where it is from and who wrote it", () => {
  expect(articleFile({ title: "The limpet that goes home", site: "Tide Pool Notes", byline: "Ada Quill", url: "https://tide.example/a (1)", blocks: [p({ text: "It goes back." })] }))
    .toEqual({ name: "The limpet that goes home.md", text: "# The limpet that goes home\n\nTide Pool Notes, Ada Quill\n\n<https://tide.example/a%20%281%29>\n\nIt goes back.\n" });
});
it("keeps headings, lists, links, tables, code and pictures", () => {
  expect(body({ t: "h", level: 2, spans: [{ text: "Homes" }] }, p({ text: "See " }, { text: "the scar ", b: true, a: "https://a.example/x_(y)" }, { text: "or " }, { text: "not", i: true }, { text: ", " }, { text: "a`b", code: true }, { text: "." }), li("one"), li("inside", 1), li("two"), p({ text: "After" }), li("four", 0, 4), li("five", 0, 5)))
    .toBe("## Homes\n\nSee [**the scar**](https://a.example/x_%28y%29) or *not*, ``a`b``.\n\n- one\n    - inside\n- two\n\nAfter\n\n4. four\n5. five\n");
  expect(body({ t: "table", head: true, rows: [["Day", "a|b"], ["Mon"]] }, { t: "table", head: false, rows: [["1", "2"]] }, { t: "code", text: "x\n```\ny\n" }, { t: "img", src: "https://p.example/a.png", alt: "A boat", caption: "Out" }, { t: "rule" }, { t: "quote", spans: [{ text: "One\ntwo" }] }))
    .toBe("| Day | a\\|b |\n| --- | --- |\n| Mon |  |\n\n|  |  |\n| --- | --- |\n| 1 | 2 |\n\n````\nx\n```\ny\n````\n\n![A boat](https://p.example/a.png)\n\nOut\n\n---\n\n> One  \n> two\n");
});
it("keeps the signs of a text as they are, and gives a file a name every computer takes", () => {
  expect(body(p({ text: "# no heading, 2*3*4 <b>" }))).toBe("\\# no heading, 2\\*3\\*4 \\<b\\>\n");
  expect(["What: a/b?", "...", "नमस्ते दुनिया", "🐚".repeat(100)].map((t) => file([], t).name)).toEqual(["What a b.md", "Article.md", "नमस्ते दुनिया.md", `${"🐚".repeat(80)}.md`]);
});
