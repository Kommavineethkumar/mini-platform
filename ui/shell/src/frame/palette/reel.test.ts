// Reel (Labs: labs.reel): the pure parts. Which places the reel can stop on, how it rolls, what the pill says, and who
// a found card is labelled with.
import { describe, expect, it } from "vitest";
import { REEL_APP_STOPS_MAX, REEL_STAGGER_MAX, REEL_STAGGER_MS, reelApp, reelDelay, reelKeeps, reelKinds, reelOwner, reelPhase, reelPillText, reelStops, reelWindow, rollReel } from "./reel";

const A = (id: string, appId = "dev.mini.x", appName = "") => ({ id, appId, appName });

describe("reel stops", () => {
  it("lists Everywhere, then only places an installed app answers for, then Themes, in a fixed order", () => {
    expect(reelStops([]).map((s) => s.id)).toEqual(["everywhere", "themes"]);
    const ids = reelStops([A("notes.search.v1"), A("browser.history.search.v1"), A("agent.chats.search.v2"), A("recipes.list.v1")]).map((s) => s.id);
    expect(ids).toEqual(["everywhere", "tabs", "notes", "chats", "recipes", "themes"]);
  });

  it("adds a stop for each app that declares a search provider, after the built-in places and before Themes", () => {
    const sources = [{ appId: "dev.mini.moldable", label: "Notebook pages", action: "moldable.search.v1" }, { appId: "com.acme.wiki", label: "Acme Wiki", action: "wiki.find.v1" }];
    const stops = reelStops([A("notes.search.v1")], sources);
    expect(stops.map((s) => [s.id, s.label])).toEqual([["everywhere", "Everywhere"], ["notes", "Notes"], ["app:dev.mini.moldable", "Notebook pages"], ["app:com.acme.wiki", "Acme Wiki"], ["themes", "Themes"]]);
    expect(reelApp(stops, "app:com.acme.wiki")).toBe("com.acme.wiki");
    expect(reelApp(stops, "notes")).toBeUndefined();
    expect([...reelKinds(stops, "app:com.acme.wiki") ?? []]).toEqual(["found"]);
    // An app's stop keeps only that app's finds; a built-in stop keeps its kinds; Everywhere keeps all.
    expect(reelKeeps(stops, "app:com.acme.wiki", { kind: "found", appId: "com.acme.wiki" })).toBe(true);
    expect(reelKeeps(stops, "app:com.acme.wiki", { kind: "found", appId: "dev.mini.moldable" })).toBe(false);
    expect(reelKeeps(stops, "notes", { kind: "found", appId: "com.acme.wiki" })).toBe(false);
    expect(reelKeeps(stops, "notes", { kind: "note", appId: "dev.mini.notes" })).toBe(true);
    expect(reelKeeps(stops, "everywhere", { kind: "found", appId: "com.acme.wiki" })).toBe(true);
    // Many providers: a bounded number of stops (the rest are still searched from Everywhere).
    const many = Array.from({ length: 20 }, (_, i) => ({ appId: `a.b${i}`, label: `App ${i}`, action: `b${i}.find.v1` }));
    expect(reelStops([], many)).toHaveLength(REEL_APP_STOPS_MAX + 2);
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
    expect([...(reelKinds(stops, "tabs") ?? [])]).toEqual(["tab", "bookmark", "history"]);
    expect([...(reelKinds(stops, "files") ?? [])]).toEqual(["file", "recent"]);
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
