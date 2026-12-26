import { describe, expect, it } from "vitest";
import { WORK_BLUEPRINT_LIMITS } from "@mini/types";
import { blueprintSummary, blueprintToSetupInput, readWorkBlueprint } from "../src/workBlueprint";

describe("workBlueprint", () => {
  it("validates a well-formed blueprint and strips unknown keys and control chars", () => {
    const bp = readWorkBlueprint({
      v: 1,
      source: "canvas",
      title: "  Release\u0007\nflow  ",
      summary: "Ship cleanly\twithout surprises",
      stages: [
        { label: "Check build", about: "Run tests", stop: true, secret: "nope" },
        { label: "  ", about: "dropped" },
        { label: "Publish", about: "Tag release" },
      ],
      controls: [
        { label: "Rollout speed", kind: "choice", options: ["Canary", "Full", "canary"], start: "Full" },
        { label: "Broken choice", kind: "choice", options: ["Only one"] },
        { label: "Notify team", kind: "toggle", start: true },
      ],
      decisions: ["Keep offline mode", "keep offline mode", "Ship Friday"],
      items: ["Verify mobile width"],
      kitId: "studio-warm",
      voterIds: ["u1"],
    });

    expect(bp).toEqual({
      v: 1,
      source: "canvas",
      title: "Release flow",
      summary: "Ship cleanly without surprises",
      stages: [
        { label: "Check build", about: "Run tests", stop: true },
        { label: "Publish", about: "Tag release" },
      ],
      controls: [
        { label: "Rollout speed", kind: "choice", options: ["Canary", "Full"], start: "Full" },
        { label: "Notify team", kind: "toggle", start: true },
      ],
      decisions: ["Keep offline mode", "Ship Friday"],
      items: ["Verify mobile width"],
      kitId: "studio-warm",
    });
  });

  it("rejects wrong version, unknown source, empty title, or non-object", () => {
    expect(readWorkBlueprint(null)).toBeNull();
    expect(readWorkBlueprint({ v: 2, source: "canvas", title: "X" })).toBeNull();
    expect(readWorkBlueprint({ v: 1, source: "unknown", title: "X" })).toBeNull();
    expect(readWorkBlueprint({ v: 1, source: "creative", title: "   " })).toBeNull();
  });

  it("enforces limits and drops malformed kit ids without failing the blueprint", () => {
    const bp = readWorkBlueprint({
      v: 1,
      source: "creative",
      title: "A".repeat(200),
      stages: Array.from({ length: 15 }, (_, i) => ({ label: `Stage ${i + 1}` })),
      kitId: "../bad/id",
    });
    expect(bp).not.toBeNull();
    if (!bp) return;
    expect(bp.title.length).toBeLessThanOrEqual(WORK_BLUEPRINT_LIMITS.title);
    expect(bp.stages).toHaveLength(WORK_BLUEPRINT_LIMITS.stages);
    expect(bp.kitId).toBeUndefined();
  });

  it("maps stages, controls, stop points, and decisions into Builder setup input", () => {
    const bp = readWorkBlueprint({
      v: 1,
      source: "canvas",
      title: "Release checklist",
      stages: [
        { label: "Plan", about: "Confirm scope" },
        { label: "Verify", stop: true },
        { label: "Ship" },
      ],
      controls: [
        { label: "Channel", kind: "choice", options: ["Beta", "Stable"], start: "Stable" },
        { label: "Run smoke test", kind: "toggle", start: true },
      ],
      decisions: ["Keep migrations reversible"],
      items: ["Update changelog"],
      kitId: "harbor",
    });
    expect(bp).not.toBeNull();
    if (!bp) return;

    const setup = blueprintToSetupInput(bp);
    expect(setup.name).toBe("Release checklist");
    expect(setup.stages).toEqual([
      { label: "Plan", about: "Confirm scope" },
      { label: "Verify" },
      { label: "Ship" },
    ]);
    expect(setup.controls).toEqual([
      { label: "Channel", shape: "steps", options: ["Beta", "Stable"], start: "Stable" },
      { label: "Run smoke test", shape: "switch", start: true },
    ]);
    expect(setup.method).toContain("Pause and check with the person before moving on from Verify.");
    expect(setup.method).toContain("Keep: Keep migrations reversible.");
    expect(setup.method).toContain("Cover: Update changelog.");
    expect(setup.kitId).toBe("harbor");
    expect(blueprintSummary(bp)).toBe("3 stages · 2 controls · 1 decision · 1 item");
  });

  it("synthesizes at least 2 stages when a Creative blueprint only has decisions and items", () => {
    const bp = readWorkBlueprint({
      v: 1,
      source: "creative",
      title: "Campus coffee",
      decisions: ["Order ahead from a menu"],
      items: ["Show pickup wait time"],
    });
    expect(bp).not.toBeNull();
    if (!bp) return;
    const setup = blueprintToSetupInput(bp);
    expect(setup.stages.length).toBeGreaterThanOrEqual(2);
    expect(blueprintSummary(bp)).toBe("1 decision · 1 item");
  });
});
