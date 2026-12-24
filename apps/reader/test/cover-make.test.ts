// Cover details in a PDF (Labs): the covered copy, from the PDF to the finished bytes, with the Reader's own pdf.js at both ends.
import { describe, expect, it } from "vitest";
import type { Cover } from "../src/cover/covers";
import { barsFor } from "../src/cover/covers";
import { mentions } from "../src/cover/finders";
import { coveredName, extrasOf, extrasWords, makeCopy, StillThere, type Job, type Made, type Studio } from "../src/cover/make";
import { needle } from "../src/cover/match";
import type { PageWords, Word } from "../src/cover/page";
import { leaksIn, thingsIn } from "../src/cover/pdf/check";
import { unpacked } from "../src/cover/pdf/content";
import { plainJpeg } from "../src/cover/pdf/copy";
import { blank, fewColours, solid } from "../src/cover/pack";
import { readWords } from "../src/cover/read";
import { Stream } from "../../files/src/pdfpages/pdf/objects";
import { HELV, must, onePage, pdfOf, stream, type Body } from "./cover-kit";
import { openBytes } from "./pdf-node";

const ann = must(needle("Hanna Berg"));
const studio = (o: { unseen?: (w: Word) => boolean; flat?: boolean } = {}): Studio => ({
  picture: async (p) => ({ w: p.width, h: p.height, unseen: new Set(p.words.filter(o.unseen ?? (() => false))), picture: { w: 2, h: 2, bytes: Uint8Array.of(0, 0, 0, 0), jpeg: false, colours: Uint8Array.of(255, 255, 255) } }),
  unseen: async (p) => new Set(p.words.filter(o.unseen ?? (() => false))),
  reopen: async (b) => { const d = await openBytes(b); return { pages: d.numPages, words: (n) => readWords(d, n), flat: async () => o.flat !== false, close: () => {} }; },
});
async function pagesOf(bytes: Uint8Array): Promise<PageWords[]> { const d = await openBytes(bytes), out: PageWords[] = []; for (let n = 1; n <= d.numPages; n++) out.push(await readWords(d, n)); return out; }
const everywhere = (pages: PageWords[], name: string): Cover[] => pages.flatMap((p) => mentions(p, must(needle(name))).map((m, i) => ({ id: `${p.page}.${i}`, page: p.page, how: "name" as const, text: m.text, rects: barsFor(p, m.glyphs) })));
async function make(bytes: Uint8Array, name: string, more: Partial<Job> = {}): Promise<{ made: Made; words: string[] }> {
  const pages = await pagesOf(bytes), made = await makeCopy({ pages, covers: everywhere(pages, name), bytes, chapters: [], studio: studio(), step: () => {}, stop: () => false, ...more });
  return { made, words: (await pagesOf(made.bytes)).map((p) => p.words.map((w) => w.text).join(" ")) };
}
const text = (b: Uint8Array) => Buffer.from(b).toString("latin1");
const inflated = (b: Uint8Array): string[] => { const { things, get } = thingsIn(b); return things.flatMap(({ value }) => { const body = value instanceof Stream ? unpacked(get, value) : null; return body ? [text(body.bytes)] : []; }); };
/** Pages that share one list of things, as many programs write them. */
const pages = (programs: string[], things: string, more: Body[] = [], page = ""): Uint8Array => pdfOf(["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Count ${programs.length} /Kids [${programs.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] /MediaBox [0 0 595 842] /Resources ${things} >>`, HELV,
  ...programs.flatMap((p, i): Body[] => [`<< /Type /Page /Parent 2 0 R /Contents ${5 + i * 2} 0 R ${i ? page : ""} >>`, stream("", p)]), ...more]);

describe("the covered copy", () => {
  it("has the words that may stay, a mark for what is gone, and nothing else of the file", async () => {
    const bytes = onePage("BT /F1 12 Tf 50 700 Td (Rent for Hanna Berg in May) Tj 0 -20 Td (Han) Tj (na B) Tj (erg signed) Tj ET", ["<< /Title (Hanna Berg) /Author (Hanna Berg) >>", "<< /Type /Annot /Subtype /Text /Rect [0 0 9 9] /Contents (ask Hanna Berg) >>", stream("/Type /EmbeddedFile", "Hanna Berg")], "/Annots [7 0 R]", "/Names << /EmbeddedFiles << /Names [(a.csv) << /Type /Filespec /EF << /F 8 0 R >> >>] >> >>", "", { info: 6, more: { 6: "<< /Title (Later) >>" } });
    expect(leaksIn(bytes, [ann]).length).toBeGreaterThan(3);
    const { made, words } = await make(bytes, "Hanna Berg");
    expect(words).toEqual(["Rent for ███ in May ███ signed"]);
    expect(leaksIn(made.bytes, [ann])).toEqual([]);
    expect(made.pictures).toEqual([1]);
    const raw = text(made.bytes);
    expect([raw.split("%%EOF").length, raw.split("startxref").length, /\/Info|\/Author|\/Prev|EmbeddedFile|Annot/.test(raw)]).toEqual([2, 2, false]);
    expect(extrasWords(extrasOf(bytes), 1)).toEqual(["the title, author and other file details", "an earlier version kept inside the file", "one comment", "one attached file", "one bookmark"]);
  });
  it("writes an untouched page out again with only what that page uses", async () => {
    const image = (mark: string) => stream("/Type /XObject /Subtype /Image /Width 4 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8", mark), form = stream("/Type /XObject /Subtype /Form /BBox [0 0 99 99] /Resources << /Font << /F1 3 0 R >> >>", "BT /F1 9 Tf (Hanna Berg) Tj ET");
    const bytes = pages(["/Secret Do BT /F1 12 Tf 50 700 Td (Hanna Berg) Tj ET /Note Do", "% Hanna Berg wrote this\n/Plain Do /Span << /ActualText (kept) >> BDC BT /F1 12 Tf 50 700 Td (Second sheet) Tj ET EMC"], "<< /Font << /F1 3 0 R >> /XObject << /Secret 8 0 R /Plain 9 0 R /Note 10 0 R >> >>", [image("SCRT"), image("OPEN"), form]);
    const { made, words } = await make(bytes, "Hanna Berg"), inside = inflated(made.bytes);
    expect([made.pictures, words[1]]).toEqual([[1], "Second sheet"]);
    expect([inside.some((s) => s.includes("OPEN")), inside.some((s) => s.includes("SCRT")), inside.some((s) => /ActualText|wrote this/.test(s))]).toEqual([true, false, false]);
  });
  it("makes a page a picture when it shares a picture with a covered part, has notes, layers, or letters that cannot be read", async () => {
    const things = "<< /Font << /F1 3 0 R >> /XObject << /P 8 0 R >> /Properties << /L 8 0 R >> >>", image = stream("/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8", "x");
    const shared = pages(["/P Do BT /F1 12 Tf 50 700 Td (Hanna Berg) Tj ET", "/P Do BT /F1 12 Tf 50 700 Td (Two) Tj ET"], things, [image]), all = await pagesOf(shared);
    const area: Cover = { id: "a", page: 1, how: "area", text: "", rects: [{ x: 0, y: 800, w: 50, h: 40 }] };
    expect((await make(shared, "Hanna Berg")).made.pictures).toEqual([1]);
    expect((await make(shared, "Hanna Berg", { covers: [...everywhere(all, "Hanna Berg"), area] })).made).toMatchObject({ pictures: [1, 2], also: [2] });
    const first = "BT /F1 12 Tf 50 700 Td (Hanna Berg) Tj ET";
    expect((await make(pages([first, "/OC /L BDC BT /F1 12 Tf (Two) Tj ET EMC"], things, [image]), "Hanna Berg")).made.also).toEqual([2]);
    expect((await make(pages([first, "BT /F1 12 Tf (Two) Tj ET"], things, ["<< /Type /Annot /Subtype /FreeText /Rect [0 0 9 9] /Contents (Hi) >>"], "/Annots [8 0 R]"), "Hanna Berg")).made.also).toEqual([2]);
    expect((await make(pages([first, "BT /F1 12 Tf (Two) Tj ET what is this"], things, [image]), "Hanna Berg")).made.also).toEqual([2]);
  });
  it("does not copy a font whose letters are numbered by the order the covered page used them in", async () => {
    // Codes 1, 2, 3… for H a n B e r g T w o: the numbers alone would spell the name.
    const order = [..."Han Berg", "T", "w", "o"].filter((c, i, a) => a.indexOf(c) === i), code = (s: string) => `<${[...s].map((c) => (order.indexOf(c) + 1).toString(16).padStart(4, "0")).join("")}>`;
    const map = stream("", `1 begincodespacerange <0000> <FFFF> endcodespacerange ${order.length} beginbfchar ${order.map((c, i) => `<${(i + 1).toString(16).padStart(4, "0")}> <${c.charCodeAt(0).toString(16).padStart(4, "0")}>`).join(" ")} endbfchar`);
    const font = (name: string, inside: string): Body[] => [map, `<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H /ToUnicode 8 0 R /DescendantFonts [<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 500 /FontDescriptor << /Type /FontDescriptor /FontName /${name} /Flags 4 ${inside} >> >>] >>`, stream("", "font")];
    const of = (name: string, inside: string) => pages([`BT /F2 12 Tf 50 700 Td ${code("Hanna Berg")} Tj ET`, `BT /F2 12 Tf 50 700 Td ${code("Two")} Tj ET`], "<< /Font << /F2 9 0 R >> >>", font(name, inside));
    const subset = await make(of("ABCDEF+Lib", "/FontFile2 10 0 R"), "Hanna Berg"), whole = await make(of("Lib", ""), "Hanna Berg");
    expect([subset.made.also, whole.made.also]).toEqual([[2], []]);
    expect(whole.words[1]).toBe("Two");
    // Of the font that did come along, only the letters the copied page writes are named.
    const maps = inflated(whole.made.bytes);
    expect(maps.find((m) => m.includes("/CMapName /C"))?.match(/<[0-9A-F]{4}> <[0-9A-F]{4}>/g)).toHaveLength(3 + 1);
  });
  it("leaves out words that were there but could not be seen, and says on which pages", async () => {
    const { made, words } = await make(onePage("BT /F1 12 Tf 50 700 Td (Hanna Berg) Tj 0 -20 Td (tulip secret) Tj ET"), "Hanna Berg", { studio: studio({ unseen: (w) => w.text === "secret" }) });
    expect([words, made.buried]).toEqual([["███ tulip"], [1]]);
  });
  it("says where a covered word still stands uncovered, and does not call that a leak", async () => {
    const bytes = onePage("BT /F1 12 Tf 50 700 Td (Hanna Berg one) Tj 0 -40 Td (Hanna Berg two) Tj ET"), all = await pagesOf(bytes), { made, words } = await make(bytes, "Hanna Berg", { covers: everywhere(all, "Hanna Berg").slice(0, 1) });
    expect([made.still, words]).toEqual([[{ text: "Hanna Berg", pages: [1] }], ["███ one Hanna Berg two"]]);
  });
  it("hands nothing out when a bar is not there, or when the words are", async () => {
    const bytes = onePage("BT /F1 12 Tf 50 700 Td (Hanna Berg) Tj ET");
    await expect(make(bytes, "Hanna Berg", { studio: studio({ flat: false }) })).rejects.toBeInstanceOf(StillThere);
    const base = studio(), leaky: Studio = { ...base, reopen: async (b, c) => { const open = await base.reopen(b, c), had = (await pagesOf(bytes))[0] as PageWords; return { ...open, words: async () => had }; } };
    await expect(make(bytes, "Hanna Berg", { studio: leaky })).rejects.toBeInstanceOf(StillThere);
    const marked: Studio = { ...base, picture: async (p, c) => { const d = await base.picture(p, c); return { ...d, picture: { w: 2, h: 2, jpeg: true, bytes: Uint8Array.from(Buffer.from("\xff\xd8 Hanna Berg \xff\xd9", "latin1")) } }; } };
    await expect(make(bytes, "Hanna Berg", { studio: marked })).rejects.toBeInstanceOf(StillThere);
  });
  it("keeps bookmarks but those that say what was covered", async () => {
    const { made } = await make(onePage("BT /F1 12 Tf 50 700 Td (Hanna Berg) Tj ET"), "Hanna Berg", { chapters: [{ title: "Tenants", page: 1, kids: [{ title: "HANNA BERG", page: 1, kids: [{ title: "Papers", page: 1, kids: [] }] }] }] }), outline = await (await openBytes(made.bytes)).getOutline();
    expect([made.chaptersGone, outline?.map((o) => [o.title, o.items?.map((i) => i.title)])]).toEqual([1, [["Tenants", ["Papers"]]]]);
  });
  it("stops when asked to", async () => { await expect(make(onePage("BT /F1 12 Tf (Hanna Berg) Tj ET"), "Hanna Berg", { stop: () => true })).rejects.toThrow(); });
});

it("a file name that says what was covered gets another", () => {
  expect(coveredName("Statement.pdf", [ann])).toEqual({ name: "Statement (covered).pdf", changed: false });
  expect(coveredName("Lease, Hanna_Berg 2026.pdf", [ann])).toEqual({ name: "Lease, 2026 (covered).pdf", changed: true });
  expect(coveredName("hanna-berg.pdf", [ann]).name).toBe("Document (covered).pdf");
});
it("a JPEG keeps what draws it and loses who took it and where", () => {
  const seg = (m: number, s: string) => Buffer.concat([Buffer.from([0xff, m, 0, s.length + 2]), Buffer.from(s, "latin1")]), b = Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, "JFIF"), seg(0xe1, "Exif Hanna Berg"), seg(0xfe, "Hanna Berg"), seg(0xee, "Adobe"), seg(0xda, "x"), Buffer.from([1, 2, 0xff, 0xd9]), Buffer.from("Hanna Berg")]);
  expect(text(plainJpeg(new Uint8Array(b)))).toBe(`\xff\xd8${seg(0xe0, "JFIF").toString("latin1")}${seg(0xee, "Adobe").toString("latin1")}${seg(0xda, "x").toString("latin1")}\x01\x02\xff\xd9`);
});
it("tells what can be seen from what cannot, and packs few colours without loss", () => {
  const w = 20, h = 20, page = new Uint8ClampedArray(w * h * 4).fill(255), box = { x: 2, y: 2, w: 10, h: 10 };
  expect([blank(page, w, h, box, 1), blank(page, w, h, { x: 40, y: 2, w: 5, h: 5 }, 1)]).toEqual([true, true]);
  page.set([0, 90, 90], (6 * w + 6) * 4);
  expect(blank(page, w, h, box, 1)).toBe(false);
  for (let y = 2; y < 12; y++) for (let x = 2; x < 12; x++) page.set([0, 0, 0], (y * w + x) * 4);
  expect([solid(page, w, h, box, 1), solid(page, w, h, { x: 2, y: 2, w: 16, h: 10 }, 1)]).toEqual([true, false]);
  const few = must(fewColours(page));
  expect([...few.colours.subarray((few.points[0] as number) * 3, (few.points[0] as number) * 3 + 3)]).toEqual([255, 255, 255]);
  let seed = 7;
  const photo = new Uint8ClampedArray(64 * 64 * 4).map(() => { seed = (seed * 48271) % 2147483647; return seed & 255; });
  expect(fewColours(photo)).toBeNull();
});
