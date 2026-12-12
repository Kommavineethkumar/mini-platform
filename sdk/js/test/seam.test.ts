import { describe, expect, it } from "vitest";
import { parseSeamCrossed } from "@mini/types/seam";
import { makeSeam, SEAM_CROSSED_INTERVAL_MS } from "../src/seam";
import { createMini } from "../src/mini";

describe("mini.seam.crossed", () => {
  it("sends the kind and how it came, nothing else", () => {
    const sent: Record<string, unknown>[] = [];
    let t = 0;
    const seam = makeSeam((p) => sent.push(p), () => t);
    expect(seam.crossed({ kind: "link" })).toBe(true);
    t += SEAM_CROSSED_INTERVAL_MS;
    expect(seam.crossed({ kind: "file", via: "drop" })).toBe(true);
    t += SEAM_CROSSED_INTERVAL_MS;
    // Content passed by mistake never leaves the app.
    expect(seam.crossed({ kind: "text", via: "paste", text: "secret" } as never)).toBe(true);
    expect(sent).toEqual([{ kind: "link" }, { kind: "file", via: "drop" }, { kind: "text" }]);
    expect(JSON.stringify(sent)).not.toContain("secret");
  });

  it("drops calls within a second of the last one sent", () => {
    const sent: Record<string, unknown>[] = [];
    let t = 5000;
    const seam = makeSeam((p) => sent.push(p), () => t);
    expect(seam.crossed({ kind: "text" })).toBe(true);
    t += SEAM_CROSSED_INTERVAL_MS - 1;
    expect(seam.crossed({ kind: "image" })).toBe(false);
    t += 1;
    expect(seam.crossed({ kind: "image" })).toBe(true);
    expect(sent).toHaveLength(2);
  });

  it("refuses kinds and ways it does not know, without using up the second", () => {
    const sent: Record<string, unknown>[] = [];
    const seam = makeSeam((p) => sent.push(p), () => 0);
    expect(seam.crossed({ kind: "html" } as never)).toBe(false);
    expect(seam.crossed({ kind: "text", via: "typed" } as never)).toBe(false);
    expect(seam.crossed(null as never)).toBe(false);
    expect(seam.crossed({ kind: "text" })).toBe(true);
    expect(sent).toEqual([{ kind: "text" }]);
  });

  it("is on the mini object, and harmless before the bridge is up", () => {
    const mini = createMini();
    expect(typeof mini.seam.crossed).toBe("function");
    expect(() => mini.seam.crossed({ kind: "link" })).not.toThrow();
  });
});

describe("parseSeamCrossed (shared with the shell)", () => {
  it("takes the four kinds and the two ways, paste by default", () => {
    for (const kind of ["text", "link", "file", "image"]) expect(parseSeamCrossed({ kind })).toEqual({ kind, via: "paste" });
    expect(parseSeamCrossed({ kind: "file", via: "drop" })).toEqual({ kind: "file", via: "drop" });
  });
  it("drops anything else", () => {
    expect(parseSeamCrossed({ kind: "TEXT" })).toBeNull();
    expect(parseSeamCrossed({ kind: "text", via: "" })).toBeNull();
    expect(parseSeamCrossed({ kind: "text", via: null })).toBeNull();
    expect(parseSeamCrossed("text")).toBeNull();
    expect(parseSeamCrossed({ kind: "text", url: "https://a.invalid" })).toEqual({ kind: "text", via: "paste" });
  });
});
