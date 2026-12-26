import { describe, expect, it } from "vitest";
import { sessionBlueprint, toBuilder, type SessionBack } from "../src/handoff";
import type { Board, CardView } from "../src/model";

const card = (id: string, text: string, at: number, votes: number, by = "Ada Lovelace"): CardView => ({
  id,
  card: { t: "card", text, lane: "x", by: { id: by.toLowerCase().replace(/\s+/g, "-"), name: by }, at },
  votes,
  mine: false,
  voters: ["voter-secret"],
});

const lane = (id: string, title: string) => ({ id, title, add: `Add to ${title}`, hint: "" });

describe("sessionBlueprint", () => {
  it("returns null for an empty session board", () => {
    const s: SessionBack = { session: "s1", title: "Empty", kind: "brainstorm" };
    const board: Board = { lanes: [{ lane: lane("ideas", "Ideas"), cards: [] }], cards: 0, votes: 0 };
    expect(sessionBlueprint(s, board, false)).toBeNull();
  });

  it("extracts decisions and open items from a brainstorm, strips author names, and respects veiled votes", () => {
    const s: SessionBack = { session: "s2", title: "Campus coffee", kind: "brainstorm" };
    const board: Board = {
      lanes: [
        {
          lane: lane("decided", "Decided"),
          cards: [
            card("c1", "First written", 10, 1, "Alice"),
            card("c2", "Most voted", 20, 9, "Bob"),
          ],
        },
        {
          lane: lane("ideas", "Ideas"),
          cards: [card("c3", "Try cold brew later", 30, 2, "Cara")],
        },
      ],
      cards: 3,
      votes: 12,
    };

    const shown = sessionBlueprint(s, board, false);
    expect(shown?.decisions).toEqual(["Most voted", "First written"]);
    expect(shown?.items).toEqual(["Try cold brew later"]);
    expect(shown?.stages).toBeUndefined();
    expect(JSON.stringify(shown)).not.toContain("Alice");
    expect(JSON.stringify(shown)).not.toContain("Bob");

    const hidden = sessionBlueprint(s, board, true);
    // Veiled mode preserves written order and never orders by votes.
    expect(hidden?.decisions).toEqual(["First written", "Most voted"]);
    expect(hidden?.summary).toBe("Brainstorm · 3 cards");
  });

  it("emits stages for multi-lane build sessions and leaves blueprint off toBuilder when omitted", () => {
    const s: SessionBack = { session: "s3", title: "Release flow", kind: "build" };
    const board: Board = {
      lanes: [
        { lane: lane("todo", "To build"), cards: [card("c1", "Add smoke check", 10, 3)] },
        { lane: lane("doing", "Building"), cards: [card("c2", "Wire billing webhook", 20, 1)] },
        { lane: lane("done", "Done"), cards: [card("c3", "Design card layout", 30, 0)] },
      ],
      cards: 3,
      votes: 4,
    };
    const bp = sessionBlueprint(s, board, false);
    expect(bp?.stages).toEqual([
      { label: "To build", about: "Add smoke check" },
      { label: "Building", about: "Wire billing webhook" },
      { label: "Done", about: "Design card layout" },
    ]);

    const plain = toBuilder(s, "Make an app", "abcd1234", 1000);
    expect("blueprint" in plain.handoff).toBe(false);

    const rich = toBuilder(s, "Make an app", "abcd1234", 1000, bp);
    expect(rich.handoff.blueprint).toEqual(bp);
  });
});
