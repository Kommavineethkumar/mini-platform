// Crop and resize a picture (Labs): the arithmetic of a crop, what a file says about itself, and what the copy is called.
import { describe, expect, it } from "vitest";
import { photoTaken } from "../src/inside/photo";
import { photoPlace } from "../src/pictureedit/place";
import { moves, saysPlace, typeOf } from "../src/pictureedit/inspect";
import { beginSteps, changeWords, editedName, firstFormat, flipEdit, freeName, growCrop, guessBytes, HANDLES, LEAST, matrixOf, moveCrop, outSize, pullCrop, redoStep, roughly, samples, setShape, startEdit, step, tooLong, tooManyPixels, turnEdit, typeCrop, undoStep, viewOf, type Dims, type Edit, type Rect } from "../src/pictureedit/model";

const photo: Dims = { w: 4000, h: 3000 };
const fresh = startEdit(photo, "jpeg");
const inside = (c: Rect, v: Dims) => c.x >= 0 && c.y >= 0 && c.w >= 1 && c.h >= 1 && c.x + c.w <= v.w && c.y + c.h <= v.h && [c.x, c.y, c.w, c.h].every(Number.isInteger);
/** Where a point of the original ends up in the copy. */
const send = (edit: Edit, x: number, y: number, out = outSize(edit.crop, edit.size)) => { const [a, b, c, d, e, f] = matrixOf(edit, photo, out); return [Math.round(a * x + c * y + e), Math.round(b * x + d * y + f)]; };

describe("shapes", () => {
  it("fits the largest one, standing the way the picture does", () => {
    expect(setShape(fresh, photo, "square").crop).toEqual({ x: 500, y: 0, w: 3000, h: 3000 });
    expect(setShape(fresh, photo, "16:9").crop).toEqual({ x: 0, y: 375, w: 4000, h: 2250 });
    const upright = { w: 3000, h: 4000 };
    expect(setShape(startEdit(upright, "jpeg"), upright, "4:3").crop).toEqual({ x: 0, y: 0, w: 3000, h: 4000 });
    expect(setShape(fresh, photo, "4:3", true).crop).toEqual({ x: 875, y: 0, w: 2250, h: 3000 });
  });
  it("does not shrink the crop as shapes are tried one after another, and Free leaves it alone", () => {
    let edit = fresh;
    for (const shape of ["square", "16:9", "4:3", "square", "16:9"] as const) edit = setShape(edit, photo, shape);
    expect(edit.crop).toEqual({ x: 0, y: 375, w: 4000, h: 2250 });
    expect(setShape(edit, photo, "free").crop).toEqual(edit.crop);
  });
  it("holds the shape on every handle, inside the picture, however far it is pulled", () => {
    const start: Rect = { x: 1000, y: 800, w: 1600, h: 900 };
    for (const ratio of [undefined, 1, 16 / 9, 3 / 4]) for (const at of HANDLES) for (const dx of [-9000, -333, 0, 217, 9000]) for (const dy of [-9000, -100, 51, 9000]) {
      const c = pullCrop(ratio ? { ...start, h: Math.min(2000, Math.round(1600 / ratio)), w: ratio === 3 / 4 ? 1500 : 1600 } : start, at, dx, dy, photo, ratio, 40);
      expect(inside(c, photo), `${at} ${dx} ${dy} ${ratio} ${JSON.stringify(c)}`).toBe(true);
      expect(Math.min(c.w, c.h)).toBeGreaterThanOrEqual(39);
      if (ratio) expect(Math.abs(c.w - c.h * ratio)).toBeLessThanOrEqual(ratio);
    }
  });
  it("keeps the side across from the handle where it is", () => {
    const start: Rect = { x: 1000, y: 800, w: 1600, h: 900 };
    expect(pullCrop(start, "nw", 100, 50, photo)).toEqual({ x: 1100, y: 850, w: 1500, h: 850 });
    expect(pullCrop(start, "e", 100, 999, photo)).toEqual({ x: 1000, y: 800, w: 1700, h: 900 });
    const held = pullCrop(start, "nw", -160, 0, photo, 16 / 9);
    expect([held.x + held.w, held.y + held.h, held.w, held.h]).toEqual([2600, 1700, 1760, 990]);
  });
});

describe("keys and typed numbers", () => {
  const start: Rect = { x: 100, y: 100, w: 500, h: 400 };
  it("moves up to the edge and no further", () => {
    expect(moveCrop(start, -40, 0, photo)).toMatchObject({ x: 60, y: 100, w: 500 });
    expect(moveCrop(start, 99999, -99999, photo)).toEqual({ x: 3500, y: 0, w: 500, h: 400 });
  });
  it("grows from the top left, and to the other side when there is no room", () => {
    expect(growCrop(start, 40, 0, photo)).toEqual({ x: 100, y: 100, w: 540, h: 400 });
    expect(growCrop({ x: 3500, y: 0, w: 500, h: 400 }, 40, 0, photo)).toEqual({ x: 3460, y: 0, w: 540, h: 400 });
    expect(growCrop(start, 40, 0, photo, 1.25)).toEqual({ x: 100, y: 100, w: 540, h: 432 });
    expect(growCrop(start, 0, -9999, photo).h).toBe(LEAST);
  });
  it("takes numbers that make no sense without leaving the picture", () => {
    for (const set of [{ x: 1e9 }, { y: -5 }, { w: 0 }, { h: 1e9 }, { w: 12.6 }]) for (const ratio of [undefined, 16 / 9]) expect(inside(typeCrop(start, set, photo, ratio), photo), JSON.stringify(set)).toBe(true);
    expect(typeCrop(start, { h: 900 }, photo, 16 / 9)).toMatchObject({ w: 1600, h: 900 });
  });
  it("works on a picture of one pixel and on a long thin one", () => {
    for (const small of [{ w: 1, h: 1 }, { w: 9000, h: 3 }]) for (const shape of ["square", "16:9", "original"] as const) {
      const edit = setShape(startEdit(small, "png"), small, shape);
      expect(inside(edit.crop, small)).toBe(true);
      for (const at of HANDLES) expect(inside(pullCrop(edit.crop, at, -50, 70, small, 1.5), small)).toBe(true);
      expect(outSize(edit.crop, { by: "long", px: 800 }).h).toBeGreaterThanOrEqual(1);
    }
  });
});

describe("turning", () => {
  const cut: Edit = { ...fresh, crop: { x: 200, y: 100, w: 1000, h: 600 }, size: { by: "width", px: 500 } };
  it("takes the crop and the size along, and four turns or two flips change nothing", () => {
    const right = turnEdit(cut, photo, 1);
    expect(viewOf(photo, right.turn)).toEqual({ w: 3000, h: 4000 });
    expect(right.crop).toEqual({ x: 2300, y: 200, w: 600, h: 1000 });
    expect(outSize(right.crop, right.size)).toEqual({ w: 300, h: 500 });
    expect([1, 1, 1, 1].reduce((e) => turnEdit(e, photo, 1), cut)).toEqual(cut);
    expect(turnEdit(turnEdit(flipEdit(cut, photo), photo, 1), photo, -1)).toEqual(flipEdit(cut, photo));
    expect(flipEdit(flipEdit(cut, photo), photo)).toEqual(cut);
  });
  it("puts the same corner of the crop in the same corner of the copy", () => {
    expect([send(cut, 200, 100), send(cut, 1200, 700)]).toEqual([[0, 0], [500, 300]]);
    const right = turnEdit(cut, photo, 1); // what was at the top left is at the top right
    expect([send(right, 200, 100), send(right, 1200, 700)]).toEqual([[300, 0], [0, 500]]);
    const flipped = flipEdit(right, photo);
    expect([send(flipped, 200, 100), send(flipped, 1200, 700)]).toEqual([[0, 0], [300, 500]]);
    const back = turnEdit(flipped, photo, 1); // turned as seen, also when it is flipped
    expect([send(back, 200, 100), send(back, 1200, 700)]).toEqual([[500, 0], [0, 300]]);
  });
});

it("makes a copy smaller by its longest side, its width or its height, and never larger", () => {
  const crop = { x: 0, y: 0, w: 4000, h: 3000 };
  expect(outSize(crop, { by: "long", px: 1600 })).toEqual({ w: 1600, h: 1200 });
  expect(outSize({ ...crop, w: 1500 }, { by: "long", px: 1600 })).toEqual({ w: 800, h: 1600 });
  expect(outSize(crop, { by: "height", px: 300 })).toEqual({ w: 400, h: 300 });
  expect(outSize(crop, { by: "width", px: 9000 })).toEqual({ w: 4000, h: 3000 });
});

it("takes one drag as one step, and a drag that comes back as none", () => {
  const at = (x: number): Edit => ({ ...fresh, crop: { x, y: 0, w: 100, h: 100 } });
  let s = beginSteps(at(0));
  s = step(step(step(s, at(1), "drag:1"), at(2), "drag:1"), at(9), "drag:2");
  expect(s.past.map((e) => e.crop.x)).toEqual([0, 2]);
  s = undoStep(s);
  expect(s.now.crop.x).toBe(2);
  expect(redoStep(s).now.crop.x).toBe(9);
  expect(undoStep(undoStep(undoStep(s))).now.crop.x).toBe(0);
  expect(step(s, at(5)).next).toEqual([]);
  const back = step(step(beginSteps(at(0)), at(7), "drag:3"), at(0), "drag:3");
  expect([back.past.length, back.now.crop.x]).toEqual([0, 0]);
});

it("names the copy after the picture, once, with a number when the name is in use", () => {
  expect(editedName("Harbour.PNG", "jpeg")).toBe("Harbour edited.jpg");
  expect(editedName("Harbour edited 2.jpg", "webp")).toBe("Harbour edited.webp");
  expect(editedName("no extension", "png")).toBe("no extension edited.png");
  expect(editedName("港の夕暮れ.jpg", "jpeg")).toBe("港の夕暮れ edited.jpg");
  expect(freeName("a.jpg", "jpeg", ["A EDITED.jpg", "a edited 2.jpg"])).toBe("a edited 3.jpg");
  const long = freeName(`${"港".repeat(84)}.jpg`, "jpeg", []);
  expect(new TextEncoder().encode(long).length).toBeLessThanOrEqual(250);
  expect(long).toMatch(/^港+ edited\.jpg$/);
});

it("starts from what the picture is, and from what this browser can write", () => {
  const all = ["jpeg", "png", "webp"] as const;
  expect(firstFormat("image/webp", false, all)).toBe("webp");
  expect(firstFormat("image/webp", false, ["jpeg", "png"])).toBe("jpeg");
  expect(firstFormat("image/webp", true, ["jpeg", "png"])).toBe("png");
  expect(firstFormat("image/gif", false, all)).toBe("png");
  expect(firstFormat("image/avif", false, all)).toBe("jpeg");
});

it("judges and says sizes, and refuses what is too large in words", () => {
  for (const out of [{ w: 4000, h: 3000 }, { w: 9000, h: 40 }, { w: 1, h: 1 }]) for (const at of samples(out)) expect(inside(at, out)).toBe(true);
  expect(guessBytes(1000, 500, { w: 100, h: 100 })).toBe(20_000);
  expect([roughly(874.2 * 1024) / 1024, roughly(3.4567 * 1048576) / 1048576, roughly(12)]).toEqual([870, expect.closeTo(3.5), 1024]);
  expect([changeWords(12, 100), changeWords(100, 100), changeWords(130, 100)]).toEqual(["88% smaller", "", "larger than the original"]);
  expect(tooManyPixels(photo)).toBeUndefined();
  expect(tooManyPixels({ w: 20_000, h: 10_000 })).toBe("It is 20,000 × 10,000 pixels, 200 million in all. Files can edit pictures of up to 120 million.");
  expect(tooLong({ w: 20_000, h: 100 })).toContain("16,384");
});

// ---- what the bytes say
const cat = (...parts: (string | number[] | Uint8Array)[]) => new Uint8Array(parts.flatMap((p) => typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : [...p]));
const n32 = (v: number, little = false) => { const b = [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]; return little ? b.reverse() : b; };
const n16 = (v: number, little = false) => little ? [v & 255, v >> 8] : [v >> 8, v & 255];
/** The camera's details with a place, or with the empty one some phones write. */
function details({ little = false, over = 1 } = {}): Uint8Array {
  const a = (v: number) => n16(v, little), b = (v: number) => n32(v, little), entry = (tag: number, type: number, count: number, value: number) => [...a(tag), ...a(type), ...b(count), ...b(value)];
  const triple = [41, over, 8, over, 30, over].flatMap(b);
  return cat(little ? "II" : "MM", a(42), b(8), a(1), entry(0x8825, 4, 1, 26), b(0), a(2), entry(2, 5, 3, 56), entry(4, 5, 3, 80), b(0), triple, triple);
}
const jpeg = (block: Uint8Array) => cat([0xff, 0xd8, 0xff, 0xe1], n16(block.length + 8), "Exif\0\0", block, [0xff, 0xda, 0, 2]);
const part = (name: string, data: Uint8Array) => cat(n32(data.length), name, data, [0, 0, 0, 0]);
const PNG = "\x89PNG\r\n\x1a\n";
const riff = (name: string, data: Uint8Array) => cat(name, n32(data.length, true), data, data.length % 2 ? [0] : []);

describe("what a file says about itself", () => {
  it("finds a place in a JPEG, a PNG, a WebP and an editor's own text, and not an empty one", () => {
    expect(photoPlace(jpeg(details()))).toBe(true);
    expect(photoPlace(jpeg(details({ little: true })))).toBe(true);
    expect(photoPlace(jpeg(details({ over: 0 })))).toBe(false);
    expect(photoTaken(jpeg(details()))).toEqual({});
    expect(saysPlace(cat(PNG, part("IHDR", new Uint8Array(13)), part("eXIf", details()), part("IDAT", new Uint8Array(4))))).toBe(true);
    expect(saysPlace(cat("RIFF", n32(200, true), "WEBP", riff("VP8X", new Uint8Array(10)), riff("EXIF", details())))).toBe(true);
    expect(saysPlace(cat([0xff, 0xd8, 0xff], 'x exif:GPSLatitude="50,6.5N"'))).toBe(true);
    expect(saysPlace(cat([0xff, 0xd8, 0xff], "notes about exif:GPSLatitude in general"))).toBe(false);
  });
  it("tells a picture that moves from one that does not", () => {
    const frame = [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0], gif = (...frames: number[][]) => cat("GIF89a", [1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255], [0x21, 0xf9, 4, 0, 0, 0, 0, 0], ...frames, [0x3b]);
    expect([moves(gif(frame)), moves(gif(frame, frame))]).toEqual([false, true]);
    expect(moves(cat(PNG, part("IHDR", new Uint8Array(13)), part("acTL", new Uint8Array(8))))).toBe(true);
    expect(moves(cat(PNG, part("IHDR", new Uint8Array(13)), part("IDAT", new Uint8Array(8)), part("acTL", new Uint8Array(8))))).toBe(false);
    expect(moves(cat("RIFF", n32(200, true), "WEBP", riff("VP8X", new Uint8Array([2, 0, 0, 0, 0, 0, 0, 0, 0, 0]))))).toBe(true);
  });
  it("reads any bytes at all without failing", () => {
    const whole = [jpeg(details()), cat(PNG, part("eXIf", details())), cat("RIFF", n32(9e8, true), "WEBP", riff("EXIF", details())), cat("GIF89a", new Uint8Array(60).fill(0x2c))];
    let seed = 5;
    for (const bytes of whole) for (let i = 0; i < 400; i++) {
      seed = (seed * 16807) % 2147483647;
      const bent = bytes.slice(0, 1 + (seed % bytes.length));
      bent[seed % bent.length] = seed & 255;
      expect(() => [saysPlace(bent), moves(bent), typeOf(bent)]).not.toThrow();
    }
    expect(typeOf(new Uint8Array())).toBeUndefined();
  });
});
