import { describe, expect, it } from "vitest";
import { parseRequests } from "../src/client";
import { dashboardMayAllow, needsYouOffers } from "../src/core/needsYouOffers";

describe("Needs you offers (TRUST-SPEC.md 5.11)", () => {
  it("never offers a yes at medium or high risk", () => {
    for (const risk of ["medium", "high"] as const) {
      expect(needsYouOffers(risk, true)).toEqual(["deny", "open"]);
      expect(dashboardMayAllow(risk)).toBe(false);
    }
  });
  it("offers Don't allow and Allow once at low risk, Don't allow first", () => {
    expect(needsYouOffers("low", true)).toEqual(["deny", "once"]);
    expect(dashboardMayAllow("low")).toBe(true);
  });
  it("offers only Review when inline approvals are off", () => {
    for (const risk of ["low", "medium", "high"] as const) expect(needsYouOffers(risk, false)).toEqual(["review"]);
  });
});

it("takes the host card's risk when it is higher than the request's", () => {
  const [r] = parseRequests([{ id: "r1", kind: "action", summary: "Pay", risk: "low", detail: { card: { risk: "high" } } }]);
  expect(r?.risk).toBe("high");
  expect(needsYouOffers(r?.risk ?? "low", true)).not.toContain("once");
});
