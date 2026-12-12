import { describe, expect, it } from "vitest";
import { CAPTURE_COMMAND, captureRectOf, makeCaptureArea } from "../src/capture";

describe("captureRectOf", () => {
  it("reads a sane rect and refuses the rest", () => {
    expect(captureRectOf({ rect: { x: 1, y: 2, w: 3, h: 4 } })).toEqual({ x: 1, y: 2, w: 3, h: 4 });
    expect(captureRectOf({ rect: { x: 1, y: 2, w: 0, h: 4 } })).toBeNull();
    expect(captureRectOf({ rect: { x: NaN, y: 2, w: 3, h: 4 } })).toBeNull();
    expect(captureRectOf(null)).toBeNull();
    expect(captureRectOf({})).toBeNull();
  });
});

describe("onCaptureArea", () => {
  it("registers the lasso.capture command and answers with the picture or null", async () => {
    let name = "", fn: (i: unknown) => unknown = () => undefined;
    const ui = makeCaptureArea((n, f) => { name = n; fn = f; return () => undefined; });
    ui.onCaptureArea((r) => (r.w > 5 ? { mediaType: "image/png", data: "AAAA" } : null));
    expect(name).toBe(CAPTURE_COMMAND);
    expect(await fn({ rect: { x: 0, y: 0, w: 10, h: 10 } })).toEqual({ mediaType: "image/png", data: "AAAA" });
    expect(await fn({ rect: { x: 0, y: 0, w: 2, h: 10 } })).toBeNull();
    expect(await fn({})).toBeNull();
  });
});
