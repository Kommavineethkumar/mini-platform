import { describe, expect, it } from "vitest";
import { allowed, revokeAction } from "../src/core";

describe("routine action choices", () => {
  it("revokes an action covered by a wildcard without granting it through another pattern", () => {
    const next = revokeAction(["notes.*", "notes.read.v1", "browser.*"], "notes.read.v1", ["notes.read.v1", "notes.write.v1", "browser.read.v1"]);
    expect(allowed(next, "notes.read.v1")).toBe(false);
    expect(allowed(next, "notes.write.v1")).toBe(true);
    expect(allowed(next, "browser.read.v1")).toBe(true);
    expect(allowed(next, "notes.future.v1")).toBe(false);
  });
});
