// Fill in and sign (Labs): the filled copy as a file. It is made with the real pdf.js and the real writer, then read back.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import * as pdfjsModule from "../vendor/pdfjs/pdf.min.mjs";
import "./pdf-node"; // starts pdf.js's own worker in this thread
import type { PdfDocument } from "../src/pdf";
import { md5, rc4 } from "../src/fill/pdf/crypt";
import { PdfFile, standingOf } from "../src/fill/pdf/file";
import { Lexer, bytesOf, isDict, isName, latin, textString, write } from "../src/fill/pdf/objects";
import { pathOps, type Drawing } from "../src/fill/pdf/write";
import { signFor, textFor, type Filled, type Item, type Value } from "../src/fill/items";
import { drawn } from "../src/fill/look";
import { pageRead } from "../src/fill/read";
import { allFields, filledCopy, filledName, lookOver, permitsFrom, permitsOf } from "../src/fill/save";
import { synthPdf } from "./synth-pdf";

const fixture = (name: string) => new Uint8Array(readFileSync(resolve(import.meta.dirname, "fixtures", name)));
const open = (data: Uint8Array): Promise<PdfDocument> => (pdfjsModule as unknown as { getDocument(o: object): { promise: Promise<PdfDocument> } }).getDocument({ data: data.slice(), isEvalSupported: false, verbosity: 0, useWorkerFetch: false, disableFontFace: true }).promise;
/** Letters as little squares: which pictures are drawn is the canvas's business, that they are there and read as words is this one's. */
const draw: Drawing = {
  measure: (s) => [...s].length * 0.6,
  letters: (l) => [...new Intl.Segmenter().segment(l)].map((s) => ({ text: s.segment, advance: 0.6, x: 0.05, y: 0, w: 0.5, h: 0.7, width: 8, height: 8, bits: new Uint8Array(8).fill(0x7e) })),
  ink: async () => ({ width: 3, height: 2, alpha: Uint8Array.from([0, 90, 255, 255, 90, 0]) }),
};
const ink = drawn([Array.from({ length: 40 }, (_, i) => ({ x: i * 4, y: 20 + 10 * Math.sin(i / 3), t: i * 10 }))]);
const make = async (bytes: Uint8Array, filled: Filled, o: { fixed?: boolean; password?: string } = {}) => {
  const doc = await open(bytes);
  return filledCopy({ doc, bytes, filled, fields: await allFields(doc), page: (n) => pageRead(doc, n), draw, ...o });
};
const wordsOf = async (bytes: Uint8Array, page = 1) => (await (await (await open(bytes)).getPage(page)).getTextContent()).items.map((i) => i.str).join(" ").replace(/\s+/g, " ");
const lease = async (bytes: Uint8Array): Promise<Filled> => {
  const page = await pageRead(await open(bytes), 1), [name, address, sign] = page.blanks;
  if (!name || !address || !sign || !ink) throw new Error("the lease lost its lines");
  return { values: {}, items: [{ ...textFor(name, 1), text: "Zoë Łukasz" }, { ...textFor(address, 1), text: "5 தமிழ் हिन्दी 日本" }, signFor(sign, sign, 1, ink, "signature", page)] };
};

/** What the added streams say to anyone who only unpacks them: all of it in a plain file, nothing in an encrypted one. */
const readable = (added: Uint8Array): string[] => {
  const all = Buffer.from(added), out: string[] = [];
  for (let at = all.indexOf("stream\n"); at >= 0; at = all.indexOf("stream\n", at + 7)) if (all.subarray(at - 3, at).toString() !== "end") try { out.push(inflateSync(all.subarray(at + 7)).toString("latin1")); } catch { /* coded, as it should be in an encrypted file */ }
  return out;
};

describe("words and a signature on a page with no fields", () => {
  it("are real words after everything that was in the file, which is not touched", async () => {
    const before = fixture("form-lease.pdf"), out = await make(before, await lease(before));
    expect(out.subarray(0, before.length)).toEqual(before);
    expect(await wordsOf(out)).toContain("Zoë Łukasz");
    expect((await wordsOf(out)).replace(/ /g, "")).toContain("5தமிழ்हिन्दी日本");
    const added = latin(out.subarray(before.length));
    expect(added).toContain("/BaseFont /Helvetica");
    expect(added).toContain("/Subtype /Type3");
    expect(readable(out.subarray(before.length)).join("")).toContain("1 0 0 -1 ");
    expect(added).not.toContain("/Annot"); // on the page, not notes laid over it
  });
  it("stand where they were put, on a page turned on its side too", async () => {
    const bytes = synthPdf([{ rotate: 90, lines: ["x"] }]);
    const at: Item = { id: "a", page: 1, kind: "text", text: "Here", x: 300, y: 200, w: 0, h: 12, size: 10 };
    const doc = await open(await make(bytes, { values: {}, items: [at] })), page = await doc.getPage(1), vp = page.getViewport({ scale: 1 }) as unknown as { convertToViewportPoint(x: number, y: number): [number, number] };
    const it = (await page.getTextContent()).items.find((i) => i.str === "Here");
    const [x, y] = vp.convertToViewportPoint(it?.transform?.[4] ?? 0, it?.transform?.[5] ?? 0);
    expect([Math.round(x), Math.round(y)]).toEqual([300, 209]);
  });
  it.each(["rc4", "aes128", "aes256"])("are encrypted as the rest of the file is (%s)", async (how) => {
    const before = fixture(`form-lease-${how}.pdf`), out = await make(before, await lease(fixture("form-lease.pdf")));
    expect(await lookOver(before)).toMatchObject({ problem: null, encrypted: true });
    expect(readable(out.subarray(before.length))).toEqual([]);
    expect(await wordsOf(out)).toContain("Zoë Łukasz");
  });
  it("go into a file whose list of objects is broken, which is then written again whole", async () => {
    const good = fixture("form-lease.pdf"), broken = bytesOf(latin(good).replace(/startxref\s+\d+/, "startxref\n99999999"));
    const out = await make(broken, await lease(good));
    expect(await wordsOf(out)).toContain("Zoë Łukasz");
    expect((await (await PdfFile.open(out)).pages())).toHaveLength(1);
  });
  it("leave a shared set of fonts as it was for the other pages", async () => {
    const out = await make(synthPdf(3), { values: {}, items: [{ id: "a", page: 2, kind: "text", text: "Only here", x: 50, y: 50, w: 0, h: 12, size: 10 }] });
    expect([await wordsOf(out, 1), await wordsOf(out, 2), await wordsOf(out, 3)].map((w) => w.includes("Only here"))).toEqual([false, true, false]);
  });
});

describe("a form's own fields", () => {
  const values: Record<string, Value> = { fullName: "Zoë Łukasz", email: "zoe@example.org", living: "couple", "cat\nYes": true, movein: "February", address: "5 தமிழ்" };
  it("keep their values for whoever opens the copy, and can still be changed", async () => {
    const before = fixture("form-tenancy.pdf"), out = await make(before, { values, items: [] }), fields = await allFields(await open(out));
    expect(out.subarray(0, before.length)).toEqual(before);
    const now = Object.fromEntries(fields.map((f) => [f.kind === "radio" ? `${f.key}:${f.on}` : f.key, f.had]));
    expect(now).toMatchObject({ fullName: "Zoë Łukasz", email: "zoe@example.org", "living:couple": "couple", "cat\nYes": true, "dog\nYes": false, movein: "February", address: "5 தமிழ்" });
    // Every answer has a look of its own, so no reader draws it again in a font without the letters.
    const file = await PdfFile.open(out), form = await file.dictAt((await file.catalog()).get("AcroForm"));
    expect(form?.has("NeedAppearances")).toBe(false);
  });
  it("become part of the page when the answers are fixed", async () => {
    const out = await make(fixture("form-tenancy.pdf"), { values, items: [] }, { fixed: true }), doc = await open(out);
    expect(await allFields(doc)).toEqual([]);
    const words = await wordsOf(out);
    for (const w of ["Zoë Łukasz", "zoe@example.org", "February"]) expect(words).toContain(w);
  });
  it("leaves the open document as it was, so printing and the next copy start from the file", async () => {
    const bytes = fixture("form-tenancy.pdf"), doc = await open(bytes), fields = await allFields(doc);
    await filledCopy({ doc, bytes, filled: { values, items: [] }, fields, page: (n) => pageRead(doc, n), draw });
    expect((doc as unknown as { annotationStorage: { size: number } }).annotationStorage.size).toBe(0);
  });
});

describe("before anything is added", () => {
  const signedPdf = (perms = "") => {
    const plain = latin(synthPdf(1)), objs = plain.slice(0, plain.indexOf("xref\n0 "));
    const text = `${objs.replace("/Type /Catalog", `/Type /Catalog /AcroForm <</SigFlags 3 /Fields [90 0 R]>> ${perms}`)}90 0 obj\n<</FT /Sig /T (Notary) /V 91 0 R>>\nendobj\n91 0 obj\n<</Type /Sig /ByteRange [0 1 2 3] /Contents <00> /Reference [<</TransformMethod /DocMDP /TransformParams <</P 1>>>>]>>\nendobj\ntrailer\n<</Root 1 0 R>>\nstartxref\n0\n%%EOF`;
    return bytesOf(text);
  };
  it("sees a certificate signature, and one that forbids any change", async () => {
    expect(await standingOf(await PdfFile.open(signedPdf()))).toEqual({ signed: true, sealed: false });
    expect(await standingOf(await PdfFile.open(signedPdf("/Perms <</DocMDP 91 0 R>>")))).toEqual({ signed: true, sealed: true });
    expect(await lookOver(fixture("form-tenancy.pdf"))).toEqual({ signed: false, sealed: false, problem: null, encrypted: false });
  });
  it("keeps to what the file permits", async () => {
    expect(await permitsOf(await open(fixture("form-lease-printonly.pdf")))).toEqual({ fields: false, place: false });
    expect(await permitsOf(await open(fixture("form-lease-aes256.pdf")))).toEqual({ fields: true, place: true });
    expect(await permitsOf(await open(fixture("form-lease.pdf")))).toEqual({ fields: true, place: true });
    expect(permitsFrom([0x100])).toEqual({ fields: true, place: false });
  });
  it("says so when a file is no PDF or its password is another", async () => {
    expect((await lookOver(bytesOf("hello"))).problem).toBe("damaged");
    expect((await lookOver(new Uint8Array(0))).problem).toBe("damaged");
    expect((await lookOver(fixture("form-lease-aes256.pdf"), "wrong")).problem).toBe("locked");
    expect((await lookOver(fixture("form-lease-aes128.pdf"), "owner")).problem).toBeNull(); // the author's own password opens it too
  });
});

describe("the notation", () => {
  const read = (s: string) => new Lexer(bytesOf(s)).value();
  it("is read and written back the same", () => {
    const s = "<</A [1 -2.5 true null 12 0 R] /B#20C (a\\(b\\)\\101\\\nc) /D <48656c6C6f> /E <</F /G>>>>", d = read(s);
    expect(isDict(d) && write(d)).toBe("<</A [1 -2.5 true null 12 0 R] /B#20C <612862294163> /D <48656c6c6f> /E <</F /G>>>>");
    expect(write(textString("Łu"))).toBe("<feff01410075>");
  });
  it("takes what is cut off, looped or nested past reason without hanging or throwing", async () => {
    for (const s of ["<<", "[[[[", "(((", "<4", "/", "<</A", "[1 2 R", "]", "--5", "[".repeat(5000)]) expect(() => read(s)).not.toThrow();
    const loop = bytesOf("%PDF-1.4\n1 0 obj\n<</Type /Catalog /Pages 2 0 R>>\nendobj\n2 0 obj\n<</Type /Pages /Kids [2 0 R 2 0 R 3 0 R] /Count 9>>\nendobj\n3 0 obj\n3 0 R\nendobj\ntrailer <</Root 1 0 R /Prev 0>>\nstartxref\n0\n%%EOF");
    expect(await (await PdfFile.open(loop)).pages()).toEqual([]);
  });
  it("hashes and scrambles as the format asks", () => {
    const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    expect(hex(md5(bytesOf("abc")))).toBe("900150983cd24fb0d6963f7d28e17f72");
    expect(hex(md5(bytesOf("a".repeat(120))))).toBe("5f61c0ccad4cac44c75ff505e1f1e537");
    expect(hex(rc4(bytesOf("Key"), bytesOf("Plaintext")))).toBe("bbf316e8d940af0ad3");
  });
  it("writes a curve as the same curve", () => { expect(pathOps([["M", 0, 0], ["Q", 3, 6, 6, 0], ["Z"]], 10, 20, 1).trim()).toBe("10 20 m 12 24 14 24 16 20 c h f"); });
  it("names the copy, and a copy of a copy, plainly", () => { expect(["Lease.pdf", "Lease (filled in).pdf", "Lease (filled in) 2.PDF", ".pdf"].map(filledName)).toEqual(["Lease (filled in).pdf", "Lease (filled in).pdf", "Lease (filled in).pdf", "Form (filled in).pdf"]); });
  it("knows a name from a word", () => { expect(isName(read("/Sig"), "Sig")).toBe(true); });
});
