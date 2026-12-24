// Stain in Notes (round seventy-eight): what the shell's word keeps, where a value counts as a whole copy, and the words.
// Round eighty: each copy names the value it stands for, and a press asks the shell only for a value it told this frame.
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_STAINS, STAIN_COMMAND, STAIN_SHOW, cleanStains, showStain, stainLab, stainLine, stainParts, stainPressWords, stainWords, stainsIn, watchStain, type StainMark } from "../src/stainMarks";

const SITE = "harbourferries.example";
const ADDR: StainMark = { value: "pay@harbourferries.example", origin: SITE };
const LINK: StainMark = { value: "https://harbourferries.example/pay", origin: SITE };
const AMOUNT: StainMark = { value: "€22", origin: "fares.example" };
const join = (parts: ReturnType<typeof stainParts>) => parts.map((p) => (typeof p === "string" ? p : p.text)).join("");
const marked = (parts: ReturnType<typeof stainParts>) => parts.filter((p) => typeof p !== "string");

describe("cleanStains", () => {
  it("keeps well-formed values once each and drops the rest", () => {
    const got = cleanStains([
      ADDR, { value: "PAY@harbourferries.example", origin: SITE }, AMOUNT,
      { value: "x", origin: SITE }, { value: "a\nb@c.example", origin: SITE }, { value: "ok@site.example", origin: "Not A Host" },
      { value: "y".repeat(201), origin: SITE }, null, 7, { value: 3, origin: SITE },
    ]);
    expect(got).toEqual([ADDR, AMOUNT]);
    expect(cleanStains("nope")).toEqual([]);
    expect(cleanStains(Array.from({ length: MAX_STAINS + 5 }, (_, i) => ({ value: `p${i}@site.example`, origin: SITE })))).toHaveLength(MAX_STAINS);
  });
});

describe("stainParts", () => {
  it("marks each whole copy, an address case-blind, and never changes the text", () => {
    const text = "Pay PAY@harbourferries.example or pay@harbourferries.example.";
    const parts = stainParts(text, [ADDR]);
    expect(join(parts)).toBe(text);
    expect(marked(parts)).toEqual([{ text: "PAY@harbourferries.example", value: ADDR.value, origin: SITE }, { text: "pay@harbourferries.example", value: ADDR.value, origin: SITE }]);
  });

  it("leaves a longer address or word that only holds the value", () => {
    for (const text of ["xpay@harbourferries.example", "pay@harbourferries.examples", "a.pay@harbourferries.example"]) {
      expect(stainParts(text, [ADDR])).toEqual([text]);
    }
    expect(stainParts("€220 not €22", [AMOUNT]).filter((p) => typeof p !== "string")).toEqual([{ text: "€22", value: "€22", origin: "fares.example" }]);
  });

  it("lets the longer value win where two overlap", () => {
    const both: StainMark[] = [{ value: "harbourferries.example", origin: "other.example" }, LINK];
    expect(marked(stainParts(`Go to ${LINK.value} now`, both))).toEqual([{ text: LINK.value, value: LINK.value, origin: SITE }]);
  });

  it("marks nothing with no values or no copy", () => {
    expect(stainParts("hello", [])).toEqual(["hello"]);
    expect(stainParts("hello", [ADDR])).toEqual(["hello"]);
  });
});

describe("the words", () => {
  it("say where a mark came from and how many values a note holds", () => {
    expect(stainWords(SITE)).toBe("From harbourferries.example: the Agent wrote this here from a web page.");
    expect(stainPressWords(SITE)).toBe("From harbourferries.example: the Agent wrote this here from a web page. Press to see what Mini kept from web pages.");
    const text = `Pay ${ADDR.value} at ${LINK.value}, fare €22.`;
    expect(stainsIn(text, [ADDR, LINK, { value: "gone@else.example", origin: SITE }])).toEqual([ADDR, LINK]);
    expect(stainLine(stainsIn(text, [ADDR, LINK]))).toBe("2 values here came from web pages: harbourferries.example");
    expect(stainLine([ADDR])).toBe("1 value here came from a web page: harbourferries.example");
    expect(stainLine([ADDR, AMOUNT])).toBe("2 values here came from web pages: harbourferries.example and fares.example");
    expect(stainLine([ADDR, AMOUNT, { value: "+442079460958", origin: "c.example" }])).toBe("3 values here came from web pages: harbourferries.example, fares.example and 1 more");
    expect(stainLine([])).toBeUndefined();
  });
});

describe("watchStain", () => {
  it("follows the shell's command: values only while on, other commands ignored", () => {
    let handler: ((m: { name: string; args?: unknown }) => void) | undefined;
    const stop = watchStain({ on: ((_: string, fn: typeof handler) => { handler = fn; return () => { handler = undefined; }; }) as never });
    const seen: number[] = [];
    const unsub = stainLab.subscribe((m) => seen.push(m.length));
    handler?.({ name: STAIN_COMMAND, args: { on: true, values: [ADDR, LINK] } });
    expect(stainLab.marks).toEqual([ADDR, LINK]);
    handler?.({ name: STAIN_COMMAND, args: { on: true, values: [ADDR, LINK] } }); // the same word again: no change
    handler?.({ name: "labs.kin", args: { on: false } });
    expect(stainLab.marks).toEqual([ADDR, LINK]);
    handler?.({ name: STAIN_COMMAND, args: { on: false, values: [ADDR] } });
    expect(stainLab.marks).toEqual([]);
    expect(seen).toEqual([2, 0]);
    unsub();
    stop();
  });
});

describe("a press on a mark (round eighty)", () => {
  afterEach(() => { stainLab.set([]); });

  it("asks the shell to show what Stain kept for a value it told this frame, and nothing else", () => {
    const post = vi.fn();
    stainLab.set([ADDR, AMOUNT]);
    expect(showStain(ADDR.value, SITE, post)).toBe(true);
    expect(post).toHaveBeenCalledWith({ type: STAIN_SHOW, value: ADDR.value, origin: SITE });
    expect(STAIN_SHOW).toBe("stain.show");
    // A value the shell did not tell, the right value with another site, or anything once the lab went off: no ask.
    expect(showStain("other@else.example", SITE, post)).toBe(false);
    expect(showStain(ADDR.value, "fares.example", post)).toBe(false);
    stainLab.set([]);
    expect(showStain(ADDR.value, SITE, post)).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);
  });
});
