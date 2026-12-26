// A picture by its bytes: its kind, its size, the square cut from it, what is kept, and what a contacts file can hold.
import { describe, expect, it } from "vitest";
import { cleanPhoto, kindOf, PHOTO_BYTES, pictureIn, readHead, squareOf, toBytes } from "../src/core/photo";
import { base64, gif, heic, jpeg, photo, png, svg, webp } from "./pictures";

const text = (s: string) => new TextEncoder().encode(s);

describe("the bytes of a picture", () => {
  it("tells the kind and the size, whatever stands before the size", () => {
    expect(readHead(jpeg(640, 480))).toEqual({ kind: "jpeg", width: 640, height: 480 });
    expect(readHead(jpeg(640, 480, 9, "x".repeat(9000)))).toEqual({ kind: "jpeg", width: 640, height: 480 });
    expect(readHead(png(3000, 20))).toEqual({ kind: "png", width: 3000, height: 20 });
    expect(readHead(gif(300, 7))).toEqual({ kind: "gif", width: 300, height: 7 });
    for (const how of ["VP8X", "VP8L", "VP8 "] as const) expect(readHead(webp(700, 260, how))).toEqual({ kind: "webp", width: 700, height: 260 });
    expect(readHead(heic())).toEqual({ kind: "heic", width: 0, height: 0 });
  });
  it("takes nothing else for a picture", () => {
    for (const b of [svg(), text("BM and a bitmap"), text("%PDF-1.7"), text("\0\0\0\x18ftypavif"), text("RIFF....WAVE"), new Uint8Array(), text("GIF")]) expect([kindOf(b), readHead(b)]).toEqual([null, null]);
  });
  it("says nothing of one that is cut off, or made to be read for ever", () => {
    expect(readHead(jpeg(640).slice(0, 12))).toBeNull();
    expect(readHead(png(9).slice(0, 18))).toBeNull();
    expect(readHead(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0xff, 0xe0, 0, 0, 0, 0, 0, 0]))).toBeNull();
    expect(readHead(Uint8Array.from({ length: 5000 }, (_, i) => (i === 1 ? 0xd8 : 0xff)))).toBeNull();
    expect(readHead(jpeg(0))).toBeNull();
  });
  it("reads base64 with line breaks in it, and as much as is asked for", () => {
    const b = jpeg(64, 64, 200);
    for (const n of [0, 1, 2]) expect(toBytes(base64(b.slice(n)).replace(/(.{20})/g, "$1\r\n "))).toEqual(b.slice(n));
    expect(toBytes(base64(b), 5)).toEqual(b.slice(0, 5));
    expect(toBytes("AA*A")).toBeNull();
    expect(toBytes("")).toEqual(new Uint8Array());
  });
  it("cuts the middle of a wide picture, and a bit toward the top of an upright one", () => {
    expect(squareOf(400, 200)).toEqual({ x: 100, y: 0, side: 200 });
    expect(squareOf(200, 400)).toEqual({ x: 0, y: 60, side: 200 });
    expect(squareOf(5, 5)).toEqual({ x: 0, y: 0, side: 5 });
  });
});

describe("a photo that is to be kept", () => {
  it("is a small square WebP or JPEG", () => {
    for (const p of [photo(), photo(3, 256), `data:image/jpeg;base64,${base64(jpeg(256))}`]) expect(cleanPhoto(p)).toBe(p);
  });
  it.each([
    ["one that lies about its kind", `data:image/webp;base64,${base64(jpeg(64))}`], ["an SVG", `data:image/svg+xml;base64,${base64(svg())}`], ["an SVG under another name", `data:image/webp;base64,${base64(svg())}`],
    ["a PNG", `data:image/png;base64,${base64(png(64))}`], ["an address", "https://example.com/a.webp"], ["nothing", ""], ["no text", 4], ["no picture", undefined], ["what is not base64", "data:image/webp;base64,<b>"],
    ["something after it", `${photo()}"><script>`], ["line breaks", photo().replace(/(.{40})/g, "$1\n")],
  ])("is never %s", (_, value) => expect(() => cleanPhoto(value)).toThrow("That is not a photo People can keep."));
  it("is not too large, and not longer than it is wide", () => {
    expect(() => cleanPhoto(photo(0, 257))).toThrow("A photo has to be a square of at most 256 pixels.");
    expect(() => cleanPhoto(`data:image/jpeg;base64,${base64(jpeg(64, 65))}`)).toThrow(/square/);
    expect(() => cleanPhoto(`data:image/jpeg;base64,${base64(jpeg(64, 64, PHOTO_BYTES))}`)).toThrow("That photo is too large to keep.");
  });
});

describe("the photo of a contacts file", () => {
  const found = (s: string) => { const p = pictureIn(() => s); return typeof p === "string" ? p : p(); };
  it("is read as base64 and as a data address, folded anywhere", () => {
    const b = jpeg(90, 60), folded = (s: string) => s.replace(/(.{11})/g, "$1\r\n ");
    expect(found(folded(base64(b)))).toEqual(b);
    expect(found(folded(`data:image/png;base64,${base64(b)}`))).toEqual(b);
    expect(found(`data:image/jpeg;base64\\,${base64(b)}`)).toEqual(b);
  });
  it("is left alone when it is a link, empty, or no picture", () => {
    for (const s of ["https://example.com/a.jpg", "http\r\n s://example.com/a.jpg", "cid:1", "file:///a.png"]) expect(found(s)).toBe("link");
    expect(found(" \r\n ")).toBe("none");
    for (const s of ["data:image/svg+xml,<svg/>", `data:image/svg+xml;base64,${base64(svg())}`, base64(svg()), "MIIC", "not a photo"]) expect(found(s)).toBe("bad");
  });
});
