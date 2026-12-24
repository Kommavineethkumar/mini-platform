// @vitest-environment node
import { readFileSync } from "node:fs";
import { topbarActivities as ta } from "@mini/types";
import { describe, expect, it } from "vitest";
import { type AlertKey, ALERT_ACTIVITIES, alertScheduleEntry } from "../src/core/run-health-alerts";

// The failure alerts are declared top-bar activities, fired through the host's schedule event, so the host's own
// gate (do-not-disturb, mute, consent, limits) decides whether anything is shown. The worker never shows one itself.

interface Manifest {
  version: string;
  topbar: { actions: unknown[] };
  settings: { key: string; type: string; default: unknown }[];
}
const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as Manifest;
const keys = Object.keys(ALERT_ACTIVITIES) as AlertKey[];
const activities = ta.activitiesOf(manifest);
const declared = (key: AlertKey) => activities.find((a) => a.id === ALERT_ACTIVITIES[key].id);
const declaredWithTrigger = (key: AlertKey) => {
  const a = declared(key);
  const t = a?.triggers[0];
  if (!a || !t) throw new Error(`no declared activity with a trigger for ${key}`);
  return { a, t };
};
const fired = (entry: string) => ({ source: "schedule" as const, name: entry, data: { id: entry, status: "ok", at: 1 } });
const gate = { policyOff: false, dnd: false, muted: false, triggerOff: false, consent: true, urgentOk: true };

describe("the declared failure alerts", () => {
  it("are valid, four of them, and never urgent; the top-bar action stays", () => {
    expect(ta.validateActivities(manifest)).toBeUndefined();
    expect(activities.map((a) => a.id).sort()).toEqual(keys.map((k) => ALERT_ACTIVITIES[k].id).sort());
    expect(activities.every((a) => a.priority === "high")).toBe(true);
    expect(manifest.topbar.actions.length).toBeGreaterThan(0);
  });

  it.each(keys)("%s: the declared words and schedule entry are the table's", (key) => {
    const a = declared(key);
    const t = ALERT_ACTIVITIES[key];
    expect(a).toBeDefined();
    expect(a?.title).toBe(t.title);
    expect(a?.subtitle).toBe(t.subtitle);
    expect((a?.compact as { text?: string } | undefined)?.text).toBe(t.compact);
    expect((a?.expanded as { body?: string } | undefined)?.body).toBe(t.body);
    expect(a?.triggers).toHaveLength(1);
    expect(a?.triggers[0]).toMatchObject({ source: "schedule", name: t.entry });
    expect(alertScheduleEntry(key).id).toBe(t.entry);
  });

  it("each fires on its own entry and on no other, and not on the sweep", () => {
    for (const key of keys) {
      const { t: trigger } = declaredWithTrigger(key);
      for (const other of keys) {
        expect(ta.matches(trigger, fired(ALERT_ACTIVITIES[other].entry))).toBe(other === key);
      }
      expect(ta.matches(trigger, fired("health.sweep"))).toBe(false);
    }
  });

  it("are silent under do-not-disturb because the priority is high, not urgent", () => {
    for (const key of keys) {
      const { a, t } = declaredWithTrigger(key);
      const data = fired(ALERT_ACTIVITIES[key].entry).data;
      expect(a.priority).toBe("high");
      expect(ta.decide(new ta.Ledger(), 1_000_000, "dev.mini.agent", a, t, data, { ...gate, dnd: true })).toMatchObject({ verdict: "drop", reason: "dnd" });
      expect(ta.decide(new ta.Ledger(), 1_000_000, "dev.mini.agent", a, t, data, { ...gate, dnd: false })).toMatchObject({ verdict: "start" });
    }
  });
});

describe("the manifest for this release", () => {
  it("is 1.21.0 and has the self-report setting, off by default", () => {
    expect(manifest.version).toBe("1.46.0");
    const s = manifest.settings.find((x) => x.key === "reportIssueChats");
    expect(s).toMatchObject({ type: "boolean", default: false });
  });
});
