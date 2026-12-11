// @vitest-environment node
// The declared failure alerts: one table, one key per alert, and the inert schedule entry the worker fires so the host's do-not-disturb gate decides.
import { describe, expect, it } from "vitest";
import { ALERT_ACTIVITIES, alertKeyOf, alertScheduleEntry } from "../src/core/run-health-alerts";
import { HEALTH_ALERT_EVENT, HEALTH_SWEEP_EVENT } from "../src/core/run-health-sweep";
import { STREAM_SWEEP_EVENT } from "../src/core/stream/companions";

const one = (kind: "circuit_opened" | "dead_letter" | "run_failed") => ({ kind, botId: "b1", botTitle: "A" });

describe("ALERT_ACTIVITIES", () => {
  it("has exactly one entry per key", () => {
    expect(Object.keys(ALERT_ACTIVITIES).sort()).toEqual(["circuit_opened", "dead_letter", "run_failed", "several"]);
  });
  it("holds ids and entries of a declared shape, distinct, with no template field and no count", () => {
    const all = Object.values(ALERT_ACTIVITIES);
    for (const a of all) {
      expect(a.id).toMatch(/^[a-z0-9._-]+$/);
      expect(a.title.length).toBeLessThanOrEqual(80);
      expect(a.entry).toMatch(/^[A-Za-z0-9._:-]{1,64}$/);
      expect(a.entry.startsWith("rh.alert.")).toBe(true);
      for (const text of [a.title, a.subtitle, a.compact, a.body]) {
        expect(text).not.toContain("{");
        expect(text).not.toMatch(/\d/);
      }
    }
    expect(new Set(all.map((a) => a.id)).size).toBe(all.length);
    expect(new Set(all.map((a) => a.entry)).size).toBe(all.length);
  });
});

describe("alertKeyOf", () => {
  it("is the candidate's own kind when it is the only thing", () => {
    expect(alertKeyOf([one("dead_letter")])).toBe("dead_letter");
    expect(alertKeyOf([one("circuit_opened")])).toBe("circuit_opened");
  });
  it("is several for two candidates, a candidate plus extra, or nothing", () => {
    expect(alertKeyOf([one("run_failed"), one("run_failed")])).toBe("several");
    expect(alertKeyOf([one("dead_letter"), one("circuit_opened")])).toBe("several");
    expect(alertKeyOf([one("dead_letter")], 1)).toBe("several");
    expect(alertKeyOf([])).toBe("several");
  });
});

describe("alertScheduleEntry", () => {
  it("is a disabled weekly entry that triggers the alert event", () => {
    const e = alertScheduleEntry("run_failed");
    expect(e).toEqual({ id: "rh.alert.run_failed", action: "agent.bot.trigger.v1", input: { event: "health.alert" }, label: expect.any(String), enabled: false, every: 10080 });
    expect(e.label.length).toBeGreaterThanOrEqual(1);
    expect(e.label.length).toBeLessThanOrEqual(80);
  });
  it("matches its table entry for every key", () => {
    for (const [key, a] of Object.entries(ALERT_ACTIVITIES)) expect(alertScheduleEntry(key as keyof typeof ALERT_ACTIVITIES).id).toBe(a.entry);
  });
});

describe("HEALTH_ALERT_EVENT", () => {
  it("is its own event", () => {
    expect(HEALTH_ALERT_EVENT).toBe("health.alert");
    expect(HEALTH_ALERT_EVENT).not.toBe(HEALTH_SWEEP_EVENT);
    expect(HEALTH_ALERT_EVENT).not.toBe(STREAM_SWEEP_EVENT);
  });
});
