import { describe, expect, it } from "vitest";
import { appliedSummary, countsAsInteraction, firstRunChoices, isTrueFirstRun, listPaneNames, resumeSummary, resumeVisible } from "./resumeModel";

describe("resumeSummary", () => {
  it("says what came back", () => {
    expect(resumeSummary({ paneNames: ["Browser", "Editor", "Agent"], pendingRequests: 0 })?.text).toBe("Restored 3 panes: Browser, Editor, Agent");
    expect(resumeSummary({ paneNames: ["Browser"], pendingRequests: 0 })?.text).toBe("Restored 1 pane: Browser");
  });
  it("adds pending requests only when there are some", () => {
    expect(resumeSummary({ paneNames: ["Browser"], pendingRequests: 1 })?.text).toContain("1 request is waiting for review");
    expect(resumeSummary({ paneNames: ["Browser"], pendingRequests: 2 })?.text).toContain("2 requests are waiting for review");
  });
  it("is null when nothing came back", () => {
    expect(resumeSummary(null)).toBeNull();
    expect(resumeSummary({ paneNames: [], pendingRequests: 3 })).toBeNull();
  });
  it("announces the same sentence plus where focus is", () => {
    const s = resumeSummary({ paneNames: ["Browser"], pendingRequests: 0 })!;
    expect(s.announcement.startsWith(s.text)).toBe(true);
  });
});

describe("listPaneNames", () => {
  it("folds duplicates and caps long lists", () => {
    expect(listPaneNames(["Browser", "Browser", "Editor"])).toBe("Browser ×2, Editor");
    expect(listPaneNames(["A", "B", "C", "D", "E", "F"])).toBe("A, B, C, D and 2 more");
  });
});

describe("resumeVisible", () => {
  const info = { paneNames: ["Browser"], pendingRequests: 0 };
  it("needs the setting on, not dismissed, and something restored", () => {
    expect(resumeVisible({ enabled: true, dismissed: false, info })).toBe(true);
    expect(resumeVisible({ enabled: false, dismissed: false, info })).toBe(false);
    expect(resumeVisible({ enabled: true, dismissed: true, info })).toBe(false);
    expect(resumeVisible({ enabled: true, dismissed: false, info: null })).toBe(false);
  });
});

describe("countsAsInteraction", () => {
  it("ignores the shell's own focus restore inside the settle window", () => {
    expect(countsAsInteraction(1000, 2000)).toBe(false);
    expect(countsAsInteraction(2000, 2000)).toBe(true);
  });
});

describe("first run", () => {
  it("is only a profile with nothing saved, seen or recent", () => {
    expect(isTrueFirstRun({ savedPanes: 0, seen: false, hasRecents: false })).toBe(true);
    expect(isTrueFirstRun({ savedPanes: 1, seen: false, hasRecents: false })).toBe(false);
    expect(isTrueFirstRun({ savedPanes: 0, seen: true, hasRecents: false })).toBe(false);
    expect(isTrueFirstRun({ savedPanes: 0, seen: false, hasRecents: true })).toBe(false);
  });
  it("offers Browser, Editor, Agent in order, only those installed", () => {
    const apps = [{ id: "dev.mini.agent", name: "Agent" }, { id: "dev.mini.notes", name: "Notes" }, { id: "dev.mini.browser", name: "Browser" }];
    expect(firstRunChoices(apps).map((c) => c.name)).toEqual(["Browser", "Agent"]);
    expect(firstRunChoices([])).toEqual([]);
  });
});

describe("appliedSummary", () => {
  it("names the layout and its panes", () => {
    expect(appliedSummary("Work", ["Browser", "Editor"])).toBe("Applied layout “Work”: Browser, Editor. Focus is on the active pane.");
    expect(appliedSummary("Empty", [])).toBe("Applied layout “Empty”.");
  });
});
