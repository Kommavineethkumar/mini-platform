// "Right now" (nowModel.ts): one row for each thing, what of them the bar shows and in which order, and the words.
import { describe, expect, it } from "vitest";
import type { PresentedActivity } from "@mini/sdk/island";
import type { Thing } from "./dayGlance";
import {
  endedFrom, endedKept,
  NOW_DEFAULT, NOW_GROUPS, barFaces, barItems, comingUp, countsOf, hideApp, isDefault, itemWords, keepInBar, moveGroup, nowSections, partOf, readPrefs, showGroup, summaryWords, withEnded,
  type NowEnded, type NowInput, type NowItem, type NowPrefs,
} from "./nowModel";
import type { TailRun } from "./pointerTail";

const NOW = new Date(2026, 11, 26, 14, 0).getTime(), MIN = 60_000;
const act = (id: string, kind: PresentedActivity["kind"], over: Partial<PresentedActivity> = {}): PresentedActivity =>
  ({ key: `dev.${id}/${id}`, id, appId: `dev.${id}`, appName: id, kind, title: `The ${id}`, priority: "normal", stale: false, ...over }) as PresentedActivity;
const run = (id: string, over: Partial<TailRun> = {}): TailRun =>
  ({ appId: "dev.mini.agent", runId: id, title: `Chat ${id}`, waiting: false, entry: { appId: "dev.mini.agent", id: `run:${id}`, kind: "run", title: "Reading the notes" }, ...over }) as TailRun;
const event = (title: string, inMin: number, over: Partial<Thing> = {}): Thing =>
  ({ kind: "event", ref: title, title, appId: "dev.mini.schedule", day: NOW, at: NOW + inMin * MIN, end: NOW + (inMin + 30) * MIN, late: false, over: false, who: "Priya", where: "", ...over }) as Thing;
const input = (over: Partial<NowInput> = {}): NowInput => ({ activities: [], runs: [], requests: [], status: [], coming: [], nameOf: (id) => id.split(".").pop() ?? id, covered: false, now: NOW, ...over });
const prefs = (over: Partial<NowPrefs> = {}): NowPrefs => ({ ...NOW_DEFAULT, ...over });
const bar = (i: NowInput, p = prefs(), o = {}) => barItems(nowSections(i), p, NOW, o).map((x) => x.title);

const timer = act("tea", "timer", { startedAt: NOW - 3 * MIN, endsAt: NOW + 7 * MIN });
const files = act("files", "download", { progress: 0.62 });
const more = act("movies", "download", { progress: 0.1 });

describe("everything that is there now", () => {
  it("puts each kind in its group, with how far it is", () => {
    const s = nowSections(input({ activities: [files, timer, act("song", "media"), act("talk", "call")], coming: [event("Review", 8)], status: [{ appId: "dev.sync", icon: "cloud", text: "Synced", at: 1 }] }));
    expect(s.map((x) => x.group)).toEqual(["calls", "timers", "downloads", "playing", "next", "apps"]);
    expect(s[1]?.items[0]).toMatchObject({ short: "7:00", part: 0.3 });
    expect(s[2]?.items[0]).toMatchObject({ short: "62%", part: 0.62 });
    expect(s[4]?.items[0]).toMatchObject({ title: "Review", short: "in 8 min" });
  });
  it("says a run once: each run in place of its agent's one line, and a request in place of the island's", () => {
    const s = nowSections(input({
      activities: [act("agent", "agent", { appId: "dev.mini.agent", title: "2 chats" }), act("ask", "generic", { appId: "core.requests", legacy: { state: "needs", requestId: "r1" } })],
      runs: [run("a"), run("b", { waiting: true })],
      requests: [{ request: { id: "r1", appId: "dev.notes" } as never, text: "Delete a note?", answer: true, who: "Notes" }],
    }));
    expect(s.map((x) => [x.group, x.items.map((i) => i.title)])).toEqual([["needs", ["Delete a note?"]], ["agents", ["Chat b", "Chat a"]]]);
    expect(countsOf(s)).toMatchObject({ waits: 2, running: 1 });
  });
  it("leaves out what has ended, and says less while somebody else may be looking", () => {
    expect(nowSections(input({ activities: [{ ...files, endedAt: NOW }] }))).toEqual([]);
    const s = nowSections(input({ covered: true, runs: [run("a")], coming: [event("Salary talk", 5)], activities: [{ ...files, title: "files", expanded: { body: "secret.pdf" } }] }));
    expect(JSON.stringify(s.map((x) => x.items.map(({ from: _f, key: _k, ...i }) => i)))).not.toMatch(/Chat a|Reading|Salary|Priya|secret/);
  });
  it("lists what comes up within a day, and not a reminder that counts down already", () => {
    const list = [event("Tomorrow late", 25 * 60), event("Over", -60), event("On now", -10), event("All day", 0, { at: null }), event("Tea", 9, { kind: "reminder", ref: "r9", end: null }), event("Soon", 20)];
    expect(comingUp(list, new Set(["r9"]), NOW).map((t) => t.title)).toEqual(["On now", "Soon"]);
    expect(comingUp(list, new Set(), NOW).map((t) => t.title)).toEqual(["On now", "Tea", "Soon"]);
  });
  it("offers to join a call only while it can be joined", () => {
    const at = (from: number) => nowSections(input({ coming: [event("Review", 8, { hit: { facts: { call: { from: NOW + from * MIN, until: NOW + 60 * MIN } } } as never })] }))[0]?.items[0]?.join;
    expect(at(-2)).toBe(true);
    expect(at(2)).toBeUndefined();
  });
  it("knows how far a countdown is, and nothing about work without an end", () => {
    expect(partOf({ startedAt: NOW - 5 * MIN, endsAt: NOW + 5 * MIN }, NOW)).toBe(0.5);
    expect(partOf({ progress: 1.4 }, NOW)).toBe(1);
    expect(partOf({ startedAt: NOW }, NOW)).toBeUndefined();
  });
});

describe("what the bar shows", () => {
  const all = input({ activities: [files, more, timer], coming: [event("Review", 8)] });
  it("gives each group a turn before any has a second, in the person's order", () => {
    expect(bar(all)).toEqual(["The tea", "The files"]);
    expect(bar(all, prefs({ most: 4 }))).toEqual(["The tea", "The files", "Review", "The movies"]);
    expect(bar(all, moveGroup(prefs(), "next", 0))).toEqual(["Review", "The tea"]);
  });
  it("leaves out what the island says, a group and an app the person took off, and what is out of date", () => {
    expect(bar(all, prefs(), { island: timer.key })).toEqual(["The files", "Review"]);
    expect(bar(all, showGroup(prefs(), "timers", false))).toEqual(["The files", "Review"]);
    expect(bar(all, hideApp(prefs(), "dev.files", true))).toEqual(["The tea", "The movies"]);
    expect(bar(input({ activities: [{ ...files, stale: true }] }))).toEqual([]);
  });
  it("shows what comes up only shortly before it starts", () => {
    const later = input({ coming: [event("Review", 40)] });
    expect(bar(later)).toEqual([]);
    expect(bar(later, prefs({ soon: 60 }))).toEqual(["Review"]);
  });
  it("keeps what the person kept there first, even with its group off or on the island", () => {
    const p = keepInBar(showGroup(prefs(), "downloads", false), more.key, true);
    expect(bar(all, p, { island: more.key })).toEqual(["The movies", "The tea"]);
  });
  it("gives way to something more pressing, but not with what the person kept", () => {
    expect(bar(all, prefs(), { taken: 1 })).toEqual(["The tea"]);
    expect(bar(all, prefs(), { taken: 3 })).toEqual([]);
    expect(bar(all, keepInBar(prefs(), files.key, true), { taken: 3 })).toEqual(["The files"]);
  });
});

describe("what is kept on this device", () => {
  it("reads what reads, and takes the default for the rest", () => {
    expect(readPrefs(null)).toEqual(NOW_DEFAULT);
    const p = readPrefs({ order: ["apps", "nonsense", "apps", "timers"], off: ["calls", 4], most: 9, icons: "yes", soon: 30, hide: ["dev.a", "", 3], pins: "x" });
    expect(p.order.slice(0, 2)).toEqual(["apps", "timers"]);
    expect([...p.order].sort()).toEqual([...NOW_GROUPS].sort());
    expect(p).toMatchObject({ off: ["calls"], most: NOW_DEFAULT.most, icons: false, soon: 30, hide: ["dev.a"], pins: [] });
  });
  it("moves, hides and puts back", () => {
    const p = moveGroup(prefs(), "apps", 0);
    expect(p.order[0]).toBe("apps");
    expect(p.order).toHaveLength(NOW_GROUPS.length);
    expect(isDefault(p)).toBe(false);
    expect(isDefault(hideApp(hideApp(prefs(), "a", true), "a", false))).toBe(true);
    expect(isDefault(keepInBar(prefs(), "k", true))).toBe(true);
  });
});

describe("the words", () => {
  it("says how things stand in one line", () => {
    const say = (i: NowInput) => summaryWords(countsOf(nowSections(i)));
    expect(say(input())).toBe("Nothing is running");
    expect(say(input({ coming: [event("Review", 8)] }))).toBe("Nothing is running. Next in 8 min");
    expect(say(input({ activities: [timer], runs: [run("b", { waiting: true })] }))).toBe("1 needs you, 1 running");
  });
  it("names an entry by its app, its title and its figure", () => {
    expect(itemWords(nowSections(input({ activities: [files] }))[0]?.items[0] as never)).toBe("files: The files, 62%");
  });
  it("keeps what ended once, the latest first, and forgets it after some hours", () => {
    const e = (key: string, ago: number): NowEnded => ({ key, appId: "a", appName: "A", title: key, icon: "check", how: "done", at: NOW - ago * MIN });
    expect(withEnded([e("x", 30), e("y", 10), e("old", 500)], [e("x", 1)], NOW).map((x) => x.key)).toEqual(["x", "y"]);
  });
});

describe("the room there is", () => {
  const x = (group: NowItem["group"], short: string, title = "Compare three hosting plans"): NowItem => ({ key: title + short, group, appId: "a", appName: "A", own: false, title, sub: "", short, icon: "x", buttons: [], from: { of: "activity", key: "k" } });
  const list = [x("timers", "14:58"), x("next", "in 8 min"), x("agents", "")];
  it("gives every entry its icon first, then the first ones their words", () => {
    expect(barFaces(list, Number.POSITIVE_INFINITY, false)).toEqual(["words", "words", "words"]);
    expect(barFaces(list, 230, false)).toEqual(["words", "when", "icon"]);
    expect(barFaces(list, 150, false)).toEqual(["words", "icon", "icon"]);
    expect(barFaces(list, 80, false)).toEqual(["icon", "icon"]);
    expect(barFaces(list, 0, false)).toEqual(["icon"]);
    expect(barFaces(list, 900, true)).toEqual(["icon", "icon", "icon"]);
  });
});

describe("what ended, written down", () => {
  const e = (o: Partial<NowEnded>): NowEnded => ({ key: "k", appId: "a", appName: "Files", title: "Photos.zip", icon: "check", how: "done", at: 1_000_000, ...o });
  it("comes back as it was, and an agent's run without the name of its chat", () => {
    const list = [e({ key: "run:x", agent: true, appName: "Agent", title: "Letter to the bank" }), e({ at: 999_000 })];
    expect(endedFrom(JSON.parse(JSON.stringify(list.map(endedKept))), 1_000_500)).toEqual([{ ...list[0], title: "Agent" }, list[1]]);
  });
  it("leaves out what is hours old, from the future or does not read", () => {
    const now = 100 * 3_600_000;
    expect(endedFrom([e({ at: now - 7 * 3_600_000 }), e({ at: now + 3_600_000 }), { ...e({ at: now }), how: "gone" }, null, 4, e({ key: "ok", at: now })], now).map((x) => x.key)).toEqual(["ok"]);
    expect(endedFrom({}, now)).toEqual([]);
  });
});
