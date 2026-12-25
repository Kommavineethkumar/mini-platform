import { describe, expect, it } from "vitest";
import { appliedSummary, countsAsInteraction, emptyPaneRecents, firstRunChoices, firstRunForced, isTrueFirstRun, listPaneNames, recentViewName, resumeSummary, resumeVisible } from "./resumeModel";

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
  it("announces the same sentence without claiming focus moved", () => {
    const s = resumeSummary({ paneNames: ["Browser"], pendingRequests: 0 })!;
    expect(s.announcement).toBe(`${s.text}.`);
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
    expect(appliedSummary("Work", ["Browser", "Editor"])).toBe("Applied layout “Work”: Browser, Editor.");
    expect(appliedSummary("Empty", [])).toBe("Applied layout “Empty”.");
  });
});

describe("firstRunForced", () => {
  it("is on only for ?firstrun=1", () => {
    expect(firstRunForced("?firstrun=1")).toBe(true);
    expect(firstRunForced("?a=b&firstrun=1")).toBe(true);
    expect(firstRunForced("?firstrun=0")).toBe(false);
    expect(firstRunForced("")).toBe(false);
  });
});

describe("emptyPaneRecents", () => {
  const names: Record<string, string> = { "dev.mini.notes": "Notes", "dev.mini.files": "Files" };
  const nameOf = (appId: string) => names[appId] ?? null;
  const r = (appId: string, viewId = "main") => ({ appId, viewId });
  it("keeps newest first and skips apps that are gone", () => {
    expect(emptyPaneRecents([r("dev.mini.gone"), r("dev.mini.notes"), r("dev.mini.files")], [], nameOf).map((x) => x.name)).toEqual(["Notes", "Files"]);
  });
  it("skips views that are already open", () => {
    expect(emptyPaneRecents([r("dev.mini.notes"), r("dev.mini.files")], [r("dev.mini.notes")], nameOf).map((x) => x.name)).toEqual(["Files"]);
  });
  it("stops at the limit and carries params through", () => {
    const list = [{ ...r("dev.mini.notes"), params: { id: 1 } }, r("dev.mini.files"), r("dev.mini.notes", "other")];
    const out = emptyPaneRecents(list, [], nameOf, 2);
    expect(out).toHaveLength(2);
    expect(out[0]?.params).toEqual({ id: 1 });
  });
});

describe("recentViewName", () => {
  const app = { name: "Notes", views: [{ id: "main", title: "Notes" }, { id: "archive", title: "Archive" }, { id: "bare" }] };
  it("names a view by the app and its own title, and a plain view by the app", () => {
    expect(recentViewName(app, "archive")).toBe("Notes · Archive");
    expect(recentViewName(app, "main")).toBe("Notes");
    expect(recentViewName(app, "bare")).toBe("Notes");
  });
  it("is null when the app or the view is gone", () => {
    expect(recentViewName(undefined, "main")).toBeNull();
    expect(recentViewName(app, "gone")).toBeNull();
  });
});
