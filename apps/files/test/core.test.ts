import { describe, expect, it } from "vitest";
import { contentHash, parseDelimited, previewOf, unifiedDiff } from "../src/core";

describe("safe previews", () => {
  it("extracts CSV and TSV rows while honoring quoted delimiters", () => {
    expect(parseDelimited('name,description\n"Tea, black","hot"" drink"\n', ",")).toEqual([["name", "description"], ["Tea, black", 'hot" drink']]);
    expect(previewOf("data.tsv", "a\tb\n1\t2").rows).toEqual([["a", "b"], ["1", "2"]]);
  });
  it("returns a Markdown outline and a formatted JSON tree", () => {
    expect(previewOf("guide.md", "# Start\nbody\n## Next\nmore")).toMatchObject({ kind: "markdown", outline: ["Start", "Next"] });
    expect(previewOf("data.json", '{"ok":true,"n":2}')).toMatchObject({ kind: "json", tree: { ok: true, n: 2 }, content: '{\n  "ok": true,\n  "n": 2\n}' });
  });
  it("extracts readable HTML text without scripts and summarizes binary, image and oversize inputs", () => {
    expect(previewOf("page.html", "<script>bad()</script><h1>Hello</h1><p>World &amp; all</p>").content).toBe("Hello World & all");
    expect(previewOf("photo.png", "", 2048)).toMatchObject({ kind: "image", size: 2048 });
    expect(previewOf("blob.bin", "\0data")).toMatchObject({ kind: "binary" });
    expect(previewOf("large.txt", "oversize", 100, 10)).toMatchObject({ kind: "oversize" });
  });
});

describe("checkpoint helpers", () => {
  it("uses repeatable content hashes and produces a unified line diff", () => {
    expect(contentHash("same")).toBe(contentHash("same"));
    expect(contentHash("same")).not.toBe(contentHash("other"));
    expect(unifiedDiff("one\ntwo\n", "one\nthree\n")).toContain("-two");
    expect(unifiedDiff("one\ntwo\n", "one\nthree\n")).toContain("+three");
  });
  it("bounds a large diff", () => expect(unifiedDiff(Array.from({ length: 601 }, (_, i) => `before ${i}`).join("\n"), Array.from({ length: 601 }, (_, i) => `after ${i}`).join("\n"))).toBe("Diff too large to display safely."));
});
