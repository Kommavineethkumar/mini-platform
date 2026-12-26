// @vitest-environment happy-dom
// AK10 in the shell: nothing is added without a click, "Build one" opens the Builder hook prefilled with app and action, the usage
// switch stops usage suggestions, and nothing shows while locked or Presenting.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InstalledApp } from "@mini/types";

const placeWidget = vi.fn(async () => "Recent notes added to the Dashboard");
const saved: Record<string, unknown>[] = [];
let usage = { enabled: true, proactive: true, focus: false, windowDays: 7, apps: [{ app: "dev.mini.notes", opens: 12, actions: [{ action: "notes.search.v1", count: 9 }] }] };
vi.mock("./widgets", () => ({ placeWidget: (...a: unknown[]) => placeWidget(...(a as [])), sidebarWidgets: { value: [] }, topbarWidgets: { value: [] }, DASHBOARD_APP: "dev.mini.dashboard" }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      coreSettings: async () => ({}),
      saveCoreSettings: async (s: Record<string, unknown>) => { saved.push(s); if (s["dashboard.suggestions.usage"] === false) usage = { ...usage, enabled: false, apps: [] }; return {}; },
      usage: async () => usage,
      widgets: async () => [{ key: "dev.mini.notes/recent", appId: "dev.mini.notes", appName: "Notes", id: "recent", title: "Recent notes", sizes: ["s", "m"], defaultSize: "m", placements: ["dashboard", "sidebar"] }],
      widgetRead: async () => ({ data: null }),
    },
  };
});

const { apps, boot } = await import("./store");
const { presenting } = await import("./audience");
const { protection } = await import("./lock");
const S = await import("./suggestions");
const { builderRequest, builderCommand, suggestedName, closeBuilder } = await import("./builderHook");
const { loadUsage } = await import("./usage");
const { STATE_KEY } = await import("./suggestionsModel");

const notes = {
  id: "dev.mini.notes", version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id: "dev.mini.notes", name: "Notes", version: "1.0.0", publisher: { id: "t", name: "t" }, entry: {}, views: [], capabilities: [],
    widgets: [{ id: "recent", title: "Recent notes", action: "notes.widget.recent.v1", placements: ["dashboard", "sidebar"] }],
    actions: [{ id: "notes.search.v1", title: "Search notes", sideEffect: "none" }, { id: "notes.widget.recent.v1", title: "Recent", sideEffect: "none" }] },
} as unknown as InstalledApp;

beforeEach(async () => {
  placeWidget.mockClear(); saved.length = 0; closeBuilder();
  S.suggestionState.value = (await import("./suggestionsModel")).emptyState();
  apps.value = [notes];
  boot.value = { state: "ready" };
  presenting.value = false; protection.value = null;
  usage = { enabled: true, proactive: true, focus: false, windowDays: 7, apps: [{ app: "dev.mini.notes", opens: 12, actions: [{ action: "notes.search.v1", count: 9 }] }] };
  await loadUsage();
});

describe("suggestions in the shell", () => {
  it("nothing is added without a click", async () => {
    expect(S.suggestFromApp("dev.mini.notes", { widget: "recent", reason: "Pinned notes at a glance" })).toEqual({ accepted: true });
    await S.refreshSuggestions();
    expect(S.cards.value.map((c) => c.id).sort()).toEqual(["app:dev.mini.notes/recent"]);
    expect(placeWidget).not.toHaveBeenCalled();
    await S.act("app:dev.mini.notes/recent", "add");
    expect(placeWidget).toHaveBeenCalledTimes(1);
    expect(placeWidget).toHaveBeenCalledWith(expect.objectContaining({ target: "dashboard" }));
    expect(S.cards.value).toEqual([]);
  });
  it("keeps 'Never this' when the window goes right after the press", async () => {
    S.suggestFromApp("dev.mini.notes", { widget: "recent", reason: "Pinned notes at a glance" });
    await S.act("app:dev.mini.notes/recent", "neverThis");
    expect(saved).toEqual([]);
    window.dispatchEvent(new Event("pagehide"));
    expect(saved).toHaveLength(1);
    expect(saved[0]?.[STATE_KEY]).toEqual(S.suggestionState.value);
    await new Promise((r) => setTimeout(r, 450));
    expect(saved).toHaveLength(1);
  });
  it("answers an app that was dropped with the reason in words", () => {
    S.suggestFromApp("dev.mini.notes", { widget: "recent", reason: "x" });
    expect(S.suggestFromApp("dev.mini.notes", { widget: "recent", reason: "again" })).toEqual({ accepted: true }); // same card: refreshed
    expect(S.suggestFromApp("dev.mini.notes", { widget: "nope", reason: "x" }).accepted).toBe(false);
    presenting.value = true;
    expect(S.suggestFromApp("dev.mini.notes", { widget: "recent", reason: "x" })).toEqual({ accepted: false, reason: "Mini is in Presenting mode." });
    expect(S.cards.value).toEqual([]); // and nothing shows while Presenting
  });
  it("shows nothing while locked or Presenting, and the card is back afterwards", () => {
    S.suggestFromApp("dev.mini.notes", { widget: "recent", reason: "x" });
    expect(S.cards.value).toHaveLength(1);
    presenting.value = true;
    expect(S.cards.value).toEqual([]);
    presenting.value = false;
    protection.value = { state: "locked" } as never;
    expect(S.cards.value).toEqual([]);
    protection.value = null;
    expect(S.cards.value).toHaveLength(1);
  });
  it("'Build one' opens the Builder hook with the app and the action prefilled, and keeps the card", async () => {
    await S.refreshSuggestions();
    const build = S.cards.value.find((c) => c.kind === "build");
    expect(build).toMatchObject({ app: "dev.mini.notes", action: "notes.search.v1", actionTitle: "Search notes", source: "usage" });
    await S.act(build!.id, "build");
    expect(builderRequest.value).toEqual({ app: "dev.mini.notes", appName: "Notes", action: "notes.search.v1", actionTitle: "Search notes", from: "suggestion" });
    expect(builderCommand(builderRequest.value!)).toBe("mini app new notes-search-widget --kind app --surfaces widget");
    expect(S.cards.value.some((c) => c.id === build!.id)).toBe(true);
    expect(placeWidget).not.toHaveBeenCalled();
  });
  it("'Don't suggest from my usage' switches the counters off (the host clears them) and removes usage cards", async () => {
    await S.refreshSuggestions();
    const u = S.cards.value.find((c) => c.source === "usage")!;
    await S.act(u.id, "neverUsage");
    await vi.waitFor(() => expect(saved).toContainEqual({ "dashboard.suggestions.usage": false }));
    expect(S.cards.value.filter((c) => c.source === "usage")).toEqual([]);
    await S.refreshSuggestions();
    expect(S.cards.value.filter((c) => c.source === "usage")).toEqual([]);
  });
  it("with usage suggestions off nothing from usage appears, even with counters", async () => {
    usage = { ...usage, enabled: false };
    await S.refreshSuggestions();
    expect(S.cards.value).toEqual([]);
  });
  it("shows nothing when the organisation says dashboard.proactive: off", async () => {
    usage = { ...usage, proactive: false };
    await S.refreshSuggestions();
    expect(S.cards.value).toEqual([]);
    expect(S.suggestFromApp("dev.mini.notes", { widget: "recent", reason: "x" })).toEqual({ accepted: false, reason: "Your organisation has turned suggestions off." });
  });
  it("holds suggestions back while Do Not Disturb is on (the host's answer), and they return when it ends", async () => {
    S.suggestFromApp("dev.mini.notes", { widget: "recent", reason: "x" });
    expect(S.cards.value).toHaveLength(1);
    usage = { ...usage, focus: true };
    await loadUsage();
    expect(S.cards.value).toEqual([]); // hidden while it is on
    expect(S.suggestFromApp("dev.mini.notes", { widget: "recent", reason: "again" })).toEqual({ accepted: false, reason: "Do Not Disturb is on." });
    S.suggestionState.value = (await import("./suggestionsModel")).emptyState();
    await S.refreshSuggestions(); // our own usage suggestions are not taken in either
    expect(S.cards.value).toEqual([]);
    usage = { ...usage, focus: false };
    await loadUsage();
    await S.refreshSuggestions();
    expect(S.cards.value.length).toBeGreaterThan(0);
  });
  it("an app to build is on the shelf with the widgets, and 'Build one' hands the Builder a sentence of titles", async () => {
    const builder = { ...notes, id: "dev.mini.builder", manifest: { ...notes.manifest, id: "dev.mini.builder", name: "Builder", widgets: [], actions: [] } } as unknown as InstalledApp;
    const made = (id: string, name: string, action: string, title: string) => ({ ...notes, id, manifest: { ...notes.manifest, id, name, widgets: [], actions: [{ id: action, title, sideEffect: "local" }] } }) as unknown as InstalledApp;
    apps.value = [notes, builder, made("dev.mini.schedule", "Schedule", "schedule.add.v1", "New event"), made("dev.mini.timer", "Timer", "timer.start.v1", "Start timer")];
    usage = { ...usage, apps: [...usage.apps, { app: "dev.mini.schedule", opens: 1, actions: [{ action: "schedule.add.v1", count: 6 }] }, { app: "dev.mini.timer", opens: 1, actions: [{ action: "timer.start.v1", count: 5 }] }] };
    await S.refreshSuggestions();
    const card = S.cards.value.find((c) => c.steps) ?? { id: "" };
    expect(card).toMatchObject({ kind: "build", source: "usage", app: "dev.mini.builder", appName: "Builder", steps: [{ appName: "Notes", actionTitle: "Search notes" }, { appName: "Schedule", actionTitle: "New event" }, { appName: "Timer", actionTitle: "Start timer" }] });
    expect(S.cards.value.some((c) => c.kind === "build" && !c.steps)).toBe(true);
    await S.act(card.id, "build");
    // The stub Builder has no view to open, so the request stays for the dialog: the same words the app would be opened with.
    expect(builderRequest.value).toEqual({ app: "dev.mini.builder", appName: "Builder", sentence: "A small app with a button for each of these: Search notes (Notes), New event (Schedule) and Start timer (Timer)", from: "suggestion" });
    expect(S.cards.value.some((c) => c.id === card.id)).toBe(true);
    await S.act(card.id, "notNow");
    await S.refreshSuggestions();
    expect(S.cards.value.some((c) => c.steps)).toBe(false);
  });
  it("names the package after the app and the action", () => {
    expect(suggestedName({ app: "dev.mini.notes" })).toBe("notes-widget");
    expect(suggestedName({ app: "dev.mini.terminal", action: "terminal.run.v1" })).toBe("terminal-run-widget");
  });
});
