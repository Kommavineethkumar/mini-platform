// Catch me up (Labs): the story so far, worked out from the room and the live session alone.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { catchMeUpLab, lateSince, MAX_BEATS, minutesText, playheadText, quote, replayPlan, REPLAY_MAX_MS, ribbonAt, storyOf, stretchStart, type LiveFacts, type StoryInput } from "../src/catchMeUp";
import { boardOf, type Entry, type Item } from "../src/model";

const MIN = 60_000;
const me = { id: "me", name: "Rico" };
const asha = { id: "asha", name: "Asha" };
const ben = { id: "ben", name: "Ben" };
const card = (id: string, by: { id: string; name: string }, at: number, lane = "ideas", text = `Card ${id}`): Entry<Item> => ({ id, value: { t: "card", text, lane, by, at } });
const vote = (c: string, by: { id: string; name: string }, at: number): Entry<Item> => ({ id: `v:${c}:${by.id}`, value: { t: "vote", card: c, by, at } });
const live = (over: Partial<LiveFacts> = {}): LiveFacts => ({ host: "Asha", hostIsMe: false, startedAt: 0, timer: null, spotlight: null, focus: [], ...over });

function input(entries: Entry<Item>[], over: Partial<StoryInput> = {}): StoryInput {
  return { mode: "away", since: 10 * MIN, now: 20 * MIN, entries, board: boardOf(entries, "brainstorm", me.id), me: me.id, veiled: false, live: null, round: null, comings: [], ...over };
}

describe("catch me up", () => {
  it("has its own switch in the manifest, off by default, named in plain words", () => {
    const m = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { settings?: { key: string; type: string; title: string; default: unknown }[] };
    expect(m.settings?.find((x) => x.key === "labsCatchMeUp")).toMatchObject({ type: "boolean", default: false, title: "Labs: Catch me up" });
  });

  it("is on only when its switch is exactly true", () => {
    expect(catchMeUpLab(undefined)).toBe(false);
    expect(catchMeUpLab({ labsCatchMeUp: "yes" })).toBe(false);
    expect(catchMeUpLab({ labsCatchMeUp: true })).toBe(true);
  });

  it("says time in plain words", () => {
    expect(minutesText(10_000)).toBe("a minute");
    expect(minutesText(14 * MIN)).toBe("14 minutes");
    expect(minutesText(62 * MIN)).toBe("an hour");
    expect(minutesText(130 * MIN)).toBe("2 hours");
    expect(playheadText(100, 110)).toBe("Now");
    expect(playheadText(0, 6 * MIN)).toBe("6 minutes ago");
    expect(quote("  a  long\nline of words that keeps going on and on and on  ", 20)).toBe("“a long line of word…”");
  });

  it("finds the stretch of work going on now, and none on a resting board", () => {
    expect(stretchStart([10 * MIN, 30 * MIN, 40 * MIN], 45 * MIN)).toBe(30 * MIN);
    expect(stretchStart([10 * MIN], 45 * MIN)).toBeNull();
    expect(stretchStart([], 45 * MIN)).toBeNull();
  });

  it("calls someone late from the live session's start, or from the stretch other people are working in", () => {
    expect(lateSince([], me.id, live({ startedAt: 5 * MIN }), 20 * MIN)).toBe(5 * MIN);
    // Only just started: not late.
    expect(lateSince([], me.id, live({ startedAt: 19 * MIN }), 20 * MIN)).toBeNull();
    const entries = [card("a", asha, 8 * MIN), card("b", ben, 15 * MIN)];
    expect(lateSince(entries, me.id, null, 20 * MIN)).toBe(8 * MIN);
    // You run it, or have written or voted in it (on another device, or before this one remembered): you were here before.
    expect(lateSince([], me.id, live({ startedAt: 5 * MIN, hostIsMe: true }), 20 * MIN)).toBeNull();
    expect(lateSince([...entries, card("c", me, 9 * MIN)], me.id, live({ startedAt: 5 * MIN }), 20 * MIN)).toBeNull();
    // Your own cards do not make a session busy.
    expect(lateSince([card("c", me, 16 * MIN), card("d", me, 17 * MIN)], me.id, null, 20 * MIN)).toBeNull();
  });

  it("tells what came in, where, and from whom, and is quiet when nothing did", () => {
    const entries = [card("a", asha, 11 * MIN), card("b", ben, 12 * MIN), card("c", asha, 13 * MIN, "shortlist"), card("old", ben, 5 * MIN), card("mine", me, 14 * MIN)];
    const s = storyOf(input(entries));
    expect(s?.lead).toBe("You were away for 10 minutes. Here's what happened.");
    expect(s?.beats.map((b) => b.text)).toEqual(["Asha and Ben added 3 cards, most in Ideas."]);
    expect(s?.moments.map((m) => m.card)).toEqual(["a", "b", "c"]);
    expect(s?.people).toEqual(["Asha", "Ben"]);
    expect(storyOf(input([card("old", ben, 5 * MIN)]))).toBeNull();
  });

  it("puts decisions first and leaves votes out while they are hidden", () => {
    const entries = [card("a", asha, 11 * MIN), card("d", ben, 12 * MIN, "decided", "Ship on Friday"), card("e", ben, 13 * MIN, "decided"), vote("a", ben, 14 * MIN), vote("a", asha, 15 * MIN)];
    const open = storyOf(input(entries));
    expect(open?.beats.map((b) => b.text)).toEqual(["Asha added 1 card, all in Ideas.", "Decided: “Card e”, and 1 more.", "2 votes came in. “Card a” leads with 2."]);
    const hidden = storyOf(input(entries, { veiled: true }));
    expect(hidden?.beats.some((b) => b.icon === "star")).toBe(false);
  });

  it("tells who came and went, keeping only the latest word on each person", () => {
    const comings = [{ name: "Ben", at: 11 * MIN, joined: true }, { name: "Cleo", at: 12 * MIN, joined: false }, { name: "Dev", at: 12 * MIN, joined: false }, { name: "Dev", at: 13 * MIN, joined: true }, { name: "Old", at: 1 * MIN, joined: true }];
    expect(storyOf(input([], { comings }))?.beats.map((b) => b.text)).toEqual(["Ben and Dev joined, and Cleo left."]);
  });

  it("starts a late joiner's story with who got it going, even before anything came in", () => {
    const s = storyOf(input([], { mode: "late", since: 6 * MIN, live: live({ startedAt: 6 * MIN }) }));
    expect(s?.lead).toBe("You're joining 14 minutes in. Here's the story so far.");
    expect(s?.beats[0]?.text).toBe("Asha started it 14 minutes ago and is hosting.");
    expect(s?.people).toEqual(["Asha"]);
  });

  it("keeps at most a few beats, the ones that matter most, in the order they happened", () => {
    const entries = [card("a", asha, 11 * MIN), card("d", ben, 12 * MIN, "decided"), vote("a", ben, 14 * MIN)];
    const s = storyOf(input(entries, {
      mode: "late", since: 10 * MIN, live: live({ startedAt: 10 * MIN }),
      round: { t: "round", starts: 15 * MIN, ends: 16 * MIN, by: asha, at: 16 * MIN },
      comings: [{ name: "Ben", at: 17 * MIN, joined: true }],
    }));
    expect(s?.beats).toHaveLength(MAX_BEATS);
    expect(s?.beats.map((b) => b.icon)).toEqual(["play", "plus", "check", "clock"]);
  });

  it("says where everyone is now: the card being shown, then the round, the countdown, the busy lane", () => {
    const entries = [card("a", asha, 11 * MIN), card("b", ben, 12 * MIN, "shortlist", "Bikes for all")];
    const shown = storyOf(input(entries, { live: live({ spotlight: "b" }) }));
    expect(shown?.nowText).toBe("Asha is showing “Bikes for all” to everyone.");
    expect(shown?.nowCard).toBe("b");
    const round = storyOf(input(entries, { round: { t: "round", starts: 19 * MIN, ends: 23 * MIN, by: asha, at: 19 * MIN } }));
    expect(round?.nowText).toMatch(/^A quiet writing round, 3 minutes left\./);
    const timer = storyOf(input(entries, { live: live({ timer: { label: "Voting", endsAt: 22 * MIN } }) }));
    expect(timer?.nowText).toBe("Voting, 2 minutes left.");
    const busy = storyOf(input(entries, { live: live({ focus: ["b", "b", "a"] }) }));
    expect(busy?.nowText).toBe("Most people are looking at Shortlist.");
    expect(busy?.nowLane).toBe("shortlist");
  });

  it("places moments on the ribbon and keeps Replay short however much was missed", () => {
    expect(ribbonAt(15, 10, 20)).toBe(0.5);
    expect(ribbonAt(5, 10, 20)).toBe(0);
    expect(ribbonAt(25, 10, 20)).toBe(1);
    expect(replayPlan(0)).toEqual({ total: 0, step: 0 });
    expect(replayPlan(100).total).toBe(REPLAY_MAX_MS);
    expect(replayPlan(3).step).toBeGreaterThan(0);
  });
});
