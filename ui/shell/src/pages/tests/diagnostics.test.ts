// @vitest-environment happy-dom
// Settings › Diagnostics: opens System Monitor when installed, offers to install it when the library has it.
import { describe, expect, it } from "vitest";
import { diagnosticsOffer, SYSMON_ID } from "../settings/diagnosticsModel";
import { sectionOf } from "../settings";

const entry = { packageId: SYSMON_ID, version: "1.0.0", name: "System Monitor", source: { kind: "bundled" }, category: "admin" };

describe("Settings Diagnostics", () => {
  it("opens the app when it is installed and on", () => {
    expect(diagnosticsOffer([{ id: SYSMON_ID, enabled: true }], [entry])).toEqual({ kind: "open" });
  });
  it("says when it is installed but switched off", () => {
    expect(diagnosticsOffer([{ id: SYSMON_ID, enabled: false }], [entry])).toEqual({ kind: "disabled" });
  });
  it("offers Install System Monitor when the library has it and it is not installed", () => {
    const o = diagnosticsOffer([{ id: "dev.mini.notes", enabled: true }], [{ packageId: "dev.mini.notes", version: "1" }, entry]);
    expect(o).toMatchObject({ kind: "install", entry: { packageId: SYSMON_ID, version: "1.0.0", name: "System Monitor" } });
  });
  it("points to the library when this Mini cannot see the app", () => {
    expect(diagnosticsOffer([], [])).toEqual({ kind: "missing" });
    expect(diagnosticsOffer([], undefined)).toEqual({ kind: "missing" });
    expect(diagnosticsOffer([], [{ packageId: SYSMON_ID }])).toEqual({ kind: "missing" });
  });
  it("is a settings section with friendly aliases", () => {
    expect(sectionOf("diagnostics")).toBe("diagnostics");
    expect(sectionOf("System-Monitor")).toBe("diagnostics");
    expect(sectionOf("resources")).toBe("diagnostics");
  });
});
