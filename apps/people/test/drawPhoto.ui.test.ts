// @vitest-environment happy-dom
// Making a small square photo of a picture, and of all the pictures of a file, a few at a time.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
import { cleanPhoto, PHOTO_BATCH, PHOTO_BYTES, readHead } from "../src/core/photo";
import type { Draft } from "../src/types";
import { asJpeg, drawPhoto, photoOfFile, saysPicture } from "../src/ui/drawPhoto";
import { FilePhotos } from "../src/ui/filePhotos";
import { draft } from "./fake-ctx";
import { cuts, engine, fakeDraw, undraw } from "./fakeDraw";
import { bytesOf, gif, heic, jpeg, photo, png, svg, webp } from "./pictures";
import { call, reset, store } from "./uiHarness";

beforeEach(fakeDraw);
afterEach(async () => { undraw(); await reset(); });
const said = (p: Promise<unknown>) => p.then(() => "", (e) => (e as Error).message);
const broken = () => jpeg(64, 64, 10, "BROKEN");

describe("one picture", () => {
  it("becomes a square of 256 pixels, cut from the middle and a bit toward the top, without what the camera wrote", async () => {
    for (const b of [jpeg(4000, 3000), png(3000, 4000), webp(300), gif(900, 300)]) {
      const made = await drawPhoto(b);
      expect(cleanPhoto(made)).toBe(made);
      expect(readHead(bytesOf(made))).toEqual({ kind: "webp", width: 256, height: 256 });
      expect(Buffer.from(bytesOf(made)).includes("GPS")).toBe(false);
    }
    expect(cuts.map((c) => c.slice(0, 4))).toEqual([[500, 0, 3000, 3000], [0, 300, 3000, 3000], [0, 0, 300, 300], [300, 0, 300, 300]]);
  });
  it("is not blown up when it is small", async () => {
    expect(readHead(bytesOf(await drawPhoto(png(40, 60))))).toMatchObject({ width: 40, height: 40 });
  });
  it("is made lighter until it is at most 40 KB", async () => {
    for (const weight of [50_000, 70_000, 100_000]) {
      engine.weight = weight;
      expect(bytesOf(await drawPhoto(jpeg(500))).length).toBeLessThanOrEqual(PHOTO_BYTES);
    }
    engine.weight = 1_000_000;
    expect(await said(drawPhoto(jpeg(500)))).toMatch(/^Mini could not make a photo/);
  });
  it("is refused in a plain sentence, by its bytes and not its name", async () => {
    const file = (b: Uint8Array<ArrayBuffer>, name: string, type: string) => new File([b], name, { type });
    expect(await photoOfFile(file(png(64), "photo.svg", "image/svg+xml"))).toMatch(/^data:image\/webp/);
    expect(await said(photoOfFile(file(svg(), "photo.png", "image/png")))).toBe("That is not a picture People can keep. Choose a PNG, JPEG, WebP, GIF or HEIC file.");
    expect(await said(photoOfFile(file(broken(), "photo.jpg", "image/jpeg")))).toBe("This picture cannot be opened. It may be damaged, so try another one.");
    expect(await said(photoOfFile(file(heic(), "IMG_1.HEIC", "")))).toBe("HEIC photos cannot be opened here. Save it as a JPEG or PNG, then choose that.");
    const opened = engine.opened;
    expect(await said(photoOfFile({ size: 31 * 1024 * 1024, arrayBuffer: () => { throw new Error("read"); } } as never))).toBe("This picture is too large to open here. Choose a smaller one.");
    expect(await said(drawPhoto(png(60_000, 60_000)))).toMatch(/too large/);
    expect(engine.opened).toBe(opened);
  });
  it("says what may be a picture before it is opened", () => {
    expect([["a.png", "image/png"], ["IMG_1.HEIC", ""], ["a.vcf", "text/vcard"], ["a.png", "text/plain"], ["a", ""]].map(([n, type]) => saysPicture(new File([], n, { type })))).toEqual([true, true, false, false, false]);
  });
  it("is written as a JPEG for a contacts file", async () => {
    const made = await asJpeg(photo());
    expect(readHead(bytesOf(made ?? ""))).toMatchObject({ kind: "jpeg", width: 256, height: 256 });
    expect(await asJpeg(made ?? "")).toBe(made);
  });
  // The last one: a window that has once answered a WebP with something else is not asked again.
  it("is a JPEG where the window cannot write a WebP", async () => {
    engine.webp = false;
    expect(readHead(bytesOf(await drawPhoto(jpeg(500))))).toMatchObject({ kind: "jpeg", width: 256 });
  });
});

describe("the pictures of a file", () => {
  const some = (n: number, bad: number[] = []): Draft[] => Array.from({ length: n }, (_, i) => draft(`P${i}`, { picture: () => (bad.includes(i) ? broken() : jpeg(300)) }));
  const kept: number[] = [];
  beforeEach(() => {
    kept.length = 0;
    store.worker = async (_action, input) => { const { photos } = input as { photos: string[] }; kept.push(photos.length); return { ids: photos.map((_p, i) => `f_${kept.length}_${i}`) }; };
  });

  it("are read two at a time, counted, and sent in calls of a bounded size, each to its own card", async () => {
    const cards = some(100, [3, 50]), changed = vi.fn();
    cards.splice(10, 0, draft("No photo"));
    const all = new FilePhotos(cards.flatMap((d) => d.picture ?? []), changed);
    expect(all.of(cards[0] as Draft)).toBeUndefined();
    await all.start();
    expect([all.done, all.total, all.bad, engine.most, engine.opened]).toEqual([100, 100, 2, 2, 100]);
    expect(changed.mock.calls.length).toBeLessThan(50);
    expect([all.of(cards[0] as Draft)?.slice(0, 11), all.of(cards[3] as Draft), all.of(cards[10] as Draft)]).toEqual(["data:image/", null, null]);
    const steps: number[] = [], out = await all.send(cards, (done, total) => { steps.push(done, total); });
    expect(engine.opened).toBe(100);
    expect(kept).toEqual([40, 40, 18]);
    expect(steps.slice(-2)).toEqual([100, 100]);
    expect(out?.map((d) => d.name)).toEqual(cards.map((d) => d.name));
    expect(out?.some((d) => "picture" in d)).toBe(false);
    expect([0, 3, 4, 10, 100].map((i) => out?.[i]?.photo)).toEqual(["f_1_0", undefined, "f_1_3", undefined, "f_3_17"]);
  });

  it("fill a call by their size too, and those past the most that waits are made again", async () => {
    engine.weight = 40_000;
    const cards = some(30), draw = vi.fn(async () => `data:image/webp;base64,${"A".repeat(1_000_000 - 100)}`);
    const all = new FilePhotos(cards.flatMap((d) => d.picture ?? []), () => {}, draw);
    await all.start();
    expect(draw).toHaveBeenCalledTimes(30);
    await all.send(cards, () => {});
    expect(kept).toEqual(Array.from({ length: 30 }, () => 1));
    expect(draw.mock.calls.length).toBeGreaterThan(30);
    expect(draw.mock.calls.length).toBeLessThan(40);
    expect(PHOTO_BATCH.chars).toBeLessThan(2 * 1024 * 1024);
  });

  it("are left where they are once the page is closed", async () => {
    const cards = some(60), all = new FilePhotos(cards.flatMap((d) => d.picture ?? []), () => {});
    const reading = all.start();
    all.stop();
    await reading;
    expect(all.done).toBeLessThan(3);
    expect(await all.send(cards, () => {})).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });
});
