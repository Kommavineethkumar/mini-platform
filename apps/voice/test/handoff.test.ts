import { describe, expect, it } from "vitest";
import { matchBotTarget } from "../src/core/handoff";

const bots = [{ id: "release", title: "Release Shepherd" }, { id: "scout", title: "Scout" }, { id: "scout2", title: "Scout Jr." }];
describe("spoken bot address", () => {
  it.each([
    ["Ask Release Shepherd to check the release", "release", "check the release"],
    ["ask release shepherd: check the release", "release", "check the release"],
    ["Hey Scout, look around", "scout", "look around"],
    ["@Scout tell me", "scout", "tell me"],
    ["@Scout Jr. check", "scout2", "check"],
  ])("routes %s", (text, id, prompt) => {
    expect(matchBotTarget(text, bots)).toMatchObject({ bot: { id }, prompt });
  });
  it("leaves unrelated or incomplete requests alone", () => {
    expect(matchBotTarget("Ask Scoutmaster to help", bots)).toBeUndefined();
    expect(matchBotTarget("Hey Scout,", bots)).toBeUndefined();
  });
});
