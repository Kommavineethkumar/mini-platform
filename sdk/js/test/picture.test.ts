import { afterEach, describe, expect, it, vi } from "vitest";
import { isSmallPicture, PICTURE_KEPT, PICTURE_SENT, pictureBlob, pictureRequest, pictureSource, readSentPicture, smallPicture } from "../src/picture";

const small = { src: "data:image/jpeg;base64,/9j/AAAA", w: 640, h: 480, tone: "#336699" };
const back = { view: "main", params: { path: "photos/harbour.png" } };

afterEach(() => vi.unstubAllGlobals());

describe("a picture on its way to another app", () => {
  it("carries the small copy, what it is called, and the way back, and nothing else", () => {
    const req = pictureRequest(small, { title: "harbour.png", back });
    expect(req).toEqual({ intent: "share.file", choose: true, data: { name: "harbour.jpg", mime: "image/jpeg", base64: "/9j/AAAA", title: "harbour.png", back } });
    const page = pictureRequest(small, { title: "Port: a guide / 2", url: "https://me:pw@port.example/guide?utm_source=x&token=abc#top" });
    expect(page?.data).toMatchObject({ name: "Port a guide 2.jpg", url: "https://port.example/guide" });
    expect(page?.data).not.toHaveProperty("back");
    expect(pictureRequest({ ...small, src: "https://port.example/a.png" }, { title: "x" })).toBeNull();
  });
  it("is read as untrusted: one kind of data, its own fields, a cleaned address", () => {
    const params = { intent: "share.file", from: "dev.mini.files", data: { name: "harbour.jpg", mime: "image/jpeg", base64: "/9j/AAAA", title: "harbour.png", back, extra: 1, url: "javascript:alert(1)" } };
    expect(readSentPicture(params)).toEqual({ from: "dev.mini.files", title: "harbour.png", back, mime: "image/jpeg", base64: "/9j/AAAA" });
    expect(readSentPicture({ intent: "share.text", data: { text: "x" } })).toBeNull();
    for (const data of [null, { path: "/etc/passwd" }, { name: "a", mime: "image/svg+xml", base64: "AAAA" }, { name: "a", mime: "image/png", base64: "<svg>" }, { name: "a", mime: "image/png", base64: "A".repeat(3_000_000) }])
      expect(readSentPicture({ intent: "share.file", data })).toBe("unreadable");
    expect(pictureBlob({ mime: "image/png", base64: "AAAA" })).toMatchObject({ size: 3, type: "image/png" });
  });
  it("names where the picture itself is, by the app the host named", () => {
    const at = { title: "harbour.png", back: { view: "main", params: { path: "photos/harbour.png", page: 3 } } };
    expect(pictureSource({ ...at, from: "dev.mini.files" })).toEqual({ kind: "file", path: "photos/harbour.png", title: "harbour.png" });
    expect(pictureSource({ ...at, from: "dev.mini.reader" })).toEqual({ kind: "document", path: "photos/harbour.png", page: 3 });
    expect(pictureSource({ ...at, from: "com.other.app" })).toBeNull();
    expect(pictureSource({ title: "Port", url: "https://port.example/guide", from: "com.other.app" })).toEqual({ kind: "page", url: "https://port.example/guide", title: "Port" });
  });
});

describe("the copy that is kept", () => {
  it("is read back strictly", () => {
    expect(isSmallPicture(small)).toBe(true);
    for (const bad of [{ ...small, by: "x" }, { ...small, src: "https://a.example/x.png" }, { ...small, w: 721 }, { ...small, tone: "red" }, { ...small, src: `data:image/png;base64,${"A".repeat(PICTURE_KEPT.chars)}` }, null, [small]])
      expect(isSmallPicture(bad)).toBe(false);
  });
  it("gets smaller until it fits, and is nothing when it never does", async () => {
    const drawn: [number, number][] = [];
    vi.stubGlobal("createImageBitmap", async () => ({ width: 4000, height: 2000, close() {} }));
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage() {}, fillRect() {}, getImageData: () => ({ data: [10, 20, 30, 255] }) }),
      toDataURL(type: string) { drawn.push([this.width, this.height]); return type === "image/webp" ? "data:image/png;base64,AAAA" : `data:image/jpeg;base64,${"A".repeat(this.width * 40)}`; } };
    vi.stubGlobal("document", { createElement: () => canvas });
    const got = await smallPicture(new Blob(["x"]), { side: 720, chars: 24_000 });
    expect(got).toMatchObject({ w: 522, h: 261, tone: "#0a141e" });
    expect(isSmallPicture(got)).toBe(true);
    expect((await smallPicture(new Blob(["x"]), PICTURE_SENT))?.w).toBe(1280);
    expect(await smallPicture(new Blob(["x"]), { side: 720, chars: 100 })).toBeNull();
    vi.stubGlobal("createImageBitmap", async () => { throw new Error("no"); });
    expect(await smallPicture(new Blob(["x"]))).toBeNull();
  });
});
