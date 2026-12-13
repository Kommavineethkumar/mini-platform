// A read_output search that matches nothing is widened a step at a time, and the result says which step answered.
import { describe, expect, it } from "vitest";
import { readOutputForModel, readStepOutput } from "../src/core/output-spill";
import type { KvStore } from "../src/core/types";

const TEXT = [
  ...Array.from({ length: 50 }, (_, i) => `Entry ${i}: paid ${i}.00 to Vendor ${i}.`),
  "Entry 50: refund 9,731.50 to Halvorsen Marine.",
  ...Array.from({ length: 50 }, (_, i) => `Entry ${51 + i}: paid ${i}.00 to Vendor ${i}.`),
].join("\n");
const REF = "out:r:s";
const store = { get: async (key: string) => (key === REF ? TEXT : undefined) } as unknown as KvStore;
const read = async (grep: string, offset?: number) => {
  const r = await readStepOutput(store, REF, { grep, ...(offset === undefined ? {} : { offset }) });
  if (!r) throw new Error("no output");
  return { r, shown: readOutputForModel(r) };
};

describe("read_output grep", () => {
  it.each([
    { grep: "Invoice[.]42", literalGrep: false },
    { grep: "Invoice.42", literalGrep: true },
    { grep: "approved Invoice", literalGrep: false },
  ])("includes a late hit in a long single line for $grep", async opts => {
    const text = `header\n${"İ".repeat(3200)} Invoice.42 approved ${"z".repeat(2400)}`;
    const kv = { get: async () => text } as unknown as KvStore;
    const result = await readStepOutput(kv, REF, { ...opts, length: 100 });
    expect(result?.matches).toBe(1);
    expect(result?.text).toMatch(/^2: .*Invoice\.42 approved/);
    expect(result?.text.length).toBeLessThanOrEqual(100);
  });

  it("keeps the complete literal hit when it just fits the remaining budget", async () => {
    const grep = "a".repeat(90);
    const kv = { get: async () => `header\n${"x".repeat(600)}${grep}${"z".repeat(600)}` } as unknown as KvStore;
    const result = await readStepOutput(kv, REF, { grep, literalGrep: true, length: 93 });
    expect(result?.text).toBe(`2: ${grep}`);
  });

  it("keeps model-facing invalid-regex fallback unchanged for Greek sigma", async () => {
    const kv = { get: async () => "Ας [fixture]\nΑσ [fixture]" } as unknown as KvStore;
    const result = await readStepOutput(kv, REF, { grep: "σ [" });
    expect(result?.matches).toBe(1);
    expect(result?.text).toBe("2: Ασ [fixture]");
    expect(result?.widened).toBeUndefined();
  });

  it("answers a search that matches as it was asked", async () => {
    const { r, shown } = await read("Halvorsen");
    expect(r.matches).toBe(1);
    expect(r.widened).toBeUndefined();
    expect(shown.startsWith("1 matching line")).toBe(true);
  });

  it("finds the words in another order when the phrase is nowhere", async () => {
    const { r, shown } = await read("Halvorsen Marine refund");
    expect(r.matches).toBe(1);
    expect(r.widened).toContain("all of these words");
    expect(shown.startsWith("Nothing matched the search as written")).toBe(true);
    expect(shown).toContain("9,731.50");
  });

  it("falls back to any of the words when no line has them all", async () => {
    const { r } = await read("Halvorsen invoice total");
    expect(r.matches).toBe(1);
    expect(r.widened).toContain("any of these words");
  });

  it("searches the whole output when nothing follows the offset", async () => {
    const { r } = await read("Halvorsen", TEXT.length - 100);
    expect(r.matches).toBe(1);
    expect(r.widened).toContain("whole output");
  });

  it("still says nothing when nothing is there", async () => {
    const { r, shown } = await read("passport number");
    expect(r.matches).toBe(0);
    expect(r.widened).toBeUndefined();
    expect(shown).toContain("(nothing)");
  });
});
