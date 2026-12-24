// The price in plain words for the line under a reply (`costNote`, `costTip`): cents from a cent up, "about" for an
// estimate, nothing about a cap when there is none. The Inspector and the run page keep the full figure (`costLabel`).
import { describe, expect, it } from "vitest";
import { costLabel, costNote, costTip } from "../src/core/pricing";

describe("costNote: the price on the footer line", () => {
  it("is empty when the run has no spending cap, and never says unlimited", () => {
    expect(costNote({ usd: 0.114, unpriced: false }, undefined)).toBe("");
    expect(costNote({ usd: 0.114, unpriced: true }, undefined)).toBe("");
  });
  it("is empty when nothing was counted", () => {
    expect(costNote(undefined, 2)).toBe("");
  });
  it("rounds to cents and sets it against the cap", () => {
    expect(costNote({ usd: 0.114, unpriced: false }, 2)).toBe("$0.11 of $2.00");
    expect(costNote({ usd: 1.996, unpriced: false }, 2)).toBe("$2.00 of $2.00");
  });
  it("words an estimate as about, not as an estimated price", () => {
    expect(costNote({ usd: 0.114, unpriced: true }, 2)).toBe("about $0.11 of $2.00");
    expect(costNote({ usd: 0.114, unpriced: true }, 2)).not.toMatch(/estimated/i);
  });
  it("says under a cent for a price below one cent, and leaves zero as zero", () => {
    expect(costNote({ usd: 0.0042, unpriced: false }, 2)).toBe("under $0.01 of $2.00");
    expect(costNote({ usd: 0, unpriced: false }, 2)).toBe("$0.00 of $2.00");
  });
});

describe("costTip: the price in the footer's tooltip", () => {
  it("is there with or without a cap", () => {
    expect(costTip({ usd: 0.114, unpriced: false }, undefined)).toBe("Cost $0.11");
    expect(costTip({ usd: 0.114, unpriced: true }, 2)).toBe("Cost about $0.11 of $2.00");
  });
  it("is empty when nothing was counted", () => {
    expect(costTip(undefined, undefined)).toBe("");
  });
});

describe("costLabel: the full figure stays for the Inspector and the run page", () => {
  it("keeps four decimals and the cap, and says nothing of a cap when there is none", () => {
    expect(costLabel({ usd: 0.114, unpriced: false }, 2)).toBe("$0.1140 of $2.00");
    expect(costLabel({ usd: 0.0033, unpriced: true })).toBe("$0.0033 · estimated price");
    expect(costLabel({ usd: 0, unpriced: false }, 2)).toBe("$0.00 of $2.00");
  });
});
