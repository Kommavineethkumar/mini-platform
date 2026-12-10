// @vitest-environment happy-dom
// Glance-safe (Labs): turning the switch off lets go of everything it set, and keeps the person's own Presenting. The window
// title, which shows outside the window, gets the same short line as a sidebar row.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { api } from "../api/client";
import { audienceContext, presenting, shieldFromGlance } from "../state/audience";
import { labGlance } from "../state/labSignals";
import { glanceWindowTitle } from "../state/glanceSafe";
import { followGlanceLab, glanceAudience, glanceManual, resetGlanceForTest, setGlanceAudience } from "../state/glanceSafeStore";

let stop: () => void;
let save: MockInstance<typeof api.saveCoreSettings>;

beforeEach(() => {
  localStorage.clear();
  resetGlanceForTest();
  save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue(undefined as never);
  presenting.value = false;
  labGlance.value = true;
  stop = followGlanceLab();
});
afterEach(() => {
  stop();
  resetGlanceForTest();
  labGlance.value = false;
  presenting.value = false;
  save.mockRestore();
});

describe("turning the lab off", () => {
  it("lets go of the shield, the root mark and a choice, and turns off the Presenting that picking Sharing turned on", () => {
    setGlanceAudience("sharing");
    expect(presenting.value).toBe(true);
    expect(document.documentElement.dataset.glance).toBe("sharing");
    labGlance.value = false;
    expect(shieldFromGlance.value).toBe(false);
    expect(audienceContext.value.presenting).toBe(false);
    expect(document.documentElement.dataset.glance).toBeUndefined();
    expect(presenting.value).toBe(false);
    expect(save).toHaveBeenLastCalledWith({ "privacy.presenting": false });
  });

  it("forgets someone beside you, so turning it back on starts as just you", () => {
    setGlanceAudience("beside");
    labGlance.value = false;
    expect(glanceManual.value).toBe("you");
    labGlance.value = true;
    expect(glanceAudience.value).toBe("you");
    expect(shieldFromGlance.value).toBe(false);
  });

  it("keeps a Presenting the person turned on themselves", () => {
    presenting.value = true;
    setGlanceAudience("sharing");
    labGlance.value = false;
    expect(presenting.value).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });
});

describe("the window title", () => {
  it("shows only the app while sharing or away, and the full title otherwise", () => {
    expect(glanceWindowTitle("Q3 numbers.xlsx", "Sheets", "you")).toBe("Q3 numbers.xlsx");
    expect(glanceWindowTitle("Q3 numbers.xlsx", "Sheets", "beside")).toBe("Q3 numbers.xlsx");
    expect(glanceWindowTitle("Q3 numbers.xlsx", "Sheets", "sharing")).toBe("Sheets");
    expect(glanceWindowTitle("Q3 numbers.xlsx", "Sheets", "away")).toBe("Sheets");
  });
});
