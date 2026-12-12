// @vitest-environment happy-dom
// "Change it by pointing" opens an app's settings page at a section, and on a row when the part names one: that row (or the section)
// is brought into view and lit, and the keyboard goes to the row's control. Nothing is changed.
import { afterEach, describe, expect, it, vi } from "vitest";
import { lightAppSetting } from "./AppSettings";

afterEach(() => { document.body.innerHTML = ""; vi.useRealTimers(); });

const page = () => {
  document.body.innerHTML = '<div data-app-section="updates"><h3>Updates</h3></div><div data-app-section="settings"><div data-app-setting="sort"><select><option>recent</option></select></div></div>';
};

describe("lightAppSetting", () => {
  it("lights the row and focuses its control", () => {
    vi.useFakeTimers();
    page();
    const el = lightAppSetting(document, "settings", "sort");
    expect(el?.getAttribute("data-app-setting")).toBe("sort");
    expect(el?.classList.contains("app-set-flash")).toBe(true);
    expect(document.activeElement?.tagName).toBe("SELECT");
    vi.advanceTimersByTime(2000);
    expect(el?.classList.contains("app-set-flash")).toBe(false);
  });

  it("lights the section when the row is not there, or the part names none", () => {
    page();
    expect(lightAppSetting(document, "settings", "gone")?.getAttribute("data-app-section")).toBe("settings");
    expect(lightAppSetting(document, "updates")?.getAttribute("data-app-section")).toBe("updates");
    // A row only counts in the app's own settings.
    expect(lightAppSetting(document, "updates", "sort")?.getAttribute("data-app-section")).toBe("updates");
  });

  it("lights nothing for a section the page does not show", () => {
    page();
    expect(lightAppSetting(document, "widgets")).toBeNull();
  });
});
