// A contacts file as bytes: which text encoding, which kind of file, and what is said of one that is neither.
import { describe, expect, it } from "vitest";
import { FILE_BYTES, readContactsFile } from "../src/core/file";

const utf8 = (s: string) => new TextEncoder().encode(s);
const latin = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const utf16 = (s: string, big: boolean) => {
  const out = new Uint8Array(s.length * 2 + 2), view = new DataView(out.buffer);
  view.setUint16(0, 0xfeff, !big);
  for (let i = 0; i < s.length; i++) view.setUint16(2 + i * 2, s.charCodeAt(i), !big);
  return out;
};
const names = (bytes: Uint8Array, file: string) => readContactsFile(bytes, file).drafts.map((d) => d.name);
const vcf = (name: string) => `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${name}\r\nEND:VCARD\r\n`;

describe("a contacts file", () => {
  it("reads UTF-8 with and without its mark, UTF-16 either way round, and Latin-1", () => {
    for (const b of [utf8(vcf("Zoë ஆஷா")), utf8(`\uFEFF${vcf("Zoë ஆஷா")}`), utf16(vcf("Zoë ஆஷா"), false), utf16(vcf("Zoë ஆஷா"), true)]) expect(names(b, "a.vcf")).toEqual(["Zoë ஆஷா"]);
    expect(names(latin(vcf("Zoë")), "a.vcf")).toEqual(["Zoë"]);
    expect(names(utf16("Name\tEmail\r\nZoë\tz@example.com", false), "a.csv")).toEqual(["Zoë"]);
    expect(names(latin("Name;Email\r\nZo\xEB\x92s;z@example.com"), "a.csv")).toEqual(["Zoë’s"]);
  });
  it("goes by what the file says before its name", () => {
    expect(names(utf8(`\r\n${vcf("Asha")}`), "a.csv")).toEqual(["Asha"]);
    expect(names(utf8("Name,Email\nAsha,a@example.com"), "a.vcf")).toEqual(["Asha"]);
    expect(readContactsFile(utf8(vcf("Asha")), "a.txt").drafts[0].from).toEqual({ kind: "file", name: "a.txt" });
  });
  it("says plainly why a file cannot be read", () => {
    const problem = (b: Uint8Array, file = "a.csv") => { const out = readContactsFile(b, file); expect(out.drafts).toEqual([]); return out.problem; };
    expect(problem(new Uint8Array())).toBe("This file is empty.");
    expect(problem(utf8("PK\u0003\u0004rest"))).toMatch(/save it as CSV/);
    expect(problem(latin("GIF89a\0\0\0"))).toMatch(/cannot read this kind of file/);
    expect(problem(utf8("hello"), "a.vcf")).toMatch(/no contact cards/);
    expect(problem(utf8("hello"))).toMatch(/first row/);
    expect(problem(new Uint8Array(FILE_BYTES + 1))).toMatch(/larger than 100 MB/);
    // A table that large is no address book; cards with photos can be.
    expect(problem(new Uint8Array(20 * 1024 * 1024 + 1).fill(65))).toMatch(/larger than 20 MB/);
  });
  it("never throws on random bytes", () => {
    let seed = 7;
    const next = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 16; };
    for (let n = 0; n < 200; n++) {
      const noise = Uint8Array.from({ length: 300 }, () => next() & 0xff);
      expect(() => readContactsFile(noise, "a.vcf")).not.toThrow();
      expect(() => readContactsFile(new Uint8Array([...utf8("BEGIN:VCARD\nFN:"), ...noise]), "a.vcf")).not.toThrow();
      expect(() => readContactsFile(new Uint8Array([...utf8("Name,Birthday\n"), ...noise]), "a.csv")).not.toThrow();
    }
  });
});
