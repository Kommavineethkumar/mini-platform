import { describe, expect, it } from "vitest";
import { blockWords, excerpt, fewBlocks, markParts, markWords, readable, typedWords, wordsOf, type PeekBlock } from "./peekText";
import { must } from "../../testSupport";

const kinds = (b: PeekBlock[]) => b.map((x) => x.is);

describe("a note's Markdown as blocks", () => {
  it("reads headings, lists, to-dos, quotes, code and tables without their marks", () => {
    const b = readable("# Plan\n\nShip **bold** and _slanted_ `code`.\nSame paragraph\n\n- one\n  - two\n1. first\n- [ ] call Ana\n- [x] book\n\n> said so\n\n```ts\nconst a = '**not bold**';\n```\n\n| Who | When |\n| --- | :--: |\n| Ana | Friday |\n\n---\nend");
    expect(kinds(b)).toEqual(["head", "text", "item", "item", "item", "item", "item", "quote", "code", "table", "rule", "text"]);
    expect(b[1]).toEqual({ is: "text", spans: [{ t: "Ship " }, { t: "bold", bold: true }, { t: " and " }, { t: "slanted", slant: true }, { t: " " }, { t: "code", code: true }, { t: "." }, { t: "\n" }, { t: "Same paragraph" }] });
    expect(b[3]).toMatchObject({ depth: 1, mark: "•" });
    expect(b[4]).toMatchObject({ mark: "1." });
    expect(b[5]).toMatchObject({ done: false, spans: [{ t: "call Ana" }] });
    expect(b[6]).toMatchObject({ done: true });
    expect(blockWords(must(b[8]))).toBe("const a = '**not bold**';");
    expect(blockWords(must(b[9]))).toBe("Who When Ana Friday");
  });

  it("says links and pictures by their words, never by their address", () => {
    expect(wordsOf("See [the plan](https://x.test/a_(b)) and [[Launch|launch note]], ![a cat](https://x.test/cat.png)")).toBe("See the plan and launch note, Picture: a cat");
    expect(wordsOf("![](data:image/png;base64,AAAA)")).toBe("Picture");
    const pasted = readable(`before ![shot](data:image/png;base64,${"A".repeat(50_000)}) after`);
    expect(blockWords(must(pasted[0]))).toBe("before Picture: shot after");
  });

  it("says a link's address after its words when asked to, in every kind of block, unless they are the same", () => {
    const b = readable("See [the **plan**](https://x.test/a_(b) \"Plan\") and [https://y.test](https://y.test)\n\n# [Head](h)\n- [Item](i)\n- [ ] [Task](t)\n\n> [Quote](q)\n\n| [A](a) |\n| --- |\n| [B](b) |", (a) => a.toUpperCase());
    expect(b.map(blockWords)).toEqual(["See the plan (HTTPS://X.TEST/A_(B)) and https://y.test", "Head (H)", "Item (I)", "Task (T)", "Quote (Q)", "A (A) B (B)"]);
  });

  it("leaves names with underscores, sums and escaped marks as they are written", () => {
    expect(wordsOf("a_file_name and __init__.py, 2 * 3 * 4, \\*kept\\*")).toBe("a_file_name and init.py, 2 * 3 * 4, *kept*".replace("init.py", "__init__.py"));
  });

  it("keeps HTML as words, and drops comments and the settings at the top", () => {
    const b = readable("---\ntags: x\nkind: y\n---\n<!-- hidden -->\n<img src=x onerror=alert(1)>");
    expect(b).toEqual([{ is: "text", spans: [{ t: "<img src=x onerror=alert(1)>" }] }]);
  });

  it("starts near the typed words when they stand further down than a preview shows", () => {
    const b = readable(Array.from({ length: 200 }, (_, i) => `- row ${i === 150 ? "needle" : i}`).join("\n"));
    const few = fewBlocks(b, ["needle"], 20);
    expect(few[0]).toEqual({ is: "about", text: "Starts further down, where your words are." });
    expect(few.some((x) => blockWords(x).includes("needle"))).toBe(true);
    expect(few.length).toBe(22);
    expect(fewBlocks(b, ["absent"], 20)[0]).toEqual(b[0]);
  });
});

describe("the typed words", () => {
  it("are marked whatever their case, and taken as plain letters", () => {
    expect(markParts("Road MAP (a+b)", typedWords("map (a+b)"))).toEqual([{ t: "Road ", hit: false }, { t: "MAP", hit: true }, { t: " ", hit: false }, { t: "(a+b)", hit: true }]);
  });
  it("leave single letters out when something longer was typed", () => {
    expect(typedWords("a plan a")).toEqual(["plan"]);
    expect(typedWords("x")).toEqual(["x"]);
  });
  const marked = (text: string, query: string) => markParts(text, markWords(query)).filter((p) => p.hit).map((p) => p.t);
  it("are not the little words of a longer query", () => {
    expect(marked("To do: the other budget to do", "do the budget")).toEqual(["budget"]);
    expect(marked("plans/2027", "/")).toEqual([]);
    expect(marked("Chapter 12 of the plan", "plan 12")).toEqual(["12", "plan"]);
  });
  it("mark a little word that is all there is only where a word starts", () => {
    expect(marked("Undo, do, Done", "do")).toEqual(["do", "Do"]);
    expect(marked("今年の予算案", "予算")).toEqual(["予算"]);
  });
});

describe("a part of a file", () => {
  const text = `${Array.from({ length: 100 }, (_, i) => `line ${i + 1}`).join("\n")}\n`;
  it("stands around the matched line, with the file's own numbers", () => {
    const [code, about] = excerpt(text, { line: 50, query: "line", most: 10 });
    expect(code).toMatchObject({ is: "code", from: 47, hit: 50 });
    expect(about).toEqual({ is: "about", text: "Lines 47 to 56 of 100." });
  });
  it("finds the line itself when the app did not say it, and starts at the top when no line has the words", () => {
    expect(excerpt(text, { query: "LINE 98", most: 10 })[0]).toMatchObject({ from: 91, hit: 98 });
    const none = excerpt("a\nb", { query: "zebra", most: 10 });
    expect(none).toEqual([{ is: "code", lines: ["a", "b"], from: 1 }]);
  });
  it("cuts a very long line around the typed words", () => {
    const [code] = excerpt(`${"x".repeat(5000)}needle${"y".repeat(5000)}`, { query: "needle", most: 10 });
    const line = must((code as { lines: string[] }).lines[0]);
    expect(line).toContain("needle");
    expect(line.length).toBeLessThan(250);
  });
});
