// A HEIC photo (what an iPhone takes) is accepted like any picture, drawn by the system and always written again as a
// JPEG, so nothing past the composer (the chat, storage, the model) ever sees HEIC. The decoder and canvas are stubbed.
import { afterEach, describe, expect, it, vi } from "vitest";
import { readImage } from "../src/ui/imageCodec";
import {
  IMAGE_ACCEPT, IMAGE_ERRORS, IMAGE_TYPES, MAX_HEIC_BYTES, MAX_IMAGE_BYTES, PICKER_ACCEPT,
  base64Bytes, imageFiles, isHeic, isImageType, readBotPicture,
} from "../src/ui/images";

const MB = 1024 * 1024;
const file = (bytes: number, name: string, type: string) => new File([new Uint8Array(bytes).fill(7)], name, { type });

/** A webview that decodes any file to a bitmap this big and writes `bytes` bytes for each encode. */
function browser(bitmap: { width: number; height: number }, bytes = 120_000) {
  const encoded: unknown[][] = [];
  /** What was drawn, in order, one list per canvas: the fill colour when it was filled, then "drawImage". */
  const draws: string[][] = [];
  const close = vi.fn();
  const decode = vi.fn(async () => ({ ...bitmap, close }));
  vi.stubGlobal("createImageBitmap", decode);
  class FakeCanvas {
    private ops: string[] = [];
    private fill = "";
    constructor(public width: number, public height: number) { draws.push(this.ops); }
    getContext() {
      const self = this;
      return {
        get fillStyle() { return self.fill; },
        set fillStyle(v: string) { self.fill = v; },
        fillRect() { self.ops.push(`fillRect ${self.fill}`); },
        drawImage() { self.ops.push("drawImage"); },
      };
    }
    async convertToBlob(o: { type: string; quality?: number }) {
      encoded.push([this.width, this.height, o.type, o.quality]);
      return new Blob([new Uint8Array(bytes)], { type: o.type });
    }
  }
  vi.stubGlobal("OffscreenCanvas", FakeCanvas);
  return { encoded, draws, close, decode };
}

afterEach(() => vi.unstubAllGlobals());

describe("reading a HEIC photo", () => {
  it("decodes a HEIC photo and comes out as a JPEG under 4 MB", async () => {
    const b = browser({ width: 4000, height: 3000 }, 3 * MB); // a size that is real, so the 4 MB check can fail
    const out = await readImage(file(6 * MB, "IMG_1.HEIC", "image/heic"));
    expect(out.mediaType).toBe("image/jpeg");
    expect(b.encoded[0]).toEqual([1568, 1176, "image/jpeg", 0.86]);
    expect(base64Bytes(out.data)).toBeGreaterThan(2 * MB);
    expect(base64Bytes(out.data)).toBeLessThanOrEqual(MAX_IMAGE_BYTES);
    expect(b.close).toHaveBeenCalled();
  });

  it("fills the picture white before drawing it, because JPEG has no see-through areas", async () => {
    const b = browser({ width: 1000, height: 800 });
    await readImage(file(2 * MB, "IMG_3.heic", "image/heic"));
    expect(b.draws.length).toBeGreaterThan(0);
    for (const ops of b.draws) expect(ops).toEqual(["fillRect #fff", "drawImage"]);
  });

  it("reads image/heif the same way", async () => {
    const b = browser({ width: 4000, height: 3000 });
    const out = await readImage(file(3 * MB, "IMG_2.heif", "image/heif"));
    expect(out.mediaType).toBe("image/jpeg");
    expect(b.encoded[0]).toEqual([1568, 1176, "image/jpeg", 0.86]);
  });

  it("still converts a small HEIC file and never sends it as it is", async () => {
    const b = browser({ width: 640, height: 480 });
    const out = await readImage(file(1024, "tiny.heic", "image/heic"));
    expect(b.encoded.length).toBe(1);
    expect(out.mediaType).toBe("image/jpeg");
  });

  it("accepts a file with no type that is named IMG_1.HEIC, and still refuses other files with no type", async () => {
    browser({ width: 2000, height: 1000 });
    const out = await readImage(file(2000, "IMG_1.HEIC", ""));
    expect(out.mediaType).toBe("image/jpeg");
    await expect(readImage(file(2000, "IMG_1.png", ""))).rejects.toThrow(IMAGE_ERRORS.type);
    await expect(readImage(file(2000, "notes.txt", ""))).rejects.toThrow(IMAGE_ERRORS.type);
  });

  it("says so in plain words when the system cannot open it", async () => {
    vi.stubGlobal("createImageBitmap", async () => { throw new Error("bad data"); });
    await expect(readImage(file(2000, "a.heic", "image/heic"))).rejects.toThrow(IMAGE_ERRORS.heic);
    vi.stubGlobal("createImageBitmap", undefined);
    await expect(readImage(file(2000, "a.heic", "image/heic"))).rejects.toThrow(IMAGE_ERRORS.heic);
    const b = browser({ width: 800, height: 600 }, 0); // a canvas that writes nothing
    await expect(readImage(file(2000, "a.heic", "image/heic"))).rejects.toThrow(IMAGE_ERRORS.heic);
    expect(b.close).toHaveBeenCalled();
  });

  it("refuses a HEIC photo over 25 MB before it is decoded", async () => {
    const b = browser({ width: 4000, height: 3000 });
    await expect(readImage(file(MAX_HEIC_BYTES + 1, "big.heic", "image/heic"))).rejects.toThrow(IMAGE_ERRORS.heicTooBig);
    expect(b.decode).not.toHaveBeenCalled();
  });

  it("says it is too big when the JPEG is still over 4 MB after every step", async () => {
    browser({ width: 4000, height: 3000 }, 5 * MB);
    await expect(readImage(file(6 * MB, "huge.heic", "image/heic"))).rejects.toThrow(IMAGE_ERRORS.tooBig);
  });
});

describe("what the picture pickers offer", () => {
  it("the file picker also lists HEIC, while the stored types stay four", () => {
    for (const t of ["image/heic", "image/heif", ".heic", ".heif"]) {
      expect(PICKER_ACCEPT).toContain(t);
      expect(IMAGE_ACCEPT).not.toContain(t);
    }
    expect(IMAGE_TYPES).toHaveLength(4);
    expect(isImageType("image/heic")).toBe(false);
  });

  it("isHeic goes by type, and by name only when there is no type", () => {
    expect(isHeic({ type: "IMAGE/HEIC" })).toBe(true);
    expect(isHeic({ type: "", name: "IMG_1.HEIF" })).toBe(true);
    expect(isHeic({ type: "image/png", name: "IMG_1.heic" })).toBe(false);
    expect(isHeic({ name: "notes.txt" })).toBe(false);
    expect(isHeic(null)).toBe(false);
  });

  it("imageFiles keeps HEIC files, by type, by name and as dropped items, and still drops other things", () => {
    const byType = file(10, "a.heic", "image/heic");
    const byName = file(10, "b.HEIC", "");
    const text = file(10, "c.txt", "text/plain");
    const svg = file(10, "d.svg", "image/svg+xml");
    expect(imageFiles({ files: [byType, byName, text, svg] })).toEqual([byType, byName]);
    const items = [
      { kind: "file", type: "image/heic", getAsFile: () => byType },
      { kind: "file", type: "text/plain", getAsFile: () => text },
      { kind: "string", type: "image/heic", getAsFile: () => null },
    ] as unknown as DataTransferItem[];
    expect(imageFiles({ items })).toEqual([byType]);
  });

  it("the refusal for other files names HEIC", () => {
    expect(IMAGE_ERRORS.type).toContain("HEIC");
  });
});

describe("the other pictures behave as before", () => {
  it("sends a small PNG as it is, with nothing re-encoded", async () => {
    const b = browser({ width: 800, height: 600 });
    const out = await readImage(file(2000, "a.png", "image/png"));
    expect(out.mediaType).toBe("image/png");
    expect(base64Bytes(out.data)).toBe(2000);
    expect(b.encoded).toEqual([]);
  });

  it("sends a GIF as it is, and refuses one over 4 MB", async () => {
    const b = browser({ width: 800, height: 600 });
    const out = await readImage(file(2000, "a.gif", "image/gif"));
    expect(out.mediaType).toBe("image/gif");
    expect(b.decode).not.toHaveBeenCalled();
    await expect(readImage(file(MAX_IMAGE_BYTES + 1, "b.gif", "image/gif"))).rejects.toThrow(IMAGE_ERRORS.gifTooBig);
  });

  it("refuses an SVG", async () => {
    await expect(readImage(file(100, "a.svg", "image/svg+xml"))).rejects.toThrow(IMAGE_ERRORS.type);
  });

  it("does not take a HEIC file as a bot's picture", async () => {
    browser({ width: 800, height: 600 });
    await expect(readBotPicture(file(2000, "face.heic", "image/heic"))).rejects.toThrow(IMAGE_ERRORS.pictureType);
  });
});
