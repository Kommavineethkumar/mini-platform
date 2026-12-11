// Kin, a page saved to Notes: the capture names the tab it came from, by id only (core/kinCited.ts).
import { describe, expect, it } from "vitest";
import { citedTabOf } from "./kinCited";

describe("which tab a capture to Notes names", () => {
  it("names an ordinary tab by its own id", () => {
    expect(citedTabOf({ id: "t7", private: false, agent: false })).toBe("t7");
  });

  it("never a private tab, a tab an agent drives or an empty id", () => {
    expect(citedTabOf({ id: "t7", private: true, agent: false })).toBeUndefined();
    expect(citedTabOf({ id: "t7", private: false, agent: true })).toBeUndefined();
    expect(citedTabOf({ id: "  ", private: false, agent: false })).toBeUndefined();
  });
});
