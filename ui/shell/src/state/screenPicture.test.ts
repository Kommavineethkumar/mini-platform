import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetPicture, pictureAnswer, pictureOffers, picturePending, receiveMenubarPicture, receiveMenubarPictures, takePicture } from "./screenPicture";

const sent: unknown[] = [];
const JPG = "/9j/4AEC";
beforeEach(() => {
  sent.length = 0;
  vi.stubGlobal("window", { __MINI__: { desktop: true }, ipc: { postMessage: (m: string) => sent.push(JSON.parse(m)) } });
  forgetPicture();
  receiveMenubarPictures(["window", "area", "screen"]);
});
afterEach(() => vi.unstubAllGlobals());

describe("a picture of the screen for the menu bar's box", () => {
  it("offers only what the desktop says it can take", () => {
    receiveMenubarPictures(["screen", "camera", 3]);
    expect(pictureOffers.value).toEqual(["screen"]);
    takePicture("window");
    expect(sent).toEqual([]);
    expect(receiveMenubarPictures("screen")).toBe(false);
    expect(pictureOffers.value).toEqual(["screen"]);
  });

  it("asks once per press and keeps the picture until the box takes it", () => {
    takePicture("area");
    expect(sent).toEqual([{ type: "menubar.picture", what: "area" }]);
    expect(picturePending.value).toBe(true);
    expect(receiveMenubarPicture({ ok: true, what: "area", mime: "image/jpeg", data: JPG })).toBe(true);
    expect(picturePending.value).toBe(false);
    const a = pictureAnswer.value;
    expect(a?.ok && a.blob.type).toBe("image/jpeg");
    expect(a?.ok && a.blob.size).toBe(6);
  });

  it("drops a picture nobody asked for, and one that comes after a lock", () => {
    expect(receiveMenubarPicture({ ok: true, what: "screen", mime: "image/png", data: JPG })).toBe(false);
    takePicture("screen");
    forgetPicture();
    expect(receiveMenubarPicture({ ok: true, what: "screen", mime: "image/png", data: JPG })).toBe(false);
    expect(pictureAnswer.value).toBeNull();
  });

  it("says nothing when the person gave up, and why when it could not", () => {
    const no = (reason: unknown) => { takePicture("window"); receiveMenubarPicture({ ok: false, what: "window", reason }); return pictureAnswer.value; };
    expect(no("cancelled")).toBeNull();
    expect(no("not_allowed")).toEqual({ ok: false, reason: "not_allowed" });
    expect(no("too_large")).toEqual({ ok: false, reason: "too_large" });
    expect(no("<b>odd</b>")).toEqual({ ok: false, reason: "failed" });
    takePicture("window");
    receiveMenubarPicture({ ok: true, what: "window", mime: "text/html", data: JPG });
    expect(pictureAnswer.value).toEqual({ ok: false, reason: "failed" });
    takePicture("window");
    receiveMenubarPicture({ ok: true, what: "window", mime: "image/png", data: "%%%" });
    expect(pictureAnswer.value).toEqual({ ok: false, reason: "failed" });
  });
});
