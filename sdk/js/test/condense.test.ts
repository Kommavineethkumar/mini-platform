import { describe, expect, it } from "vitest";
import { clipForCondense, keptWords, stepZoom, worthCondensing, wordCount, zoomCaption, isZoomLevel, CONDENSE_LIMITS } from "@mini/types";
import { makeCondense } from "../src/condense";

const long = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");

describe("semantic zoom levels", () => {
  it("steps between full, short and line and stops at the ends", () => {
    expect(stepZoom("full", "out")).toBe("short");
    expect(stepZoom("short", "out")).toBe("line");
    expect(stepZoom("line", "out")).toBe("line");
    expect(stepZoom("line", "in")).toBe("short");
    expect(stepZoom("full", "in")).toBe("full");
    expect(isZoomLevel("short")).toBe(true);
    expect(isZoomLevel("tiny")).toBe(false);
  });

  it("knows what is already short enough", () => {
    expect(wordCount("  a  b\nc ")).toBe(3);
    expect(worthCondensing(long(30), "short")).toBe(false);
    expect(worthCondensing(long(30), "line")).toBe(true);
    expect(worthCondensing(long(300), "full")).toBe(false);
    expect(zoomCaption("short", 804)).toBe("804 words · Pinch again for one line");
    expect(zoomCaption("line", 1)).toBe("1 word · Spread to read more");
  });

  it("clips at a word boundary", () => {
    expect(clipForCondense("short")).toEqual({ text: "short", clipped: false });
    const r = clipForCondense("alpha beta gamma delta", 14);
    expect(r).toEqual({ text: "alpha beta", clipped: true });
    expect(clipForCondense("x".repeat(CONDENSE_LIMITS.chars + 5)).text.length).toBe(CONDENSE_LIMITS.chars);
  });

  it("marks the words a short version kept from the source, in order", () => {
    const source = "Sales had a strong week: revenue is up 12%. Two deals need you today. Acme wants a 10% discount.";
    const toks = keptWords(source, "Revenue is up 12%. Acme wants a 10% discount, today.");
    expect(toks.map((t) => t.text).join("")).toBe("Revenue is up 12%. Acme wants a 10% discount, today.");
    const words = toks.filter((t) => t.text.trim());
    expect(words.filter((t) => t.kept).map((t) => t.text)).toEqual(["Revenue", "is", "up", "12%.", "Acme", "wants", "a", "10%", "discount,"]);
    // "today." is in the source, but before Acme: the order is kept, so it shows as new here.
    expect(words.at(-1)).toEqual({ text: "today.", kept: false });
    // Past the limit nothing is compared.
    expect(keptWords(source, "Revenue up", 1).every((t) => !t.text.trim() || !t.kept)).toBe(true);
  });
});

describe("mini.condense", () => {
  function fake() {
    const calls: unknown[] = [];
    let release: (() => void) | undefined;
    const cap = async (capability: string, op: string, args?: unknown) => {
      calls.push({ capability, op, args });
      await new Promise<void>((r) => { release = r; });
      const a = args as { text: string; level: "short" | "line" };
      return { text: `short of ${a.text.length}`, level: a.level, words: 3, sourceWords: wordCount(a.text), unchanged: false } as never;
    };
    return { calls, cap, done: () => release?.() };
  }

  it("answers short text without a call", async () => {
    const f = fake();
    const c = makeCondense({ cap: f.cap });
    expect(await c.text({ text: "Done.\n Slide 4  stays.", level: "line" })).toEqual({ text: "Done. Slide 4 stays.", level: "line", words: 4, sourceWords: 4, unchanged: true });
    expect(f.calls).toEqual([]);
  });

  it("calls condense/text once for the same text and keeps the answer", async () => {
    const f = fake();
    const c = makeCondense({ cap: f.cap });
    const text = long(80);
    const a = c.text({ text, level: "short", kind: "reply" });
    const b = c.text({ text, level: "short", kind: "reply" });
    f.done();
    expect(await a).toBe(await b);
    expect(f.calls).toEqual([{ capability: "condense", op: "text", args: { text, level: "short", kind: "reply" } }]);
    expect(c.peek(text, "short", "reply")?.text).toBe(`short of ${text.length}`);
    expect(c.peek(text, "line", "reply")).toBeUndefined();
    await c.text({ text, level: "short", kind: "reply" });
    expect(f.calls.length).toBe(1);
    c.forget();
    expect(c.peek(text, "short", "reply")).toBeUndefined();
  });

  it("does not keep a failure and drops the oldest past its size", async () => {
    let fail = true;
    const c = makeCondense({ cap: async (_c, _o, args) => {
      if (fail) throw new Error("no model");
      const a = args as { text: string };
      return { text: "s", level: "short", words: 1, sourceWords: wordCount(a.text), unchanged: false } as never;
    } }, 2);
    await expect(c.text({ text: long(50), level: "short" })).rejects.toThrow("no model");
    fail = false;
    await c.text({ text: long(50), level: "short" });
    await c.text({ text: long(51), level: "short" });
    await c.text({ text: long(52), level: "short" });
    expect(c.peek(long(50), "short")).toBeUndefined();
    expect(c.peek(long(52), "short")).toBeDefined();
  });
});

describe("keep", () => {
  it("sends only passages that are in the text, once, at the short level", async () => {
    const calls: any[] = [];
    const c = makeCondense({ cap: async (_c, _o, args) => { calls.push(args); return { text: "s", level: (args as any).level, words: 1, sourceWords: 60, unchanged: false } as never; } });
    const text = long(60);
    await c.text({ text, level: "short", keep: [" word3 word4 ", "word3 word4", "nope", "x".repeat(700)] });
    expect(calls[0].keep).toEqual(["word3 word4"]);
    await c.text({ text, level: "line", keep: ["word3 word4"] });
    expect(calls[1].keep).toBeUndefined();
    // Another set of passages is another answer.
    expect(c.peek(text, "short", undefined, ["word3 word4"])).toBeDefined();
    expect(c.peek(text, "short")).toBeUndefined();
  });
});
