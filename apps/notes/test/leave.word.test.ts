// @vitest-environment happy-dom
// The Word document a note is saved as (src/leave/word.ts), read back from its own bytes.
import { expect, it } from "vitest";
import { turnSources, type SourcesAs } from "../src/leave/turn";
import { wordFile, wordName } from "../src/leave/word";

const WEB = "> — Source: [Ring & buffers](https://docs.example/ring?a=1&b=2) · via Browser";
const NOTE = `Plan <1>\n\n## Why\n\nSome **bold**, *slanted* and \`code\` with a [link](https://e.co/a?b=1&c=2), see [[Other note|that note]].\n\n> one\n\n${WEB}\n\n> two\n\n${WEB}\n\n1. first\n2. second\n\nThen\n\n1. again\n\n- dot\n  - deeper\n- [x] done\n\n| a | b |\n| --- | ---: |\n| 1 | 2 |\n\n\`\`\`\nx < y\n\`\`\``;

/** The parts of the file: this writer stores them as they are. */
function parts(bytes: Uint8Array): Map<string, string> {
  const v = new DataView(bytes.buffer, bytes.byteOffset), out = new Map<string, string>(), text = new TextDecoder();
  for (let at = 0; v.getUint32(at, true) === 0x04034b50; ) {
    const size = v.getUint32(at + 18, true), name = v.getUint16(at + 26, true), from = at + 30 + name;
    out.set(text.decode(bytes.subarray(at + 30, from)), text.decode(bytes.subarray(from, from + size)));
    at = from + size;
  }
  return out;
}
const make = (text = NOTE, as: SourcesAs = "footnotes") => parts(wordFile("Plan <1>", turnSources(text, { as, style: "apa" })));
const words = (xml = "") => [...xml.matchAll(/<w:t[ >][^<]*|<w:t>/g)].map((m) => m[0].replace(/^[^>]*>/, "")).join("|");

it("has Word's own footnotes, one for a source, and the second quote points back at it", () => {
  const p = make(), doc = p.get("word/document.xml") ?? "", notes = p.get("word/footnotes.xml") ?? "";
  expect(doc.match(/<w:footnoteReference w:id="1"\/>/g)).toHaveLength(1);
  expect(doc).toContain('<w:bookmarkStart w:id="1" w:name="note1"/>'); expect(doc).toContain(" NOTEREF note1 ");
  expect(notes.match(/<w:footnote w:id="1">/g)).toHaveLength(1);
  expect(words(notes)).toContain("Ring &amp; buffers");
  expect(p.get("word/_rels/footnotes.xml.rels")).toContain('Target="https://docs.example/ring?a=1&amp;b=2" TargetMode="External"');
  expect(doc).not.toContain("Source:");
});

it("keeps headings, looks, links, lists that start over, to-dos, tables and code, and is well formed", () => {
  const p = make(), doc = p.get("word/document.xml") ?? "";
  for (const [name, body] of p) expect(new DOMParser().parseFromString(body, "text/xml").querySelector("parsererror"), name).toBeNull();
  expect(doc).toContain('<w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t xml:space="preserve">Plan &lt;1&gt;'); expect(doc).toContain('<w:pStyle w:val="Heading2"/>'); expect(doc).toMatch(/<w:b\/><w:bCs\/><\/w:rPr><w:t xml:space="preserve">bold/);
  expect(p.get("word/_rels/document.xml.rels")).toContain('Target="https://e.co/a?b=1&amp;c=2"');
  expect(words(doc)).toContain("that note"); expect(doc).not.toContain("[[");
  expect(doc).toContain('<w:numId w:val="2"/>'); expect(doc).toContain('<w:numId w:val="3"/>'); expect(doc).toContain('<w:ilvl w:val="1"/><w:numId w:val="1"/>');
  expect(words(doc)).toContain("☑\uFE0E "); expect(doc).toContain('<w:jc w:val="right"/>'); expect(words(doc)).toContain("x &lt; y");
});

it("in the text: names after the quote and a reference list; right-to-left paragraphs say so; odd characters are left out", () => {
  const doc = make(NOTE, "inText").get("word/document.xml") ?? "";
  expect(words(doc)).toContain("(“Ring &amp; buffers”)"); expect(doc).toContain('<w:pStyle w:val="Bibliography"/>');
  const odd = make("עברית\n\nHi \u0001there \ud800", "asIs").get("word/document.xml") ?? "";
  expect(odd).toContain("<w:bidi/>"); expect(words(odd)).toContain("Hi there ");
});

it("is named after the note", () => { expect(wordName('Q3: "plan"/draft')).toBe("Q3 plandraft.docx"); });
