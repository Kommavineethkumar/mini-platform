// Reel (Labs: labs.reel): the pure parts. Which places the reel can stop on, how it rolls, what the pill says, and who
// a found card is labelled with.
import { describe, expect, it } from "vitest";
import { REEL_STAGGER_MAX, REEL_STAGGER_MS, reelDelay, reelKinds, reelOwner, reelPhase, reelPillText, reelStops, reelWindow, rollReel } from "./reel";

const A = (id: string, appId = "dev.mini.x", appName = "") => ({ id, appId, appName });

describe("reel stops", () => {
  it("lists Everywhere, then only places an installed app answers for, then Themes, in a fixed order", () => {
    expect(reelStops([]).map((s) => s.id)).toEqual(["everywhere", "themes"]);
    const ids = reelStops([A("notes.search.v1"), A("browser.history.search.v1"), A("agent.chats.search.v2"), A("recipes.list.v1")]).map((s) => s.id);
    expect(ids).toEqual(["everywhere", "tabs", "notes", "chats", "recipes", "themes"]);
  });

  it("has a stop for events, and finds notebook pages, PDFs, Capital and routines at the stops they fit", () => {
    const stops = reelStops([A("schedule.events.list.v1"), A("moldable.pages.list.v1"), A("reader.library.list.v1"), A("capital.task.list.v1"), A("recipes.routines.list.v1")]);
    expect(stops.map((s) => s.label)).toEqual(["Everywhere", "Notes", "Files", "Tasks", "Events", "Recipes", "Themes"]);
    expect([...(reelKinds(stops, "events") ?? [])]).toEqual(["event"]);
    expect([...(reelKinds(stops, "recipes") ?? [])]).toContain("routine");
  });

  it("rolls forward and back, wrapping, and from Everywhere when the current stop is gone", () => {
    const stops = reelStops([A("notes.search.v1"), A("files.search.v1")]);
    expect(rollReel(stops, "everywhere", 1)).toBe("notes");
    expect(rollReel(stops, "files", 1)).toBe("themes");
    expect(rollReel(stops, "themes", 1)).toBe("everywhere");
    expect(rollReel(stops, "everywhere", -1)).toBe("themes");
    expect(rollReel(stops, "tasks", 1)).toBe("notes");
    expect(rollReel([], "notes", 1)).toBe("everywhere");
  });

  it("shows the neighbours above and below, and none with a single stop", () => {
    const stops = reelStops([A("notes.search.v1"), A("files.search.v1")]);
    const w = reelWindow(stops, "notes");
    expect([w.above?.id, w.on.id, w.below?.id]).toEqual(["everywhere", "notes", "files"]);
    expect(reelWindow(reelStops([]).slice(0, 1), "everywhere")).toMatchObject({ above: null, below: null, on: { id: "everywhere" } });
  });

  it("keeps the stop's kinds, and nothing narrows Everywhere", () => {
    const stops = reelStops([A("browser.tabs.list.v1"), A("files.search.v1")]);
    expect([...(reelKinds(stops, "tabs") ?? [])]).toEqual(["tab", "bookmark", "teampage", "history"]);
    expect([...(reelKinds(stops, "files") ?? [])]).toEqual(["file", "recent", "document"]);
    expect(reelKinds(stops, "everywhere")).toBeUndefined();
  });
});

describe("reel pill", () => {
  const base = { minChars: 2, source: "notes" as const, count: 0 };
  it("is idle with too little typed, searching until this query's answer for this stop lands, then found or none", () => {
    expect(reelPhase({ ...base, query: " a ", answered: null })).toBe("idle");
    expect(reelPhase({ ...base, query: "plan", answered: null })).toBe("searching");
    expect(reelPhase({ ...base, query: "plan", answered: { q: "pla", source: "notes" } })).toBe("searching");
    expect(reelPhase({ ...base, query: "plan", answered: { q: "plan", source: "everywhere" } })).toBe("searching");
    expect(reelPhase({ ...base, query: "plan ", answered: { q: "plan", source: "notes" } })).toBe("none");
    expect(reelPhase({ ...base, query: "plan", answered: { q: "plan", source: "notes" }, count: 3 })).toBe("found");
  });

  it("says where it is looking and what it found", () => {
    const notes = { id: "notes" as const, label: "Notes" };
    const every = { id: "everywhere" as const, label: "Everywhere" };
    expect(reelPillText("searching", notes, 0)).toBe("Searching Notes…");
    expect(reelPillText("searching", every, 0)).toBe("Searching…");
    expect(reelPillText("found", notes, 3)).toBe("3 found in Notes");
    expect(reelPillText("none", notes, 0)).toBe("Nothing in Notes");
    expect(reelPillText("idle", notes, 0)).toBe("");
  });
});

describe("reel cards", () => {
  it("are labelled with the app's catalog name, or a readable id when it has none", () => {
    expect(reelOwner({ appId: "dev.mini.notes" }, [A("notes.search.v1", "dev.mini.notes", "Notes")])).toBe("Notes");
    expect(reelOwner({ appId: "dev.mini.files" }, [])).toBe("Files");
    expect(reelOwner({ appId: "com.acme.board" }, [])).toBe("Com.acme.board");
  });

  it("land one after another, with the delay capped", () => {
    expect(reelDelay(0)).toBe("0ms");
    expect(reelDelay(2)).toBe(`${2 * REEL_STAGGER_MS}ms`);
    expect(reelDelay(40)).toBe(`${REEL_STAGGER_MAX * REEL_STAGGER_MS}ms`);
    expect(reelDelay(-3)).toBe("0ms");
  });
});
