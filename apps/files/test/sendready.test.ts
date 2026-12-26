// Pictures ready to send (Labs): the parts that must not go wrong, on files built here byte by byte.
// biome-ignore-all lint/complexity/useSimpleNumberKeys: EXIF tags are written as the standard numbers them, in hexadecimal.
import { describe, expect, it } from "vitest";
import { photoTaken } from "../src/inside/photo";
import { dateBlock, kindOf, saysNothing, strip, takeApart, withDate } from "../src/sendready/blocks";
import { fitUnder, make, MESSAGE, ReadyProblem, Stopped, type Drawing, type OutKind, type Want } from "../src/sendready/make";
import { becameWords, besideAll, canBeReady, copyName, countUp, limitOf, roughly, wantKey } from "../src/sendready/plan";
import { givenAway, lookAt, samePlace, together, toldOf, type Says } from "../src/sendready/says";
import { flatColours, seeThrough, uprightTransform } from "../src/sendready/turn";
import { ADOBE, bytes, chunk, DRAWN, exifSeg, FULL, HOME, ICC, IHDR, JFIF, jpeg, PHONE, PHOTO, PNG, riff, seg, tiff, VP8, VP8X, wchunk, XMP } from "./build-picture";

const includes = (b: Uint8Array, words: string) => Buffer.from(b).includes(words);
const clean = (b: Uint8Array) => { const taken = takeApart(b); if (!taken) throw new Error("not taken apart"); return strip(b, taken); };

describe("what a picture says", () => {
  it("reads the place, the phone, the time, the name and the hidden video of a JPEG", () => {
    const { says } = lookAt(PHOTO) ?? {};
    expect(says).toMatchObject({ kind: "jpeg", w: 40, h: 30, turn: 1, talks: true, clip: true, person: "Ana Costa", camera: { name: "Pixel 8", phone: true }, when: { day: { y: 2026, m: 5, d: 3 }, time: { h: 17, min: 42 } } });
    expect(says?.place?.lat).toBeCloseTo(38.71412, 4);
    expect(says?.place?.lon).toBeCloseTo(-9.13321, 4);
  });
  it("reads the other byte order, a place kept only in XMP, PNG and WebP", () => {
    expect(lookAt(jpeg([exifSeg(tiff({ main: { ...PHONE, 0x0112: 6 * 65536 }, gps: { ...HOME, 1: "S" } }, false))]))?.says.place?.lat).toBeCloseTo(-38.71412, 4);
    expect(lookAt(jpeg([seg(0xe1, bytes("http://ns.adobe.com/xap/1.0/\0", XMP))]))?.says.place?.lon).toBeCloseTo(-9.13321, 4);
    expect(lookAt(bytes(PNG, IHDR, chunk("eXIf", FULL), chunk("IDAT", bytes([1])), chunk("IEND", bytes())))?.says).toMatchObject({ kind: "png", camera: { name: "Pixel 8" }, person: "Ana Costa" });
    expect(lookAt(riff(VP8X(8), VP8, wchunk("EXIF", bytes("Exif\0\0", FULL))))?.says).toMatchObject({ kind: "webp", w: 40, h: 30, person: "Ana Costa" });
    expect(lookAt(bytes([0, 0, 0, 24], "ftypheic", new Uint8Array(40), "Exif\0\0", FULL))?.says).toMatchObject({ kind: "heic", camera: { name: "Pixel 8" }, turn: 1 });
  });
  it("does not take a camera without a fix for a place, and reads no nonsense", () => {
    const none = { 1: "N", 2: [[0, 1], [0, 1], [0, 1]] as [number, number][], 3: "E", 4: [[0, 1], [0, 1], [0, 1]] as [number, number][] };
    expect(lookAt(jpeg([exifSeg(tiff({ gps: none }))]))?.says.place).toBeUndefined();
    expect(lookAt(jpeg([exifSeg(tiff({ gps: { ...HOME, 2: [[38, 0], [42, 1], [5, 1]] } }))]))?.says.place).toBeUndefined();
    expect(lookAt(jpeg([exifSeg(tiff({ gps: { ...HOME, 2: [[380, 1], [42, 1], [5, 1]] } }))]))?.says.place).toBeUndefined();
    expect(lookAt(bytes("GIF89a"))).toBeUndefined();
  });
  it("still answers the feature that names photos by their date", () => { expect(photoTaken(PHOTO)).toEqual({ day: { y: 2026, m: 5, d: 3 }, time: { h: 17, min: 42, s: 10 } }); });
});

describe("taking it out", () => {
  it("a JPEG keeps its picture and its colours to the byte, and nothing else", () => {
    const out = clean(PHOTO);
    expect(out).toEqual(jpeg([JFIF, ICC, ADOBE]));
    expect(saysNothing(out)).toBe(true);
    expect(saysNothing(PHOTO)).toBe(false);
    for (const word of ["Pixel", "Ana", "Exif", "GPS", "Lisbon", "at home", "MPF", "ftyp", "voices"]) expect(includes(out, word), word).toBe(false);
  });
  it("a comment between two scans, a small picture in the JFIF block and padding go too", () => {
    const thumb = seg(0xe0, bytes("JFIF\0", [1, 1, 0, 0, 1, 0, 1, 1, 1], "TNY"));
    const [a, b, c, d, e, f, g] = DRAWN as [Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array];
    expect(clean(bytes([0xff, 0xd8], thumb, [0xff, 0xff], a, b, c, d, e, seg(0xfe, bytes("hello")), f, g, [0xff, 0xd9]))).toEqual(jpeg([JFIF]));
  });
  it("a PNG loses its texts, its EXIF and what follows it, and keeps what changes how it looks", () => {
    const keep = [IHDR, chunk("iCCP", bytes("p\0\0x")), chunk("tRNS", bytes([1])), chunk("IDAT", bytes([1, 2])), chunk("IDAT", bytes([3]))], end = chunk("IEND", bytes());
    const png = bytes(PNG, ...keep.slice(0, 2), chunk("tEXt", bytes("Author\0Ana")), chunk("iTXt", bytes("XML:com.adobe.xmp\0", XMP)), chunk("tIME", bytes([7])), chunk("eXIf", FULL), chunk("caBX", bytes("who")), ...keep.slice(2), end, "after");
    expect(clean(png)).toEqual(bytes(PNG, ...keep, end));
    expect(saysNothing(clean(png))).toBe(true);
  });
  it("a WebP loses EXIF and XMP and no longer promises them", () => {
    const webp = riff(VP8X(0x1c), wchunk("ICCP", bytes("abc")), VP8, wchunk("EXIF", FULL), wchunk("XMP ", bytes(XMP)), wchunk("WHO?", bytes("me")));
    expect(clean(webp)).toEqual(riff(VP8X(0x10), wchunk("ICCP", bytes("abc")), VP8));
    expect(saysNothing(clean(webp))).toBe(true);
  });
  it("keeps the date alone when asked, in every kind, and it reads back", () => {
    const date = dateBlock("2026:05:03 17:42:10");
    for (const plain of [clean(PHOTO), bytes(PNG, IHDR, chunk("IDAT", bytes([1])), chunk("IEND", bytes())), riff(VP8), riff(VP8X(0), VP8)]) {
      const dated = withDate(plain, date) ?? new Uint8Array(), kind = kindOf(plain);
      expect(lookAt(dated)?.says, kind).toMatchObject({ w: 40, h: 30, when: { day: { y: 2026, m: 5, d: 3 } } });
      expect(givenAway(lookAt(dated)?.says as Says), kind).toEqual(["Says when it was taken"]);
      expect(saysNothing(dated, date), kind).toBe(true);
      expect(saysNothing(dated), kind).toBe(false);
      expect(saysNothing(dated, dateBlock("2026:05:04 17:42:10")), kind).toBe(false);
    }
  });
  it("notices talk that stands where no block of its own holds it", () => {
    const [, ...rest] = DRAWN, odd = bytes([0xff, 0xd8], seg(0xdb, bytes("Exif\0\0", new Uint8Array(30))), ...rest, [0xff, 0xd9]);
    expect(saysNothing(odd)).toBe(false);
  });
  it("survives damaged and hostile bytes, and never calls one of them clean", () => {
    const good = [PHOTO, bytes(PNG, IHDR, chunk("eXIf", FULL), chunk("IDAT", bytes([1])), chunk("IEND", bytes())), riff(VP8X(12), VP8, wchunk("EXIF", FULL))];
    let seed = 7;
    const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (const file of good) {
      for (let cut = 0; cut < file.length; cut += 3) { const part = file.subarray(0, cut), taken = takeApart(part); lookAt(part); if (taken) expect(takeApart(strip(part, taken))?.blocks.some((b) => b.talk) ?? false).toBe(false); }
      for (let i = 0; i < 1500; i++) {
        const broken = file.slice();
        for (let k = 0; k < 4; k++) broken[Math.floor(random() * Math.min(1400, broken.length))] = Math.floor(random() * 256);
        lookAt(broken);
        const taken = takeApart(broken);
        if (taken) { const out = strip(broken, taken); expect(out.length).toBeLessThanOrEqual(broken.length + 12); if (saysNothing(out)) expect(includes(out, "Exif\0\0")).toBe(false); }
      }
    }
    // A directory that points to itself, and one that claims more than there is.
    const loop = tiff({ main: { 0x8769: 8, 0x8825: 8 } });
    expect(lookAt(jpeg([exifSeg(loop)]))?.says.talks).toBe(true);
    expect(lookAt(jpeg([exifSeg(bytes("II*\0", [255, 255, 255, 255]))]))?.says.place).toBeUndefined();
  });
});

const drawing = (over: Partial<Drawing> = {}, weigh: (w: number, h: number, kind: OutKind, q: number) => number = (w, h, kind, q) => kind === "png" ? w * h * 2 : (w * h * q * q) / 2) => {
  const asked: string[] = [];
  const made: Drawing = { w: 4000, h: 3000, clear: false, flat: false, close: () => { asked.push("close"); }, async write(w, h, kind, quality) {
    asked.push(`${kind} ${w}x${h} ${quality.toFixed(2)}`);
    const size = Math.round(weigh(w, h, kind, quality)), pad = (n: number) => { const out = new Uint8Array(Math.max(0, n)); return out; };
    if (kind === "png") return bytes(PNG, IHDR, chunk("IDAT", pad(size - 90)), chunk("IEND", bytes()));
    if (kind === "webp") return riff(VP8, wchunk("ALPH", pad(size - 60)));
    // As some browsers do, it writes its own note into what it saves.
    const [table, frame, huff, scan] = DRAWN as [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
    return bytes([0xff, 0xd8], JFIF, table, frame, huff, scan, pad(size - 200), [0xff, 0xd9]);
  }, ...over };
  return { made, asked, draw: async () => made };
};
const WANT: Want = { way: "message", limit: 2_000_000, keepDate: false, kind: "auto" };
const big = (says: Partial<Says> = {}): Says => ({ kind: "jpeg", w: 4000, h: 3000, turn: 1, talks: true, ...says });
/** A photo that weighs what a phone's does. */
const HEAVY = jpeg([JFIF, exifSeg(FULL)].concat(ICC), new Uint8Array(6_000_000));
const heavyDrawing = () => { const [a, b, c, d] = DRAWN as [Uint8Array, Uint8Array, Uint8Array, Uint8Array]; return bytes([0xff, 0xd8], exifSeg(FULL), a, b, c, d, new Uint8Array(6_000_000), [0xff, 0xd9]); };
const run = (file: Uint8Array, want: Partial<Want>, says: Partial<Says> = {}, studio = drawing()) => make(file, big(says), takeApart(file), { ...WANT, ...want }, studio.draw).then((made) => ({ ...made, asked: studio.asked }));

describe("under a size", () => {
  it("finds the best quality that fits, by trying", async () => {
    const tried: number[] = [], weigh = (q: number) => Math.round(3_000_000 * q ** 3);
    const found = await fitUnder(1_500_000, 4000, 3000, async (_w, _h, q) => { tried.push(q); return new Uint8Array(weigh(q)); });
    expect(found).toMatchObject({ w: 4000, h: 3000 });
    expect(found?.bytes.length).toBeLessThanOrEqual(1_500_000);
    expect(found?.bytes.length).toBeGreaterThan(1_350_000);
    expect(tried.length).toBeLessThanOrEqual(7);
  });
  it("takes a smaller picture before a spoiled one, and gives up before a tiny one", async () => {
    const write = async (w: number, h: number, q: number) => new Uint8Array(Math.round(w * h * q * 0.5));
    const found = await fitUnder(500_000, 4000, 3000, write);
    expect(found && found.w < 4000 && found.quality >= 0.7).toBe(true);
    expect(found && Math.abs(found.w / found.h - 4 / 3)).toBeLessThan(0.01);
    expect(found?.bytes.length).toBeGreaterThan(350_000);
    expect(await fitUnder(5_000, 4000, 3000, write)).toBeUndefined();
  });
  it("is never fooled by a writer whose sizes jump about", async () => {
    let n = 0;
    const found = await fitUnder(1000, 900, 900, async () => new Uint8Array([900, 1100, 1001, 980, 1500, 999, 2000][n++] ?? 5000));
    expect(found?.bytes.length).toBeLessThanOrEqual(1000);
  });
});

describe("what each wish makes", () => {
  it("full size, private: not a byte of the picture changes", async () => {
    const out = await run(PHOTO, { way: "private" });
    expect(out).toMatchObject({ how: "private", kind: "jpeg", asked: [] });
    expect(out.bytes).toEqual(clean(PHOTO));
  });
  it("a turned one is saved again upright and says so; a moving one never is", async () => {
    const turned = await run(PHOTO, { way: "private" }, { turn: 6 }, drawing({ w: 3000, h: 4000 }));
    expect(turned).toMatchObject({ how: "drawn", w: 3000, h: 4000, note: "Turned upright, so it was saved again at full size." });
    const moving = bytes(PNG, IHDR, chunk("acTL", bytes([1])), chunk("tEXt", bytes("a\0b")), chunk("IDAT", bytes([1])), chunk("IEND", bytes()));
    expect(await run(moving, {}, { kind: "png", moving: true })).toMatchObject({ how: "private", asked: [] });
    await expect(run(moving, { way: "form", limit: 40 }, { kind: "png", moving: true })).rejects.toThrow(/moving picture/);
  });
  it("for a message: a large photo gets its longest side cut, one that is small and clean is left as it is", async () => {
    expect(await run(heavyDrawing(), {})).toMatchObject({ how: "drawn", w: MESSAGE.longest, h: 1200, kind: "jpeg", asked: ["jpeg 1600x1200 0.82", "close"] });
    const small = jpeg([JFIF]);
    const kept = await run(small, {}, { w: 40, h: 30, talks: false });
    expect(kept).toMatchObject({ how: "same", asked: [] });
    expect(kept.bytes).toBe(small);
    expect(await run(PHOTO, {}, { w: 40, h: 30 })).toMatchObject({ how: "private" });
  });
  it("a file whose weight sits behind the picture is not drawn again for it", async () => { expect(await run(HEAVY, {}, { w: 1600, h: 1200 })).toMatchObject({ how: "private" }); });
  it("for a form: stays under, keeps one that fits already, and says when it can't be done", async () => {
    const out = await run(heavyDrawing(), { way: "form", limit: 1_000_000 });
    expect(out.bytes.length).toBeLessThanOrEqual(1_000_000);
    expect(await run(PHOTO, { way: "form", limit: 1_000_000 })).toMatchObject({ how: "private", w: 4000 });
    await expect(run(heavyDrawing(), { way: "form", limit: 3000 })).rejects.toThrow(ReadyProblem);
  });
  it("a WebP or HEIC becomes a JPEG for a form", async () => {
    expect((await run(riff(VP8), { way: "form" }, { kind: "webp" })).kind).toBe("jpeg");
    expect((await run(bytes([0, 0, 0, 24], "ftypheic"), { way: "private" }, { kind: "heic" })).kind).toBe("jpeg");
  });
  it("a screenshot stays a PNG while that is the lighter or the sharper one; a photo saved as PNG does not", async () => {
    const shot = bytes(PNG, IHDR, chunk("IDAT", new Uint8Array(700_000)), chunk("IEND", bytes()));
    expect((await run(shot, {}, { kind: "png" }, drawing({ flat: true }, (_w, _h, kind) => kind === "png" ? 200_000 : 300_000))).kind).toBe("png");
    expect((await run(shot, {}, { kind: "png" }, drawing())).kind).toBe("jpeg");
    // Made smaller it would weigh more than it does now: then it stays whole.
    expect(await run(shot, {}, { kind: "png" }, drawing({ flat: true }, () => 900_000))).toMatchObject({ how: "private", w: 4000 });
  });
  it("see-through pictures stay see-through, and turn white rather than black in a JPEG", async () => {
    const logo = bytes(PNG, IHDR, chunk("IDAT", new Uint8Array(900_000)), chunk("IEND", bytes()));
    const form = await run(logo, { way: "form", limit: 400_000 }, { kind: "png" }, drawing({ clear: true }));
    expect(form.kind).toBe("png");
    expect(form.bytes.length).toBeLessThanOrEqual(400_000);
    expect(await run(logo, { kind: "jpeg" }, { kind: "png" }, drawing({ clear: true }))).toMatchObject({ kind: "jpeg", note: expect.stringContaining("white") });
  });
  it("keeps the date when asked and stays under the size with it", async () => {
    const when = { day: { y: 2026, m: 5, d: 3 }, time: { h: 17, min: 42, s: 10 } }, out = await run(heavyDrawing(), { way: "form", limit: 1_000_000, keepDate: true }, { when });
    expect(givenAway(lookAt(out.bytes)?.says as Says)).toEqual(["Says when it was taken"]);
    expect(out.bytes.length).toBeLessThanOrEqual(1_000_000);
  });
  it("hands over nothing when what the browser saved cannot be checked, and stops when told to", async () => {
    const odd = drawing({ write: async () => bytes("not a picture") });
    await expect(run(heavyDrawing(), {}, {}, odd)).rejects.toThrow(/take everything out/);
    await expect(make(heavyDrawing(), big(), takeApart(heavyDrawing()), WANT, drawing().draw, () => false)).rejects.toThrow(Stopped);
    await expect(run(heavyDrawing(), {}, { w: 12000, h: 9000 })).rejects.toThrow(/too large/);
  });
});

describe("standing upright", () => {
  // Where the stored picture's top left and top right corners must end up, for each way a camera can be held.
  const corners: Record<number, [string, string]> = { 1: ["left top", "right top"], 2: ["right top", "left top"], 3: ["right bottom", "left bottom"], 4: ["left bottom", "right bottom"], 5: ["left top", "left bottom"], 6: ["right top", "right bottom"], 7: ["right bottom", "right top"], 8: ["left bottom", "left top"] };
  for (const [turn, [topLeft, topRight]] of Object.entries(corners)) it(`turn ${turn}`, () => {
    const n = Number(turn), side = n >= 5, w = side ? 30 : 40, h = side ? 40 : 30, [a, b, c, d, e, f] = uprightTransform(n, w, h);
    const place = (x: number, y: number) => { const px = a * x + c * y + e, py = b * x + d * y + f; return `${px === 0 ? "left" : px === w ? "right" : px} ${py === 0 ? "top" : py === h ? "bottom" : py}`; };
    expect([place(0, 0), place(40, 0)]).toEqual([topLeft, topRight]);
  });
  it("tells a screenshot from a photo, and sees what is see-through", () => {
    const flat = new Uint8ClampedArray(4000).fill(255), photo = Uint8ClampedArray.from({ length: 4000 }, (_, i) => i % 4 === 3 ? 255 : (i * 7919) % 256);
    expect([flatColours(flat), flatColours(photo), seeThrough(flat)]).toEqual([true, false, false]);
    flat[7] = 0;
    expect(seeThrough(flat)).toBe(true);
  });
});

const at = (lat: number, lon: number, d = 3): Says => ({ kind: "jpeg", turn: 1, talks: true, place: { lat, lon }, camera: { name: "Pixel 8", phone: true }, when: { day: { y: 2026, m: 5, d }, time: { h: 12, min: 0, s: 0 } } });
describe("in words", () => {
  it("photos some metres apart share a place, across the date line too", () => {
    expect(samePlace([at(38.71412, -9.13321, 3), at(38.7142, -9.13315, 9), at(38.71407, -9.1333, 9), at(38.72251, -9.14012, 16)])).toEqual({ count: 3, days: 2 });
    expect(samePlace([at(-17, 179.9999), at(-17, -179.9999)]).count).toBe(2);
    expect(samePlace([])).toEqual({ count: 0, days: 0 });
  });
  it("says it so that a person feels it, without a number from the map", () => {
    const told = together([at(38.71412, -9.13321, 3), at(38.7142, -9.13315, 9), at(38.72251, -9.14012, 16), { kind: "png", turn: 1, talks: false }], "en-US");
    expect(told.map(({ line }) => line)).toEqual(["2 of these 4 were taken at the same place, on 2 different days", "3 of these 4 say which phone, and when"]);
    expect(told[1]?.more).toMatch(/^Pixel 8 · May 3.+16, 2026$/);
    expect(JSON.stringify(told)).not.toMatch(/38\.7|9\.1/);
    expect(together([at(1, 1)], "en-US").map(({ line }) => line)).toEqual(["It says where it was taken", "It says which phone, and when"]);
    expect(together([at(1, 1), at(40, 1)])[0]?.line).toBe("Both say where they were taken");
    expect(together([{ kind: "png", turn: 1, talks: false }])).toEqual([]);
  });
  it("one picture, in one sentence", () => {
    expect(toldOf({ ...at(1, 1), person: "Ana", clip: true })).toBe("says where it was taken, which phone took it and when, and has a name written in it, and holds a short video");
    expect(toldOf({ kind: "png", turn: 1, talks: true })).toBe("has notes written inside");
    expect(toldOf({ kind: "png", turn: 1, talks: false })).toBe("");
  });
  it("names, places and totals", () => {
    expect(copyName("Sale/IMG_1.JPG", "jpeg", false)).toBe("IMG_1.JPG");
    expect(copyName("IMG_1.heic", "jpeg", true)).toBe("IMG_1 ready to send.jpg");
    expect(copyName("a.b.png", "jpeg", false)).toBe("a.b.jpg");
    expect(besideAll(["A/B/1.jpg", "A/B/2.jpg"])).toBe("A/B");
    expect(besideAll(["A/B/1.jpg", "A/C/2.jpg", "A/3.jpg"])).toBe("A");
    expect(["a.jpg", "a.HEIC", "a.gif", "a.svg", "a.pdf"].map((path) => canBeReady({ path, kind: "file" }))).toEqual([true, true, false, false, false]);
    expect([limitOf(null), limitOf(0), limitOf(0.5), limitOf(500)]).toEqual([undefined, undefined, 500_000, undefined]);
    expect([roughly(24.4 * 1024 * 1024), roughly(1.9 * 1024 * 1024)]).toEqual(["24 MB", "1.9 MB"]);
    const made = { kind: "jpeg" as const, w: 1600, h: 1200, how: "drawn" as const, size: 300 };
    expect(countUp([{ size: 4000, outcome: { made } }, { size: 900, outcome: { problem: "no" } }, { size: 100, outcome: { made: { ...made, how: "same", size: 100 } } }, { size: 5 }])).toEqual({ copies: 2, before: 4100, after: 400, same: 1, left: 1, waiting: 1 });
    expect([becameWords(made, "message"), becameWords(made, "form", 4000), becameWords(made, "form", 1600)]).toEqual(["", "Made smaller to fit", "Still full size"]);
    expect(wantKey({ ...WANT, way: "private", kind: "png" })).toBe(wantKey({ ...WANT, way: "private", limit: 5 }));
  });
});
