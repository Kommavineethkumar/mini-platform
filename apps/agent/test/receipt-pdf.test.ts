// PDF receipts. The PDFs are made up here, line by line, and read by the real pdf.js (in this thread: Node has no Worker of the browser's kind).
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type OpenPdf, PDF_ERRORS, PDF_OPTIONS, type PdfJs } from "@mini/filetext/pdf";
import * as pdfjsModule from "../../reader/vendor/pdfjs/pdf.min.mjs";
import { hasLaunch, parseLaunch } from "../src/core/launch";
import { pdfWithoutCards } from "../src/core/receipt";
import { documentFiles, pdfFile } from "../src/ui/officeText";
import { readPdfWords } from "../src/ui/pdfWords";

const pdfjs = pdfjsModule as unknown as PdfJs & { GlobalWorkerOptions: { workerSrc: string } };
pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(join(import.meta.dirname, "../../reader/vendor/pdfjs/pdf.worker.min.mjs")).href;
const here: OpenPdf = async (data) => { const t = pdfjs.getDocument({ ...PDF_OPTIONS, data }); return { doc: t.promise, end: () => void t.destroy() }; };

/** A PDF with a page for each list of lines. */
function madePdf(...pages: string[][]): string {
  const objs = ["<</Type/Catalog/Pages 2 0 R>>", `<</Type/Pages/Kids[${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}]/Count ${pages.length}>>`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
  pages.forEach((lines, i) => {
    const s = `BT /F1 12 Tf 50 780 Td 16 TL ${lines.map((l) => `(${l.replace(/[()\\]/g, "\\$&")}) Tj T*`).join(" ")} ET`;
    objs.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Contents ${5 + i * 2} 0 R>>`, `<</Length ${s.length}>>stream\n${s}\nendstream`);
  });
  let out = "%PDF-1.4\n"; const at: number[] = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj${o}endobj\n`; });
  return `${out}xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${out.length}\n%%EOF`;
}
const file = (text: string, name = "receipt.pdf") => new File([Uint8Array.from(text, (c) => c.charCodeAt(0))], name, { type: "application/pdf" });
const LINES = ["Nordlicht Home", "Date 12.12.2026   Invoice 4006381333931", "Shelf Birk .......... 199.00", "Lamp Lumi ........... 49.99", "TOTAL EUR ........... 248.99", "Paid with 4111 1111 1111 1111", "VISA ************4242", "Warranty 24 months"];

describe("the words of a PDF receipt", () => {
  it("keep what was bought and paid, and lose the card's numbers", async () => {
    const { text, cut } = await readPdfWords(file(madePdf(LINES)), 40_000, here);
    expect(cut).toBe(false);
    for (const kept of ["Nordlicht Home", "12.12.2026", "4006381333931", ".......... 199.00", "49.99", "248.99", "Warranty 24 months"]) expect(text).toContain(kept);
    expect(text).not.toMatch(/1111|4242/);
    expect(text).toContain("Paid with [card number left out]");
    expect(text).toContain("VISA [card number left out]");
  });

  it("come from every page, two files one after the other, and a broken one stops nothing", async () => {
    const [a, bad, b] = await Promise.allSettled([readPdfWords(file(madePdf(["Shop A"], ["Total 5.00"])), 40_000, here), readPdfWords(file("%PDF-1.7 and nothing else"), 40_000, here), readPdfWords(file(madePdf(["Shop B"])), 40_000, here)]);
    expect(a.status === "fulfilled" && a.value.text).toMatch(/\[Page 1\]\nShop A[\s\S]*\[Page 2\]\nTotal 5\.00/);
    expect(bad.status === "rejected" && bad.reason.message).toBe(PDF_ERRORS.damaged);
    expect(b.status === "fulfilled" && b.value.text).toContain("Shop B");
  });

  it("are none in a scan, and that says what to do instead", async () => {
    await expect(readPdfWords(file(madePdf([])), 40_000, here)).rejects.toThrow("Add a picture of the page instead.");
  });

  it("leave a list of contents, prices and long numbers that are no card's alone", () => {
    const plain = "Chapter two ........ 12\nTotal......1250\nOrder 1234 5678 9012 3456\nPhone +49 30 1234567";
    expect(pdfWithoutCards(plain)).toBe(plain);
    expect(pdfWithoutCards("card ending in 9876, Mastercard xxxx xxxx xxxx 9876")).toBe("card ending in [card number left out], Mastercard [card number left out]");
  });
});

describe("a PDF handed over by an app", () => {
  const data = Buffer.from(madePdf(LINES), "latin1").toString("base64");
  const ask = (attachments: unknown[], more = {}) => parseLaunch({ intent: "ask.agent", data: { prompt: "Sort this receipt into the right apps.", chat: "new", attachments, ...more }, from: "dev.mini.bills" });

  it("is kept to be read here, and never sends the message", () => {
    const l = ask([{ kind: "file", title: "Invoice 12.pdf", mediaType: "application/pdf", data }]);
    expect(l).toMatchObject({ send: false, attachments: [], pdfs: [{ name: "Invoice 12.pdf", data }] });
    expect(parseLaunch({ prefill: "x", send: true, attachments: [{ kind: "file", title: "a", mediaType: "application/pdf", data }] }).send).toBe(false);
    expect(hasLaunch(parseLaunch({ attachments: [{ kind: "file", mediaType: "application/pdf", data }] }))).toBe(true);
  });
  it("is the same file again, and is taken as one that was dropped", async () => {
    const f = pdfFile({ name: "Invoice 12", data });
    expect(f.name).toBe("Invoice 12.pdf");
    expect(documentFiles({ files: [f] })).toEqual([f]);
    expect((await readPdfWords(f, 40_000, here)).text).toContain("248.99");
  });
  it("is dropped when it is no plain base64, or says another type", () => {
    expect(ask([{ kind: "file", title: "a", mediaType: "application/pdf", data: "data:x" }]).pdfs).toBeUndefined();
    expect(ask([{ kind: "file", title: "a", mediaType: "text/html", data }]).pdfs).toBeUndefined();
  });
});
