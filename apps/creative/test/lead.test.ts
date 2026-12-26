// Follow the host (Labs, lead.ts): the lead's rules, read strictly, and when a call to come over is news.
import { describe, expect, it } from "vitest";
import { CALL_FRESH_MS, calledText, calling, followsHost, followText, freshCall, LEAD_ID, leadLab, leadOf, leadProblem, leadSaid, leading, shortName } from "../src/lead";
import { itemProblem, validEntry } from "../src/model";

const ben = { id: "ben", name: "Ben Ade" };
const T = 1_000_000;

describe("lead", () => {
  it("is on only when the setting is exactly true", () => {
    expect(leadLab({ labsFollowHost: true })).toBe(true);
    expect(leadLab({ labsFollowHost: "true" })).toBe(false);
    expect(leadLab(undefined)).toBe(false);
  });

  it("turns following on and off, keeping the calls", () => {
    const on = leading(null, true, ben, T);
    expect(on).toEqual({ t: "lead", on: true, call: 0, card: null, by: ben, at: T });
    const called = calling(on, "c1", ben, T + 1);
    expect(called).toMatchObject({ on: true, call: 1, card: "c1" });
    expect(leading(called, false, ben, T + 2)).toMatchObject({ on: false, call: 1, card: "c1" });
  });

  it("is stored only whole and only in its own place", () => {
    const lead = leading(null, true, ben, T);
    expect(leadProblem({ ...lead })).toBeNull();
    expect(leadProblem({ ...lead, extra: 1 })).not.toBeNull();
    expect(leadProblem({ ...lead, on: "yes" })).not.toBeNull();
    expect(leadProblem({ ...lead, call: -1 })).not.toBeNull();
    expect(leadProblem({ ...lead, card: "" })).not.toBeNull();
    expect(itemProblem(lead)).toBeNull();
    expect(itemProblem({ ...lead, by: undefined })).not.toBeNull();
    expect(validEntry(LEAD_ID, lead)).toBeNull();
    expect(validEntry("elsewhere", lead)).not.toBeNull();
    expect(leadOf([{ id: LEAD_ID, value: lead }] as never)).toEqual(lead);
  });

  it("is followed only while on and set by whoever hosts now", () => {
    const lead = leading(null, true, ben, T);
    expect(followsHost(lead, "ben")).toBe(true);
    expect(followsHost(lead, "ana")).toBe(false);
    expect(followsHost({ ...lead, on: false }, "ben")).toBe(false);
    expect(followsHost(null, "ben")).toBe(false);
  });

  it("hears a call to come over once, from the host, while it is fresh", () => {
    const lead = calling(null, "c1", ben, T);
    expect(freshCall(lead, 0, "ben", T + 1000)).toBe(true);
    expect(freshCall(lead, 1, "ben", T + 1000)).toBe(false);
    expect(freshCall(lead, 0, "ana", T + 1000)).toBe(false);
    expect(freshCall(lead, 0, "ben", T + CALL_FRESH_MS + 1)).toBe(false);
  });

  it("speaks of the host by their first name", () => {
    expect(shortName("Ben Ade")).toBe("Ben");
    expect(shortName("  ")).toBe("The host");
    expect(followText("Ben Ade", false)).toBe("Following Ben");
    expect(followText("Ben Ade", true)).toBe("Ben is leading");
    expect(calledText("Ben Ade", "First idea")).toBe("Ben brought everyone to a card: First idea");
    expect(leadSaid("Ben Ade", true)).toBe("Ben is leading. Your board follows where they go.");
  });
});
