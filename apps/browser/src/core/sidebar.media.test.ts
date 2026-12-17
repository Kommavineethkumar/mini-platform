import { describe, expect, it } from "vitest";
import { buildEntries, CommandError, planAction, tabActions } from "./sidebar";
import { emptyTabs, tabsReducer as r } from "./tabs";
import type { TabAction } from "./tabs";
import type { TabsState } from "./types";

const open = (s: TabsState, id: string, extra: Record<string, unknown> = {}) =>
  r(s, { type: "open", id, url: `https://${id}.example/page`, title: `Title ${id}`, now: 1000, ...extra } as TabAction);
const env = { now: 5000, uid: (p: string) => `${p}_new` };
const two = () => open(open(emptyTabs(), "a"), "b");
const rows = (s: TabsState, id: string, media?: "playing" | "paused") => tabActions(tabOf(s, id), s, undefined, false, undefined, 0, undefined, false, false, undefined, false, undefined, media);
const ids = (a: { id: string }[] | undefined) => (a ?? []).map((x) => x.id);
const tabOf = (s: TabsState, id: string) => {
  const t = s.tabs.find((x) => x.id === id);
  if (!t) throw new Error(`no tab ${id}`);
  return t;
};
const entryOf = (list: ReturnType<typeof buildEntries>, id: string) => {
  const e = list.find((x) => x.id === id);
  if (!e) throw new Error(`no entry ${id}`);
  return e;
};

describe("the Pause and Play rows", () => {
  it("offers Pause for a playing tab and Play for one Mini paused, right before the mute rows", () => {
    const s = two();
    const playing = rows(s, "a", "playing");
    expect(playing.find((x) => x.id === "pauseMedia")).toEqual({ id: "pauseMedia", label: "Pause" });
    expect(ids(playing)).not.toContain("playMedia");
    expect(ids(playing).indexOf("pauseMedia") + 1).toBe(ids(playing).indexOf("mute"));
    const paused = rows(s, "a", "paused");
    expect(paused.find((x) => x.id === "playMedia")).toEqual({ id: "playMedia", label: "Play" });
    expect(ids(paused)).not.toContain("pauseMedia");
  });

  it("offers neither without media state, and stays inside the action limit", () => {
    const s = two();
    expect(ids(rows(s, "a"))).not.toEqual(expect.arrayContaining(["pauseMedia"]));
    expect(ids(rows(s, "a"))).not.toContain("playMedia");
    expect(rows(s, "a", "playing").length).toBeLessThanOrEqual(32);
  });

  it("shows up in the published entry and rebuilds it when the state changes", () => {
    const s = two();
    const base = buildEntries(s, { now: 1 });
    const playing = buildEntries(s, { now: 1, media: { a: "playing" } });
    expect(ids(entryOf(playing, "a").actions)).toContain("pauseMedia");
    expect(ids(entryOf(base, "a").actions)).not.toContain("pauseMedia");
    const again = buildEntries(s, { now: 1, media: { a: "playing" } });
    expect(entryOf(again, "a")).toBe(entryOf(playing, "a")); // unchanged: kept
    expect(entryOf(base, "a")).not.toBe(entryOf(playing, "a"));
    const paused = buildEntries(s, { now: 1, media: { a: "paused" } });
    expect(ids(entryOf(paused, "a").actions)).toContain("playMedia");
    expect(ids(entryOf(paused, "b").actions)).not.toContain("playMedia");
  });

  it("plans a media effect, and refuses a tab that is asleep", () => {
    const s = two();
    const a = tabOf(s, "a");
    expect(planAction(s, a, "pauseMedia", env).effects).toEqual([{ kind: "media", id: "a", play: false }]);
    expect(planAction(s, a, "playMedia", env).effects).toEqual([{ kind: "media", id: "a", play: true }]);
    expect(() => planAction(s, { ...a, sleeping: true }, "pauseMedia", env)).toThrow(CommandError);
  });
});
