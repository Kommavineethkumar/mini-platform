// Settings › Notifications › Alerts in the top bar: a trigger row never shows a raw title template.
import { describe, expect, it } from "vitest";
import { activityLabel, triggerLine } from "./topbarAlertsModel";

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
