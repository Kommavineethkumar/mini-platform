import { expect, it } from "vitest";
import { compareAgentPlanText } from "../src/AgentPlanComparison";

it("shows only added and removed lines with positions in their own plan", () => {
  expect(compareAgentPlanText("Collect\nOwner: A\nVerify\nKeep","Collect\nOwner: B\nVerify\nKeep\nReport")).toEqual({
    removed: [{ number:2,text:"Owner: A" }],
    added: [{ number:2,text:"Owner: B" },{ number:5,text:"Report" }],
  });
});
it("preserves repeated and blank lines without guessing that one replaces another", () => {
  expect(compareAgentPlanText("Item\nItem\n\nEnd","Item\nEnd")).toEqual({
    removed:[{ number:2,text:"Item" },{ number:3,text:"" }], added:[],
  });
  expect(compareAgentPlanText("Same","Same")).toEqual({ removed:[], added:[] });
});
it("bounds longer comparisons without showing a misleading partial result", () => {
  expect(compareAgentPlanText("a\n".repeat(256),"b")).toBe("too_large");
  expect(compareAgentPlanText("a".repeat(24001),"b")).toBe("too_large");
});
