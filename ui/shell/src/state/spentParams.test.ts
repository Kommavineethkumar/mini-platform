import { expect, it } from "vitest";
import { keptParams, sendsOnce } from "./spentParams";

it("words that were sent are not kept; where the view is stays", () => {
  expect(keptParams({ prompt: "Plan my week", source: "palette" })).toBeUndefined();
  expect(keptParams({ prefill: "Go", send: true, attachments: [{ kind: "page" }], conversationId: "c1" })).toEqual({ conversationId: "c1" });
});
it("anything else is kept as it is: a draft the person has still to send, a place, nothing", () => {
  for (const p of [{ prefill: "A draft", source: "browser" }, { conversationId: "c1" }, { source: "palette", go: "s1" }, { send: true }, undefined, null, "text", ["a"]]) {
    expect(sendsOnce(p)).toBe(false);
    expect(keptParams(p)).toBe(p);
  }
});
