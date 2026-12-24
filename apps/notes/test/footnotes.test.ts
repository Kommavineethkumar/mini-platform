import { expect, it } from "vitest";
import { pieces, plain } from "../src/cards/model";
import { plainLine } from "../src/core";
import { appOfLink, footnotesOf, mayHoldFacts } from "../src/facts/footnotes";
import { markdownHtml } from "../src/portable";

const REPORT = `# My month

I spent €612.40[^spent], and the gym was €29.50[^gym]. In all €612.40[^spent].

[^gym]: [Bills](mini://open?app=dev.mini.bills), as it stands there. Read 24 Dec 2026, 18:05.
[^spent]: [Spending](mini://open?app=dev.mini.spending), 3 amounts added up.`;

it("numbers footnotes in the order the text comes to them, and leaves code and what has no note alone", () => {
  expect(footnotesOf(REPORT.split("\n"))?.list.map((f) => [f.no, f.name, f.line])).toEqual([[1, "spent", 5], [2, "gym", 4]]);
  expect(footnotesOf(["a[^x]"])).toBeNull();
  const code = footnotesOf(["a[^x]", "```", "[^x]: in code", "```", "[^x]: real", "[^x]: twice"]);
  expect([code?.list.map((f) => f.text), [...(code?.lines ?? [])]]).toEqual([["real"], [4]]);
});
it("reads only an app from a link, never a place in one", () => {
  expect([appOfLink("mini://open?app=dev.mini.bills"), appOfLink("mini://open?app=dev.mini.bills&view=main"), appOfLink("https://a.b"), appOfLink("mini://open?app=x")]).toEqual(["dev.mini.bills", null, null, null]);
  expect([mayHoldFacts(REPORT), mayHoldFacts("a[^1]\n\n[^1]: By hand"), mayHoldFacts("Read [Bills](mini://open?app=dev.mini.bills)")]).toEqual([true, false, false]);
});
it("a web page holds the marks and what they say; a card and a list leave the marks out", () => {
  const html = markdownHtml(REPORT);
  expect(html).toContain('I spent €612.40<sup><a href="#fn-1">1</a></sup>, and the gym was €29.50<sup><a href="#fn-2">2</a></sup>. In all €612.40<sup><a href="#fn-1">1</a></sup>.');
  expect(html).toContain('<ol class="notes"><li id="fn-1">Spending, 3 amounts added up.</li><li id="fn-2">Bills, as it stands there. Read 24 Dec 2026, 18:05.</li></ol>');
  expect(html).not.toContain("mini://");
  expect(markdownHtml("none[^x] here")).toBe("<p>none[^x] here</p>");
  expect(plain(pieces("I spent €612.40[^spent], good"))).toBe("I spent €612.40, good");
  expect(plainLine("I spent €612.40[^spent], good")).toBe("I spent €612.40, good");
});
