import { describe, expect, it } from "vitest";
import { flat, inkOn, over, pptx, solid, type Deck, type Slide } from "./index";
import { zip } from "./zip";

/** The files of a stored (not squeezed) zip, read back from its directory, each with its checksum checked. */
function unzip(bytes: Uint8Array): Map<string, Uint8Array> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), end = bytes.length - 22, out = new Map<string, Uint8Array>();
  expect(v.getUint32(end, true)).toBe(0x06054b50);
  let at = v.getUint32(end + 16, true);
  for (let i = 0; i < v.getUint16(end + 10, true); i++) {
    expect(v.getUint32(at, true)).toBe(0x02014b50);
    const crc = v.getUint32(at + 16, true), size = v.getUint32(at + 24, true), name = v.getUint16(at + 28, true), local = v.getUint32(at + 42, true);
    const path = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + name));
    const from = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true), data = bytes.slice(from, from + size);
    let c = 0xffffffff;
    for (const b of data) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; }
    expect((c ^ 0xffffffff) >>> 0).toBe(crc);
    out.set(path, data);
    at += 46 + name + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  return out;
}
const read = (deck: Deck) => { const files = unzip(pptx(deck)); return { files, text: (path: string) => new TextDecoder().decode(files.get(path) ?? new Uint8Array()) }; };
const slide = (o: Partial<Slide> = {}): Slide => ({ title: "One", items: [], ...o });

it("says of a paragraph in Hebrew or Arabic that it runs from right to left, so that its full stop and numbers stand where they belong", () => {
  const { text } = read({ title: "T", slides: [slide({ items: [{ kind: "box", shape: "rect", x: 0, y: 0, w: 300, h: 100, text: { paragraphs: "שלום, 3 פגישות.\nPlan for שלום\n12. مرحبا", size: 16, align: "center" } }] })] });
  expect([...text("ppt/slides/slide1.xml").matchAll(/<a:pPr([^>]*)>/g)].map((m) => m[1]).filter((p) => p?.includes("ctr"))).toEqual([' algn="ctr" rtl="1"', ' algn="ctr"', ' algn="ctr" rtl="1"']);
});

describe("solid", () => {
  it("reads the ways CSS writes a colour", () => {
    expect(solid("#abc")).toEqual({ hex: "AABBCC", alpha: 1 });
    expect(solid("#11223380")).toEqual({ hex: "112233", alpha: 128 / 255 });
    expect(solid("rgb(255, 0, 10)")).toEqual({ hex: "FF000A", alpha: 1 });
    expect(solid("rgba(0 0 0 / 50%)")).toEqual({ hex: "000000", alpha: 0.5 });
  });
  it("gives nothing for a colour that paints nothing, or that it cannot read", () => {
    for (const c of [undefined, "", "transparent", "#1234567", "#00000000", "red", "rgb(1,2)", 'red"/><x']) expect(solid(c)).toBeUndefined();
  });
  it("lays one colour over another, and picks the ink that reads on it", () => {
    expect(over({ hex: "000000", alpha: 0.5 }, { hex: "FFFFFF", alpha: 1 }).hex).toBe("808080");
    expect(flat("#00000080", "#ffffff")).toBe("#7F7F7F");
    expect(flat(undefined, "#ffffff")).toBeUndefined();
    expect(inkOn({ hex: "FFE600", alpha: 1 })).toBe("000000");
    expect(inkOn({ hex: "1F4FD1", alpha: 1 })).toBe("FFFFFF");
  });
});

describe("zip", () => {
  it("keeps every file whole, with its name in any language", () => {
    const files = unzip(zip([["a/é.txt", "héllo"], ["b.bin", new Uint8Array([0, 255, 1])], ["empty", ""]]));
    expect([...files.keys()]).toEqual(["a/é.txt", "b.bin", "empty"]);
    expect(new TextDecoder().decode(files.get("a/é.txt"))).toBe("héllo");
    expect([...(files.get("b.bin") ?? [])]).toEqual([0, 255, 1]);
  });
});

describe("pptx", () => {
  it("draws a shape by its own path, with its text in the part that holds it", () => {
    const xml = read({ title: "D", size: { w: 960, h: 540 }, slides: [slide({ items: [{ kind: "box", shape: "rect", x: 0, y: 0, w: 100, h: 50, fill: "#abc", path: [["M", 0, 0], ["L", 100, 0], ["C", 100, 20, 60, 50, 0, 50], ["Z"]], within: { x: 10, y: 5, w: 50, h: 30 } }] })] }).text("ppt/slides/slide1.xml");
    expect(xml).toContain("<a:custGeom>");
    expect(xml).toContain('<a:gd name="inL" fmla="*/ w 10000 100000"/><a:gd name="inT" fmla="*/ h 10000 100000"/><a:gd name="inR" fmla="*/ w 60000 100000"/>');
    expect(xml).toContain('<a:rect l="inL" t="inT" r="inR" b="inB"/>');
    expect(xml).toContain('<a:path w="1270000" h="635000"><a:moveTo><a:pt x="0" y="0"/></a:moveTo><a:lnTo><a:pt x="1270000" y="0"/></a:lnTo><a:cubicBezTo>');
    expect(xml).toContain("<a:close/></a:path>");
  });
  it("names every part it writes, and every part a relationship points at is there", () => {
    const png = new Uint8Array([1, 2, 3]);
    const { files, text } = read({ title: "Deck", look: { logo: { png, w: 10, h: 10, name: "Acme" } }, slides: [slide({ notes: "Say hello" }), slide({ items: [{ kind: "picture", png, alt: "A chart", x: 0, y: 0, w: 10, h: 10 }] })] });
    const types = text("[Content_Types].xml");
    for (const [, part] of types.matchAll(/PartName="\/([^"]+)"/g)) expect(files.has(part as string), part).toBe(true);
    for (const path of files.keys()) {
      if (path.endsWith(".xml") && path !== "[Content_Types].xml") expect(types, path).toContain(`PartName="/${path}"`);
      if (!path.endsWith(".rels")) continue;
      const from = path === "_rels/.rels" ? "" : path.replace(/_rels\/[^/]+$/, "");
      for (const [, target] of text(path).matchAll(/Target="([^"]+)"/g)) {
        const parts = `${from}${target}`.split("/"), at: string[] = [];
        for (const p of parts) if (p === "..") at.pop(); else at.push(p);
        expect(files.has(at.join("/")), `${path} -> ${target}`).toBe(true);
      }
    }
    // One picture used twice is kept once.
    expect([...files.keys()].filter((p) => p.startsWith("ppt/media/"))).toEqual(["ppt/media/image1.png"]);
  });

  it("writes text from people as text, whatever is in it", () => {
    const words = '<script>&"\u0000\uD800</a:t>';
    const { files, text } = read({ title: words, slides: [slide({ title: words, notes: words, items: [
      { kind: "box", shape: "rect", x: 0, y: 0, w: 10, h: 10, name: words, text: { paragraphs: words, size: 12 } },
      { kind: "table", x: 0, y: 0, w: 10, h: 10, head: [words], rows: [[words]], size: 12 },
      { kind: "picture", png: new Uint8Array(1), alt: words, x: 0, y: 0, w: 1, h: 1 },
    ] })] });
    for (const path of files.keys()) {
      if (!/\.(xml|rels)$/.test(path)) continue;
      expect(text(path), path).not.toContain("<script>");
      expect(text(path), path).not.toMatch(/[\u0000-\u0008\uFFFD]/);
    }
    expect(text("ppt/slides/slide1.xml")).toContain("&lt;script&gt;&amp;&quot;&lt;/a:t&gt;");
  });

  it("gives each slide its title, a line for each line of text, and only the notes it has", () => {
    const { files, text } = read({ title: "D", slides: [slide({ title: "First", items: [{ kind: "box", shape: "rect", x: 72, y: 36, w: 144, h: 72, fill: "#ff0000", text: { paragraphs: "a\nb", size: 20 } }] }), slide({ title: "Second", notes: "  Mind the gap  " })] });
    const one = text("ppt/slides/slide1.xml");
    expect(one).toContain('<p:ph type="title"/>');
    expect(one).toContain("<a:t>First</a:t>");
    expect(one).toContain('<a:off x="914400" y="457200"/><a:ext cx="1828800" cy="914400"/>');
    expect(one).toMatch(/<a:t>a<\/a:t><\/a:r><\/a:p><a:p>.*<a:t>b<\/a:t>/);
    expect(files.has("ppt/notesSlides/notesSlide1.xml")).toBe(false);
    expect(text("ppt/notesSlides/notesSlide2.xml")).toContain("<a:t>Mind the gap</a:t>");
  });

  it("makes the team's colour the first accent and puts its logo on the master, once", () => {
    const { text } = read({ title: "D", look: { accent: "#c2477d", logo: { png: new Uint8Array(1), w: 40, h: 20, name: "Acme" } }, slides: [slide(), slide()] });
    expect(text("ppt/theme/theme1.xml")).toContain('<a:accent1><a:srgbClr val="C2477D"/></a:accent1>');
    expect(text("ppt/slideMasters/slideMaster1.xml")).toContain('descr="Acme"');
    expect(text("ppt/slides/slide1.xml")).not.toContain("<p:pic>");
  });

  it("writes the numbers PowerPoint takes, whatever it is given", () => {
    const { text } = read({ title: "D", size: { w: 1e9, h: 0 }, slides: [slide({ items: [
      { kind: "box", shape: "pill", x: Number.NaN, y: Infinity, w: -5, h: 10, turn: -90, text: { paragraphs: "x", size: 0 } },
      { kind: "line", points: [{ x: 0, y: 0 }], color: "#000", width: 1 },
      { kind: "line", points: [{ x: 0, y: 5 }, { x: 9, y: 5 }], color: "#000", width: 1, end: true },
    ] })] });
    const one = text("ppt/slides/slide1.xml");
    expect(one).not.toMatch(/NaN|Infinity|c[xy]="-/);
    expect(one).toContain('rot="16200000"');
    expect(one).toContain('sz="100"');
    expect(one.match(/<a:custGeom>/g)).toHaveLength(1);
    expect(text("ppt/presentation.xml")).toContain(`<p:sldSz cx="${4032 * 12700}" cy="${72 * 12700}"/>`);
  });

  it("has a slide even when it is given none, because PowerPoint opens no empty deck", () => {
    expect(read({ title: "Nothing", slides: [] }).text("ppt/slides/slide1.xml")).toContain("<a:t>Nothing</a:t>");
  });
});
