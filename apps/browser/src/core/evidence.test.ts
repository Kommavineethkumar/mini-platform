import { describe, expect, it } from "vitest";
import { checkOriginal, pageFingerprint, normalizeText } from "./evidence";
import { buildPacket } from "./share";

const NOW = 1_700_000_000_000;
const PAGE = "Plan A costs 40 euros a month.\n\nPlan B costs 60 euros a month and includes support.";
const HASH = pageFingerprint(PAGE);

describe("buildPacket evidence labels", () => {
  it("records each kind, the capture time and the page fingerprint; old unlabelled entries stay as they were", () => {
    const { packet, excluded } = buildPacket([
      { url: "https://a.example/plan", title: "Plans", kind: "quote", excerpt: "Plan A costs 40 euros a month.", pageHash: HASH },
      { url: "https://b.example/plan", title: "Plans B", kind: "summary", by: "Agent Mira", excerpt: "B is dearer but bundles support.", pageHash: HASH },
      { url: "https://c.example/plan", title: "Plans C", kind: "claim", note: "C is the cheapest" },
      { url: "https://d.example/plain", title: "Plain" },
    ], { now: NOW });
    expect(excluded).toEqual([]);
    expect(packet.version).toBe(1);
    expect(packet.entries[0]).toMatchObject({ kind: "quote", capturedAt: NOW, pageHash: HASH, excerpt: "Plan A costs 40 euros a month." });
    expect(packet.entries[1]).toMatchObject({ kind: "summary", by: "Agent Mira", capturedAt: NOW });
    expect(packet.entries[2]).toMatchObject({ kind: "claim", capturedAt: NOW });
    expect(packet.entries[2]).not.toHaveProperty("pageHash");
    expect(packet.entries[3]).toEqual({ url: "https://d.example/plain", title: "Plain", addedAt: NOW });
  });

  it("never shortens a quote, and a quote with nothing saved is only a claim", () => {
    const long = "word ".repeat(200);
    const { packet, excluded } = buildPacket([
      { url: "https://a.example/long", kind: "quote", excerpt: long },
      { url: "https://b.example/none", kind: "quote" },
    ], { now: NOW });
    expect(excluded).toEqual([{ label: "a.example", reason: "quote-too-long" }]);
    expect(packet.entries).toHaveLength(1);
    expect(packet.entries[0]).toMatchObject({ kind: "claim" });
  });

  it("keeps a quote and an Agent summary of the same page as two entries; unlabelled pages still de-duplicate", () => {
    const { packet, excluded } = buildPacket([
      { url: "https://a.example/plan#a", kind: "quote", excerpt: "Plan A costs 40 euros" },
      { url: "https://a.example/plan#b", kind: "summary", excerpt: "A is cheaper", by: "Mira" },
      { url: "https://a.example/plan", kind: "quote", excerpt: "Plan A costs 40 euros" },
      { url: "https://a.example/other" },
      { url: "https://a.example/other#x" },
    ], { now: NOW });
    expect(packet.entries.map((e) => e.kind ?? "page")).toEqual(["quote", "summary", "page"]);
    expect(excluded.map((e) => e.reason)).toEqual(["duplicate", "duplicate"]);
  });
  it("drops a malformed fingerprint and an unknown kind instead of storing them", () => {
    const { packet } = buildPacket([{ url: "https://a.example/x", kind: "bogus" as never, pageHash: "nope" }], { now: NOW });
    expect(packet.entries[0]).toEqual({ url: "https://a.example/x", title: "a.example", addedAt: NOW });
  });
});

describe("checkOriginal", () => {
  const quote = { kind: "quote" as const, excerpt: "Plan A costs 40 euros a month." };
  it("a quote still found (layout and case aside) is unchanged", () => {
    expect(checkOriginal(quote, { status: "ok", text: "PLAN A   costs 40 euros\na month. Other words" })).toBe("unchanged");
  });
  it("a quote that is no longer on the page has changed", () => {
    expect(checkOriginal(quote, { status: "ok", text: "Plan A costs 45 euros a month." })).toBe("changed");
  });
  it("a page that cannot be reopened is unavailable, nothing reopened is unchecked", () => {
    expect(checkOriginal(quote, { status: "unavailable", reason: "404" })).toBe("unavailable");
    expect(checkOriginal(quote, null)).toBe("unchecked");
  });
  it("a summary or claim compares the page fingerprint", () => {
    const summary = { kind: "summary" as const, pageHash: HASH };
    expect(checkOriginal(summary, { status: "ok", text: PAGE.toUpperCase() })).toBe("unchanged");
    expect(checkOriginal(summary, { status: "ok", text: PAGE.replace("60", "65") })).toBe("changed");
    expect(checkOriginal({ kind: "claim" }, { status: "ok", text: PAGE })).toBe("unchecked");
  });
  it("an unlabelled entry with an excerpt is checked like a quote", () => {
    expect(checkOriginal({ excerpt: "costs 60 euros" }, { status: "ok", text: PAGE })).toBe("unchanged");
  });
  it("normalizeText ignores whitespace and case", () => expect(normalizeText("  A\n\tB ")).toBe("a b"));
});
