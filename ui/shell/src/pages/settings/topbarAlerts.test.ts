// Settings › Notifications › Alerts in the top bar: a trigger row never shows a raw title template.
import { describe, expect, it } from "vitest";
import { activityLabel } from "./topbarAlertsModel";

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
