import { describe, expect, it } from "vitest";
import { CAPABILITY_GUIDE, CAPABILITY_IDS, capabilityGuide, capabilityGuideForAgent, capabilityGuideForBuilder, guideToolMatches } from "@mini/types";

describe("capability guide", () => {
  it("has one entry for every capability id, and no others", () => {
    expect(Object.keys(CAPABILITY_GUIDE).sort()).toEqual([...CAPABILITY_IDS].sort());
    for (const id of CAPABILITY_IDS) {
      const g = capabilityGuide(id);
      expect(g?.id, id).toBe(id);
      for (const k of ["title", "does", "when", "build"] as const) expect(g?.[k].trim().length, `${id}.${k}`).toBeGreaterThan(0);
      expect(Array.isArray(g?.tools), id).toBe(true);
    }
  });
  it("answers undefined for an unknown id, including object keys", () => {
    expect(capabilityGuide("nope")).toBeUndefined();
    expect(capabilityGuide("toString")).toBeUndefined();
  });
  it("matches exact ids, families and the wildcard", () => {
    expect(guideToolMatches("platform.notify.v1", "platform.notify.v1")).toBe(true);
    expect(guideToolMatches("browser.*", "browser.open.v1")).toBe(true);
    expect(guideToolMatches("browser.*", "notes.create.v1")).toBe(false);
    expect(guideToolMatches("*", "anything.v1")).toBe(true);
  });
  it("names a tool for shortening text, and none for the capabilities a worker cannot reach", () => {
    expect(capabilityGuide("condense")?.tools).toEqual(["platform.text.shorten.v1"]);
    for (const id of ["channels.read", "channels.send", "device.microphone", "host.desktop"]) expect(capabilityGuide(id)?.tools, id).toEqual([]);
  });
  it("gives an agent only the capabilities it can reach", () => {
    const lines = capabilityGuideForAgent(["platform.notify.v1"]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("platform.notify.v1");
    expect(capabilityGuideForAgent().length).toBeGreaterThan(10);
    expect(capabilityGuideForBuilder(["net.fetch"])[0]).toMatch(/^- net\.fetch: /);
  });
});
