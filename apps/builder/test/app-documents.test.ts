// @vitest-environment happy-dom
// What Mini's script for documents shows of a Word, an Excel and a PowerPoint file in a made app (ui/filetext/src/show), and that
// nothing in a file is ever more than text or a picture. A PDF needs a browser to be drawn.
import { afterEach, describe, expect, it, vi } from "vitest";
import { show } from "../../../ui/filetext/src/show/index";
import { pictureType } from "../../../ui/filetext/src/show/office";
import { zipFiles } from "../src/core/zip";

const W = 'xmlns:w="w" xmlns:a="a" xmlns:r="r" xmlns:wp="wp" xmlns:p="p"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const rels = (...of: [id: string, type: string, target: string][]) => `<Relationships>${of.map(([i, t, to]) => `<Relationship Id="${i}" Type="${REL}/${t}" Target="${to}"/>`).join("")}</Relationships>`;
const p = (text: string, props = "") => `<w:p><w:pPr>${props}</w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
const li = (text: string, list: number, level = 0) => p(text, `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${list}"/></w:numPr>`);
const blip = (id: string, alt: string) => `<w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" descr="${alt}"/><a:blip r:embed="${id}"/></wp:inline></w:drawing></w:r></w:p>`;
const GIF = "GIF89a, then the rest";

let near: (() => void)[] = [];
class Near { constructor(private fn: (seen: unknown[]) => void) {} observe(target: Element) { near.push(() => this.fn([{ target, isIntersecting: true }])); } unobserve() {} disconnect() {} }
vi.stubGlobal("IntersectionObserver", Near);
afterEach(() => { near = []; document.body.replaceChildren(); });

const settle = () => new Promise((r) => setTimeout(r, 20));
async function open(name: string, files: Record<string, string> | Uint8Array) {
  const into = document.createElement("div");
  document.body.append(into);
  let said = "";
  const shown = show({ name, bytes: files instanceof Uint8Array ? files : zipFiles(files), into, fail: (w) => { said = w; } });
  await vi.waitFor(() => { if (!said && !into.querySelector(".end")) throw new Error("not yet"); });
  const all = (css: string) => [...into.querySelectorAll(css)];
  return { into, shown, all, said: () => said, words: (css: string) => all(css).map((e) => e.textContent) };
}

describe("a Word file", () => {
  const doc = (body: string, more: Record<string, string> = {}) => ({ "word/document.xml": `<w:document ${W}><w:body>${body}</w:body></w:document>`, ...more });

  it("keeps its headings, its lists with their numbers, its tables and its pictures, in their order", async () => {
    const v = await open("checklist.docx", doc(
      p("Move in", '<w:pStyle w:val="Heading1"/>') + p("Ask for the keys.") + li("Book the van", 1) + li("Two boxes", 1, 1) + li("Label it all", 1) + p("Tape", '<w:pStyle w:val="ListBullet"/>')
      + "<w:tbl><w:tr><w:tc>" + p("Room") + "</w:tc><w:tc>" + p("Boxes") + "</w:tc></w:tr><w:tr><w:tc>" + p("Kitchen") + "</w:tc><w:tc>" + p("12") + "</w:tc></w:tr></w:tbl>" + blip("r1", "The desk"),
      {
        "word/numbering.xml": `<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`,
        "word/styles.xml": `<w:styles ${W}><w:style w:styleId="ListBullet"><w:pPr><w:numPr><w:numId w:val="2"/></w:numPr></w:pPr></w:style></w:styles>`,
        "word/_rels/document.xml.rels": rels(["r1", "image", "media/desk.gif"]), "word/media/desk.gif": GIF,
      }));
    expect(v.said()).toBe("");
    expect(v.words("h3")).toEqual(["Move in"]);
    expect(v.words("li")).toEqual(["1.Book the van", "•Two boxes", "2.Label it all", "•Tape"]);
    expect(v.words("tr")).toEqual(["RoomBoxes", "Kitchen12"]);
    expect(v.words("td.n")).toEqual(["12"]);
    const img = v.all("img")[0] as HTMLImageElement;
    expect([img.alt, img.getAttribute("src")]).toEqual(["The desk", null]);
    near.forEach((fn) => fn());
    await settle();
    expect(img.src).toMatch(/^blob:/);
    v.shown.end();
    expect(v.into.childNodes.length).toBe(0);
  });

  it("shows what is written like a page as words, and leaves out a picture that is none", async () => {
    const v = await open("a.docx", doc(p("&lt;img src=x onerror=hit()&gt;&lt;script&gt;hit()&lt;/script&gt;") + blip("r1", "&lt;b&gt;") + blip("r2", "away"), {
      "word/_rels/document.xml.rels": `<Relationships><Relationship Id="r1" Type="${REL}/image" Target="media/a.svg"/><Relationship Id="r2" Type="${REL}/image" Target="https://example.com/a.png" TargetMode="External"/></Relationships>`,
      "word/media/a.svg": "<svg xmlns='http://www.w3.org/2000/svg' onload='hit()'/>",
    }));
    expect(v.words(".paper p")[0]).toBe("<img src=x onerror=hit()><script>hit()</script>");
    expect(v.all("script,a,iframe,object").length).toBe(0);
    near.forEach((fn) => fn());
    await settle();
    expect(v.all("img").length).toBe(0);
  });
});

describe("an Excel file", () => {
  const sheet = (rows: string) => `<worksheet><sheetData>${rows}</sheetData></worksheet>`;
  const c = (at: string, v: string, style = 0) => `<c r="${at}" s="${style}"><v>${v}</v></c>`;
  const t = (at: string, v: string) => `<c r="${at}" t="inlineStr"><is><t>${v}</t></is></c>`;
  it("shows a sheet at a time, with days, times, shares and money the way they are written, and no hidden sheet", async () => {
    const v = await open("costs.xlsx", {
      "xl/workbook.xml": `<workbook xmlns:r="r"><sheets><sheet name="Costs" r:id="r1"/><sheet name="Not for you" state="hidden" r:id="r3"/><sheet name="Team" r:id="r2"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": rels(["r1", "worksheet", "worksheets/sheet1.xml"], ["r2", "worksheet", "worksheets/sheet2.xml"], ["r3", "worksheet", "worksheets/sheet3.xml"]),
      "xl/styles.xml": `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="[$$-409]#,##0.00"/><numFmt numFmtId="165" formatCode="&quot;about &quot;0"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="9"/><xf numFmtId="164"/><xf numFmtId="20"/></cellXfs></styleSheet>`,
      "xl/worksheets/sheet1.xml": sheet(`<row r="1">${t("A1", "Item")}${t("B1", "Day")}</row><row r="2">${t("A2", "Chair")}${c("B2", "46095", 1)}${c("C2", "0.25", 2)}${c("D2", "1234.5", 3)}${c("E2", "0.604166666", 4)}${c("F2", "0.30000000000000004")}</row>`),
      "xl/worksheets/sheet2.xml": sheet(`<row r="1">${t("A1", "Ben")}</row>`), "xl/worksheets/sheet3.xml": sheet(`<row r="1">${t("A1", "Secret")}</row>`),
    });
    expect(v.said()).toBe("");
    const cells = v.words("td");
    expect(cells[0]).toBe("Chair");
    expect(cells[1]).toBe(new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(Date.UTC(2026, 2, 14)));
    expect([cells[2], cells[3]]).toEqual(["25%", "$1,234.50"]);
    expect(cells[4]).toMatch(/^(2:30.PM|14:30)$/);
    expect(cells[5]).toBe("0.3");
    expect(v.into.textContent).not.toContain("Secret");
    expect(v.words(".tabs button")).toEqual(["Costs", "Team"]);
    const hidden = () => v.all(".paper").map((e) => (e as HTMLElement).hidden);
    expect(hidden()).toEqual([false, true]);
    (v.all(".tabs button")[1] as HTMLElement).click();
    expect(hidden()).toEqual([true, false]);
    expect(v.all(".tabs button").map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "true"]);
  });
});

describe("a PowerPoint file", () => {
  it("shows each slide on its own, with its title, its words and its notes", async () => {
    const box = (text: string, type = "") => `<p:sp><p:nvSpPr><p:nvPr>${type ? `<p:ph type="${type}"/>` : ""}</p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp>`;
    const slide = (inner: string) => `<p:sld ${W}><p:cSld><p:spTree>${inner}</p:spTree></p:cSld></p:sld>`;
    const v = await open("plan.pptx", {
      "ppt/presentation.xml": `<p:presentation ${W}><p:sldIdLst><p:sldId r:id="r1"/><p:sldId r:id="r2"/></p:sldIdLst></p:presentation>`,
      "ppt/_rels/presentation.xml.rels": rels(["r1", "slide", "slides/slide1.xml"], ["r2", "slide", "slides/slide2.xml"]),
      "ppt/slides/slide1.xml": slide(box("Quarter plan", "title") + box("Open the desk area")), "ppt/slides/slide2.xml": slide(box("Photos", "title")),
      "ppt/slides/_rels/slide1.xml.rels": rels(["n1", "notesSlide", "../notesSlides/n1.xml"]),
      "ppt/notesSlides/n1.xml": `<p:notes ${W}><p:cSld><p:spTree>${box("Thank Ben", "body")}</p:spTree></p:cSld></p:notes>`,
    });
    expect(v.said()).toBe("");
    expect(v.words(".paper")).toEqual(["Slide 1Quarter planOpen the desk areaNotes: Thank Ben", "Slide 2Photos"]);
    expect(v.words("h3")).toEqual(["Quarter plan", "Photos"]);
  });
});

describe("a file that cannot be shown", () => {
  const text = (s: string) => new TextEncoder().encode(s);
  it.each<[string, Record<string, string> | Uint8Array, RegExp]>([
    ["empty.pdf", text(""), /^This file is empty\.$/],
    ["not.pdf", text("<script>hit()</script>"), /damaged/],
    ["fake.docx", text("PK, or so it says"), /damaged/],
    ["old.docx", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), /older format or protected/],
    ["macro.docx", { "[Content_Types].xml": "<Types ContentType='application/vnd.ms-word.document.macroEnabled.main+xml'/>", "word/document.xml": "<w:document xmlns:w='w'/>" }, /macros/],
    // No worker, no PDF: it is never read on the page's own thread.
    ["a.pdf", text("%PDF-1.7"), /can't be shown here/],
  ])("%s says why, in a sentence", async (name, bytes, why) => {
    const v = await open(name, bytes);
    expect(v.said()).toMatch(why);
    expect(v.into.childNodes.length).toBe(0);
  });

  it("is told by its first bytes when it calls itself a picture", () => {
    expect([[0x89, 0x50, 0x4e, 0x47, 13, 10], [0xff, 0xd8, 0xff], [...text("GIF89a")], [...text("RIFF1234WEBP")], [...text("BM")], [...text("<svg>")], []].map((b) => pictureType(new Uint8Array(b)))).toEqual(["image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp", "", ""]);
  });
});
