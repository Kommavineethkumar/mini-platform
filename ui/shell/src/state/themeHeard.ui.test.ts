// @vitest-environment happy-dom
// The menu bar panel and the floating command bar are windows of their own that stay loaded: a theme chosen in the main window
// reaches them as a storage event, and they turn with it instead of keeping the look they were opened in.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { themePref } from "./store";

const told = (key: string, newValue: string | null) => window.dispatchEvent(new StorageEvent("storage", { key, newValue }));

describe("a theme chosen in another window", () => {
  beforeEach(() => { themePref.value = "light"; });
  afterEach(() => { themePref.value = "system"; });

  it("is taken up here", () => {
    told("mini.theme", '"dark"');
    expect(themePref.value).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("changes nothing when it is another key, cleared, or not a theme", () => {
    told("mini.density", '"dark"');
    told("mini.theme", null);
    told("mini.theme", '"plum"');
    told("mini.theme", "{");
    expect(themePref.value).toBe("light");
  });
});
