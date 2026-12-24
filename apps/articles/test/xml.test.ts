import { describe, expect, it } from "vitest";
import { decodeEntities, plainText, titleText } from "../src/core/text";
import { elements, innerHtml, parseXml, textOf, type XmlNode } from "../src/core/xml";

const first = (src: string): XmlNode => elements(parseXml(src))[0] as XmlNode;
const took = (run: () => unknown): number => { const t = performance.now(); run(); return performance.now() - t; };

describe("parseXml", () => {
  it("reads elements, attributes, CDATA, comments and entities", () => {
    const n = first(`<?xml version="1.0"?><!-- hi --><a X='1' y="a > b" z=3><b>x &amp; y &#8217; &#x41;<![CDATA[ <i>&amp;</i> ]]></b><c/><!-- <d> --></a>`);
    expect([n.name, n.attrs]).toEqual(["a", { x: "1", y: "a > b", z: "3" }]);
    expect(elements(n).map((k) => k.name)).toEqual(["b", "c"]);
    expect(textOf(n)).toBe("x & y \u2019 A <i>&amp;</i> ");
  });

  it("knows a vocabulary by its address, whatever its prefix", () => {
    const n = first(`<x:feed xmlns:x="http://www.w3.org/2005/Atom" xmlns:c="http://purl.org/rss/1.0/modules/content/"><x:entry/><c:encoded/><odd:thing/><link xmlns="http://www.w3.org/2005/Atom"/><plain/></x:feed>`);
    expect(n).toMatchObject({ name: "feed", ns: "atom" });
    expect(elements(n).map((k) => [k.ns, k.name])).toEqual([["atom", "entry"], ["content", "encoded"], ["odd", "thing"], ["atom", "link"], ["", "plain"]]);
  });

  it("gets past what is not closed, closed twice, or cut off", () => {
    const n = first("<rss><item><title>One<item><title>Two</title></wrong></item></item><item>Three < four & five");
    expect(elements(n).map((k) => [k.name, textOf(k)])).toEqual([["item", "One"], ["item", "Two"], ["item", "Three < four & five"]]);
    for (const src of ["", "<", "<a", "<a b=", "<a b='", "</a>", "<!--", "<![CDATA[x", "<!DOCTYPE x [", "<?xml", "&", "<a><b></a></b>", "text only"]) expect(() => parseXml(src), src).not.toThrow();
    expect(textOf(parseXml("<a><![CDATA[kept"))).toBe("kept");
  });

  it("reads nothing a document declares for itself", () => {
    const laughs = `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol">${Array.from({ length: 9 }, (_, i) => `<!ENTITY lol${i + 1} "${`&lol${i || ""};`.repeat(10)}">`).join("")}<!ENTITY xxe SYSTEM "file:///etc/passwd">]><rss><title>&lol9;&xxe; ok</title></rss>`;
    let n: XmlNode | undefined;
    expect(took(() => { n = first(laughs); })).toBeLessThan(200);
    expect(textOf(n)).toBe("&lol9;&xxe; ok");
  });

  it("stops at its caps", () => {
    const deep = parseXml(`${"<a>".repeat(50_000)}x${"</a>".repeat(50_000)}`);
    let depth = 0;
    for (let n: XmlNode | undefined = deep; n; n = elements(n)[0]) depth++;
    expect(depth).toBeLessThanOrEqual(103);
    expect(elements(parseXml("<a/>".repeat(1000), { nodes: 10 }))).toHaveLength(10);
  });

  it("is quick with 5 MB, also when it is made to be slow", () => {
    const MB5 = 5_000_000, fill = (s: string) => s.repeat(Math.ceil(MB5 / s.length));
    for (const src of [fill("<item><title>One &amp; two</title><description>&lt;p&gt;Words&lt;/p&gt;</description></item>"), fill("<"), fill("< "), fill("<a "), fill(`<a b="`), fill(`<a b='x" `), fill("<!--"), fill("<!-- -->"), fill("<![CDATA["), fill("</a>"), fill("&"), fill("&amp;"), fill("<a>"), fill(`<a ${"x ".repeat(500)}>`), `<a ${" ".repeat(MB5)}`]) {
      expect(took(() => parseXml(src)), src.slice(0, 20)).toBeLessThan(4000);
      expect(took(() => plainText(src)), `plainText ${src.slice(0, 20)}`).toBeLessThan(4000);
    }
  }, 60_000);

  it("writes elements back as HTML", () => {
    expect(innerHtml(first(`<div xmlns="http://www.w3.org/1999/xhtml"><p class="a&quot;b">1 &lt; 2<br/>x</p><a name="t"/></div>`))).toBe(`<p class="a&quot;b">1 &lt; 2<br>x</p><a name="t"></a>`);
  });
});

describe("plain text", () => {
  it("decodes the entities feeds use, and leaves what it does not know", () => {
    expect(decodeEntities("&nbsp;&eacute;&Eacute;&hellip;&#146;&#x1F600;&bogus;&#0;&#xD800;&AMP; & &")).toBe("\u00a0éÉ…’😀&bogus;\ufffd\ufffd& & &");
  });
  it("strips tags, folds space, and skips what is not for reading", () => {
    expect(plainText(`<p>One<b>two</b></p><p>three</p><script>if (a < b) alert("x")</script><style>p{}</style> <!-- no --><img alt="a > b" src=x>four 5 < 6 &amp;lt;`)).toBe("Onetwo three four 5 < 6 &lt;");
    expect(plainText("<p>cut in a ta<a href='")).toBe("cut in a ta");
    expect(plainText("\u202eevil\u0000 text")).toBe("evil text");
  });
  it("keeps a title that is about a tag", () => {
    expect(titleText("The <title> tag, and <em>why</em>&nbsp;it &amp; <br>others matter")).toBe("The <title> tag, and why it & others matter");
  });
});
