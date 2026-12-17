// A video's captions can be longer than the chip holds. They are cut at a line edge and the words above them say how far they reach,
// so the model never takes a cut transcript for the whole video.
import { describe, expect, it } from "vitest";
import { videoChipText } from "../src/ui/composerAdd";

const lines = (n: number) => Array.from({ length: n }, (_, i) => `[${Math.floor(i / 2)}:${i % 2 ? "30" : "00"}] ${"word ".repeat(20).trim()}`).join("\n");

describe("videoChipText fit", () => {
  it("leaves captions that fit alone", () => {
    const out = videoChipText({ text: lines(4) }, 40_000);
    expect(out).toContain("[0:00]");
    expect(out).not.toContain("longer");
  });

  it("cuts long captions at a line edge and says how far they reach", () => {
    const text = lines(600);
    const out = videoChipText({ text }, 4_000);
    expect(out.length).toBeLessThanOrEqual(4_000);
    const body = out.split("\n\n").slice(1).join("\n\n");
    expect(body.split("\n").every((l) => /^\[\d+:\d\d\] /.test(l) && l.endsWith("word"))).toBe(true);
    const last = body.split("\n").at(-1)!;
    const m = /^\[(\d+):(\d\d)\]/.exec(last)!;
    const minutes = Math.floor((Number(m[1]) * 60 + Number(m[2]) + 30) / 60);
    expect(out).toContain(`only the first ${minutes} minute`);
  });

  it("keeps the Browser's own cut note when nothing more is cut", () => {
    const out = videoChipText({ text: lines(4), truncated: true, coveredSeconds: 3600 }, 40_000);
    expect(out).toContain("only the first 60 minutes");
  });
});
