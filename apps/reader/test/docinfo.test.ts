// What the Properties sheet says about a document: paper sizes, PDF dates, byte counts, and the info dictionary read as untrusted text.
import { describe, expect, it } from "vitest";
import { docProperties, formatBytes, paperName, parsePdfDate } from "../src/view/docinfo";

describe("paperName", () => {
  it("names A4 portrait, with each side in whole millimetres", () => {
    expect(paperName(595.28, 841.89)).toEqual({ name: "A4", orientation: "portrait", mm: { w: 210, h: 297 } });
  });
  it("names Letter in either orientation", () => {
    expect(paperName(612, 792)).toEqual({ name: "Letter", orientation: "portrait", mm: { w: 216, h: 279 } });
    expect(paperName(792, 612)).toEqual({ name: "Letter", orientation: "landscape", mm: { w: 279, h: 216 } });
  });
  it("names Legal, A3, A5 and Tabloid", () => {
    expect(paperName(612, 1008)?.name).toBe("Legal");
    expect(paperName(841.89, 1190.55)?.name).toBe("A3");
    expect(paperName(419.53, 595.28)?.name).toBe("A5");
    expect(paperName(792, 1224)?.name).toBe("Tabloid");
  });
  it("gives no name to a size it does not know, and calls equal sides square", () => {
    expect(paperName(500, 500)).toEqual({ name: null, orientation: "square", mm: { w: 176, h: 176 } });
  });
  it("matches a side 2 pt off, not 2.5 pt off", () => {
    expect(paperName(614, 792)?.name).toBe("Letter");
    expect(paperName(612, 790)?.name).toBe("Letter");
    expect(paperName(597.28, 839.89)?.name).toBe("A4");
    expect(paperName(614.5, 792)?.name).toBeNull();
    expect(paperName(612, 789.5)?.name).toBeNull();
  });
  it("is null when a side is not a finite number above 0", () => {
    expect(paperName(0, 100)).toBeNull();
    expect(paperName(NaN, 100)).toBeNull();
    expect(paperName(-1, 5)).toBeNull();
    expect(paperName(Infinity, 5)).toBeNull();
    expect(paperName(100, 0)).toBeNull();
  });
});

describe("parsePdfDate", () => {
  it("reads a full date with an offset in quotes", () => {
    expect(parsePdfDate("D:20240229103000+05'30'")).toEqual(new Date("2024-02-29T10:30:00+05:30"));
  });
  it("defaults the missing parts and reads no offset as UTC", () => {
    expect(parsePdfDate("D:2024")).toEqual(new Date(Date.UTC(2024, 0, 1)));
    expect(parsePdfDate("D:202403")).toEqual(new Date(Date.UTC(2024, 2, 1)));
  });
  it("does without the D: prefix", () => {
    expect(parsePdfDate("20240229")).toEqual(new Date(Date.UTC(2024, 1, 29)));
  });
  it("reads Z, a negative offset, an offset without quotes and one in hours only", () => {
    expect(parsePdfDate("D:20240229103000Z")).toEqual(new Date(Date.UTC(2024, 1, 29, 10, 30)));
    expect(parsePdfDate("D:20240229103000-08'00'")).toEqual(new Date("2024-02-29T10:30:00-08:00"));
    expect(parsePdfDate("D:20240229103000+0530")).toEqual(new Date("2024-02-29T10:30:00+05:30"));
    expect(parsePdfDate("D:20240229103000+05")).toEqual(new Date("2024-02-29T10:30:00+05:00"));
  });
  it("is null for a part out of range", () => {
    expect(parsePdfDate("D:20230229")).toBeNull(); // 2023 is not a leap year
    expect(parsePdfDate("D:20241301")).toBeNull();
    expect(parsePdfDate("D:20240132")).toBeNull();
    expect(parsePdfDate("D:2024022925")).toBeNull();
    expect(parsePdfDate("D:20240229103000+24'00'")).toBeNull();
  });
  it("is null for anything that is not the form", () => {
    for (const s of ["garbage", "", "D:", "D:20240229103000Z and more", "D:202402291", 42, null, undefined, {}]) expect(parsePdfDate(s), String(s)).toBeNull();
  });
  it("accepts and ignores an offset after Z (ruling 17a-h): the time is UTC", () => {
    const utc = new Date("2024-02-29T10:30:00Z");
    for (const tail of ["Z00'00'", "Z00'00", "Z0000", "Z00'", "Z00", "Z05'30'"]) expect(parsePdfDate(`D:20240229103000${tail}`), tail).toEqual(utc);
  });
  it("still range-checks an offset after Z, and is null for anything else after it", () => {
    for (const tail of ["Z24'00'", "Z00'60'", "Zx", "Z00'00'x"]) expect(parsePdfDate(`D:20240229103000${tail}`), tail).toBeNull();
  });
  it("is null, quickly, for a hostile million-character string", () => {
    for (const s of ["D:2024" + "0".repeat(1_000_000), "D:20240229103000Z" + "0'".repeat(500_000), "D:" + "9".repeat(999_998) + "x"]) expect(parsePdfDate(s)).toBeNull();
  });
});

describe("formatBytes", () => {
  it("counts bytes below 1024", () => {
    expect(formatBytes(0)).toBe("0 bytes");
    expect(formatBytes(1)).toBe("1 byte");
    expect(formatBytes(1023)).toBe("1023 bytes");
  });
  it("steps up by 1024 with one decimal, dropping .0", () => {
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(10_000_000)).toBe("9.5 MB");
    expect(formatBytes(1.5 * 1024 ** 3)).toBe("1.5 GB");
  });
  it("is empty for a count that is not finite or below 0", () => {
    expect(formatBytes(-1)).toBe("");
    expect(formatBytes(NaN)).toBe("");
    expect(formatBytes(Infinity)).toBe("");
  });
});

describe("docProperties", () => {
  const EMPTY = { title: "", author: "", subject: "", keywords: "", creator: "", producer: "", created: null, modified: null, pdfVersion: "" };

  it("reads a full info dictionary", () => {
    expect(docProperties({
      Title: "On Reading", Author: "Ann Lee", Subject: "Books", Keywords: "pdf, reading", Creator: "Writer", Producer: "pdfTeX-1.40",
      CreationDate: "D:20240229103000+05'30'", ModDate: "D:20240301Z", PDFFormatVersion: "1.7",
    })).toEqual({
      title: "On Reading", author: "Ann Lee", subject: "Books", keywords: "pdf, reading", creator: "Writer", producer: "pdfTeX-1.40",
      created: new Date("2024-02-29T10:30:00+05:30"), modified: new Date(Date.UTC(2024, 2, 1)), modifiedCalendar: "2024-03-01", pdfVersion: "1.7",
    });
  });
  it("treats a value that is not a string as absent", () => {
    expect(docProperties({ Title: 42, Author: { name: "x" }, Subject: null, Keywords: ["a"], CreationDate: 20240101, ModDate: true, PDFFormatVersion: 1.7 })).toEqual(EMPTY);
  });
  it("turns control characters into spaces, collapses white space and trims", () => {
    expect(docProperties({ Title: "  A\u0000B\u001f\u007fC\u009f  \t\n D  " }).title).toBe("A B C D");
  });
  it("cuts a long value to 500 characters with a closing ellipsis", () => {
    const t = docProperties({ Title: "x".repeat(600) }).title;
    expect(t).toHaveLength(500);
    expect(t).toBe("x".repeat(499) + "…");
  });
  it("does not cut a surrogate pair in half", () => {
    const t = docProperties({ Title: "a".repeat(498) + "😀" + "b".repeat(200) }).title;
    expect(t).toBe("a".repeat(498) + "…");
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(t)).toBe(false);
  });
  it("removes a right-to-left override from the middle of a title and leaves the rest as it was (ruling 17a-i)", () => {
    expect(docProperties({ Title: "Invoice \u202Efdp.exe" }).title).toBe("Invoice fdp.exe");
  });
  it("removes each bidi embedding, override and isolate control, U+200B and U+FEFF", () => {
    const gone = ["\u202A", "\u202B", "\u202C", "\u202D", "\u202E", "\u2066", "\u2067", "\u2068", "\u2069", "\u200B", "\uFEFF"];
    for (const c of gone) expect(docProperties({ Title: `a${c}b` }).title, `U+${c.charCodeAt(0).toString(16).toUpperCase()}`).toBe("ab");
  });
  it("keeps the joiners and the plain direction marks", () => {
    for (const c of ["\u200C", "\u200D", "\u200E", "\u200F", "\u061C"]) expect(docProperties({ Title: `a${c}b` }).title, `U+${c.charCodeAt(0).toString(16).toUpperCase()}`).toBe(`a${c}b`);
  });
  it("gives \"\" for a value made only of removed characters", () => {
    expect(docProperties({ Title: "\u202E\u200B \uFEFF\u2066\u2069" }).title).toBe("");
  });
  it("removes them before the cut, so they do not count towards 500", () => {
    const t = docProperties({ Title: "\u200B".repeat(300) + "x".repeat(500) }).title;
    expect(t).toBe("x".repeat(500));
  });
  it("gives all-empty fields for info that is not an object, or one whose getter throws", () => {
    expect(docProperties(null)).toEqual(EMPTY);
    expect(docProperties(42)).toEqual(EMPTY);
    const hostile = { get Title(): string { throw new Error("boom"); }, Author: "Ann" };
    expect(docProperties(hostile)).toEqual({ ...EMPTY, author: "Ann" });
  });
});
