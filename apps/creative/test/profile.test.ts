// Your Creative profile (Labs): what one person made across a workspace's sessions, worked out from the shared rooms.
import { describe, expect, it } from "vitest";
import type { Entry, SessionInfo } from "../src/model";
import { buildProfile, dayStart, introLine, partWords, profileLab, PROFILE_READ_MAX, remixFrom, sessionsToRead, skyOf, streakOf, STRIP_DAYS, tally } from "../src/profile";

const NOW = new Date(2026, 11, 18, 15, 0).getTime();
const DAY = 86_400_000;
const rico = { id: "rico", name: "Rico" };
const ana = { id: "ana", name: "Ana" };
const bo = { id: "bo", name: "Bo" };
const session = (id: string, title: string, by = rico, at = NOW - DAY, extra: Record<string, unknown> = {}): Entry<SessionInfo> =>
  ({ id, value: { title, kind: "brainstorm", by, at, ...extra } as SessionInfo });
const card = (id: string, by = rico, at = NOW - DAY) => ({ id, value: { t: "card", text: id, lane: "ideas", by, at } });
const vote = (id: string, by = rico, at = NOW - DAY) => ({ id, value: { t: "vote", card: "c1", by, at } });

describe("the switch", () => {
  it("is on only when the setting is exactly true", () => {
    expect(profileLab({ labsProfile: true })).toBe(true);
    expect(profileLab({ labsProfile: "true" })).toBe(false);
    expect(profileLab(undefined)).toBe(false);
  });
});

describe("what one person did in a room", () => {
  it("counts their cards, votes, reactions and stacks, and who else was there", () => {
    const t = tally([card("c1"), card("c2"), vote("v1"), { id: "r1", value: { t: "react", card: "c1", kind: "love", by: rico, at: NOW } },
      { id: "s1", value: { t: "stack", card: "c2", onto: "c1", by: rico, at: NOW } }, card("c3", ana), card("c4", ana), vote("v2", bo),
      { id: "rules", value: { t: "rules", votes: 3, hidden: false, by: rico, at: NOW } }, { id: "x", value: "not an entry" }], "rico");
    expect([t.cards, t.votes, t.reactions, t.stacks]).toEqual([2, 1, 1, 1]);
    expect(t.times).toHaveLength(5);
    expect(t.others.get("ana")?.n).toBe(2);
    expect(t.others.get("bo")?.n).toBe(1);
  });
});

describe("a profile", () => {
  it("lists the sessions a person started or made something in, newest first, and leaves out the rest", () => {
    const list = [session("a", "Offsite", rico, NOW - 3 * DAY), session("b", "Roadmap", ana, NOW - 2 * DAY), session("c", "Retro", ana, NOW - DAY)];
    const rooms = new Map([["a", [card("c1", ana)]], ["b", [card("c1"), vote("v1")]], ["c", [card("c1", ana)]]]);
    const p = buildProfile(rico, list, rooms, NOW);
    expect(p.sessions.map((s) => s.session)).toEqual(["b", "a"]);
    expect(p.sessions[0]).toMatchObject({ started: false, cards: 1, votes: 1, read: "read" });
    expect(p.sessions[1]).toMatchObject({ started: true, cards: 0 });
    expect(p.totals).toEqual({ sessions: 2, started: 1, cards: 1, votes: 1, reactions: 0 });
    expect(p.since).toBe(NOW - 3 * DAY);
  });

  it("names the people made with most, ties going to who made more, and a starter counts before their first card", () => {
    const list = [session("a", "One", ana), session("b", "Two", ana), session("c", "Three", rico)];
    const rooms = new Map([["a", [card("c1")]], ["b", [card("c1"), card("c2", bo)]], ["c", [card("c1", bo)]]]);
    const p = buildProfile(rico, list, rooms, NOW);
    expect(p.madeWith).toEqual([{ person: bo, sessions: 2 }, { person: ana, sessions: 2 }]);
  });

  it("says which rooms are still being read and which were never read", () => {
    const list = [session("a", "Mine"), session("b", "Theirs", ana)];
    const p = buildProfile(rico, list, new Map(), NOW, new Set(["a"]));
    expect(p.sessions).toHaveLength(1);
    expect(p.sessions[0]?.read).toBe("pending");
    expect(partWords(p.sessions[0])).toBe("Started it");
    expect(partWords({ started: false, cards: 0, votes: 0, reactions: 0, stacks: 0, read: "pending" })).toBe("Reading…");
    expect(partWords({ started: false, cards: 1, votes: 3, reactions: 0, stacks: 0, read: "read" })).toBe("1 card · 3 votes");
  });

  it("marks a session on now as live", () => {
    const list = [session("a", "Now", rico, NOW - DAY, { starts: NOW - 60_000, ends: NOW + 60_000 })];
    expect(buildProfile(rico, list, new Map(), NOW).sessions[0]?.live).toBe(true);
  });

  it("finds remixes the person made and remixes others made of their work", () => {
    const from = (id: string, makers: unknown[]) => ({ from: { session: id, title: `Original ${id}`, kind: "brainstorm", makers, people: makers.length, cards: 3 } });
    const list = [
      session("a", "Mine"),
      session("b", "Remix of mine", ana, NOW - DAY, from("a", [rico])),
      session("c", "My remix", rico, NOW - DAY, from("x", [bo])),
      session("d", "Remix of something I helped make", bo, NOW - DAY, from("y", [ana, rico])),
      session("e", "Unrelated", ana, NOW - DAY, from("z", [bo])),
    ];
    const p = buildProfile(rico, list, new Map(), NOW);
    expect(p.remixes.mine.map((r) => r.session)).toEqual(["c"]);
    expect(p.remixes.ofTheirs.map((r) => r.session).sort()).toEqual(["b", "d"]);
  });

  it("counts the cards a remix brought along where they were written, not again in the remix", () => {
    const from = { from: { session: "a", title: "Original", kind: "brainstorm", makers: [rico], people: 1, cards: 2 } };
    const list = [session("a", "Original", rico, NOW - 2 * DAY), session("b", "Bo's take", bo, NOW - DAY, from)];
    const old = [card("c1", rico, NOW - 2 * DAY), card("c2", rico, NOW - 2 * DAY)];
    const p = buildProfile(rico, list, new Map([["a", old], ["b", [...old, card("c3", bo, NOW)]]]), NOW);
    expect(p.sessions.map((s) => [s.session, s.cards])).toEqual([["a", 2]]);
    const both = buildProfile(rico, list, new Map([["a", old], ["b", [...old, card("c4", rico, NOW)]]]), NOW);
    expect(both.sessions.map((s) => [s.session, s.cards])).toEqual([["b", 1], ["a", 2]]);
  });

  it("reads a remix's source defensively", () => {
    expect(remixFrom({ from: { id: "a", title: "A", makers: [rico, { id: "", name: "x" }, "bad"] } })).toEqual({ id: "a", title: "A", makers: [rico] });
    expect(remixFrom({ from: { id: 3 } })).toBeNull();
    expect(remixFrom({})).toBeNull();
  });

  it("counts twelve weeks of making, a slot a day, and the days in a row", () => {
    const list = [session("a", "Old", rico, NOW - 200 * DAY), session("b", "Recent", ana, NOW - 2 * DAY)];
    const rooms = new Map([["b", [card("c1", rico, NOW - 2 * DAY), card("c2", rico, NOW - DAY), vote("v1", rico, NOW)]]]);
    const p = buildProfile(rico, list, rooms, NOW);
    expect(p.days).toHaveLength(STRIP_DAYS);
    expect(p.days.slice(-3)).toEqual([1, 1, 1]);
    expect(p.days.reduce((a, b) => a + b, 0)).toBe(3);
    expect(p.streak).toBe(3);
    expect(dayStart(NOW)).toBe(new Date(2026, 11, 18).getTime());
  });
});

describe("streaks", () => {
  it("count back from today, and an empty today keeps a run that reached yesterday", () => {
    expect(streakOf([0, 1, 1, 1])).toBe(3);
    expect(streakOf([1, 1, 0, 2])).toBe(1);
    expect(streakOf([1, 1, 1, 0])).toBe(3);
    expect(streakOf([1, 0, 0])).toBe(0);
    expect(streakOf([])).toBe(0);
  });
});

describe("the sky", () => {
  it("puts the oldest star on the left, raises busy sessions, and stays inside the sky", () => {
    const list = [session("a", "Quiet", rico, NOW - 5 * DAY), session("b", "Busy", rico, NOW - DAY)];
    const rooms = new Map([["a", []], ["b", Array.from({ length: 20 }, (_, i) => card(`c${i}`))]]);
    const stars = skyOf(buildProfile(rico, list, rooms, NOW).sessions);
    expect(stars.map((s) => s.session)).toEqual(["a", "b"]);
    expect(stars[0].x).toBeLessThan(stars[1].x);
    expect(stars[1].r).toBeGreaterThan(stars[0].r);
    for (const s of stars) { expect(s.y).toBeGreaterThanOrEqual(5); expect(s.y).toBeLessThanOrEqual(35); }
    expect(skyOf(buildProfile(rico, [list[0]], rooms, NOW).sessions)[0]?.x).toBe(50);
  });
});

describe("what is read", () => {
  it("reads only the newest sessions' rooms", () => {
    const list = Array.from({ length: PROFILE_READ_MAX + 5 }, (_, i) => session(`s${i}`, `S${i}`, rico, NOW - i * DAY));
    const ids = sessionsToRead(list, NOW);
    expect(ids).toHaveLength(PROFILE_READ_MAX);
    expect(ids[0]).toBe("s0");
  });
});

describe("the line under the name", () => {
  it("says since when and the kind most made, or that there is nothing yet", () => {
    expect(introLine({ totals: { sessions: 0, started: 0, cards: 0, votes: 0, reactions: 0 } })).toBe("No sessions here yet.");
    expect(introLine({ since: new Date(2026, 2, 3).getTime(), mostly: "brainstorm", totals: { sessions: 3, started: 1, cards: 0, votes: 0, reactions: 0 } }, "en-US"))
      .toBe("Making here since March 2026, mostly brainstorms.");
  });
});
