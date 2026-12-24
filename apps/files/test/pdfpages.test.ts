// Join and split PDFs (Labs, `labsPdfPages`): the arranging, the PDF that comes out of it, and what is said about PDFs that can't go in.
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFString, StandardFonts } from "pdf-lib";
import * as l from "pdf-lib";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { buildPdf, type Part, Stopped } from "../src/pdfpages/build";
import { Reader } from "../src/pdfpages/content";
import { unfax } from "../src/pdfpages/fax";
import { namedGlyph, toUnicode } from "../src/pdfpages/glyphs";
import { SPACES, toDots, unpredict } from "../src/pdfpages/images";
import { asPages, back, begin, canJoin, forth, insertAt, lostWords, moveToGap, nudge, numbers, offeredName, type Page, rangeWords, setOut, step, turnPages } from "../src/pdfpages/model";
import { paintPage } from "../src/pdfpages/paint";
import { type OpenPdf, openPdf, seenSize } from "../src/pdfpages/pdf";
import { pictureAsItIs, pictureShape } from "../src/pdfpages/picture";

beforeAll(() => { vi.spyOn(console, "warn").mockImplementation(() => {}); });
const N = (key: string) => PDFName.of(key);
const watch = { go: () => true, progress: () => {} };

describe("arranging", () => {
  const lease = { id: "a", name: "Lease.pdf", kind: "pdf" as const, pages: 6 }, plan = { id: "b", name: "Floor plan.pdf", kind: "pdf" as const, pages: 1 };
  const pages = asPages(lease, "0"), ids = (...at: number[]) => new Set(at.map((n) => pages[n]?.id ?? "")), order = (all: readonly Page[]) => all.map((page) => page.at + 1).join("");
  it("moves the chosen pages together into the gap, in their own order", () => {
    expect(order(moveToGap(pages, ids(1, 3), 5))).toBe("135246");
    expect(order(moveToGap(pages, ids(1, 3), 0))).toBe("241356");
    expect(order(moveToGap(pages, ids(1, 3), 6))).toBe("135624");
    // Into the gap they are already in.
    expect(order(moveToGap(pages, ids(1), 1))).toBe("123456");
    expect(order(moveToGap(pages, ids(1), 2))).toBe("123456");
  });
  it("goes one place on, or a row, and stops at the ends", () => {
    expect(order(nudge(pages, ids(1), 1))).toBe("132456");
    expect(order(nudge(pages, ids(1), -1))).toBe("213456");
    expect(order(nudge(pages, ids(0), -1))).toBe("123456");
    expect(order(nudge(pages, ids(5), 4))).toBe("123456");
    expect(order(nudge(pages, ids(0, 1), 3))).toBe("345126");
    expect(order(nudge(pages, new Set(), 1))).toBe("123456");
  });
  it("turns round and back to where it was, and numbers only what is in", () => {
    let next = pages;
    for (let i = 0; i < 4; i++) next = turnPages(next, ids(0), 90);
    expect(next[0]?.turn).toBe(0);
    expect(turnPages(pages, ids(0), -90)[0]?.turn).toBe(270);
    const out = setOut(pages, ids(1, 2), true);
    expect(pages.map((page) => numbers(out).get(page.id))).toEqual([1, undefined, undefined, 2, 3, 4]);
    expect(setOut(out, ids(1, 2), false)).toEqual(pages);
  });
  it("takes each step back and does it again; a step that changes nothing is none", () => {
    let steps = begin(pages);
    steps = step(steps, moveToGap(pages, ids(1), 2));
    expect(steps.past).toHaveLength(0);
    steps = step(step(steps, turnPages(pages, ids(1), 90)), setOut(pages, ids(2), true));
    expect(back(back(back(steps))).now).toEqual(pages);
    expect(forth(back(steps)).now).toEqual(steps.now);
    expect(step(back(steps), insertAt(pages, 1, asPages(plan, "1"))).next).toEqual([]);
  });
  it("fills in a name that says what it is, and one that is free", () => {
    const sources = new Map([["a", lease], ["b", plan]]), offer = (some: readonly Page[], only: boolean, taken: string[] = []) => offeredName(some, sources, only, taken);
    expect(offer(pages, false)).toBe("Lease pages");
    expect(offer(pages, false, ["lease pages.pdf"])).toBe("Lease pages 2");
    expect(offer(pages.slice(2, 5), true)).toBe("Lease pages 3-5");
    expect(offer(pages.slice(2, 3), true)).toBe("Lease page 3");
    expect(offer([...pages, ...asPages(plan, "1")], false)).toBe("Lease joined");
    expect(offeredName(asPages({ ...lease, id: "c" }, "0"), new Map([["c", { ...lease, id: "c", name: `${"עמוד ".repeat(80)}.pdf` }]]), false, []).length).toBeLessThan(200);
    expect(rangeWords([0, 2, 4, 6])).toBeUndefined();
    expect(rangeWords([0, 1, 6])).toBe("1-2, 7");
  });
  it("says what the new PDF loses", () => {
    expect(lostWords([{ name: "Lease.pdf", facts: { signed: true, outline: true } }])).toEqual({ warn: ["Lease.pdf is signed. The signature will not hold in the new PDF. The original keeps it."], quiet: ["The list of contents is left out."] });
    expect(["a.pdf", "b.JPG", "c.md", "pdf"].map(canJoin)).toEqual([true, true, false, false]);
  });
});

/** A PDF whose page n says "Page n", with a link from the first page to the last, and one out of the document. */
async function sample(count = 5): Promise<PDFDocument> {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= count; i++) doc.addPage([400, 600]).drawText(`Page ${i}`, { x: 40, y: 500, size: 30, font });
  doc.getPage(0).node.set(N("Annots"), doc.context.obj([
    { Type: "Annot", Subtype: "Link", Rect: [0, 0, 10, 10], Dest: [doc.getPage(count - 1).ref, "Fit"] },
    { Type: "Annot", Subtype: "Link", Rect: [0, 0, 10, 10], A: { S: "GoTo", D: PDFString.of("last") } },
    { Type: "Annot", Subtype: "Link", Rect: [0, 0, 10, 10], A: { S: "URI", URI: PDFString.of("https://example.com") } },
  ]));
  doc.catalog.set(N("Names"), doc.context.obj({ Dests: { Names: [PDFString.of("last"), [doc.getPage(count - 1).ref, "XYZ", 0, 100, null]] } }));
  return doc;
}
const opened = async (doc: PDFDocument) => openPdf(l, await doc.save());
const parts = (from: OpenPdf, ...at: number[]): Part[] => at.map((n) => ({ from, at: n, turn: 0 }));
const made = async (some: readonly Part[]) => { const out = await buildPdf(l, some, "Test", watch); return { ...out, doc: await PDFDocument.load(out.bytes) }; };
const saysOf = (doc: PDFDocument) => doc.getPages().map((page) => {
  const held = page.node.Contents(), all = held instanceof l.PDFArray ? held.asArray().map((ref) => doc.context.lookup(ref)) : [held];
  return Buffer.concat(all.map((one) => Buffer.from(l.decodePDFRawStream(one as PDFRawStream).decode()))).toString("latin1").match(/<([0-9A-F]+)> Tj/)?.[1];
}).map((hex) => Buffer.from(hex ?? "", "hex").toString("latin1"));

describe("the new PDF", () => {
  it("has the pages in their order, turned, with text as text", async () => {
    const from = await opened(await sample()), out = await made([...parts(from, 4, 0), { from, at: 2, turn: 90 }]);
    expect(saysOf(out.doc)).toEqual(["Page 5", "Page 1", "Page 3"]);
    expect(out.doc.getPages().map((page) => page.getRotation().angle)).toEqual([0, 0, 90]);
    expect(out.doc.getTitle()).toBe("Test");
  });
  it("adds a turn to the one the page has, also one it has from above", async () => {
    const doc = await sample(2), tree = doc.catalog.Pages();
    tree.set(N("Rotate"), PDFNumber.of(270));
    tree.set(N("MediaBox"), doc.context.obj([0, 0, 300, 200]));
    for (const page of doc.getPages()) page.node.delete(N("MediaBox"));
    const from = await opened(doc), out = await made([{ from, at: 0, turn: 180 }, { from, at: 1, turn: 90 }]);
    expect(seenSize(from.shapes[0] ?? { box: { x: 0, y: 0, w: 0, h: 0 }, rotate: 0 })).toEqual({ w: 200, h: 300 });
    expect(out.doc.getPages().map((page) => [page.getRotation().angle, page.getWidth()])).toEqual([[90, 300], [0, 300]]);
  });
  it("points a link at its page's new place; one whose page stays behind goes, and brings no page along unseen", async () => {
    const from = await opened(await sample()), both = await made(parts(from, 4, 0)), alone = await made(parts(from, 0));
    const links = both.doc.getPage(1).node.Annots()?.asArray().map((ref) => both.doc.context.lookup(ref, PDFDict)) ?? [];
    expect(links).toHaveLength(3);
    for (const link of links.slice(0, 2)) expect(link.lookup(N("Dest"), l.PDFArray).get(0)).toBe(both.doc.getPage(0).ref);
    expect(both.links).toBe(0);
    expect(alone.links).toBe(2);
    expect(alone.doc.getPage(0).node.Annots()?.size()).toBe(1);
    expect(alone.doc.context.enumerateIndirectObjects().filter(([, one]) => one instanceof PDFDict && one.get(N("Type")) === N("Page"))).toHaveLength(1);
  });
  it("keeps a form fillable: only the fields on the chosen pages, and two of one name apart", async () => {
    const doc = await sample(2), form = doc.getForm(), name = form.createTextField("tenant.name"), gone = form.createTextField("gone"), twice = form.createTextField("both");
    name.setText("Juno"); name.addToPage(doc.getPage(0), { x: 10, y: 10 }); gone.addToPage(doc.getPage(1)); twice.addToPage(doc.getPage(0)); twice.addToPage(doc.getPage(1));
    const bytes = await doc.save(), from = await openPdf(l, bytes), other = await openPdf(l, bytes);
    expect(from.facts.form).toBe(true);
    const one = (await made(parts(from, 0))).doc.getForm();
    expect(one.getFields().map((field) => field.getName()).sort()).toEqual(["both", "tenant.name"]);
    expect(one.getTextField("both").acroField.getWidgets()).toHaveLength(1);
    const two = (await made([...parts(from, 0), ...parts(other, 0)])).doc.getForm();
    expect(two.getFields().map((field) => field.getName()).sort()).toEqual(["both", "both 2", "tenant 2.name", "tenant.name"]);
    two.getTextField("tenant 2.name").setText("Maren");
    expect(two.getTextField("tenant.name").getText()).toBe("Juno");
    // The same page twice: the second one shows the field as it looks, and is no second field.
    const again = await made(parts(from, 0, 0));
    expect(again.doc.getForm().getFields()).toHaveLength(2);
    expect(again.doc.getPage(1).node.Annots()?.size()).toBe(3);
  });
  it("says that a PDF is signed, and leaves a signature that would not hold out of the copy", async () => {
    const doc = await sample(1), widget = doc.context.register(doc.context.obj({ Type: "Annot", Subtype: "Widget", Rect: [0, 0, 100, 40], FT: "Sig", T: PDFString.of("sign"), V: { Type: "Sig", Contents: PDFHexString.of("00") } }));
    doc.getPage(0).node.set(N("Annots"), doc.context.obj([widget]));
    doc.catalog.set(N("AcroForm"), doc.context.obj({ Fields: [widget], SigFlags: 3 }));
    const from = await opened(doc), out = await made(parts(from, 0)), field = out.doc.context.lookup(out.doc.getPage(0).node.Annots()?.get(0), PDFDict);
    expect(from.facts.signed).toBe(true);
    expect([field.has(N("V")), field.has(N("Rect"))]).toEqual([false, true]);
  });
  it("leaves behind the pictures of other pages that a page only shares a list with", async () => {
    const doc = await PDFDocument.create(), big = (n: number) => doc.context.register(doc.context.stream(new Uint8Array(40_000).fill(n), { Type: "XObject", Subtype: "Image", Width: 200, Height: 200, ColorSpace: "DeviceGray", BitsPerComponent: 8 }));
    const list = doc.context.register(doc.context.obj({ XObject: { A: big(1), B: big(2), AB: big(3) } }));
    for (const name of ["A", "B", "AB"]) { const page = doc.addPage([100, 100]); page.node.set(N("Resources"), list); page.node.set(N("Contents"), doc.context.register(doc.context.stream(`q 100 0 0 100 0 0 cm /${name} Do Q`))); }
    const from = await opened(doc), images = (one: PDFDocument) => one.context.enumerateIndirectObjects().filter(([, value]) => value instanceof PDFRawStream && value.dict.get(N("Subtype")) === N("Image")).length;
    expect(images((await made(parts(from, 2))).doc)).toBe(1);
    expect(images((await made(parts(from, 0, 1, 2))).doc)).toBe(3);
  });
  it("keeps a hidden layer hidden", async () => {
    const doc = await sample(1), layer = doc.context.register(doc.context.obj({ Type: "OCG", Name: PDFString.of("Draft") }));
    doc.catalog.set(N("OCProperties"), doc.context.obj({ OCGs: [layer], D: { OFF: [layer], Order: [layer] } }));
    const out = await made(parts(await opened(doc), 0)), set = out.doc.catalog.lookup(N("OCProperties"), PDFDict).lookup(N("D"), PDFDict);
    expect(set.lookup(N("OFF"), l.PDFArray).size()).toBe(1);
  });
  it("takes a photo as it is, stands it up, and leaves out where it was taken", async () => {
    const jpeg = Uint8Array.from(Buffer.from("ffd8ffe100224578696600004d4d002a00000008000101120003000000010006000000000000" + "ffc0000b080010002001011100" + "ffda0008010100003f00" + "7fffd9", "hex"));
    const photo = pictureAsItIs(jpeg);
    expect(photo).toMatchObject({ format: "jpeg", rotate: 90 });
    if (!photo) return;
    const seen = seenSize(pictureShape(photo));
    expect(seen.h).toBeGreaterThan(seen.w);
    const out = await made([{ from: photo, at: 0, turn: 90 }]);
    expect(out.doc.getPage(0).getRotation().angle).toBe(180);
    expect(Buffer.from(out.bytes).includes("Exif")).toBe(false);
  });
  it("makes 500 pages, and stops when it is told to", async () => {
    const from = await opened(await sample(500)), out = await made(parts(from, ...Array.from({ length: 500 }, (_, i) => 499 - i)));
    expect(saysOf(out.doc).slice(0, 2)).toEqual(["Page 500", "Page 499"]);
    await expect(buildPdf(l, parts(from, 0, 1), "Test", { go: () => false, progress: () => {} })).rejects.toBeInstanceOf(Stopped);
    await expect(buildPdf(l, [], "Test", watch)).rejects.toThrow("at least one page");
  });
});

describe("opening", () => {
  const text = (words: string) => new TextEncoder().encode(words);
  it("says why a file can't be used", async () => {
    await expect(openPdf(l, text("hello"))).rejects.toThrow("The file is damaged, or it is not a PDF.");
    const whole = await (await sample()).save();
    await expect(openPdf(l, whole.subarray(0, whole.length / 3))).rejects.toThrow("damaged");
    const locked = await sample(1);
    locked.context.trailerInfo.Encrypt = locked.context.register(locked.context.obj({ Filter: "Standard", V: 4 }));
    await expect(openPdf(l, await locked.save())).rejects.toThrow("It is protected with a password");
  });
  it("says that parts are missing, and still opens the rest", async () => {
    const doc = await sample(3), page = doc.getPage(1);
    await doc.flush();
    page.node.set(N("Contents"), PDFRef.of(9999));
    doc.catalog.Pages().Kids().push(PDFRef.of(9998));
    const from = await opened(doc);
    expect([from.leaves.length, from.facts.missing]).toEqual([3, 2]);
    expect((await made(parts(from, 0, 1, 2))).pages).toBe(3);
  });
  it("shows a page that stands in the file twice twice, and does not go round in a list that holds itself", async () => {
    const doc = await sample(2), tree = doc.catalog.Pages();
    await doc.flush();
    tree.Kids().push(doc.getPage(0).ref); tree.Kids().push(doc.catalog.get(N("Pages")) as PDFRef);
    const from = await opened(doc), out = await made(parts(from, 2, 1));
    expect([from.leaves.length, from.facts.missing]).toEqual([3, 1]);
    expect(saysOf(out.doc)).toEqual(["Page 1", "Page 2"]);
    expect(out.links).toBe(0);
  });
  it("finds a page that does not say it is one", async () => {
    const doc = await sample(2);
    await doc.flush();
    const from = await openPdf(l, Buffer.from(Buffer.from(await doc.save({ useObjectStreams: false })).toString("latin1").replace("/Type /Page\n", "/Tipe /Page\n"), "latin1"));
    expect(from.leaves).toHaveLength(2);
  });
});

/** A canvas that writes down what is drawn on it. */
function paper() {
  const said: string[] = [], held: Record<string, unknown> = {};
  const ctx = new Proxy(held, { get: (_, key: string) => key in held ? held[key] : key === "measureText" ? (words: string) => ({ width: words.length * 10 }) : (...args: unknown[]) => { said.push(`${key} ${args.filter((one) => typeof one !== "object").map((one) => typeof one === "number" ? Math.round(one) : one).join(" ")}`.trim()); }, set: (_, key: string, value) => { held[key] = value; return true; } });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, said };
}
const screen = { jpeg: async () => undefined, dots: () => undefined };
const drawing = async (content: string, resources: Record<string, unknown> = {}) => {
  const doc = await PDFDocument.create(), page = doc.addPage([200, 100]);
  page.node.set(N("Contents"), doc.context.register(doc.context.stream(content)));
  page.node.set(N("Resources"), doc.context.obj({ Font: { F: { Type: "Font", Subtype: "Type1", BaseFont: "Helvetica" } }, ...resources } as never));
  const { ctx, said } = paper(), out = await paintPage(l, await opened(doc), 0, ctx, 200, screen, { rest: async () => {}, go: () => true });
  return { ...out, said };
};

describe("a page drawn small", () => {
  it("tells its first words, with spaces where the page has gaps", async () => {
    const out = await drawing("BT /F 12 Tf 10 80 Td (Rent) Tj [( and ) -40 (costs)] TJ 0 -14 Td (paid \\(monthly\\)) Tj ET");
    expect(out.words).toBe("Rent and costs paid (monthly)");
    expect(out.said).toContain("fillText Rent 0 0");
    expect(out.partial).toBe(false);
  });
  it("knows words that are there and not shown, as under a scan, and says when something can't be drawn", async () => {
    const out = await drawing("BT 3 Tr /F 12 Tf (Meter reading) Tj ET q 200 0 0 100 0 0 cm /I Do Q", { XObject: {} });
    expect(out.words).toBe("Meter reading");
    expect(out.said.some((line) => line.startsWith("fillText"))).toBe(false);
    expect((await drawing("BI /W 8 /H 8 /F /CCF /BPC 1 ID \u0001\u0002 EI Q 0 0 10 10 re f")).partial).toBe(true);
  });
  it("comes through nonsense", async () => {
    for (const content of ["(never closed", "<< /A [ 1 2", "Q Q Q 1 0 0 RG", "/Nothing Do /F2 9 Tf (x) Tj", "[[[[", "1e5 -- 4 re f )>>", "BI ID", `${"q ".repeat(500)}`]) await expect(drawing(content)).resolves.toBeDefined();
    const deep = new Reader(new TextEncoder().encode("[".repeat(5000)));
    expect(() => deep.next()).not.toThrow();
  });
  it("reads strings, names and numbers as PDFs write them", () => {
    const all = (words: string) => { const read = new Reader(new TextEncoder().encode(words)), out = []; for (let one = read.next(); one !== undefined; one = read.next()) out.push(one instanceof Uint8Array ? Buffer.from(one).toString("latin1") : one); return out; };
    expect(all("(a\\051 \\(b\\) (c)\\\nd) <4 1 42> /A#20B -.5 +3 % remark\n true")).toEqual(["a) (b) (c)d", "AB", { name: "A B" }, -.5, 3, true]);
  });
  it("reads a font's own table, and letters by their names", () => {
    const { map, bytes } = toUnicode("1 begincodespacerange <0000> <FFFF> endcodespacerange 1 beginbfchar <0003> <0020> endbfchar 2 beginbfrange <0010> <0012> <0041> <0020> <0021> [<00660069> <00E9>] endbfrange");
    expect([bytes, map.get(3), map.get(0x12), map.get(0x20), map.get(0x21)]).toEqual([2, " ", "C", "fi", "é"]);
    expect(["A", "eacute", "uni20AC", "one.alt", "g123"].map(namedGlyph)).toEqual(["A", "é", "€", "1", ""]);
  });
  it("opens a black and white scan as office scanners pack it, and comes through a broken one", () => {
    // Made by libtiff: 16 by 8 dots, a dark box from 5, 2 to 10, 5.
    const packed = Uint8Array.from(Buffer.from("ce17fe38008008", "hex")), rows = unfax(packed, 16, 8), all = "1".repeat(16);
    expect(Array.from({ length: 8 }, (_, y) => ((rows[y * 2] ?? 0) * 256 + (rows[y * 2 + 1] ?? 0)).toString(2).padStart(16, "0"))).toEqual([all, all, ...Array.from({ length: 4 }, () => "1111100000011111"), all, all]);
    expect(unfax(packed.subarray(0, 2), 16, 8)).toHaveLength(16);
    expect(unfax(Uint8Array.from({ length: 200 }, (_, i) => i * 37), 300, 50)).toHaveLength(38 * 50);
  });
  it("undoes how rows are packed, and turns a black and white scan to greys", () => {
    expect([...unpredict(Uint8Array.of(1, 5, 1, 1, 2, 1, 1, 1), 15, 1, 8, 3)]).toEqual([5, 6, 7, 6, 7, 8]);
    const dots = toDots(Uint8Array.of(0b10100000, 0b01000000), { w: 3, h: 2, bits: 1, space: SPACES.gray, decode: [] });
    expect([...dots?.rgba ?? []].filter((_, i) => i % 4 === 0)).toEqual([255, 0, 255, 0, 255, 0]);
    expect(toDots(new Uint8Array(), { w: 90_000, h: 90_000, bits: 1, space: SPACES.gray, decode: [] })).toBeUndefined();
  });
});
