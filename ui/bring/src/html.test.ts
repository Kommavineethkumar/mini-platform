import { describe, expect, it } from "vitest";
import { htmlText, looksLikeHtml, unescapeHtml } from "./html";

describe("html to words", () => {
  it("takes tags off, keeps breaks, and reads entities once", () => {
    expect(htmlText("<div>el <b>pan</b></div><div>bread &amp; butter</div>")).toBe("el pan\nbread & butter");
    expect(htmlText("one<br>two<br/>three")).toBe("one\ntwo\nthree");
    expect(htmlText("caf&eacute; &#233; &#xE9; &frac12; &nbsp;x")).toBe("café é é ½ x");
    expect(htmlText("&lt;b&gt; is a tag, &amp;lt; is not")).toBe("<b> is a tag, &lt; is not");
  });
  it("leaves plain words with a < alone", () => {
    expect(htmlText("a < b and 3 <4")).toBe("a < b and 3 <4");
    expect(looksLikeHtml("a < b & c")).toBe(false);
    expect(looksLikeHtml("a<br>b")).toBe(true);
    expect([looksLikeHtml("1&frac12; cups"), looksLikeHtml("salt &1; pepper")]).toEqual([true, false]);
  });
  it("drops scripts, styles and comments with what is in them", () => {
    expect(htmlText("<style>.card{color:red}</style>front<script>alert(1)</script><!-- x > y -->!")).toBe("front!");
    expect(htmlText("safe<SCRIPT>never closed")).toBe("safe");
    expect(htmlText('<a href="javascript:alert(1)" onclick="x()">word</a>')).toBe("word");
  });
  it("does not know names every object has, nor numbers that are no character", () => {
    expect(unescapeHtml("&constructor; &toString; &#0; &#xD800; &#9999999;")).toBe("&constructor; &toString; &#0; &#xD800; &#9999999;");
  });
  it("reads a damaged text in the time its length takes", () => {
    const start = performance.now();
    for (const s of ["<!--", "<a ", "<", "&#", "<script>", "< "]) htmlText(s.repeat(200_000));
    expect(performance.now() - start).toBeLessThan(3000);
    expect(htmlText("a <b unfinished")).toBe("a <b unfinished");
  });
});
