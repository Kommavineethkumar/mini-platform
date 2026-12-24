// biome-ignore-all lint/complexity/useSimpleNumberKeys: EXIF tags are written as the standard numbers them, in hexadecimal.
// Go through photos (Labs): what is worked out before anything is drawn or moved.
import { describe, expect, it, vi } from "vitest";
import { printOf, type Print } from "../src/copies/alike";
import type { JobSteps, JobWatch } from "../src/pick/job";
import { makeShelf } from "../src/photos/bounded";
import { bringBack, choiceOf, countUp, keep, nextToDo, NOTHING, say, since, startAgain, takeApart, takeBack, unitChoice } from "../src/photos/choose";
import { cutShort, factsOf, takenAt } from "../src/photos/facts";
import { bandAt, besideRow, dayAt, gridFor, layOut, nearView, shapeOf, type Row } from "../src/photos/layout";
import { crispness, greyOf, hintsFor, measure, type Measured } from "../src/photos/measure";
import { dayLabel, groupDays, inTime, look, momentLabel, oneMoment, unitsOf, type Shot } from "../src/photos/moments";
import { photosHere, photosOf, type Photo } from "../src/photos/photo";
import { besideWords, buttonWords, doneWords, folderFor, freeFolder, planFinal } from "../src/photos/plan";
import { runFinal, undoFinal } from "../src/photos/run";
import { stripPaths } from "../src/photos/Strip";
import { moved, WHOLE } from "../src/photos/ZoomPhoto";
import { bytes, exifSeg, JFIF, jpeg, seg, tiff } from "./build-picture";

const entry = (name: string, size = 1000, kind = "file") => ({ path: `Trip/${name}`, name, kind, size, mtime: 5 });
const photo = (name: string, over: Partial<Photo> = {}): Photo => ({ path: `Trip/${name}`, name, size: 1000, mtime: 5, kind: "photo", with: [], ...over });
const T = Date.UTC(2026, 4, 2, 10, 15, 30);
const shot = (name: string, at: number, over: Partial<Shot> = {}): Shot => ({ photo: photo(name), at, ...over });

/** A made-up picture of 64 by 64: a bright shape on a slope of colour, `dx` to the side, with grain. */
function drawing(dx = 0, { tone = 0, seed = 1, flat = false } = {}): Print {
  const rgba = new Float32Array(64 * 64 * 4);
  let r = seed;
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    r = (r * 16807) % 2147483647;
    const inside = Math.hypot(x - 30 - dx, y - 34) < 14, base = flat ? 6 : inside ? 220 : 60 + y * 1.4, value = base + (r % 7) - 3, at = (y * 64 + x) * 4;
    rgba[at] = value + tone; rgba[at + 1] = value; rgba[at + 2] = value - tone / 2;
  }
  return printOf(rgba, 4032, 3024);
}

describe("which files are photos", () => {
  it("keeps what belongs to a photo with it, and leaves the rest of the folder out", () => {
    const all = photosOf([entry("IMG_10.jpg"), entry("IMG_9.HEIC"), entry("IMG_9.MOV"), entry("IMG_9.AAE"), entry("img_10.NEF"), entry("IMG_10.xmp"), entry("VID_1.mp4"), entry("DSC_4.CR2"), entry("lonely.xmp"),
      entry("notes.md"), entry("logo.svg"), entry("Album.jpg", 0, "dir"), { ...entry("IMG_11.jpg"), hidden: true }, { ...entry("IMG_12.jpg"), blocked: true }]);
    expect(all.map((one) => [one.name, one.kind, one.with.map((file) => file.name)])).toEqual([
      ["DSC_4.CR2", "raw", []], ["IMG_9.HEIC", "photo", ["IMG_9.MOV", "IMG_9.AAE"]], ["IMG_10.jpg", "photo", ["img_10.NEF", "IMG_10.xmp"]], ["VID_1.mp4", "video", []]]);
  });
  it("does not split one name into one photo when two pictures carry it", () => {
    expect(photosOf([entry("a.jpg"), entry("a.png"), entry("a.dng")]).map((one) => [one.name, one.with.length])).toEqual([["a.jpg", 1], ["a.png", 0]]);
  });
  it("is offered for a folder of photos, not for a project with some pictures in it", () => {
    const many = Array.from({ length: 12 }, (_, i) => entry(`IMG_${i}.jpg`));
    expect(photosHere(many)).toBe(12);
    expect(photosHere([...many, ...Array.from({ length: 13 }, (_, i) => entry(`page${i}.tsx`))])).toBe(0);
    expect(photosHere([...many.slice(0, 6), ...many.slice(0, 6).map((one) => entry(one.name.replace("jpg", "nef"))), entry("plan.md")])).toBe(6);
    expect(photosHere([entry("a.jpg"), entry("b.jpg")])).toBe(0);
    expect(photosHere([entry("a.mp4"), entry("b.mp4"), entry("c.mp4")])).toBe(0);
  });
});

describe("what a photo says of itself", () => {
  const when = { 0x9003: "2026:05:02 10:15:30" };
  it("reads its date, its shape and how it is turned", () => {
    const flat = factsOf(jpeg([JFIF, exifSeg(tiff({ main: { 0x0112: 1 }, exif: when }))]));
    expect(flat).toMatchObject({ at: T, w: 40, h: 30, turn: 1 });
    // The entry is a long there, as some programs write it; standing up swaps the sides.
    const file = jpeg([exifSeg(tiff({ main: { 0x0112: 6 }, exif: when }, false))]), up = factsOf(file);
    expect(up).toMatchObject({ at: T, w: 30, h: 40, turn: 6, little: false });
    expect(file[(up.turnAt ?? 0) + 3]).toBe(6);
  });
  it("asks for more when the camera's notes go on past what was read, and takes any bytes", () => {
    const file = jpeg([exifSeg(tiff({ exif: when })), seg(0xe2, new Uint8Array(60_000))]), start = file.subarray(0, 40_000);
    expect(cutShort(start, factsOf(start))).toBe(true);
    expect(cutShort(file, factsOf(file))).toBe(false);
    for (const odd of [new Uint8Array(), bytes([0xff, 0xd8, 0xff]), bytes("not a picture"), bytes([0xff, 0xd8, 0xff, 0xe1, 0, 0]), file.subarray(0, 30)]) expect(() => factsOf(odd)).not.toThrow();
  });
  it("reads a PNG's shape, and an iPhone photo's date wherever its notes stand", () => {
    const png = new Uint8Array(40); png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); new DataView(png.buffer).setUint32(16, 800); new DataView(png.buffer).setUint32(20, 600);
    expect(factsOf(png)).toEqual({ turn: 1, w: 800, h: 600 });
    expect(factsOf(bytes([0, 0, 0, 24], "ftypheic", new Uint8Array(200), "Exif iinf", new Uint8Array(30), "Exif\0\0", tiff({ exif: when })))).toEqual({ turn: 1, at: T });
  });
  it("goes by the name, then by the file, and says when it is only a guess", () => {
    expect(takenAt({ name: "PXL_20260502_101530.mp4", mtime: 1 }, undefined)).toEqual({ at: T });
    expect(takenAt({ name: "IMG-20260502-WA0003.jpg", mtime: 1 }, { turn: 1 })).toEqual({ at: Date.UTC(2026, 4, 2, 12), guess: "hour" });
    const local = new Date(2026, 4, 2, 10, 15, 30);
    expect(takenAt({ name: "beach.jpg", mtime: local.getTime() }, { turn: 1 })).toEqual({ at: T, guess: "file" });
  });
});

describe("days and moments", () => {
  it("groups by the day it was where the photo was taken", () => {
    const units = [shot("a", Date.UTC(2026, 4, 1, 23, 59)), shot("b", Date.UTC(2026, 4, 2, 0, 1)), shot("c", Date.UTC(2026, 4, 2, 9))].map((one) => ({ id: one.photo.path, shots: [one] }));
    expect(groupDays(units, 2026).map((day) => [day.label, day.photos])).toEqual([["Friday 1 May", 1], ["Saturday 2 May", 2]]);
    expect([momentLabel(shot("a", T), "2 May"), momentLabel(shot("a", T, { guess: "hour" }), "2 May")]).toEqual(["2 May, 10:15", "2 May"]);
    expect(dayLabel(T, 2027)).toBe("Saturday 2 May 2026");
    expect(groupDays([], 2026)).toEqual([]);
  });
  const prints = new Map([["Trip/a", drawing(0)], ["Trip/b", drawing(3, { seed: 5 })], ["Trip/c", drawing(-4, { seed: 9 })], ["Trip/close", drawing(1, { seed: 8 })], ["Trip/far", drawing(28, { seed: 3 })], ["Trip/red", drawing(0, { tone: 90 })], ["Trip/dark", drawing(0, { flat: true })], ["Trip/dark2", drawing(0, { flat: true, seed: 4 })]]);
  it("puts shots seconds apart together when they show the same, and no others", () => {
    expect(oneMoment(shot("a", T), shot("b", T + 1000), prints)).toBe(true);
    expect(oneMoment(shot("a", T), shot("red", T + 1000), prints)).toBe(false);
    expect(look(drawing(0), drawing(28)).light).toBeLessThan(0.5);
    expect(oneMoment(shot("a", T), shot("far", T + 1000), prints)).toBe(false);
    // A minute later only what looks nearly alike still counts, and later than that nothing does.
    expect(oneMoment(shot("a", T), shot("close", T + 40_000), prints)).toBe(true);
    expect(oneMoment(shot("a", T), shot("b", T + 40_000), prints)).toBe(false);
    expect(oneMoment(shot("a", T), shot("close", T + 90_000), prints)).toBe(false);
    // Two black nights say nothing about being the same.
    expect(oneMoment(shot("dark", T), shot("dark2", T + 1000), prints)).toBe(false);
    // Not drawn yet, a video, or one standing up and one lying down.
    expect(oneMoment(shot("a", T), shot("new", T + 1000), prints)).toBe(false);
    expect(oneMoment(shot("a", T), shot("b", T + 1000, { photo: photo("b", { kind: "video" }) }), prints)).toBe(false);
    expect(oneMoment(shot("a", T), shot("b", T + 1000), new Map([...prints, ["Trip/b", { ...drawing(3), w: 3024, h: 4032 }]]))).toBe(false);
  });
  it("opens a stack for good when the person took it apart", () => {
    const shots = [shot("b", T + 1000), shot("a", T), shot("c", T + 2000), shot("red", T + 5000)].sort(inTime);
    const units = unitsOf(shots, prints, new Set());
    expect(units.map((unit) => unit.shots.map((one) => one.photo.name))).toEqual([["a", "b", "c"], ["red"]]);
    expect(unitsOf(shots, prints, new Set(["Trip/a", "Trip/b", "Trip/c"])).map((unit) => unit.id)).toEqual(["Trip/a", "Trip/b", "Trip/c", "Trip/red"]);
    expect(unitsOf(shots, new Map(), new Set())).toHaveLength(4);
  });
});

describe("rows", () => {
  const M = { width: 1000, row: 200, gap: 6, heading: 44, between: 20 };
  const rows = (layout: ReturnType<typeof layOut>) => layout.bands.filter((band): band is Row => band.kind === "row");
  it("fills the width with every photo in its own shape", () => {
    const shapes = [1.33, 0.75, 1.33, 1.5, 1.33, 0.75, 0.75, 1.78, 1.33, 1.33, 2.4, 1.33], layout = layOut([12], shapes, M), all = rows(layout);
    expect(all.flatMap((row) => row.cells.map((cell) => cell.index))).toEqual(shapes.map((_, i) => i));
    for (const row of all.slice(0, -1)) {
      const last = row.cells.at(-1);
      expect((last?.x ?? 0) + (last?.w ?? 0)).toBeGreaterThanOrEqual(999);
      expect((last?.x ?? 0) + (last?.w ?? 0)).toBeLessThanOrEqual(1001);
      expect(row.height).toBeGreaterThan(140); expect(row.height).toBeLessThan(290);
      for (const cell of row.cells) expect(Math.abs(cell.w / row.height - (shapes[cell.index] ?? 0))).toBeLessThan(0.03);
    }
    expect(all.at(-1)?.height).toBeLessThanOrEqual(250);
  });
  it("starts each day on its own, does not blow up a lone photo, and copes with nothing", () => {
    const layout = layOut([1, 3], [1.33, 1.33, 1.33, 1.33], M);
    expect(layout.bands.map((band) => band.kind)).toEqual(["day", "row", "day", "row"]);
    expect(rows(layout)[0]).toMatchObject({ height: 200, cells: [{ index: 0, x: 0, w: 266 }] });
    expect(layOut([], [], M).height).toBe(0);
    expect(layOut([2], [1, 1], { ...M, width: 0 }).bands).toEqual([]);
    // Narrower than one photo at that height: it becomes smaller, never wider than the view.
    expect(rows(layOut([2], [3.2, 0.5], { ...M, width: 320 }))[0]).toMatchObject({ height: 100, cells: [{ w: 320 }] });
  });
  it("keeps only what is near the view, among thousands, quickly", () => {
    const shapes = Array.from({ length: 5000 }, (_, i) => [1.33, 0.75, 1.5][i % 3] ?? 1), began = performance.now(), layout = layOut([2000, 3000], shapes, M);
    expect(performance.now() - began).toBeLessThan(150);
    const { from, to } = nearView(layout.bands, 40_000, 800, 700), near = layout.bands.slice(from, to);
    expect(near.length).toBeLessThan(14);
    expect(near[0]?.top).toBeLessThan(39_300); expect((near[0]?.top ?? 0) + (near[0]?.height ?? 0)).toBeGreaterThan(39_300);
    expect(near.at(-1)?.top).toBeLessThan(41_500); expect(layout.bands[to]?.top).toBeGreaterThanOrEqual(41_500);
    expect(nearView(layout.bands, 0, 800, 700).from).toBe(0);
    expect(nearView(layout.bands, layout.height, 800, 0)).toEqual({ from: layout.bands.length, to: layout.bands.length });
    expect(bandAt(layout.bands, -5)).toBe(0);
    const second = layout.bands.find((band) => band.kind === "day" && band.day === 1)?.top ?? 0;
    expect([dayAt(layout.bands, 0), dayAt(layout.bands, second - 1), dayAt(layout.bands, second), dayAt(layout.bands, layout.height + 50)]).toEqual([0, 0, 1, 1]);
  });
  it("goes up and down to the photo that stands nearest", () => {
    const layout = layOut([6], [1.33, 1.33, 1.33, 1.33, 1.33, 1.33], { ...M, width: 800 });
    expect(rows(layout).map((row) => row.cells.length)).toEqual([3, 3]);
    expect([besideRow(layout, 1, 1), besideRow(layout, 5, -1), besideRow(layout, 0, -1), besideRow(layout, 4, 1)]).toEqual([4, 2, 0, 4]);
  });
  it("cuts only extreme shapes, and shows shots of one moment as large as they fit", () => {
    expect([shapeOf(4000, 3000), shapeOf(12000, 2000), shapeOf(500, 5000), shapeOf(undefined, 5)]).toEqual([4 / 3, 3.2, 0.5, 4 / 3]);
    expect(gridFor(2, 1.33, 1100, 600, 12, 34).columns).toBe(2);
    expect(gridFor(6, 1.33, 1100, 700, 12, 34).columns).toBe(3);
    expect(gridFor(2, 1.33, 360, 560, 12, 34).columns).toBe(1);
    // Thirty shots stay worth looking at: the view scrolls.
    const many = gridFor(30, 1.33, 1100, 600, 12, 34);
    expect(many.w).toBeGreaterThanOrEqual(180);
    expect(gridFor(1, 1.33, 0, 0, 12, 34).w).toBeLessThanOrEqual(0);
  });
});

describe("sharp and dark", () => {
  const W = 240, H = 180;
  /** Boxes on a slope, with grain; blurred over `across` and `down` pixels. */
  function picture({ across = 0, down = 0, light = 1, seed = 3 } = {}): Uint8ClampedArray {
    let grey = new Float32Array(W * H), r = seed;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) grey[y * W + x] = (Math.floor(x / 23) + Math.floor(y / 19)) % 2 ? 205 : 40 + x / 6;
    const smear = (dx: number, dy: number, reach: number) => { const out = new Float32Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let sum = 0; for (let k = -reach; k <= reach; k++) sum += grey[Math.min(H - 1, Math.max(0, y + dy * k)) * W + Math.min(W - 1, Math.max(0, x + dx * k))] ?? 0; out[y * W + x] = sum / (2 * reach + 1); } grey = out; };
    if (across) smear(1, 0, across);
    if (down) smear(0, 1, down);
    const rgba = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) { r = (r * 16807) % 2147483647; const value = (grey[i] ?? 0) * light + (r % 9) - 4; rgba.set([value, value, value, 255], i * 4); }
    return rgba;
  }
  const crisp = (rgba: Uint8ClampedArray) => crispness(greyOf(rgba, W * H), W, H);
  it("tells a moved or unsharp shot from a sharp one, whatever the grain", () => {
    const sharp = crisp(picture()), again = crisp(picture({ seed: 77 })), hand = crisp(picture({ across: 4 })), soft = crisp(picture({ across: 2, down: 2 }));
    expect(Math.abs(sharp - again) / sharp).toBeLessThan(0.05);
    // Moved to the side only: the edges across it are as steep as ever, and it still counts as blurred.
    expect(hand).toBeLessThan(sharp * 0.62);
    expect(soft).toBeLessThan(sharp * 0.62);
  });
  it("calls dark only what is almost black, and bright only what is burnt out", () => {
    expect(measure(picture({ light: 0.12 }), W, H)).toMatchObject({ dark: true, bright: false });
    expect(measure(picture({ light: 0.5 }), W, H)).toMatchObject({ dark: false, bright: false });
    expect(measure(picture({ light: 3 }), W, H)).toMatchObject({ dark: false, bright: true });
  });
  it("says something only where there is something to say", () => {
    const one = (crisp_: number, over: Partial<Measured> = {}): Measured => ({ crisp: crisp_, dark: false, bright: false, ...over });
    expect(hintsFor([one(40), one(41), one(20)])).toEqual([undefined, undefined, "Looks blurred"]);
    expect(hintsFor([one(30), one(42), one(36)])).toEqual([undefined, "Sharpest", undefined]);
    expect(hintsFor([one(40), one(40)])).toEqual([undefined, undefined]);
    // One could not be read: nothing is said about which is best.
    expect(hintsFor([one(10), undefined, one(40)])).toEqual([undefined, undefined, undefined]);
    expect(hintsFor([one(8, { dark: true }), one(40)])).toEqual(["Very dark", undefined]);
  });
});

describe("choosing", () => {
  const a = photo("a.jpg"), b = photo("b.jpg"), c = photo("c.jpg"), all = [a, b, c];
  const unit = (id: string, ...photos: Photo[]) => ({ id, shots: photos.map((one) => ({ photo: one, at: 0 })) });
  it("counts, changes its mind and takes steps back one at a time", () => {
    let state = say(NOTHING, a.path, [[a, "keep"]]);
    state = say(state, b.path, [[b, "leave"], [c, "keep"]]);
    expect(countUp(state, all)).toEqual({ keep: 2, leave: 1, unsure: 0, todo: 0 });
    state = say(state, a.path, [[a, "unsure"]]);
    expect(choiceOf(state, a)).toBe("unsure");
    const one = takeBack(state);
    expect([one?.at, one && choiceOf(one.state, a)]).toEqual([a.path, "keep"]);
    const two = takeBack(one?.state ?? NOTHING);
    expect(two && countUp(two.state, all)).toEqual({ keep: 1, leave: 0, unsure: 0, todo: 2 });
    expect(takeBack(takeBack(two?.state ?? NOTHING)?.state ?? NOTHING)).toBeUndefined();
    expect(countUp(NOTHING, all).todo).toBe(3);
  });
  it("a stack is through when each of its shots is", () => {
    const stack = unit(a.path, a, b), first = say(NOTHING, a.path, [[a, "leave"]]);
    expect(unitChoice(first, stack)).toBeUndefined();
    expect(unitChoice(say(first, a.path, [[b, "keep"]]), stack)).toBe("keep");
    expect(unitChoice(say(first, a.path, [[b, "unsure"]]), stack)).toBe("unsure");
    expect(unitChoice(say(first, a.path, [[b, "leave"]]), stack)).toBe("leave");
  });
  it("taking a stack apart and starting again are steps too", () => {
    const state = takeApart(say(NOTHING, a.path, [[a, "keep"]]), unit(a.path, a, b));
    expect([...state.apart]).toEqual([a.path, b.path]);
    expect(takeBack(state)?.state.apart.size).toBe(0);
    const fresh = startAgain(state);
    expect([fresh.said.size, fresh.apart.size]).toEqual([0, 0]);
    expect(takeBack(fresh)?.state).toMatchObject({ said: state.said, apart: state.apart });
  });
  it("goes on another day: what changed is asked again, what went away is remembered, what came is new", () => {
    const kept = JSON.parse(JSON.stringify(keep(takeApart(say(NOTHING, a.path, [[a, "keep"], [b, "leave"], [c, "unsure"]]), unit(c.path, c)), "Trip")));
    const state = bringBack(kept, "Trip"), edited = { ...a, mtime: 9 }, fresh = photo("d.jpg");
    expect(countUp(state, [edited, b, fresh])).toEqual({ keep: 0, leave: 1, unsure: 0, todo: 2 });
    expect(since(state, [edited, b, fresh])).toEqual({ changed: 1 });
    // Back from Trash, with its choice.
    expect(choiceOf(state, c)).toBe("unsure");
    expect([...state.apart]).toEqual([c.path]);
    expect(state.steps).toEqual([]);
  });
  it("takes nothing it does not know from the device", () => {
    for (const odd of [undefined, null, 3, {}, { v: 2, folder: "Trip", said: [], apart: [] }, { v: 1, folder: "Other", said: [["a.jpg", "k", 1, 1]], apart: [] }]) expect(bringBack(odd, "Trip").said.size).toBe(0);
    expect(bringBack({ v: 1, folder: "", said: [["a.jpg", "k", 1000, 5], ["b.jpg", "x", 1, 1], [4], null], apart: [7, "a.jpg"] }, "")).toMatchObject({ said: new Map([["a.jpg", { choice: "keep", size: 1000, mtime: 5 }]]), apart: new Set(["a.jpg"]) });
  });
  it("the next one to look at comes after this one, then from the front", () => {
    const open = new Set([1, 4]);
    expect([nextToDo(6, 2, (i) => open.has(i)), nextToDo(6, 4, (i) => open.has(i)), nextToDo(6, 1, (i) => i === 1), nextToDo(6, 1, () => false), nextToDo(0, 0, () => true)]).toEqual([4, 1, 1, -1, -1]);
  });
  it("draws the whole folder in one line, runs joined", () => {
    expect(stripPaths(["keep", "keep", undefined, "leave", "unsure"])).toEqual({ keep: "M0 10V0H2V10Z", leave: "M3 10V7.5H4V10Z", unsure: "M4 10V4H5V10Z" });
  });
  it("moves a close look with the hand, and never off the photo", () => {
    const box = { w: 400, h: 300 };
    expect(moved(WHOLE, 40, -30, 4000, 3000, box)).toEqual({ close: false, x: 0.49, y: 0.51 });
    expect(moved({ close: true, x: 0.06, y: 0.5 }, 4000, 9000, 4000, 3000, box)).toEqual({ close: true, x: 0.05, y: 0.05 });
    expect(moved(WHOLE, 50, 50, 300, 200, box)).toMatchObject({ x: 0.5, y: 0.5 });
  });
});

describe("the shelf of small versions", () => {
  it("lets go of what was not asked for the longest, never of what is on screen", () => {
    const gone: string[] = [], shelf = makeShelf<string>(100, (value) => gone.push(value));
    shelf.put("a", "A", 40); shelf.put("b", "B", 40);
    const free = shelf.hold("a");
    shelf.get("a");
    shelf.put("c", "C", 40);
    expect([gone, shelf.bytes]).toEqual([["B"], 80]);
    shelf.put("d", "D", 70);
    expect(gone).toEqual(["B", "C"]);
    expect(shelf.has("a")).toBe(true);
    free(); free();
    shelf.put("e", "E", 90);
    expect([gone, shelf.count, shelf.bytes]).toEqual([["B", "C", "A", "D"], 1, 90]);
    // One larger than the shelf is still there to be used.
    shelf.put("big", "BIG", 500);
    expect(shelf.get("big")).toBe("BIG");
    shelf.clear();
    expect(shelf.bytes).toBe(0);
  });
});

describe("the last press", () => {
  const raw = { path: "Trip/a.nef", name: "a.nef", size: 9000, mtime: 5 }, a = photo("a.jpg", { with: [raw] }), b = photo("b.jpg"), c = photo("c.jpg"), d = photo("d.jpg"), all = [a, b, c, d];
  const state = say(NOTHING, "", [[a, "keep"], [b, "leave"], [c, "unsure"]]);
  it("takes only what was said, with what belongs to it", () => {
    const copy = planFinal("copy", state, all, "Trip/Kept photos"), trash = planFinal("trash", state, all, "Trip/Kept photos");
    expect(copy.files.map((file) => file.name)).toEqual(["a.jpg", "a.nef"]);
    expect(trash).toMatchObject({ files: [{ name: "b.jpg" }] }); expect(trash.to).toBeUndefined();
    expect([buttonWords(copy), buttonWords(trash), doneWords(copy), besideWords(1), besideWords(0)]).toEqual(["Copy 1 photo", "Move 1 photo to Trash", "Copied 1 photo to “Kept photos”.", "1 file that belongs to them goes along (raw versions and short clips).", ""]);
  });
  it("offers a free name and refuses one that cannot be", () => {
    expect(freeFolder(["Kept photos", "x"])).toBe("Kept photos 2");
    const there = [{ name: "Best", kind: "dir" }, { name: "list", kind: "file" }];
    expect(folderFor("Trip", "best", there)).toEqual({ to: "Trip/Best", exists: true });
    expect(folderFor("", "New", there)).toEqual({ to: "New", exists: false });
    for (const bad of ["", "a/b", "list", ".ssh"]) expect(folderFor("Trip", bad, there)).toHaveProperty("problem");
  });

  const watch = (over: Partial<JobWatch> = {}): JobWatch => ({ go: () => true, progress: () => {}, moved: () => {}, words: (e) => (e as Error).message, ...over });
  function world(names: string[]) {
    const files = new Map(names.map((name) => [`Trip/${name}`, { size: name.endsWith("nef") ? 9000 : 1000, mtime: 5 }])), folders = new Set<string>(["Trip"]), bin = new Map<string, string>();
    const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
    const steps: JobSteps = {
      move: async (path, to) => { const file = files.get(path); if (!file) throw new Error("gone"); files.delete(path); files.set(`${to}/${leaf(path)}`, file); return { from: path, path: `${to}/${leaf(path)}` }; },
      copy: async (path, to) => { const file = files.get(path); if (!file) throw new Error("gone"); files.set(`${to}/${leaf(path)}`, file); return { from: path, path: `${to}/${leaf(path)}` }; },
      rename: async () => { throw new Error("not used"); },
      trash: vi.fn(async (path) => { bin.set(path, path); files.delete(path); folders.delete(path); return { item: { id: path, from: path } }; }),
      restore: async (id) => { files.set(id, { size: 1000, mtime: 5 }); return { from: id, path: id }; },
    };
    const disk = { make: async (folder: string) => { const fresh = !folders.has(folder); folders.add(folder); return fresh; }, count: async (folder: string) => [...files.keys()].filter((path) => path.startsWith(`${folder}/`)).length };
    const look = async (path: string) => { const file = files.get(path); return file ? { exists: true, ...file } : { exists: false, size: 0 }; };
    return { files, folders, steps, disk, look, bin };
  }
  it("copies into a new folder, and one Undo takes copies and folder away", async () => {
    const w = world(["a.jpg", "a.nef", "b.jpg"]), { result, made } = await runFinal(planFinal("copy", state, all, "Trip/Kept photos"), w.steps, w.disk, w.look, watch());
    expect([result.said, made, w.files.has("Trip/Kept photos/a.nef")]).toEqual(["Copied 1 photo to “Kept photos”.", "Trip/Kept photos", true]);
    const back = await undoFinal(result, made, w.steps, w.disk, watch());
    expect([back.cleared, [...w.files.keys()], [...w.folders]]).toEqual([1, ["Trip/a.jpg", "Trip/a.nef", "Trip/b.jpg"], ["Trip"]]);
  });
  it("leaves alone what changed or went away since it was chosen", async () => {
    const w = world(["b.jpg"]);
    w.files.set("Trip/b.jpg", { size: 1000, mtime: 6 });
    const { result } = await runFinal(planFinal("trash", state, all), w.steps, w.disk, w.look, watch());
    expect(result).toMatchObject({ done: [], failed: [{ path: "Trip/b.jpg", why: "It changed since you chose, so it was left alone." }] });
    expect(result.said).toBeUndefined();
    expect(w.steps.trash).not.toHaveBeenCalled();
    w.files.delete("Trip/b.jpg");
    expect((await runFinal(planFinal("trash", state, all), w.steps, w.disk, w.look, watch())).result.failed[0]?.why).toBe("It is no longer there.");
  });
  it("leaves no empty folder behind when stopped at once, and keeps one that was there", async () => {
    const w = world(["a.jpg", "a.nef"]), plan = planFinal("move", state, all, "Trip/Kept photos"), stop = watch({ go: () => false });
    const { result, made } = await runFinal(plan, w.steps, w.disk, w.look, stop);
    expect([result.stopped, made, w.folders.has("Trip/Kept photos")]).toEqual([true, undefined, false]);
    w.folders.add("Trip/Kept photos");
    expect((await runFinal(plan, w.steps, w.disk, w.look, stop)).made).toBeUndefined();
    expect(w.folders.has("Trip/Kept photos")).toBe(true);
  });
  it("says why when the folder cannot be made, and moves nothing", async () => {
    const w = world(["a.jpg", "a.nef"]);
    const { result } = await runFinal(planFinal("move", state, all, "Trip/Kept photos"), w.steps, { ...w.disk, make: async () => { throw new Error("The disk is full."); } }, w.look, watch());
    expect(result.failed.map((one) => one.why)).toEqual(Array(2).fill("The folder could not be made. The disk is full."));
    expect(w.files.size).toBe(2);
  });
});
