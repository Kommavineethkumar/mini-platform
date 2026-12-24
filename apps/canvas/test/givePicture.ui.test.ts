// @vitest-environment happy-dom
// A picture made ready for the agent (givePicture.ts), with the browser's decoder and encoder stood in for.
import { afterEach, describe, expect, it, vi } from "vitest";
import { isPicture, readPicture } from "../src/givePicture";

const file = (name: string, type: string, size = 4) => new File([new Uint8Array(size).fill(1)], name, { type });
const drawn: { w: number; h: number; quality?: number }[] = [];
/** `weigh`: how heavy the picture is once it is drawn at a size. */
const browser = (w: number, h: number, weigh: (side: number) => number) => {
  drawn.length = 0;
  vi.stubGlobal("createImageBitmap", async () => ({ width: w, height: h, close: () => {} }));
  const make = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
    if (tag !== "canvas") return make(tag);
    const c = { width: 0, height: 0, getContext: () => ({ fillRect: () => {}, drawImage: () => {} }), toBlob: (done: (b: Blob) => void, type: string, quality: number) => { drawn.push({ w: c.width, h: c.height, quality }); done(new Blob([new Uint8Array(weigh(Math.max(c.width, c.height)))], { type })); } };
    return c;
  }) as never);
};
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("a picture for the agent", () => {
  it("is told from other files by its type, or its name when there is none", () => {
    expect(["image/png", "image/jpg", "image/webp", "image/gif", "image/heic"].map((type) => isPicture({ type }))).toEqual(Array(5).fill(true));
    expect([{ name: "a.JPG" }, { name: "a.heif", type: "" }].map(isPicture)).toEqual([true, true]);
    expect([{ type: "image/svg+xml", name: "a.svg" }, { type: "text/csv" }, { name: "a.txt" }, {}].map(isPicture)).toEqual([false, false, false, false]);
  });
  it("a light one goes as it is", async () => {
    browser(800, 600, () => 10);
    expect(await readPicture(file("a.png", "image/png"), "a.png")).toEqual({ name: "a.png", type: "image/png", data: "AQEBAQ==" });
    expect(drawn).toEqual([]);
  });
  it("a big one is drawn smaller, in steps, until it is light", async () => {
    browser(4000, 3000, (side) => (side > 1200 ? 500_000 : 90_000));
    const p = await readPicture(file("photo.png", "image/png", 9_000_000), "photo.png");
    expect(p).toMatchObject({ name: "photo.png", type: "image/jpeg" });
    expect(drawn.map((d) => [d.w, d.h])).toEqual([[1568, 1176], [1280, 960], [1024, 768]]);
    expect("data" in p && p.data.length).toBe(120_000);
  });
  it("a photo from a phone becomes a JPEG, and one still too heavy is refused", async () => {
    browser(1000, 1000, () => 50_000);
    expect(await readPicture(file("p.heic", "image/heic"), "p.heic")).toMatchObject({ type: "image/jpeg" });
    browser(4000, 4000, () => 800_000);
    expect(await readPicture(file("p.png", "image/png", 5_000_000), "p.png")).toMatchObject({ problem: expect.stringContaining("too big") });
  });
  it("says so when a file is no picture after all, or has nothing in it", async () => {
    vi.stubGlobal("createImageBitmap", async () => { throw new Error("no"); });
    expect(await readPicture(file("a.png", "image/png"), "a.png")).toEqual({ problem: "I couldn't open a.png." });
    expect(await readPicture(file("a.heic", "image/heic"), "a.heic")).toMatchObject({ problem: expect.stringContaining("JPEG") });
    expect(await readPicture(file("a.gif", "image/gif", 0), "a.gif")).toEqual({ problem: "a.gif is empty." });
  });
});
