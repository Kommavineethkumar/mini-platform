import { describe, expect, it } from "vitest";
import { contentHash, fileTone, formatBytes, isPdf, parseDelimited, previewOf, sortFound, unifiedDiff } from "../src/core";

describe("safe previews", () => {
  it("extracts CSV and TSV rows while honoring quoted delimiters", () => {
    expect(parseDelimited('name,description\n"Tea, black","hot"" drink"\n', ",")).toEqual([["name", "description"], ["Tea, black", 'hot" drink']]);
    expect(previewOf("data.tsv", "a\tb\n1\t2").rows).toEqual([["a", "b"], ["1", "2"]]);
  });
  it.each([["csv", ","], ["tsv", "\t"]] as const)("retains a quoted empty last record in %s without inventing a blank row", (ext, delimiter) => {
    const name = `one-column.${ext}`;
    for (const ending of ["", "\n", "\r\n"]) {
      expect(previewOf(name, `heading\r\n""${ending}`).rows).toEqual([["heading"], [""]]);
      expect(previewOf(name, `""${ending}`).rows).toEqual([[""]]);
    }
    expect(parseDelimited("", delimiter)).toEqual([]);
    expect(parseDelimited("heading\r\n", delimiter)).toEqual([["heading"]]);
  });
  it("takes a quote inside a cell for an inch, not for the start of quoted words", () => {
    expect(parseDelimited('Pipe 5",3\nPipe 6",4\n', ",")).toEqual([['Pipe 5"', "3"], ['Pipe 6"', "4"]]);
    expect(parseDelimited('a, "b, c",d\n"x" y"z,"", ', ",")).toEqual([["a", " b, c", "d"], ['x y"z', "", " "]]);
    const long = `x${'"y'.repeat(300_000)}`, began = Date.now();
    expect(parseDelimited(long, ",")).toEqual([[long]]);
    expect(Date.now() - began).toBeLessThan(2000);
  });
  it("shows a JSON file saved with a byte order mark as a tree, and keeps the mark for the editor", () => {
    expect(previewOf("a.json", "\uFEFF{\"a\":1}")).toMatchObject({ kind: "json", tree: { a: 1 }, content: "{\n  \"a\": 1\n}", source: "\uFEFF{\"a\":1}" });
  });

  it("finds what separates the cells of a CSV file: Excel writes semicolons where a comma is for decimals", () => {
    expect(previewOf("a.csv", "Item;Cost\nRent;900,50\n").rows).toEqual([["Item", "Cost"], ["Rent", "900,50"]]);
    expect(previewOf("a.csv", "Item\tCost\nRent\t900\n").rows).toEqual([["Item", "Cost"], ["Rent", "900"]]);
    expect(previewOf("a.csv", '"a;b;c",Cost\nx,1\n').rows).toEqual([["a;b;c", "Cost"], ["x", "1"]]);
    expect(previewOf("a.tsv", "a;b;c\td\n").rows).toEqual([["a;b;c", "d"]]);
  });
  it("shows a JSON file with a long number as it is written, so its digits stay right", () => {
    const text = '{"id":12345678901234567891,"n":1}';
    expect(previewOf("a.json", text)).toEqual({ kind: "code", size: text.length, content: text, language: "JSON" });
    // The same digits as words, and a long number that is held exactly, still fold as a tree.
    expect(previewOf("b.json", '{"id":"12345678901234567891","\\"":9007199254740992}').kind).toBe("json");
  });
  it("returns a Markdown outline and a formatted JSON tree", () => {
    expect(previewOf("guide.md", "# Start\nbody\n## Next\nmore")).toMatchObject({ kind: "markdown", outline: ["Start", "Next"] });
    expect(previewOf("data.json", '{"ok":true,"n":2}')).toMatchObject({ kind: "json", tree: { ok: true, n: 2 }, content: '{\n  "ok": true,\n  "n": 2\n}' });
  });
  it("keeps a literal replacement character in valid text", () => {
    expect(previewOf("notes.txt", "Literal \uFFFD marker")).toMatchObject({ kind: "text", content: "Literal \uFFFD marker" });
    expect(previewOf("notes.txt", "Binary\0bytes")).toMatchObject({ kind: "binary" });
  });

  it("decodes an HTML entity once, so an escaped entity stays as written", () => {
    expect(previewOf("page.html", "<p>Write &amp;lt; for a less-than sign</p>").content).toBe("Write &lt; for a less-than sign");
    expect(previewOf("page.html", "<p>&amp;amp; &amp;quot;</p>").content).toBe("&amp; &quot;");
  });

  it("extracts readable HTML text without scripts and summarizes binary, image and oversize inputs", () => {
    expect(previewOf("page.html", "<script>bad()</script><h1>Hello</h1><p>World &amp; all</p>").content).toBe("Hello World & all");
    expect(previewOf("photo.png", "", 2048)).toMatchObject({ kind: "image", size: 2048 });
    expect(previewOf("blob.bin", "\0data")).toMatchObject({ kind: "binary" });
    expect(previewOf("large.txt", "oversize", 100, 10)).toMatchObject({ kind: "oversize", summary: "At 100 B, it is too large to show here." });
  });

  it("decodes an HTML entity once, so an escaped entity stays text", () => {
    expect(previewOf("page.html", "<p>Write &amp;lt; for a less-than sign</p>").content).toBe("Write &lt; for a less-than sign");
  });

  it("keeps a carriage return out of the outline of a Markdown file with Windows line ends", () => {
    expect(previewOf("notes.md", "# Title\r\n\r\ntext\r\n## Part\r\n").outline).toEqual(["Title", "Part"]);
  });
});

describe("checkpoint helpers", () => {
  it("uses repeatable content hashes and produces a unified line diff", () => {
    expect(contentHash("same")).toBe(contentHash("same"));
    expect(contentHash("same")).not.toBe(contentHash("other"));
    expect(unifiedDiff("one\ntwo\n", "one\nthree\n")).toContain("-two");
    expect(unifiedDiff("one\ntwo\n", "one\nthree\n")).toContain("+three");
  });
  it("does not present a checkpoint comparison as complete when either side exceeds the line limit", () => {
    const checkpoint = "Shared first line";
    const current = [checkpoint, ...Array.from({ length: 600 }, (_, i) => `Current-only line ${i + 1}`)].join("\n");
    expect(unifiedDiff(checkpoint, current)).toBe("Diff too large to display safely.");
    expect(unifiedDiff(current, checkpoint)).toBe("Diff too large to display safely.");
    expect(unifiedDiff("same\na", "same\nb", 1)).toBe("Diff too large to display safely.");
    expect(unifiedDiff("a", "b", 1)).toBe("--- checkpoint\n+++ current\n+b\n-a");
  });
  it("bounds a large diff", () => expect(unifiedDiff(Array.from({ length: 601 }, (_, i) => `before ${i}`).join("\n"), Array.from({ length: 601 }, (_, i) => `after ${i}`).join("\n"))).toBe("Diff too large to display safely."));
});

describe("PDF previews", () => {
  it("are recognised by extension, never decoded as text, and point agents at the Reader", () => {
    expect(isPdf("papers/A.PDF")).toBe(true);
    expect(isPdf("notes.pdf.txt")).toBe(false);
    const p = previewOf("papers/a.pdf", "%PDF-1.7 \uFFFD binary", 90_000);
    expect(p).toMatchObject({ kind: "pdf", size: 90_000, summary: "PDF document · 87.9 KB" });
    expect(p.hint).toMatch(/reader\.text\.v1/);
    expect(p.content).toBeUndefined();
    expect(previewOf("big.pdf", "", 50_000_000).kind).toBe("pdf"); // no "preview limited" dead end
    expect(previewOf(".ssh/id.pdf", "", 10)).toMatchObject({ kind: "binary" }); // credential folders stay blocked
  });
});

describe("file tones", () => {
  it("tints folders, code, data, documents and images by family", () => {
    expect(fileTone({ kind: "dir", name: "src" })).toBe("folder");
    expect(fileTone({ kind: "file", name: "App.tsx" })).toBe("code");
    expect(fileTone({ kind: "file", name: "data.JSON" })).toBe("data");
    expect(fileTone({ kind: "file", name: "README.md" })).toBe("doc");
    expect(fileTone({ kind: "file", name: "logo.svg" })).toBe("image");
    expect(fileTone({ kind: "file", name: "Makefile" })).toBe("file");
  });
});

describe("shown text and sizes", () => {
  it("decodes an HTML entity once, so text that writes out an entity stays as written", () => {
    expect(previewOf("page.html", "<p>Write &amp;lt;b&amp;gt; for bold, and &amp;amp; for an ampersand</p>").content).toBe("Write &lt;b&gt; for bold, and &amp; for an ampersand");
    expect(previewOf("page.html", "<p>a &lt; b &amp;&amp; c &gt; d</p>").content).toBe("a < b && c > d");
  });

  it("shows a web page saved by Word without the settings in its comments, and with its letters", () => {
    const word = "<html><head><!--[if gte mso 9]><xml><w:Zoom>0</w:Zoom><w:View>Normal</w:View></xml><![endif]--><style>\n<!-- p { margin: 0 } -->\n</style></head><body><!-- a > b --><p>Ana&#8217;s caf&eacute; &ndash; &Uuml;bung&#x2026; &#39;ok&#39;</p></body></html>";
    expect(previewOf("letter.htm", word).content).toBe("Ana’s café – Übung… 'ok'");
    expect(previewOf("page.html", "<script>var a = '<!--';</script><p>Seen</p><!-- <script> --><p>Too</p><!-- never ended <p>No</p>").content).toBe("Seen Too");
    expect(previewOf("page.html", "&bogus; &#0; &#xD800; &amp;eacute; AT&T;").content).toBe("&bogus; &#0; &#xD800; &eacute; AT&T;");
  });

  it("never shows a size as 1024.0 KB: what rounds up to it reads in MB", () => {
    expect(formatBytes(1024 * 1024 - 1)).toBe("1.0 MB");
    expect(formatBytes(1023.9 * 1024)).toBe("1023.9 KB");
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect([1024 ** 3 - 1, 4_700_000_000, 3 * 1024 ** 4].map(formatBytes)).toEqual(["1.0 GB", "4.4 GB", "3.0 TB"]);
    expect(formatBytes(1023)).toBe("1023 B");
  });
});

it("puts the names nearest to what was searched first, and the words in a file last", () => {
  const row = (path: string, snippet?: string) => ({ path, kind: "file", size: 1, mtime: 1, ...(snippet ? { snippet } : {}) });
  const rows = [row("notes.txt", "the plan"), row("a/airplane.jpg"), row("b/Trip plan.md"), row("a/explanation of plans.md"), row("c/d/Plan.md"), row("c/Planning.md")];
  expect(sortFound(rows, "name", false, " plan ").map((r) => r.path)).toEqual(["c/d/Plan.md", "c/Planning.md", "b/Trip plan.md", "a/explanation of plans.md", "a/airplane.jpg", "notes.txt"]);
  expect(sortFound([row("a/x.jpg"), row("Re\u0301sume\u0301.pdf")], "name", false, "r\u00e9s").map((r) => r.path)[0]).toBe("Re\u0301sume\u0301.pdf");
});
