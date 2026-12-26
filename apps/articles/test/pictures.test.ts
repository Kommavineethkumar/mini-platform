// @vitest-environment happy-dom
// happy-dom has no canvas and decodes no pictures, so the drawing is played by a stand-in here; the real one is in hostile.browser.mjs.
import { describe, expect, it, vi } from "vitest";

const call = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk", () => ({ mini: { call } }));

import { keepable, loadPicture, makePictures, type Studio } from "../src/view/pictures";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
/** A studio whose pictures are `w` by `h`, drawn at one character for each `per` pixels times the quality. */
function studio(over: Partial<Studio> & { w?: number; h?: number; per?: number } = {}) {
  const { w = 3000, h = 1500, per = 1000 } = over;
  const drawn: [number, number, number][] = [];
  const s: Studio = {
    fetch: vi.fn(async () => PNG),
    open: vi.fn(async (src: string) => { const m = /#(\d+)x(\d+)/.exec(src); return { w: m ? Number(m[1]) : w, h: m ? Number(m[2]) : h, image: {} as CanvasImageSource }; }),
    draw: vi.fn(async (_f, dw: number, dh: number, q: number) => { drawn.push([dw, dh, q]); return `data:image/webp;base64,${"A".repeat(Math.round((dw * dh * q) / per))}#${dw}x${dh}`; }),
    ...over,
  };
  return { s, drawn };
}
const at = (n: number | string) => `https://pics.test/${n}.jpg`;

describe("loading a picture", () => {
  it("answers only what this device drew, at most 1400 px on the long side", async () => {
    const { s, drawn } = studio();
    const p = await makePictures(s).loadPicture(at(1));
    expect(p).toMatchObject({ w: 1400, h: 700 });
    expect(p?.src.startsWith("data:image/webp")).toBe(true);
    expect(drawn[0]?.slice(0, 2)).toEqual([1400, 700]);
    const small = studio({ w: 300, h: 200 });
    expect(await makePictures(small.s).loadPicture(at(1))).toMatchObject({ w: 300, h: 200 });
  });

  it("fetches four at a time, each address once, and again after a failure", async () => {
    let open = 0, most = 0;
    const { s } = studio({ fetch: vi.fn(async (u: string) => { most = Math.max(most, ++open); await new Promise((r) => setTimeout(r, 2)); open--; if (u.includes("bad")) throw new Error("no"); return PNG; }) });
    const p = makePictures(s);
    const all = await Promise.all([...Array.from({ length: 12 }, (_, i) => p.loadPicture(at(i))), p.loadPicture(at(0)), p.loadPicture(at("bad"))]);
    expect(most).toBe(4);
    expect(all.filter(Boolean)).toHaveLength(13);
    expect(s.fetch).toHaveBeenCalledTimes(13);
    await p.loadPicture(at(0));
    expect(await p.loadPicture(at("bad"))).toBeNull();
    expect(s.fetch).toHaveBeenCalledTimes(14);
  });

  it("draws a small one for a small place, and uses one that is here at full size already", async () => {
    const { s } = studio();
    const p = makePictures(s);
    expect(await p.loadPicture(at(1), 720)).toMatchObject({ w: 720, h: 360 });
    expect(await p.loadPicture(at(1), 720)).toMatchObject({ w: 720 });
    expect(s.fetch).toHaveBeenCalledTimes(1);
    expect(await p.loadPicture(at(1))).toMatchObject({ w: 1400 });
    expect(await p.loadPicture(at(1), 720)).toMatchObject({ w: 1400 });
    expect(s.fetch).toHaveBeenCalledTimes(2);
  });

  it("drops counters, and does not ask for one twice", async () => {
    const { s } = studio({ w: 1, h: 1 });
    const p = makePictures(s);
    expect(await p.loadPicture(at(1))).toBeNull();
    expect(await p.loadPicture(at(1))).toBeNull();
    expect(s.fetch).toHaveBeenCalledTimes(1);
    expect(s.draw).not.toHaveBeenCalled();
  });

  it("refuses what is not pixels, what claims to be enormous, and addresses that are not http(s)", async () => {
    for (const src of ["data:image/svg+xml;base64,PHN2Zz4=", "data:text/html;base64,PGI+", "https://pics.test/x.png", "", "data:image/png,<svg>"]) {
      const { s } = studio({ fetch: async () => src });
      expect(await makePictures(s).loadPicture(at(1))).toBeNull();
      expect(s.open).not.toHaveBeenCalled();
    }
    const bomb = studio({ w: 30_000, h: 30_000 });
    expect(await makePictures(bomb.s).loadPicture(at(1))).toBeNull();
    expect(bomb.s.draw).not.toHaveBeenCalled();
    const { s } = studio();
    for (const src of ["data:image/png;base64,AAAA", "javascript:alert(1)", "blob:x", "file:///a.png", ""]) expect(await makePictures(s).loadPicture(src)).toBeNull();
    expect(s.fetch).not.toHaveBeenCalled();
  });

  it("gives memory back: the picture not looked at for longest goes first", async () => {
    // Each takes about 9.8 million characters, and 32 million are kept.
    const { s } = studio({ per: 0.082 });
    const p = makePictures(s);
    for (const n of [1, 2, 3]) await p.loadPicture(at(n));
    await p.loadPicture(at(1));
    await p.loadPicture(at(4));
    expect(s.fetch).toHaveBeenCalledTimes(4);
    await p.loadPicture(at(1));
    expect(s.fetch).toHaveBeenCalledTimes(4);
    await p.loadPicture(at(2));
    expect(s.fetch).toHaveBeenCalledTimes(5);
  });
});

describe("making a picture small enough to keep", () => {
  it("leaves one that fits alone", async () => {
    const { s, drawn } = studio();
    expect(await makePictures(s).keepable(at(1))).toMatchObject({ w: 1400, h: 700 });
    expect(drawn).toHaveLength(1);
  });
  it("steps down in quality and size until it fits", async () => {
    const { s, drawn } = studio({ per: 0.5 });
    const p = await makePictures(s).keepable(at(1));
    expect(p?.src.length).toBeLessThanOrEqual(900_000);
    expect(p).toMatchObject({ w: 1000, h: 500 });
    expect(drawn.map((d) => d[0])).toEqual([1400, 1400, 1200, 1000]);
  });
  it("answers null when nothing is small enough", async () => {
    const { s } = studio({ per: 0.001 });
    expect(await makePictures(s).keepable(at(1))).toBeNull();
  });
});

describe("without a canvas", () => {
  it("shows no picture rather than the site's own bytes", async () => {
    call.mockResolvedValue({ src: PNG });
    vi.stubGlobal("Image", class { onload: (() => void) | null = null; naturalWidth = 20; naturalHeight = 20; set src(_: string) { queueMicrotask(() => this.onload?.()); } });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    expect(await loadPicture(at(1))).toBeNull();
    expect(await keepable(at(1))).toBeNull();
    expect(call).toHaveBeenCalledWith("articles.picture.fetch.v1", { url: at(1) });
    vi.stubGlobal("Image", undefined);
    expect(await loadPicture(at(2))).toBeNull();
    vi.unstubAllGlobals();
  });
});
