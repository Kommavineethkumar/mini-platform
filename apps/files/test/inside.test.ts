// Names from what is inside (Labs): which names are weak, what each kind of file says it is, and how it is written.
import { describe, expect, it } from "vitest";
import { dayInName, findDay, writeDay } from "../src/inside/dates";
import { calm, mailWords, usable, whatIsInside, withOldName, type Found } from "../src/inside/inside";
import { pdfTitle } from "../src/inside/pdf";
import { photoTaken } from "../src/inside/photo";
import { learnStyle, safeWords, suggest } from "../src/inside/style";
import { isWeak, withoutCopyMarks } from "../src/inside/weak";

const bytes = (text: string) => new TextEncoder().encode(text);
const inside = (name: string, text: string | Uint8Array, whole = true) => whatIsInside(name, typeof text === "string" ? bytes(text) : text, whole);
const title = (name: string, text: string) => inside(name, text)?.title;

describe("weak names", () => {
  it.each(["scan0012.txt", "Scan_0012.pdf", "Untitled 3.md", "IMG_2034.jpg", "DSC_0045.JPG", "_MG_1234.jpg", "document(4).csv", "Document1.txt", "New Text Document (2).txt", "copy.md", "Copy of document.md", "new file.txt",
    "12345.pdf", "7f3a9c2e-1b4d-4e8a-9f00-1a2b3c4d5e6f.pdf", "3fa85f64b2.json", "a8f3k29xq1z.txt", "PXL_20260314_103211.jpg", "20260314_103211.jpg", "IMG-20260314-WA0003.jpg", "P1010023.JPG", "Scan 2026-03-14.pdf", "Unbenannt.txt", "sin título 2.md", "download (3).html", "message (2).eml", "a.txt", "-.txt"])("%s says nothing", (name) => expect(isWeak(name)).toBe(true));
  it.each(["README.md", "index.html", "Lease renewal.md", "acme invoice (2).pdf", "2026-03-14.md", "2026.csv", "COVID19 rules.md", "NW-104 brief.md", "notes.md", "Q3 budget.csv", "Q3FY26.csv", "Screenshot 2026-03-14 at 10.32.11.png", "scan of passport form.pdf", "Photo day plan.md", "b12-c34.md", ".env", "明細.txt", "Café.md", "invoice 1042.txt", "letter.txt", "package.json", "IMG harbour.jpg"])("%s is left alone", (name) => expect(isWeak(name)).toBe(false));
  it("never calls a folder or a link weak", () => { expect(isWeak("untitled", "dir")).toBe(false); expect(isWeak("untitled", "symlink")).toBe(false); });
  it("looks under the marks of a second copy", () => expect(["plan (2)", "plan - Copy", "plan copy 3", "Copy of plan", "photocopy"].map(withoutCopyMarks)).toEqual(["plan", "plan", "plan", "plan", "photocopy"]));
});

describe("days", () => {
  it("reads the ways people write them, and not one that could be two days", () => {
    const iso = (text: string) => { const found = findDay(text); return found && writeDay(found.day, { order: "ymd", sep: "-" }); };
    expect(["14 March 2026", "March 14, 2026", "14th Mar 2026", "Sat, 14 Mar 2026 10:32:11 +0100", "2026/3/14", "14.03.2026", "03/14/2026", "14 de marzo de 2026", "14. März 2026", "on 2026-03-14 at noon"].map(iso)).toEqual(Array(10).fill("2026-03-14"));
    expect(["03/04/2026", "31 February 2026", "14 Harbour 2026", "2026-13-40", "call 020 7946 0123", "v1.2.2026"].map(iso)).toEqual(Array(6).fill(undefined));
  });
  it("finds the day and time a camera put in a name", () => {
    expect(dayInName("PXL_20260314_103211")).toMatchObject({ day: { y: 2026, m: 3, d: 14 }, time: { h: 10, min: 32, s: 11 }, packed: true });
    expect(dayInName("Scan 2026-03-14")).toMatchObject({ packed: false });
    expect(dayInName("1234567890")).toBeUndefined();
  });
});

describe("what a file says it is", () => {
  it("Markdown: its front matter, then its first heading, never one inside code or one that says nothing", () => {
    expect(inside("a.md", "---\ntitle: \"Harbour launch plan\"\ndate: 2026-03-14\n---\n# Other")).toMatchObject({ title: "Harbour launch plan", from: "Title in the file", day: { d: 14 } });
    expect(inside("a.md", "\n\n# The *harbour* [launch](https://x.example) 🚢 ##\ntext")).toMatchObject({ title: "The harbour launch", from: "Heading in the file" });
    expect(title("a.md", "Harbour launch\n===\n")).toBe("Harbour launch");
    expect(title("a.md", "```sh\n# install things\n```\n")).toBeUndefined();
    expect(title("a.md", "# Untitled\n\n## Costs and people\n")).toBeUndefined();
    expect(title("a.md", "# Introduction\n")).toBeUndefined();
  });
  it("text: a line like a title, and not a sentence, a list, a log or code", () => {
    expect(inside("a.txt", "Opening checklist\n\n- lights")).toMatchObject({ title: "Opening checklist", from: "First line" });
    expect(title("a.txt", "QUARTERLY REPORT FOR THE BBC\n\nSales went up.")).toBe("Quarterly Report for the BBC");
    for (const prose of ["milk\neggs\nbread", "I went to the harbour today and it was cold, so we came home early.", "2026-03-14 10:32:11 INFO started", "const x = 3;\n", "[core]\nname = 1", "{\"a\": 1}", "name,phone\n", "Hello,\n\nthank you", "Hi there!\n", "***\n---\n", "12 34 56"]) expect(title("a.txt", prose), prose).toBeUndefined();
  });
  it("an invoice: who it is from, what it is, its day and number", () => {
    const text = "ACME SUPPLIES LTD\n12 Harbour Road\nTel: 020 7946 0123\n\nINVOICE\n\nInvoice number: AC-1042\nInvoice date: 14 March 2026\nTotal 220.00\n";
    expect(inside("scan.txt", text)).toEqual({ title: "Acme Supplies invoice", from: "Who it is from", day: { y: 2026, m: 3, d: 14 }, dayFrom: "the invoice date", number: "AC-1042" });
    expect(title("scan.txt", "Receipt\nReceipt no: 88\nFrom: Bay Bakery\n")).toBe("Bay Bakery receipt");
    expect(title("scan.md", "# Invoice\n\n**From:** Bay Bakery\n")).toBe("Bay Bakery invoice");
    expect(title("scan.txt", "Invoice\nInvoice no: 88\n")).toBe("Invoice 88");
  });
  it("a letter: its subject, else who it is to", () => {
    expect(inside("a.txt", "12 Harbour Road\n14 March 2026\n\nDear Ms Okafor,\n\nRe: Lease renewal for 4 Quay Street\n\nThank you")).toMatchObject({ title: "Lease renewal for 4 Quay Street", from: "Subject line", day: { d: 14 } });
    expect(title("a.txt", "14 March 2026\n\nDear Ms Okafor,\n\nThank you for the keys.")).toBe("Letter to Ms Okafor");
    expect(title("a.txt", "Dear Sir or Madam,\n\nThank you for the keys.")).toBeUndefined();
  });
  it("an email: its subject without Re:, decoded, and the day it was sent", () => {
    expect(inside("message.eml", "From: a@b.example\r\nSubject: Re: Fwd: =?utf-8?Q?Caf=C3=A9_order?=\r\n =?utf-8?B?IGZvciBNYXk=?=\r\nDate: Sat, 14 Mar 2026 23:50:00 -0800\r\n\r\nSubject: not this")).toMatchObject({ title: "Café order for May", day: { d: 14 }, dayWanted: "may" });
    expect(title("a.eml", "From: a\r\n\r\nSubject: only in the body")).toBeUndefined();
    expect(mailWords("=?nonsense?B?!!?= x")).toBe(" x");
  });
  it("a page, a drawing, a table and JSON", () => {
    expect(title("a.html", "<html><head><title>\n Booking confirmed &amp; paid | Hotel Mira</title></head><body><svg><title>menu</title></svg>")).toBe("Booking confirmed & paid | Hotel Mira");
    expect(title("a.html", "<body><svg><title>Menu icon thing</title></svg><h1>Tide <b>times</b></h1>")).toBe("Tide times");
    expect(title("a.svg", "<svg><title>Shop floor plan</title></svg>")).toBe("Shop floor plan");
    expect(title("a.svg", "<svg><title>Artboard 1</title></svg>")).toBeUndefined();
    expect(title("a.csv", "Team rota March,,\nName,Mon,Tue\nSam,1,2\n")).toBe("Team rota March");
    expect(title("a.csv", "Name,Mon,Tue\nSam,1,2\n")).toBeUndefined();
    expect(title("a.csv", "Email address\na\nb\n")).toBeUndefined();
    expect(title("a.json", "{\"title\":\"Harbour launch board\",\"x\":{\"title\":\"no\"}}")).toBe("Harbour launch board");
    for (const no of ["{\"x\":{\"title\":\"Harbour launch\"}}", "[{\"title\":\"Harbour\"}]", "{\"name\":\"@acme/tools\"}", "{\"name\":\"a8f3k29xq1z\"}", "{\"title\":3}", "{broken"]) expect(title("a.json", no), no).toBeUndefined();
    expect(inside("a.json", "{\"title\":\"Harbour launch board\"}", false)).toBeUndefined();
  });
  it("reads UTF-16 and old Windows text, and leaves what is not text", () => {
    expect(inside("a.txt", new Uint8Array([0xff, 0xfe, ...new Uint8Array(new Uint16Array([..."Tide times\n\n"].map((c) => c.charCodeAt(0))).buffer)]))?.title).toBe("Tide times");
    expect(inside("a.txt", new Uint8Array([...bytes("Caf"), 0xe9, ...bytes(" opening list\n\nmore text\n")]))?.title).toBe("Café opening list");
    expect(inside("a.txt", new Uint8Array([0x4c, 0x65, 0, 0, 0, 1]))).toBeUndefined();
  });
  it("takes tricks out of a title", () => {
    expect(usable("Invoice\u202Egpj.exe plan\u0000 for\u200B March")).toBe("Invoicegpj.exe plan for March");
    for (const no of ["C:\\Users\\sam\\plan", "report.docx", "https://a.example/x", "Microsoft Word - plan", "Document1", "12/34 - 5", "{{ title }}"]) expect(usable(no), no).toBeUndefined();
    expect(calm("NHS WAITING LIST")).toBe("NHS Waiting List");
  });
});

const PDF = (info: string, tail = "trailer << /Root 1 0 R /Info 7 0 R >>") => bytes(`%PDF-1.7\n3 0 obj << /Title (Chapter one of it) >> endobj\n7 0 obj << /Producer (x) ${info} >> endobj\n${tail}`);
describe("the title of a PDF", () => {
  it("reads it in the ways it is written, and only the document's own", () => {
    expect(pdfTitle([PDF("/Title (Lease \\(4 Quay St\\) caf\\351)")])).toBe("Lease (4 Quay St) café");
    expect(pdfTitle([PDF("/Title <FEFF004C0065006100730065>")])).toBe("Lease");
    expect(pdfTitle([PDF("")])).toBeUndefined();
    expect(pdfTitle([bytes("%PDF-1.4 stuff"), PDF("/Title (At the end)").slice(9)])).toBe("At the end");
    expect(pdfTitle([bytes("%PDF-1.7 <dc:title> <rdf:Alt><rdf:li xml:lang=\"x-default\">Café &amp; bar menu</rdf:li></rdf:Alt></dc:title>")])).toBe("Café & bar menu");
  });
  it("has none where the file is locked, broken or not a PDF", () => {
    expect(pdfTitle([PDF("/Title (Secret)", "trailer << /Info 7 0 R /Encrypt 9 0 R >>")])).toBeUndefined();
    expect(pdfTitle([PDF("/Title (never closed")])).toBeUndefined();
    expect(pdfTitle([PDF("/Title (Lease)").slice(9)])).toBeUndefined();
    expect(pdfTitle([new Uint8Array(0)])).toBeUndefined();
    expect(whatIsInside("scan.pdf", PDF("/Title (Microsoft Word - lease v3.docx)"), true)).toBeUndefined();
  });
});

/** A JPEG that is only its start: a JFIF part, then one with the day and a small picture. */
function jpeg(when: string, { little = true, thumb = 0 } = {}): Uint8Array {
  const tiff = new DataView(new ArrayBuffer(400 + thumb)), u16 = (at: number, v: number) => tiff.setUint16(at, v, little), u32 = (at: number, v: number) => tiff.setUint32(at, v, little);
  const entry = (at: number, tag: number, type: number, count: number, value: number) => { u16(at, tag); u16(at + 2, type); u32(at + 4, count); if (type === 3) u16(at + 8, value); else u32(at + 8, value); };
  tiff.setUint16(0, little ? 0x4949 : 0x4d4d); u16(2, 42); u32(4, 8);
  u16(8, 2); entry(10, 0x0112, 3, 1, 6); entry(22, 0x8769, 4, 1, 60); u32(34, thumb ? 120 : 0);
  u16(60, 1); entry(62, 0x9003, 2, 20, 90);
  for (const [i, c] of [...when].entries()) tiff.setUint8(90 + i, c.charCodeAt(0));
  if (thumb) { u16(120, 2); entry(122, 0x0201, 4, 1, 160); entry(134, 0x0202, 4, 1, thumb); tiff.setUint16(160, 0xffd8); }
  const body = new Uint8Array(tiff.buffer), length = body.length + 8;
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 6, 1, 2, 3, 4, 0xff, 0xe1, length >> 8, length & 255, 0x45, 0x78, 0x69, 0x66, 0, 0, ...body, 0xff, 0xda, 0, 2]);
}
describe("when a photo was taken", () => {
  it("reads it in both byte orders, with the camera's small picture and how it is turned", () => {
    for (const little of [true, false]) {
      const taken = photoTaken(jpeg("2026:03:14 10:32:11", { little, thumb: 200 }));
      expect(taken).toMatchObject({ day: { y: 2026, m: 3, d: 14 }, time: { h: 10, min: 32, s: 11 }, thumb: { turn: 90 } });
      expect(taken?.thumb?.bytes.length).toBe(200);
    }
  });
  it("does not believe a clock that was never set", () => { for (const when of ["2000:01:01 00:00:07", "0000:00:00 00:00:00", "2026:02:31 10:00:00", "not a date at all..", "1970:01:01 00:00:00"]) expect(photoTaken(jpeg(when))?.day, when).toBeUndefined(); });
  it("answers for any bytes, cut or changed, without an error or a long wait", () => {
    const good = jpeg("2026:03:14 10:32:11", { thumb: 200 });
    let seed = 7;
    const random = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const from = performance.now();
    for (let cut = 0; cut < good.length; cut++) photoTaken(good.subarray(0, cut));
    for (let i = 0; i < 4000; i++) { const bad = good.slice(); for (let k = 0; k < 6; k++) bad[random(260)] = random(256); photoTaken(bad); }
    // A directory that points at itself, and one that says it is endless.
    const loop = good.slice(); loop.set([8, 0, 0, 0], 20 + 34); photoTaken(loop);
    const long = good.slice(); long.set([0xff, 0xff], 20 + 8); photoTaken(long);
    expect(performance.now() - from).toBeLessThan(2000);
  });
});

describe("how a folder writes its names", () => {
  it("learns the words, the capitals and where the day is, from good names only", () => {
    expect(learnStyle(["2026-01-09 harbour rent.pdf", "2026-02-03 bay bakery invoice.pdf", "IMG_2034.jpg", "scan_0012.txt", "README.md"])).toEqual({ sep: " ", words: "lower", day: "lead", form: { order: "ymd", sep: "-" }, join: " ", like: "2026-01-09 harbour rent" });
    expect(learnStyle(["Harbour_Rent_2026.01.19.pdf", "Bay_Bakery_2026.02.03.pdf"])).toMatchObject({ sep: "_", words: "title", day: "end", form: { order: "ymd", sep: "." }, join: "_" });
    expect(learnStyle(["19-01-2026 - Harbour rent.pdf", "23-02-2026 - Bay bakery.pdf", "03-04-2026 - Quay.pdf"])).toMatchObject({ day: "lead", form: { order: "dmy", sep: "-" }, join: " - " });
    expect(learnStyle(["2026-01 rent.pdf", "2026-02 rent.pdf"])).toMatchObject({ day: "lead", form: { order: "ym", sep: "-" } });
    expect(learnStyle(["harbour-launch-plan.md", "team-rota.csv"])).toMatchObject({ sep: "-", words: "lower", day: "none", join: "-" });
  });
  it("says nothing was learned from one name or from names that disagree", () => {
    expect(learnStyle(["harbour-launch.md"]).like).toBeUndefined();
    expect(learnStyle(["harbour-launch.md", "Team Rota.csv", "Bay_bakery.md"])).toMatchObject({ sep: " ", words: "start" });
  });
});

const day = { y: 2026, m: 3, d: 14 };
const names = (folder: string[], found: Record<string, Found>) => {
  const items = Object.keys(found).map((name) => ({ path: `Desk/${name}`, name, kind: "file" }));
  return suggest(items, new Map(items.map(({ path, name }) => [path, found[name] ?? ""])), new Map([["Desk", [...folder, ...Object.keys(found)]]]));
};
const stems = (folder: string[], found: Record<string, Found>) => names(folder, found).all.map((one) => one.stem);
const acme: Found = { title: "Acme Supplies invoice", from: "Who it is from", day, dayFrom: "the invoice date", number: "1042" };
const photo = (s: number, min = 32): Found => ({ from: "Date the photo was taken", day, dayWanted: "must", time: { h: 10, min, s } });

describe("the names offered", () => {
  it("are written like the others there", () => {
    expect(names(["2026-01-09 harbour rent.pdf", "2026-02-03 bay bakery.pdf"], { "scan1.txt": acme })).toMatchObject({ like: "2026-01-09 harbour rent", all: [{ stem: "2026-03-14 acme supplies invoice", ending: ".txt", why: "Who it is from, and the invoice date" }] });
    expect(names(["Harbour rent.pdf", "Bay bakery.pdf"], { "scan1.txt": acme }).all[0]).toMatchObject({ stem: "Acme Supplies invoice", why: "Who it is from" });
    expect(stems(["harbour-rent.pdf", "bay-bakery.pdf"], { "scan1.txt": { title: "Sam’s list: tea, milk & eggs", from: "" } })).toEqual(["sams-list-tea-milk-&-eggs"]);
    expect(stems(["Harbour_Rent_2026.01.19.pdf", "Bay_Bakery_2026.02.03.pdf"], { "scan1.txt": acme })).toEqual(["Acme_Supplies_Invoice_2026.03.14"]);
  });
  it("move a day the title already has, and never say it twice", () => {
    const meeting: Found = { title: "Team meeting on 14 March 2026", from: "Heading in the file" };
    expect(stems(["2026-01-09 rent.pdf", "2026-02-03 tax.pdf"], { "note.md": meeting })).toEqual(["2026-03-14 team meeting"]);
    expect(stems([], { "note.md": meeting })).toEqual(["Team meeting on 14 March 2026"]);
    expect(stems([], { "a.eml": { title: "Tides 14 March 2026", from: "", day, dayWanted: "may" } })).toEqual(["2026-03-14 Tides"]);
  });
  it("tell alike ones apart by what differs, and never take a name that is there", () => {
    expect(stems([], { "IMG_1.jpg": photo(11), "IMG_2.jpg": photo(48), "IMG_3.jpg": photo(5, 40) })).toEqual(["2026-03-14 10.32.11", "2026-03-14 10.32.48", "2026-03-14 10.40"]);
    expect(stems([], { "scan1.txt": { ...acme, day: { ...day, d: 2 } }, "scan2.txt": acme })).toEqual(["2026-03-02 Acme Supplies invoice", "2026-03-14 Acme Supplies invoice"]);
    expect(stems(["Tide Times.md", "Tide times 2.md"], { "1.md": { title: "Tide times", from: "" }, "doc.md": { title: "Tide times", from: "" } })).toEqual(["Tide times 3", "Tide times 4"]);
    expect(stems([], { "a (1).txt": { title: "Tide times", from: "" }, "a.md": { title: "Tide times", from: "" } })).toEqual(["Tide times", "Tide times"]);
  });
  it("keep the order of files that are counted, and the day a scan already had", () => {
    expect(stems([], { "01.md": { title: "The harbour", from: "" }, "02.md": { title: "The storm", from: "" }, "03.md": { title: "Home", from: "" } })).toEqual(["01 The harbour", "02 The storm", "03 Home"]);
    expect(withOldName("Scan 2026-03-14.pdf", { title: "Lease", from: "Title of the PDF" })).toMatchObject({ title: "Lease", day, dayWanted: "must" });
    expect(withOldName("VID_20260314_103211.mp4", undefined)).toMatchObject({ from: "Date in the old name", time: { h: 10 } });
    expect(withOldName("scan.pdf", undefined)).toBeUndefined();
  });
  it("keep a photo and its raw file, or a scan and its text, together", () => {
    const items = ["IMG_1.CR2", "IMG_1.jpg", "scan7.pdf", "scan7.txt", "document.pdf", "document.md"].map((name) => ({ path: name, name, kind: "file" }));
    const { all } = suggest(items, new Map<string, Found | string>([["IMG_1.CR2", "no"], ["IMG_1.jpg", photo(11)], ["scan7.pdf", "no"], ["scan7.txt", { title: "Lease", from: "First line" }], ["document.pdf", "no"], ["document.md", { title: "Tide times", from: "" }]]), new Map([["", items.map((one) => one.name)]]));
    expect(all.map((one) => one.stem)).toEqual(["2026-03-14 10.32", "2026-03-14 10.32", "Lease", "Lease", undefined, "Tide times"]);
    expect(all[0]?.why).toBe("Goes with “IMG_1.jpg”");
  });
  it("are safe on any disk, not too long, and never one Files keeps closed", () => {
    expect(safeWords("a/b\\c: \"d\" <e>? f*|g...")).toBe("a-b-c - d e f g");
    const [long] = stems([], { "scan.txt": { title: "The long and winding minutes of the harbour committee and the people who came to it in March", from: "" } });
    expect(long).toBe("The long and winding minutes of the harbour committee");
    expect(stems([], { "a.txt": { title: "CON", from: "" }, "b.txt": { title: "Credentials", from: "" }, "c.key": { title: "Door codes", from: "" } })).toEqual([undefined, "Credentials", undefined]);
  });
});
