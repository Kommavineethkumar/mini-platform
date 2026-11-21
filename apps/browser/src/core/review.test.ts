import { describe, expect, it } from "vitest";
import { buildReview, REVIEW_NOTE_MAX } from "./review";
import { buildPacket, type PacketEntry } from "./share";
import { pageFingerprint } from "./evidence";

const target = { projectId: "p1", projectName: "Plans", packetId: "snap_1" };
const entry = { url: "https://a.example/x", excerpt: "Plan A costs 40 euros a month" };

describe("buildReview", () => {
  it("points at one entry and hashes the exact saved text, without copying it", () => {
    const { review, request } = buildReview(target, entry, 2, "verified", "  matches the page ", { kind: "unchanged" }, 5);
    expect(review).toEqual({
      type: "evidence-review", version: 1, packetId: "snap_1", entry: 2, url: entry.url,
      textHash: pageFingerprint(entry.excerpt), verdict: "verified", note: "matches the page",
      check: { kind: "unchanged" }, checkedAt: 5,
    });
    expect(request).toMatchObject({ kind: "note", visibility: "org", projectId: "p1" });
    expect(request.content).not.toContain("40 euros");
  });

  it("caps the note and drops one that looks like a secret", () => {
    expect(buildReview(target, entry, 0, "disputed", "x".repeat(900), { kind: "changed" }).review.note).toHaveLength(REVIEW_NOTE_MAX);
    expect(buildReview(target, entry, 0, "disputed", "token=abcdef1234567890abcd", { kind: "changed" }).review.note).toBe("");
  });

  it("never touches the packet it reviews", () => {
    const { packet } = buildPacket([{ url: "https://a.example/x", title: "A", revision: 1, excerpt: entry.excerpt, kind: "quote" } as never], { title: "t", excerpts: true } as never) as never as { packet: { entries: PacketEntry[] } };
    const before = JSON.stringify(packet);
    buildReview(target, packet.entries[0], 0, "disputed", "no", { kind: "changed" });
    expect(JSON.stringify(packet)).toBe(before);
  });
});
