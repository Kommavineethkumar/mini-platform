import { describe, expect, it } from "vitest";
import { botUnavailable } from "../src/core";

const bot = (over: { enabled?: boolean; paused?: boolean; circuitState?: string } = {}) => ({ enabled: true, paused: false, circuitState: "closed", ...over });

describe("botUnavailable", () => {
  it("says the shared words when the circuit is open", () => {
    expect(botUnavailable(bot({ circuitState: "open" }))).toBe("Stopped after repeated failures");
  });
  it("keeps matching the states it matched before (pinned, not changed)", () => {
    expect(botUnavailable(bot({ circuitState: "tripped" }))).toBe("Stopped after repeated failures");
    expect(botUnavailable(bot({ circuitState: "half_open" }))).toBe("Stopped after repeated failures");
  });
  it("says Disabled and Paused ahead of the circuit", () => {
    expect(botUnavailable(bot({ enabled: false, circuitState: "open" }))).toBe("Turned off");
    expect(botUnavailable(bot({ paused: true, circuitState: "open" }))).toBe("Paused");
  });
  it("is null for a closed circuit", () => {
    expect(botUnavailable(bot())).toBeNull();
  });
});
