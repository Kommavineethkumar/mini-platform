import { describe, expect, it } from "vitest";
import { START, changedLines, inlinePieces, lettersOf, markRange, readLine, type Open, type Piece } from "../src/livemarks/model";

const looks = (text: string): string[] => {
  const lines = text.split("\n"), out: string[] = [];
  let open: Open = START;
  lines.forEach((l, i) => { const r = readLine(l, lines[i + 1], open); expect(lettersOf(r.pieces)).toBe(l); out.push(r.look); open = r.next; });
  return out;
};
/** Pieces as short text: `b:words`, marks as `<**>`. */
const say = (pieces: readonly Piece[]): string => pieces.map((p) => (typeof p === "string" ? p : p.k === "m" ? `<${lettersOf(p.kids)}>` : `{${p.k}:${say(p.kids)}}`)).join("");
const line = (text: string, open: Open = {}, next?: string) => say(readLine(text, next, open).pieces);

describe("a line's own words and marks", () => {
  it("tells words from marks, as the preview does", () => {
    expect(line("Bring **tea**, *milk* and ~~sugar~~")).toBe("Bring <**>{b:tea}<**>, <*>{i:milk}<*> and <~~>{s:sugar}<~~>");
    expect(line("Run `pnpm build` now")).toBe("Run {c:<`>pnpm build<`>} now");
    expect(line("See [[Studio plan]] and [[Studio plan|the plan]]")).toBe("See <[[>{w:Studio plan}<]]> and <[[Studio plan|>{w:the plan}<]]>");
    expect(line("[Map](https://a.example/m) #trip/rome.")).toBe("<[>{a:Map}<](>{at:https://a.example/m}<)> {tag:#trip/rome}.");
    expect(line("Go to https://a.example/x, then rest")).toBe("Go to {a:https://a.example/x}, then rest");
    expect(line("a_file_name and __init__.py stay, _this_ does not")).toBe("a_file_name and __init__.py stay, <_>{i:this}<_> does not");
  });
  it("reads marks inside marks, and leaves half-typed ones alone", () => {
    expect(line("**Call [Ana](mailto:ana@a.example)**")).toBe("<**>{b:Call <[>{a:Ana}<](>{at:mailto:ana@a.example}<)>}<**>");
    expect(line("**Call and [[Stu")).toBe("**Call and [[Stu");
    expect(line("[no](javascript:x)")).toBe("<[>no<](>{at:javascript:x}<)>");
    expect(line("[](https://a.example)")).toBe("<[](>{a:https://a.example}<)>");
  });
  it("to-dos: the box is clear, a ticked one is struck but for its tags and the space around it", () => {
    expect(line("- [ ] Book the *room*")).toBe("{n:- }{box:[ ]} Book the <*>{i:room}<*>");
    expect(line("  1. [x] Book it  #work ")).toBe("{n:  1. }{tick:[x]} {s:Book it}  {tag:#work} ");
    expect(readLine("- [x] Done", undefined, {}).look).toBe("done");
    expect(line("- [y] Not a box")).toBe("{n:- }[y] Not a box");
  });
});

describe("lines after one another", () => {
  it("headings by level, and the first line as the title", () => {
    expect(looks("\nTrip to Rome\nA line\n## Food ##\n#### Later\n#tag")).toEqual(["", "h1", "", "h2", "h4", ""]);
    expect(looks(`${"Long ".repeat(20)}\nnext`)).toEqual(["", ""]);
    expect(looks("![Sea](Pictures/sea.png)\n\nTrip")).toEqual(["", "", "h1"]);
    expect(looks("- [ ] Milk\nBread")).toEqual(["", ""]);
  });
  it("a code block holds until its own marks close it, and nothing inside it is read", () => {
    const text = "Notes\n```sh\n# not a heading\n~~~\n**no**\n````\n## Yes";
    expect(looks(text)).toEqual(["h1", "code first", "code", "code", "code", "code last", "h2"]);
    expect(line("**no**", { fence: "```" })).toBe("**no**");
    expect(looks("a\n```\nopen to the end")).toEqual(["h1", "code first", "code"]);
  });
  it("tables: the first row only with a rule under it", () => {
    expect(looks("T\n| Who | What |\n| --- | --- |\n| Ana | **Tea** |\nafter")).toEqual(["h1", "head", "rule", "", ""]);
    expect(line("| Ana | **Tea** |", { table: "rows" })).toBe("<|> Ana <|> <**>{b:Tea}<**> <|>");
    expect(looks("T\na | b\nplain")).toEqual(["h1", "", ""]);
  });
  it("quotes read what they hold, code blocks in them too", () => {
    expect(looks("T\n> ## Said\n> ```\n> # no\n> ```\n> yes\nafter")).toEqual(["h1", "quote h2", "quote code first", "quote code", "quote code last", "quote", ""]);
    expect(looks("T\n> ```\nout\n> # In")).toEqual(["h1", "quote code first", "", "quote h1"]);
  });
  it("never changes a letter, whatever is in the note", () => {
    const bits = ["**", "*", "_", "__", "`", "```", "~~", "[[", "]]", "[", "](", ")", "|", "#", "- [x] ", "> ", "https://a.b/(c", "\t", " ", "é", "👩‍👩‍👧", "مرحبا", "你好", "\\|", "---", "a", "1. ", "\u00a0"];
    let seed = 7;
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let i = 0; i < 400; i++) looks(Array.from({ length: 6 }, () => Array.from({ length: next(12) }, () => bits[next(bits.length)]).join("")).join("\n"));
  });
  it("a very long line is left plain inside, and read at once", () => {
    const text = "**a** `".repeat(5000), t0 = performance.now();
    expect(inlinePieces(text)).toEqual([text]);
    expect(performance.now() - t0).toBeLessThan(50);
  });
});

describe("what changed", () => {
  it("finds the lines that differ", () => {
    expect(changedLines(["a", "b", "c"], ["a", "x", "c"])).toEqual({ from: 1, was: 2, now: 2 });
    expect(changedLines(["a", "a"], ["a", "a", "a"])).toEqual({ from: 2, was: 2, now: 3 });
    expect(changedLines([], ["a"])).toEqual({ from: 0, was: 0, now: 1 });
    expect(changedLines(["a"], ["a"])).toEqual({ from: 1, was: 1, now: 1 });
  });
  it("puts composed letters in a piece of their own, across others", () => {
    expect(say(markRange(inlinePieces("ab **cd** ef"), 4, 7, "ime"))).toBe("ab <**>{b:{ime:cd}}<**> ef");
    expect(say(markRange(["abc"], 3, 3, "ime"))).toBe("abc");
  });
});
