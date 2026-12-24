import { describe, expect, it } from "vitest";
import { GLANCE_NAME_MAX } from "../../state/glanceFiles";
import { attachFile, fileName, leftOut, pictureType } from "./attach";

const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

describe("a file on its way into the box", () => {
  it("has a name that says what it is, and hides nothing", () => {
    expect(fileName("/Users/me/Report 2026.pdf")).toBe("Report 2026.pdf");
    expect(fileName("C:\\work\\a.txt")).toBe("a.txt");
    expect(fileName("invoice\u202Efdp.exe")).toBe("invoicefdp.exe");
    expect(fileName('a"<b>.txt')).toBe("ab.txt");
    expect(fileName(" \n ")).toBe("File");
    const long = fileName(`${"x".repeat(90)}.docx`);
    expect(long).toHaveLength(GLANCE_NAME_MAX);
    expect(long.endsWith("x….docx")).toBe(true);
  });
  it("is a picture by its bytes, whatever its name", () => {
    expect(pictureType(bytes("\x89PNG\r\n\x1a\n"))).toBe("image/png");
    expect(pictureType(bytes("RIFF1234WEBPVP8 "))).toBe("image/webp");
    expect(pictureType(bytes("\0\0\0\x18ftypheic"))).toBe("image/heic");
    expect(pictureType(bytes("\0\0\0\x18ftypqt  "))).toBeUndefined();
    expect(pictureType(bytes("BM\x36\x10\0\0\0\0\0\0"))).toBe("image/bmp");
    expect(pictureType(bytes("BMW service book"))).toBeUndefined();
    expect(pictureType(bytes("%PDF-1.7"))).toBeUndefined();
  });
  it("text that is cut says so, on the chip and to the agent", async () => {
    const a = await attachFile(new Blob(["word ".repeat(20_000)]), "log.txt");
    expect(a.note).toMatch(/^First 39.?\d\d\d characters$/);
    const sent = atob(a.file.data);
    expect(sent.endsWith("[cut: this is only the start of the file]")).toBe(true);
    expect(sent.length).toBeLessThanOrEqual(40_000);
  });
  it("names the ones left out, a few of them", () => {
    expect(leftOut(["a", "b", "c", "d", "e"])).toBe("One message takes up to 3 files. Not added: a, b, c and 2 more.");
  });
});
