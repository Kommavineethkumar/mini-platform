// @vitest-environment node
// The runHealth and failureAlerts settings: declared once in the manifest, on unless the stored value is exactly false, and the code agrees with the manifest.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readSettings } from "../src/core/settings";

type Entry = { key: string; type: string; title: string; description: string; default?: unknown };
type Capability = { id: string; reason: string };
const manifest = JSON.parse(readFileSync(join(__dirname, "..", "manifest.json"), "utf8")) as { settings: Entry[]; capabilities: Capability[] };
const entries = manifest.settings.filter((s) => s.key === "runHealth");
const alerts = manifest.settings.filter((s) => s.key === "failureAlerts");

describe("the runHealth setting", () => {
  it("is declared once, as a boolean that defaults to on, with words", () => {
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    expect(entry).toMatchObject({ type: "boolean", default: true, title: "Notice when a run goes wrong" });
    expect(entry?.description.length).toBeGreaterThan(40);
  });
  it("is on when unset, unreadable or true, and off only for false (the way autoCompact reads)", () => {
    expect(readSettings({}).runHealth).toBe(true);
    expect(readSettings({ runHealth: true }).runHealth).toBe(true);
    expect(readSettings({ runHealth: "false" }).runHealth).toBe(true);
    expect(readSettings({ runHealth: null }).runHealth).toBe(true);
    expect(readSettings({ runHealth: false }).runHealth).toBe(false);
  });
  it("the code's default is the manifest's default", () => {
    expect(readSettings({}).runHealth).toBe(entries[0]?.default);
  });
});

describe("the failureAlerts setting", () => {
  it("is declared once, as a boolean that defaults to off, with words that promise no more than the code does", () => {
    expect(alerts).toHaveLength(1);
    const [entry] = alerts;
    expect(entry).toMatchObject({ type: "boolean", default: false });
    expect(entry?.title.length).toBeGreaterThan(0);
    expect(entry?.description.length).toBeGreaterThan(40);
    expect(entry?.description).toContain("Notice when a run goes wrong");
    expect(entry?.description).toContain("do-not-disturb");
    expect(entry?.description).toContain("never reports what already happened");
  });
  it("is off unless the stored value is exactly true", () => {
    expect(readSettings({}).failureAlerts).toBe(false);
    expect(readSettings({ failureAlerts: true }).failureAlerts).toBe(true);
    for (const bad of ["true", 1, "on", null, undefined, {}]) expect(readSettings({ failureAlerts: bad }).failureAlerts).toBe(false);
  });
  it("the code's default is the manifest's default", () => {
    expect(readSettings({}).failureAlerts).toBe(alerts[0]?.default);
  });
  it("the island consent says failure alerts, keeps the progress words, and the runHealth copy is unchanged", () => {
    const notify = manifest.capabilities.find((c) => c.id === "notify");
    expect(notify?.reason).toContain("failure alerts");
    expect(notify?.reason).toContain("Show progress in the island");
    const [health] = entries;
    expect(health?.description).toContain("nothing new is recorded");
    expect(health?.description).not.toContain("while it was off");
  });
});

describe("the reportIssueChats setting", () => {
  it("is off unless the stored value is exactly true", () => {
    expect(readSettings({}).reportIssueChats).toBe(false);
    expect(readSettings({ reportIssueChats: true }).reportIssueChats).toBe(true);
    for (const bad of ["yes", 1, "true", null, undefined, {}]) expect(readSettings({ reportIssueChats: bad }).reportIssueChats).toBe(false);
  });
});
