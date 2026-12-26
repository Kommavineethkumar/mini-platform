// Export: the board as SVG. Each kind as real vector elements in the theme's colours, turned and nested shapes placed
// as the canvas places them, paint order, text wrapped by the canvas's rule and escaped (shape text comes from
// teammates), the bounds of each scope, and a kind this build does not know left out.
import { describe, expect, it } from "vitest";
import { exportSvg, fontStack, num, paint, SHAPE_WRITERS, xmlAttr, xmlText, type SvgOptions } from "../src/exportSvg";
import type { BoxShape, Connector, Doc, ShapeId } from "../src/model";
import type { Palette } from "../src/render";
import type { TextMeasure } from "../src/textLayout";

const id = (n: number) => `s:${n}` as ShapeId;
const shape = (o: Partial<BoxShape>): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "a" }, x: 0, y: 0, w: 100, h: 50, rot: 0, fill: "neutral", stroke: "neutral", ...o });
/** Every character 8 wide at the text size of 16; the baseline 0.8 down a line. */
const text: TextMeasure = { width: (t, px) => t.length * px * 0.5, ascent: 0.8, descent: 0.25 };
const palette: Palette = {
  ground: "#101010", ink: "#111111", muted: "#777777", accent: "blue", sel: "lightblue", font: '"Inter", sans-serif',
  fills: {
    neutral: { fill: "#eeeeee", stroke: "#999999" }, accent: { fill: "#0000ff", stroke: "#000099" }, ok: { fill: "#00ff00", stroke: "#009900" },
    progress: { fill: "#ffff00", stroke: "#999900" }, danger: { fill: "#ff000080", stroke: "#990000" }, private: { fill: "#ff00ff", stroke: "#990099" },
    none: { fill: "transparent", stroke: "transparent" },
  },
  peers: [],
};
const opts: SvgOptions = { palette, text, pad: 0 };
const svg = (doc: Doc, o: Partial<SvgOptions> = {}, scope: Parameters<typeof exportSvg>[1] = { kind: "board" }) => exportSvg(doc, scope, { ...opts, ...o }) ?? "";
const one = (s: Partial<BoxShape>) => svg(new Map([[id(1), shape(s)]]));
/** The element lines of a document, without the `<svg>` wrapper. */
const body = (doc: string) => doc.trim().split("\n").slice(1, -1);

describe("each kind", () => {
  it("a rectangle is a rect in the theme's colours for its fill and stroke names", () => {
    expect(body(one({ x: 10, y: 20, fill: "accent", stroke: "ok" }))).toEqual(['<rect x="10" y="20" width="100" height="50" fill="#0000ff" stroke="#009900" stroke-width="1"/>']);
  });
  it("an ellipse is an ellipse about the middle of its box", () => {
    expect(body(one({ kind: "ellipse", x: 10, y: 20 }))).toEqual(['<ellipse cx="60" cy="45" rx="50" ry="25" fill="#eeeeee" stroke="#999999" stroke-width="1"/>']);
  });
  it("a text shape is its box and its text, clipped to the box, the first baseline an ascent below the top", () => {
    expect(body(one({ kind: "text", x: 10, y: 20, text: "hi" }))).toEqual([
      '<rect x="10" y="20" width="100" height="50" fill="#eeeeee" stroke="#999999" stroke-width="1"/>',
      '<clipPath id="clip1"><rect x="10" y="20" width="100" height="50"/></clipPath>',
      '<text clip-path="url(#clip1)" font-family="&quot;Inter&quot;, sans-serif" font-size="16" fill="#111111" xml:space="preserve"><tspan x="10" y="32.8">hi</tspan></text>',
    ]);
  });
  it("a frame is its box and its name above the top-left corner, \"Frame\" when it has none", () => {
    expect(body(one({ kind: "frame", x: 10, y: 20, fill: "none", text: "Plan" }))).toEqual([
      '<rect x="10" y="20" width="100" height="50" fill="none" stroke="#999999" stroke-width="1"/>',
      '<text x="10" y="13" font-family="&quot;Inter&quot;, sans-serif" font-size="12" fill="#777777" xml:space="preserve">Plan</text>',
    ]);
    expect(one({ kind: "frame" })).toContain(">Frame</text>");
  });
  it("a shape with no fill and no stroke draws no body; a text shape still draws its text", () => {
    expect(body(one({ fill: "none", stroke: "none" }))).toEqual([]);
    expect(one({ fill: "none", stroke: "accent" })).toContain('fill="none" stroke="#000099"');
    expect(one({ fill: "accent", stroke: "none" })).toContain('fill="#0000ff"/>');
    const t = body(one({ kind: "text", fill: "none", stroke: "none", text: "hi" }));
    expect(t).toHaveLength(2);
    expect(t[1]).toContain(">hi</tspan>");
  });
  it("a colour with an alpha is a colour and an opacity", () => {
    expect(one({ fill: "danger" })).toContain('fill="#ff0000" fill-opacity="0.502"');
    expect(paint("stroke", "#11223300")).toBe('stroke="#112233" stroke-opacity="0"');
    expect(paint("fill", "rgb(1 2 3)")).toBe('fill="rgb(1 2 3)"');
  });
  it("a kind this build does not know is left out, and the rest is still drawn", () => {
    const doc: Doc = new Map([
      [id(1), shape({})],
      [id(2), shape({ kind: "blob" as BoxShape["kind"], x: 500, y: 500, parent: { id: "root", pos: "b" } })],
      [id(3), shape({ kind: "__proto__" as BoxShape["kind"], parent: { id: "root", pos: "c" } })],
    ]);
    expect(body(svg(doc))).toEqual(['<rect x="0" y="0" width="100" height="50" fill="#eeeeee" stroke="#999999" stroke-width="1"/>']);
  });
  it("has a writer for every kind of the model", () => {
    expect(Object.keys(SHAPE_WRITERS).sort()).toEqual(["cylinder", "diamond", "drawing", "ellipse", "frame", "hexagon", "pill", "rect", "sticky", "table", "text"]);
  });
  it("the newer outlines are drawn as their own shapes, not as boxes", () => {
    const paint = 'fill="#eeeeee" stroke="#999999" stroke-width="1"';
    expect(body(one({ kind: "diamond" }))).toEqual([`<polygon points="50,0 100,25 50,50 0,25" ${paint}/>`]);
    expect(body(one({ kind: "pill" }))).toEqual([`<rect x="0" y="0" width="100" height="50" rx="25" ry="25" ${paint}/>`]);
    expect(body(one({ kind: "sticky" }))).toEqual([`<rect x="0" y="0" width="100" height="50" ${paint}/>`]);
    expect(body(one({ kind: "hexagon" }))[0]).toMatch(/^<polygon points="(\S+ ){5}\S+" /);
    const cyl = body(one({ kind: "cylinder", h: 100 }));
    expect(cyl[0]).toBe(`<path d="M 0 15 A 50 15 0 0 1 100 15 L 100 85 A 50 15 0 0 1 0 85 Z" ${paint}/>`);
    expect(cyl[1]).toBe('<path d="M 100 15 A 50 15 0 0 1 0 15" fill="none" stroke="#999999" stroke-width="1"/>');
  });
  it("a shape's text is centred in it, clipped to its box and escaped", () => {
    const out = body(one({ kind: "diamond", text: "a<b" }));
    expect(out[1]).toBe('<clipPath id="clip1"><rect x="0" y="0" width="100" height="50"/></clipPath>');
    expect(out[2]).toContain('text-anchor="middle"');
    expect(out[2]).toContain('<tspan x="50" y="29.8">a&lt;b</tspan>');
  });
});

describe("connectors", () => {
  const line = (o: Partial<Connector> = {}): Connector => ({ kind: "connector", parent: { id: "root", pos: "z" }, from: { shape: id(1), side: "right" }, to: { shape: id(2), side: "left" }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "neutral", ...o });
  const two = (c: Connector): Doc => new Map<ShapeId, BoxShape | Connector>([[id(1), shape({})], [id(2), shape({ x: 300, parent: { id: "root", pos: "b" } })], [id(3), c]]);
  it("is a line between its shapes with an arrowhead at the end that has one", () => {
    const out = body(svg(two(line())));
    expect(out[2]).toBe('<polyline points="100,25 300,25" fill="none" stroke="#999999" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>');
    expect(out.filter((l) => l.startsWith("<polygon"))).toHaveLength(1);
    expect(out[3]).toMatch(/^<polygon points="300,25 /);
  });
  it("draws a dashed line dashed and a thick line twice as wide, arrowhead included", () => {
    const dashed = body(svg(two(line({ line: "dashed" }))));
    expect(dashed[2]).toBe('<polyline points="100,25 300,25" fill="none" stroke="#999999" stroke-width="1.5" stroke-dasharray="6 4.5" stroke-linejoin="round" stroke-linecap="round"/>');
    expect(dashed[3]).not.toContain("stroke-dasharray");
    const thick = body(svg(two(line({ line: "thick" }))));
    // A wide line stops inside its arrowhead, as on the board, so its end never blunts the point.
    expect(thick[2]).toBe('<polyline points="100,25 293,25" fill="none" stroke="#999999" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>');
    expect(thick[3]).toMatch(/^<polygon points="300,25 .* stroke-width="3" /);
  });
  it("writes its label on a patch of ground at the middle", () => {
    const out = body(svg(two(line({ text: "yes" }))));
    expect(out.at(-2)).toBe('<rect x="184" y="14.6" width="32" height="20.8" fill="#101010"/>');
    expect(out.at(-1)).toContain('<tspan x="200" y="29.8">yes</tspan>');
  });
  it("is left out when a shape it is attached to is not in the picture", () => {
    const out = body(svg(two(line()), {}, { kind: "selection", ids: [id(1), id(3)] }));
    expect(out).toHaveLength(1);
  });
  it("keeps a free end where it was when exported without its frame", () => {
    const doc: Doc = new Map<ShapeId, BoxShape | Connector>([
      [id(1), shape({ kind: "frame", x: 1000, y: 1000, w: 500, h: 500 })],
      [id(2), line({ parent: { id: id(1), pos: "a" }, from: { x: 10, y: 10 }, to: { x: 60, y: 10 }, toHead: "none" })],
    ]);
    const out = body(svg(doc, {}, { kind: "selection", ids: [id(2)] }));
    expect(out[0]).toContain('points="1010,1010 1060,1010"');
  });
});

describe("placement", () => {
  it("a turned shape is drawn at the origin of a group that turns it about its middle", () => {
    const out = body(one({ x: 0, y: 0, w: 100, h: 50, rot: Math.PI / 2 }));
    expect(out).toEqual(['<g transform="matrix(0 1 -1 0 75 -25)">', '<rect x="0" y="0" width="100" height="50" fill="#eeeeee" stroke="#999999" stroke-width="1"/>', "</g>"]);
  });
  it("a shape in a frame is placed from the frame's corner, a frame in a frame from both", () => {
    const doc: Doc = new Map([
      [id(1), shape({ kind: "frame", x: 100, y: 100, w: 400, h: 300, fill: "none", stroke: "none" })],
      [id(2), shape({ kind: "frame", x: 50, y: 50, w: 200, h: 200, fill: "none", stroke: "none", parent: { id: id(1), pos: "a" } })],
      [id(3), shape({ x: 5, y: 6, parent: { id: id(2), pos: "a" } })],
    ]);
    expect(svg(doc)).toContain('<rect x="155" y="156" width="100" height="50"');
  });
  it("a shape in a turned frame turns with it", () => {
    const doc: Doc = new Map([
      [id(1), shape({ kind: "frame", x: 0, y: 0, w: 100, h: 100, rot: Math.PI, fill: "none", stroke: "none" })],
      [id(2), shape({ x: 10, y: 10, w: 20, h: 20, parent: { id: id(1), pos: "a" } })],
    ]);
    // The frame is turned half round about (50, 50): its child's corner (10, 10) lands on (90, 90).
    expect(svg(doc)).toContain('<g transform="matrix(-1 0 0 -1 90 90)">\n<rect x="0" y="0" width="20" height="20"');
  });
  it("frames do not clip what they hold, as on the canvas", () => {
    const doc: Doc = new Map([
      [id(1), shape({ kind: "frame", x: 0, y: 0, w: 100, h: 100 })],
      [id(2), shape({ x: 90, y: 90, w: 50, h: 50, parent: { id: id(1), pos: "a" } })],
    ]);
    const out = svg(doc);
    expect(out).not.toContain("clipPath");
    expect(out).toContain('viewBox="0 -16 140 156"');
  });
  it("one frame's picture is cropped to the frame and its name: the viewBox and size leave out what hangs past the padding", () => {
    const doc: Doc = new Map([
      [id(1), shape({ kind: "frame", x: 0, y: 0, w: 100, h: 100 })],
      [id(2), shape({ x: 90, y: 90, w: 50, h: 50, parent: { id: id(1), pos: "a" } })],
    ]);
    const frame = svg(doc, {}, { kind: "frame", id: id(1) });
    expect(frame).toContain('width="100" height="116" viewBox="0 -16 100 116"');
    expect(frame).toContain('<rect x="90" y="90" width="50" height="50"'); // written whole, cut by the picture's edge
    expect(svg(doc, { pad: 10 }, { kind: "frame", id: id(1) })).toContain('viewBox="-10 -26 120 136"');
    // Any other scope is what it was: the bounds grow to hold the shape.
    expect(svg(doc, {}, { kind: "selection", ids: [id(1)] })).toContain('viewBox="0 -16 140 156"');
  });
});

describe("paint order", () => {
  it("is back to front: a frame, then what it holds, then what is in front of the frame", () => {
    const doc: Doc = new Map([
      [id(3), shape({ fill: "ok", parent: { id: "root", pos: "c" } })],
      [id(2), shape({ fill: "accent", parent: { id: id(1), pos: "a" } })],
      [id(1), shape({ kind: "frame", fill: "progress", stroke: "none", w: 300, h: 300, parent: { id: "root", pos: "b" } })],
      [id(4), shape({ fill: "private", parent: { id: "root", pos: "a" } })],
    ]);
    const fills = [...svg(doc).matchAll(/<rect [^>]*fill="(#[0-9a-f]+)"/g)].map((m) => m[1]);
    expect(fills).toEqual(["#ff00ff", "#ffff00", "#0000ff", "#00ff00"]);
  });
});

describe("text", () => {
  const lines = (out: string) => [...out.matchAll(/<tspan x="([^"]*)" y="([^"]*)">([^<]*)<\/tspan>/g)].map((m) => [m[1], m[2], m[3]]);
  it("wraps where the canvas wraps: at white space when the next word would not fit, a line 1.3 of the text size apart", () => {
    // 8 to the character, 100 wide: "aaaa bbbb cccc" is 112, so "cccc" goes down a line.
    expect(lines(one({ kind: "text", w: 100, h: 100, text: "aaaa bbbb cccc dddd" }))).toEqual([["0", "12.8", "aaaa bbbb"], ["0", "33.6", "cccc dddd"]]);
  });
  it("breaks a word longer than the box where the line is full, as the board does, and starts a line at every line break", () => {
    expect(lines(one({ kind: "text", w: 40, h: 100, text: "abcdefghij k\n\nz" })).map((l) => l[2])).toEqual(["abcde", "fghij", "k", "z"]);
    // The empty line between is not written, and the line after it still sits below its place, four lines down.
    expect(lines(one({ kind: "text", w: 40, h: 100, text: "abcdefghij k\n\nz" }))[3]?.[1]).toBe("96");
  });
  it("escapes a teammate's text: no element, attribute or entity of theirs reaches the document", () => {
    const evil = `</text><script>alert(1)</script><a href="x" onload='y'>&lt;&#x26; ]]>`;
    const out = one({ kind: "text", w: 2000, text: evil });
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<a ");
    expect(out).toContain("&lt;/text&gt;&lt;script&gt;alert(1)&lt;/script&gt;&lt;a href=\"x\" onload='y'&gt;&amp;lt;&amp;#x26; ]]&gt;");
    expect(out.match(/<text /g)).toHaveLength(1);
    const named = one({ kind: "frame", text: `"><svg onload=alert(1)>&` });
    expect(named).toContain(">\"&gt;&lt;svg onload=alert(1)&gt;&amp;</text>");
    expect(named.match(/<svg /g)).toHaveLength(1);
  });
  it("leaves out characters XML cannot hold", () => {
    expect(xmlText("a\u0000b\u0008c\u001Bd￾e\uD800f\tg\nh")).toBe("abcdef\tg\nh");
    expect(xmlText("😀 é 漢")).toBe("😀 é 漢");
    expect(one({ kind: "text", w: 2000, text: "a\u0000b" })).toContain(">ab</tspan>");
  });
  it("escapes an attribute's value, quotes included", () => {
    expect(xmlAttr(`a"b'c<d>&e\nf`)).toBe("a&quot;b&#39;c&lt;d&gt;&amp;e f");
    const out = svg(new Map([[id(1), shape({ kind: "text", text: "x" })]]), { palette: { ...palette, font: `x" onload="alert(1)`, ink: `red"/><script>` } });
    expect(out).toContain('font-family="x&quot; onload=&quot;alert(1), system-ui, ');
    expect(out).not.toContain("<script");
    expect(out).not.toContain('onload="alert');
  });
  it("names a generic fallback after a theme font that has none, and leaves a list that ends in one as it is", () => {
    expect(fontStack('"Google Sans", "Product Sans"')).toBe('"Google Sans", "Product Sans", system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif');
    expect(fontStack("Inter,")).toBe('Inter, system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif');
    expect(fontStack("")).toBe('system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif');
    expect(fontStack('"Google Sans", -apple-system, system-ui, sans-serif')).toBe('"Google Sans", -apple-system, system-ui, sans-serif');
    expect(fontStack('"Fancy, Serif"')).toMatch(/, sans-serif$/); // a comma inside a quoted name is not a separator
    for (const kind of ["text", "frame", "rect"] as const) {
      const out = svg(new Map([[id(1), shape({ kind, text: "x" })]]), { palette: { ...palette, font: "Inter" } });
      expect(out).toContain('font-family="Inter, system-ui, &quot;Segoe UI&quot;, Roboto, &quot;Helvetica Neue&quot;, Arial, sans-serif"');
    }
    expect(svg(new Map([[id(1), shape({ kind: "text", text: "x" })]]))).toContain('font-family="&quot;Inter&quot;, sans-serif"'); // already generic: unchanged
  });
  it("a wrapped line cannot run out of its shape in a wider fallback font: every text with lines is clipped to the shape's box", () => {
    const wide = "a long sentence that wraps over several lines in a narrow box";
    for (const kind of ["text", "rect", "ellipse", "diamond", "sticky"] as const) {
      const out = one({ kind, x: 30, y: 40, w: 90, h: 70, text: wide });
      const clip = /<clipPath id="(clip\d)"><rect x="30" y="40" width="90" height="70"\/><\/clipPath>/.exec(out);
      expect(clip, kind).not.toBeNull();
      const texts = out.match(/<text [^>]*>/g) ?? [];
      expect(texts).toHaveLength(1);
      expect(texts[0]).toContain(`clip-path="url(#${clip?.[1]})"`);
      expect(lines(out).length).toBeGreaterThan(1);
    }
  });
  it("is the same document for the same board: ids are counted from one each time", () => {
    const doc: Doc = new Map([[id(1), shape({ kind: "text", text: "a" })], [id(2), shape({ kind: "text", text: "b", y: 100, parent: { id: "root", pos: "b" } })]]);
    expect(svg(doc)).toBe(svg(doc));
    expect(svg(doc).match(/clipPath id="clip\d"/g)).toEqual(['clipPath id="clip1"', 'clipPath id="clip2"']);
  });
});

describe("the document and its bounds", () => {
  const doc = (): Doc => new Map([
    [id(1), shape({ x: 0, y: 0 })],
    [id(2), shape({ kind: "frame", x: 200, y: 100, w: 400, h: 300, text: "Plan", parent: { id: "root", pos: "b" } })],
    [id(3), shape({ kind: "ellipse", x: 10, y: 20, w: 80, h: 40, parent: { id: id(2), pos: "a" } })],
  ]);
  const head = (out: string) => out.split("\n")[0];
  it("the whole board", () => {
    expect(head(svg(doc()))).toBe('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400" viewBox="0 0 600 400">');
    expect(svg(doc()).endsWith("</svg>\n")).toBe(true);
  });
  it("one frame: the frame, its name and what it holds", () => {
    const out = svg(doc(), {}, { kind: "frame", id: id(2) });
    expect(head(out)).toContain('viewBox="200 84 400 316"');
    expect(out).toContain("<ellipse");
    expect(out.match(/<rect /g)).toHaveLength(1);
  });
  it("the selection: only what is selected, where it is on the board", () => {
    const out = svg(doc(), {}, { kind: "selection", ids: [id(3)] });
    expect(head(out)).toContain('width="80" height="40" viewBox="210 120 80 40"');
    expect(body(out)).toEqual(['<ellipse cx="250" cy="140" rx="40" ry="20" fill="#eeeeee" stroke="#999999" stroke-width="1"/>']);
  });
  it("has the default padding around it when none is given", () => {
    expect(head(exportSvg(doc(), { kind: "selection", ids: [id(1)] }, { palette, text }) ?? "")).toContain('viewBox="-16 -16 132 82"');
  });
  it("paints the theme's ground behind the shapes only when asked", () => {
    expect(body(svg(doc(), { background: true }))[0]).toBe('<rect x="0" y="0" width="600" height="400" fill="#101010"/>');
    expect(svg(doc())).not.toContain("#101010");
    expect(svg(doc(), { background: true, palette: { ...palette, ground: "transparent" } })).not.toContain('fill="transparent"');
  });
  it("is nothing when the scope holds nothing", () => {
    expect(exportSvg(new Map(), { kind: "board" }, opts)).toBeNull();
    expect(exportSvg(doc(), { kind: "selection", ids: [] }, opts)).toBeNull();
    expect(exportSvg(doc(), { kind: "frame", id: id(1) }, opts)).toBeNull();
  });
  it("never changes the document, and writes numbers a reader can take", () => {
    const d = doc(), before = JSON.stringify([...d]);
    svg(d);
    expect(JSON.stringify([...d])).toBe(before);
    expect([num(1.005), num(-0), num(-0.001), num(12.3456), num(1e-9)]).toEqual(["1", "0", "0", "12.35", "0"]);
  });
  it("a document a browser reads as SVG with nothing of the teammate's in its tree", () => {
    const out = svg(new Map([[id(1), shape({ kind: "text", w: 900, text: `<img src=x onerror=alert(1)> & "q"` })]]));
    expect(out).toContain("&lt;img src=x onerror=alert(1)&gt; &amp; \"q\"");
    expect(out).not.toMatch(/<img/);
  });
});

describe("mind maps", () => {
  it("leaves a folded branch out of the picture and out of its bounds", () => {
    const line: Connector = { kind: "connector", parent: { id: "root", pos: "c" }, from: { shape: id(1), side: "right" }, to: { shape: id(2), side: "left" }, route: "straight", fromHead: "none", toHead: "none", stroke: "neutral" };
    const map = (folded: boolean): Doc => new Map<ShapeId, BoxShape | Connector>([
      [id(1), shape({ mind: folded ? { folded: true } : {} })],
      [id(2), shape({ x: 300, parent: { id: "root", pos: "b" }, mind: {} })],
      [id(3), line],
    ]);
    expect(body(svg(map(false)))).toHaveLength(3);
    expect(svg(map(false))).toContain('viewBox="0 0 400 50"');
    expect(body(svg(map(true)))).toHaveLength(1);
    expect(svg(map(true))).toContain('viewBox="0 0 100 50"');
  });
});
