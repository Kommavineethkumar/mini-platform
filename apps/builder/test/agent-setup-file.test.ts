import { describe, expect, it } from "vitest";
import {
  exportStandaloneSetupFile,
  HARNESS_PRESETS,
  importStandaloneSetupFile,
  STANDALONE_SETUP_FORMAT,
  STANDALONE_SETUP_VERSION,
} from "../src/core/agentHarnessApp";

describe("Builder standalone Agent Setup file export & import", () => {
  it("exports a standalone .mini-setup.json file with stages, controls, rules, and board kit and round-trips it", () => {
    const release = HARNESS_PRESETS[0]!.draft;
    const exported = exportStandaloneSetupFile({
      ...release,
      kit: { v: 1, id: "harbor", name: "Harbor look", colors: { blue: "#1d6fb8", sun: "#f4b942", leaf: "#2a9d8f" } },
    });
    expect(exported.name).toBe("Release check.mini-setup.json");

    const parsed = JSON.parse(exported.text);
    expect(parsed.format).toBe(STANDALONE_SETUP_FORMAT);
    expect(parsed.version).toBe(STANDALONE_SETUP_VERSION);
    expect(parsed.setup.name).toBe("Release check");
    expect(parsed.setup.work.spec.stages).toHaveLength(4);
    expect(parsed.setup.work.kit.name).toBe("Harbor look");

    const imported = importStandaloneSetupFile(exported.text);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.draft.name).toBe("Release check");
    expect(imported.draft.stages.map((s) => s.label)).toEqual(release.stages.map((s) => s.label));
    expect(imported.draft.controls.length).toBe(release.controls.length);
    expect(imported.kit?.name).toBe("Harbor look");
  });

  it("rejects malformed, wrong-format, or oversized setup files", () => {
    expect(importStandaloneSetupFile("").ok).toBe(false);
    expect(importStandaloneSetupFile("not json").ok).toBe(false);
    expect(importStandaloneSetupFile(JSON.stringify({ format: "wrong", version: 1, setup: {} })).ok).toBe(false);
    expect(importStandaloneSetupFile("x".repeat(130 * 1024)).ok).toBe(false);
  });
});
