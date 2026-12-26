// The "Current tab" chip shows only when the selected tab is mostly out of the list's view, and says which edge it left by.
import { describe, expect, it } from "vitest";
import { currentTabWords, edgeOfRow } from "./currentTabEdge";
import type { SbEntry } from "./sidebarModel";

const root = { top: 100, bottom: 300 };
const tab = (extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.browser", id: "a", kind: "tab", title: "Harbour timetable", ...extra });

describe("edgeOfRow", () => {
  it("is null while at least half of the row is in view", () => {
    expect(edgeOfRow({ top: 150, bottom: 180 }, root)).toBeNull();
    expect(edgeOfRow({ top: 85, bottom: 115 }, root)).toBeNull(); // half in: still shown
    expect(edgeOfRow({ top: 285, bottom: 315 }, root)).toBeNull();
  });
  it("says above when the row left by the top and below when it left by the bottom", () => {
    expect(edgeOfRow({ top: 40, bottom: 70 }, root)).toBe("above");
    expect(edgeOfRow({ top: 80, bottom: 110 }, root)).toBe("above"); // a third in
    expect(edgeOfRow({ top: 340, bottom: 370 }, root)).toBe("below");
    expect(edgeOfRow({ top: 290, bottom: 320 }, root)).toBe("below");
  });
  it("is null for a row with no height (not drawn)", () => {
    expect(edgeOfRow({ top: 0, bottom: 0 }, root)).toBeNull();
  });
});

describe("currentTabWords", () => {
  it("names the tab by its title", () => {
    expect(currentTabWords(tab(), "you")).toEqual({ label: "Show current tab: Harbour timetable", text: "Harbour timetable", generic: false });
  });
  it("never shows the real title or icon for a redacted row", () => {
    expect(currentTabWords(tab({ redacted: true, title: "Private item" }), "you")).toEqual({ label: "Show current tab", text: "Current tab", generic: true });
  });
  it("never shows the real title or icon while the audience is away", () => {
    expect(currentTabWords(tab(), "away")).toEqual({ label: "Show current tab", text: "Current tab", generic: true });
  });
  it("keeps the title with someone beside you", () => {
    expect(currentTabWords(tab(), "beside").generic).toBe(false);
  });
});
