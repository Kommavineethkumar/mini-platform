// Kin, round eighty-three: Files says the person's rename to Mini's window, the two workspace paths only (src/kinMoved.ts).
import { describe, expect, it } from "vitest";
import { FILES_MOVED, tellMoved } from "../src/kinMoved";

describe("tellMoved", () => {
  it("posts the two paths and nothing else", () => {
    const got: Record<string, unknown>[] = [];
    expect(tellMoved("notes", "docs", (m) => { got.push(m); })).toBe(true);
    expect(got).toEqual([{ type: FILES_MOVED, from: "notes", to: "docs" }]);
  });

  it("says nothing for a name that did not change or an empty path", () => {
    const got: Record<string, unknown>[] = [];
    const post = (m: Record<string, unknown>) => { got.push(m); };
    expect(tellMoved("a.md", "a.md", post)).toBe(false);
    expect(tellMoved("", "a.md", post)).toBe(false);
    expect(tellMoved("a.md", "", post)).toBe(false);
    expect(got).toEqual([]);
  });
});
