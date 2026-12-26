// Pictures in the terminal: reading what programs send, and how much is kept.
import { describe, expect, it } from "vitest";
import { CutStart, fileName, fromBase64, label, placeOf, readArgs, readHeader, spoken, tooLarge, weight, whole } from "../src/pictures/format";
import { Shelf } from "../src/pictures/keep";
import { readSixel, type Dots } from "../src/pictures/sixel";

const bytes = (...parts: (string | number[])[]) => Uint8Array.from(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));
const b32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const png = (w: number, h: number, ...more: number[][]) => bytes([0x89], "PNG\r\n\x1a\n", b32(13), "IHDR", b32(w), b32(h), [8, 6, 0, 0, 0], b32(0), ...more);
const jpeg = (w: number, h: number, ...before: number[][]) => bytes([0xff, 0xd8], ...before, [0xff, 0xc2, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3], [...Array(20).fill(0)]);
/** An EXIF part that says which way up the picture is. */
const exif = (way: number) => [0xff, 0xe1, 0, 34, ...bytes("Exif", [0, 0], "II", [42, 0, 8, 0, 0, 0, 1, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, way, 0, 0, 0, 0, 0, 0, 0])];

describe("the header", () => {
  it("reads kind and size from the bytes themselves", () => {
    expect(readHeader(png(640, 480))).toEqual({ type: "png", width: 640, height: 480, animated: false });
    expect(readHeader(png(8, 8, [...b32(8), ...bytes("acTL"), ...b32(1), ...b32(0), ...b32(0)]))?.animated).toBe(true);
    expect(readHeader(jpeg(300, 200))).toEqual({ type: "jpeg", width: 300, height: 200, animated: false });
    expect(readHeader(bytes("GIF89a", [10, 0, 20, 1]))).toEqual({ type: "gif", width: 10, height: 276, animated: true });
    expect(readHeader(bytes("RIFF", b32(0), "WEBPVP8X", b32(0), [2, 0, 0, 0, 99, 0, 0, 49, 0, 0]))).toEqual({ type: "webp", width: 100, height: 50, animated: true });
    expect(readHeader(bytes("RIFF", b32(0), "WEBPVP8L", b32(0), [0x2f, 99, 0x40, 12, 0], Array(9).fill(0)))).toEqual({ type: "webp", width: 100, height: 50, animated: false });
    expect(readHeader(bytes("RIFF", b32(0), "WEBPVP8 ", b32(0), [0, 0, 0, 0x9d, 1, 0x2a, 100, 0, 50, 0]))).toEqual({ type: "webp", width: 100, height: 50, animated: false });
  });
  it("swaps the sides of a photo the browser will turn", () => {
    expect(readHeader(jpeg(300, 200, exif(6)))).toMatchObject({ width: 200, height: 300 });
    expect(readHeader(jpeg(300, 200, exif(1)))).toMatchObject({ width: 300, height: 200 });
  });
  it("takes nothing else, whatever it is cut to", () => {
    for (const s of ["<svg xmlns='http://www.w3.org/2000/svg'/>", "BM\0\0\0\0", "", "%PDF-1.4", "<html>"]) expect(readHeader(bytes(s))).toBeNull();
    expect(readHeader(png(0, 5))).toBeNull();
    for (const whole of [png(640, 480), jpeg(300, 200, exif(6)), bytes("RIFF", b32(0), "WEBPVP8X", b32(0), [2, 0, 0, 0, 99, 0, 0, 49, 0, 0])]) for (let n = 0; n < whole.length; n++) expect(() => readHeader(whole.slice(0, n))).not.toThrow();
  });
  it("refuses what would unfold to too much", () => {
    expect(tooLarge(4000, 4000)).toBe(false);
    expect(tooLarge(60_000, 1)).toBe(true);
    expect(tooLarge(16_000, 16_000)).toBe(true);
    expect(tooLarge(readHeader(png(4_000_000_000, 4_000_000_000))!.width, 1)).toBe(true);
  });
});

describe("the arguments", () => {
  it("reads names, sizes and shape", () => {
    expect(readArgs(`name=${btoa("chart.png")};size=12;width=20;height=50%;preserveAspectRatio=0;inline=1`)).toEqual({ inline: true, name: "chart.png", width: { unit: "cells", n: 20 }, height: { unit: "percent", n: 50 }, keepShape: false, stay: false });
    expect(readArgs("width=30px;height=auto")).toMatchObject({ inline: false, width: { unit: "px", n: 30 }, height: { unit: "auto" } });
    expect(readArgs("inline=1;name=!!;width=-4;height=1e9;__proto__=1")).toMatchObject({ inline: true, name: "", width: { unit: "auto" }, height: { unit: "auto" } });
  });
  it("keeps only a label of a name, never a path", () => {
    expect(label("../../etc/passwd")).toBe("passwd");
    expect(label("C:\\work\\a.png")).toBe("a.png");
    expect(label("a\u202Egnp.exe\n\u001b[31m")).toBe("agnp.exe[31m");
    expect(label("x".repeat(500))).toHaveLength(80);
  });
  it("names a saved file after its bytes", () => {
    expect(fileName("run.sh", "png")).toBe("run.png");
    expect(fileName("photo.jpeg", "jpeg")).toBe("photo.jpg");
    expect(fileName(".hidden", "gif")).toBe("picture.gif");
    expect(fileName("", "webp")).toBe("picture.webp");
  });
  it("says a picture in words", () => {
    expect(spoken({ name: "a.png", width: 640, height: 480 })).toBe("Picture, a.png, 640 by 480");
    expect(spoken({ name: "", width: 6, height: 4 })).toBe("Picture, 6 by 4");
    expect([weight(12), weight(2048), weight(3 * 1024 * 1024)]).toEqual(["12 bytes", "2 KB", "3.0 MB"]);
  });
  it("does not trip over bad base64", () => { expect(fromBase64("%%%")).toBeNull(); expect(fromBase64("QUI=")).toEqual(bytes("AB")); });
});

describe("the place", () => {
  const g = { cellW: 10, cellH: 20, cols: 80, rows: 24, room: 80 };
  const at = (args: string, px = { width: 400, height: 200 }, grid = g) => placeOf(px, readArgs(args), grid);
  it("is the picture's own size, or what the program asks for", () => {
    expect(at("")).toEqual({ cols: 40, rows: 10 });
    expect(at("width=20")).toEqual({ cols: 20, rows: 5 });
    expect(at("height=5")).toEqual({ cols: 20, rows: 5 });
    expect(at("width=100px")).toEqual({ cols: 10, rows: 2.5 });
    expect(at("width=50%")).toEqual({ cols: 40, rows: 10 });
    expect(at("width=20;height=20")).toEqual({ cols: 20, rows: 5 });
    expect(at("width=20;height=20;preserveAspectRatio=0")).toEqual({ cols: 20, rows: 20 });
  });
  it("never goes over the edge or on for ever", () => {
    expect(at("", { width: 1600, height: 800 })).toEqual({ cols: 80, rows: 20 });
    expect(at("", { width: 1600, height: 800 }, { ...g, room: 40 })).toEqual({ cols: 40, rows: 10 });
    expect(at("height=99999").rows).toBeLessThanOrEqual(200);
    expect(at("height=99999;width=1;preserveAspectRatio=0")).toEqual({ cols: 1, rows: 200 });
    expect([whole(0.1), whole(5), whole(5.01), whole(5.2)]).toEqual([1, 5, 5, 6]);
  });
});

describe("sixel", () => {
  const dot = (d: Dots, x: number, y: number) => [...d.rgba.slice((y * d.width + x) * 4, (y * d.width + x) * 4 + 4)];
  it("paints columns of six, repeats, new lines and both kinds of colour", () => {
    const d = readSixel("#1;2;100;0;0!3~$#2;1;120;50;100-!2@", true) as Dots;
    expect([d.width, d.height]).toEqual([3, 7]);
    expect(dot(d, 2, 5)).toEqual([255, 0, 0, 255]);
    expect(dot(d, 0, 6)).toEqual([255, 0, 0, 255]); // 120 degrees is red here
    expect(dot(d, 2, 6)).toEqual([0, 0, 0, 0]);
  });
  it("fills what nobody painted, unless it is to be see-through", () => {
    expect(dot(readSixel('"1;1;4;6#1@', false) as Dots, 3, 3)).toEqual([0, 0, 0, 255]);
    expect(dot(readSixel('"1;1;4;6#1@', true) as Dots, 3, 3)).toEqual([0, 0, 0, 0]);
    expect((readSixel('"2;1;4;6~', true) as Dots).tall).toBe(2);
  });
  it("draws nothing for nothing, and refuses one that is too large before any of it is made", () => {
    expect(readSixel("", true)).toBeNull();
    expect(readSixel("hello world, not a picture".replace(/[?-~]/g, ""), true)).toBeNull();
    expect(readSixel("!999999999~", true)).toBe("large");
    expect(readSixel('"1;1;99999;99999~', true)).toBe("large");
  });
  it("comes to an end when the same dots are painted for ever", () => {
    const t = performance.now();
    expect(readSixel("!4000~$".repeat(200_000), true)).toMatchObject({ width: 4000, height: 6 });
    expect(performance.now() - t).toBeLessThan(3000);
  });
});

describe("a replay that starts inside a picture", () => {
  const cut = (...chunks: string[]) => { const c = new CutStart(); c.begin(); return chunks.map((s) => s.slice(c.skip(bytes(s)))); };
  const rest = "iVBORw0KGgo".repeat(20);
  it("leaves its rest out", () => {
    expect(cut(`${rest}==\u0007$ ls`)).toEqual(["$ ls"]);
    expect(cut(`${rest}\u001b\\$ ls`)).toEqual(["$ ls"]);
    expect(cut(rest.repeat(30), rest, `${rest}\u0007next`, "word\u0007")).toEqual(["", "", "next", "word\u0007"]);
  });
  it("keeps everything that is text", () => {
    for (const s of ["\u0007", "ready\u0007", "one two\u0007", `${rest} and more`, `${rest}\r\nnext`, `${rest}\u001b[0m`, "short"]) expect(cut(s)).toEqual([s]);
    const c = new CutStart();
    expect(c.skip(bytes(`${rest}\u0007`))).toBe(0); // not at the start of a replay
  });
});

it("lets the oldest pictures go when there are too many bytes, and keeps the newest whatever it weighs", () => {
  const gone: number[] = [], shelf = new Shelf(100), pic = (n: number, size: number) => ({ bytes: size, width: 1, height: 1, letGo: () => { gone.push(n); } });
  const third = pic(3, 40);
  shelf.add(pic(1, 40)); shelf.add(pic(2, 40)); shelf.add(third);
  expect([gone, shelf.bytes]).toEqual([[1], 80]);
  shelf.remove(third); shelf.remove(third);
  expect(shelf.bytes).toBe(40);
  shelf.add(pic(4, 500));
  expect([gone, shelf.bytes]).toEqual([[1, 2], 500]);
});
it("lets go of the oldest when small files are large pictures", () => {
  const gone: number[] = [], shelf = new Shelf(1000, 100), pic = (n: number) => ({ bytes: 1, width: 10, height: 5, letGo: () => { gone.push(n); } });
  for (const n of [1, 2, 3, 4]) shelf.add(pic(n));
  expect([gone, shelf.bytes]).toEqual([[1, 2], 2]);
});
