// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { LAST_WITHOUT, notAfter } from "./newForTeam";

describe("whether somebody comes from a Mini without these", () => {
  it.each<[string, string, boolean]>([
    ["0.1.1-beta.2", "0.1.1-beta.2", true], ["0.1.1-beta.1", "0.1.1-beta.2", true], ["0.1.0", "0.1.1-beta.2", true], ["0.1.0-beta.9", "0.1.1-beta.2", true],
    ["0.1.1-beta.3", "0.1.1-beta.2", false], ["0.1.1-beta.10", "0.1.1-beta.2", false], ["0.1.1", "0.1.1-beta.2", false], ["0.2.0", "0.1.1-beta.2", false], ["0.2.0-rc.1", "0.1.1-beta.2", false],
    ["1.0.0-rc.1", "1.0.0", true], ["1.0.0", "1.0.0", true], ["1.0.1", "1.0.0", false], ["0.1.1-beta.2+build.7", "0.1.1-beta.2", true],
  ])("%s against %s: %s", (from, last, said) => { expect(notAfter(from, last)).toBe(said); });
  it("is told by a version that there is", () => { expect(LAST_WITHOUT).toMatch(/^\d+\.\d+\.\d+(-[a-z]+\.\d+)?$/); });
});
