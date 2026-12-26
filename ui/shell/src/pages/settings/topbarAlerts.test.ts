// Settings › Notifications › Alerts in the top bar: a trigger row never shows a raw title template.
import { describe, expect, it } from "vitest";
import { activityLabel, alertsLine, alertsToChange, muteBack, triggerLine, withMuted } from "./topbarAlertsModel";

describe("activityLabel", () => {
  it("keeps a plain title", () => {
    expect(activityLabel({ id: "build-done", title: "Build finished" })).toBe("Build finished");
  });
  it("names a templated activity after its id, so two equal templates read apart", () => {
    expect(activityLabel({ id: "session-failed", title: "{title} ended" })).toBe("Session failed");
    expect(activityLabel({ id: "session-ended", title: "{title} ended" })).toBe("Session ended");
  });
  it("falls back to the template without its placeholders when there is no id", () => {
    expect(activityLabel({ id: "", title: "{title} ended" })).toBe("ended");
    expect(activityLabel({ id: "", title: "" })).toBe("Alert");
  });
});

describe("triggerLine", () => {
  it("says how often in words and leaves the rule's ids out", () => {
    expect(triggerLine(60, "high")).toBe("Shows at most once a minute · High priority");
    expect(triggerLine(300)).toBe("Shows at most once every 5 minutes");
    expect(triggerLine(3600, "urgent")).toBe("Shows at most once an hour · Urgent");
    expect(triggerLine(7200, "normal")).toBe("Shows at most once every 2 hours");
    expect(triggerLine(0)).toBe("Shows at most once a second");
  });
});

describe("several apps at once", () => {
  const app = (appId: string, muted = false, consent = true) => ({ appId, muted, consent });
  it("names the ones that would change, and never one that was not allowed", () => {
    const apps = [app("a"), app("b", true), app("c", true, false), app("d", false, false)];
    expect(alertsToChange(apps, false)).toEqual(["a"]);
    expect(alertsToChange(apps, true)).toEqual(["b"]);
  });
  it("mutes them and puts each back as it was, with other choices kept", () => {
    const was = { a: { muted: false, urgent: true, live: true, off: ["x/y"] }, b: { muted: true, urgent: false, live: true, off: [] } };
    const off = withMuted(was, ["a", "c"], () => true);
    expect(off).toEqual({ a: { muted: true, urgent: true, live: true, off: ["x/y"] }, b: { muted: true, urgent: false, live: true, off: [] }, c: { muted: true, urgent: false, live: true, off: [] } });
    const since = { ...off, d: { muted: true, urgent: false, live: true, off: [] } };
    expect(muteBack(since, was, ["a", "c"])).toEqual({ ...was, d: { muted: true, urgent: false, live: true, off: [] } });
  });
  it("says how many", () => {
    expect(alertsLine(1, true)).toBe("Top bar alerts from 1 app are on.");
    expect(alertsLine(3, false)).toBe("Top bar alerts from 3 apps are off.");
  });
});
