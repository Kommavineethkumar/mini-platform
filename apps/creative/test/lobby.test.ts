// Waiting room (Labs): the plain data behind the table, the time and the words (lobby.ts).
import { describe, expect, it } from "vitest";
import {
  arrivalsSaid, countdownOf, inviteOf, lateInOf, LOBBY_KEY, lobbyLab, lobbySignalOf, nextCountdownTick, readyWords, roomWords, SEATS_MAX, tableOf,
  type HerePerson,
} from "../src/lobby";
import { parseParams } from "../src/model";

const MIN = 60_000;
const ana = { id: "ana", name: "Ana Ruiz" };
const bo = { id: "bo", name: "Bo" };
const rico = { id: "rico", name: "Rico" };
const here = (p: { id: string; name: string }, me = false, hue: number | null = 1): HerePerson => ({ ...p, hue, me });

describe("the switch", () => {
  it("is off unless the setting is exactly true", () => {
    expect(lobbyLab({ labsLobby: true })).toBe(true);
    for (const v of [undefined, null, {}, { labsLobby: "true" }, { labsLobby: 1 }]) expect(lobbyLab(v as Record<string, unknown> | null | undefined)).toBe(false);
  });
});

describe("inviteOf", () => {
  it("reads the host and the invited, leaving out what cannot be read, the host and repeats", () => {
    expect(inviteOf({ host: rico, invited: [ana, rico, { id: "x" }, ana, { id: " ", name: "Blank" }, bo, "nope"] })).toEqual({ host: rico, invited: [ana, bo] });
  });
  it("is empty for anything else", () => {
    expect(inviteOf(null)).toEqual({});
    expect(inviteOf({ host: { id: "r" }, invited: "ana" })).toEqual({});
  });
  it("comes in through Join in Mini's params, and keeps the session opening when the people are not readable", () => {
    expect(parseParams({ session: "ev1", title: "Offsite", kind: "brainstorm", host: rico, invited: [ana] })).toMatchObject({ host: rico, invited: [ana] });
    const plain = parseParams({ session: "ev1", title: "Offsite", kind: "brainstorm", host: 4, invited: {} });
    expect(plain).not.toBeNull();
    expect(plain).not.toHaveProperty("host");
    expect(plain).not.toHaveProperty("invited");
  });
});

describe("tableOf", () => {
  it("seats the host first and keeps the invited not yet here on the way, host included", () => {
    const t = tableOf({ here: [here(bo, true), here(ana)], host: rico, invited: [ana, bo, { id: "cy", name: "Cy" }] });
    expect(t.here.map((s) => s.id)).toEqual(["ana", "bo"]);
    expect(t.coming.map((s) => [s.id, s.host])).toEqual([["rico", true], ["cy", false]]);
    expect(t.hostHere).toBe(false);
    const t2 = tableOf({ here: [here(bo, true), here(ana), here(rico)], host: rico, invited: [ana, bo] });
    expect(t2.here.map((s) => s.id)).toEqual(["rico", "ana", "bo"]);
    expect(t2.hostHere).toBe(true);
    expect(t2.coming).toEqual([]);
  });
  it("never leaves someone here off for someone on the way, and counts the rest", () => {
    const people = Array.from({ length: SEATS_MAX + 2 }, (_, i) => here({ id: `p${i}`, name: `P${i}` }));
    const t = tableOf({ here: people, invited: [{ id: "late", name: "Late" }] });
    expect(t.here).toHaveLength(SEATS_MAX);
    expect(t.coming).toHaveLength(0);
    expect(t.more).toBe(3);
  });
  it("counts who is ready, not the host", () => {
    const t = tableOf({ here: [here(rico), here(ana), here(bo, true)], host: rico, ready: new Set(["rico", "ana"]) });
    expect(t.ready).toBe(1);
    expect(readyWords(t)).toBe("1 of 2 ready");
  });
});

describe("countdownOf", () => {
  const starts = 1_000_000_000_000;
  it("counts whole minutes, rounded up, then seconds, then says it is time, then how late", () => {
    expect(countdownOf(starts, starts - 12 * MIN)).toMatchObject({ clock: "early", text: "Starts in 12 min", figure: "12", unit: "minutes" });
    expect(countdownOf(starts, starts - 4 * MIN - 1)).toMatchObject({ clock: "soon", text: "Starts in 5 min" });
    expect(countdownOf(starts, starts - 40_000)).toMatchObject({ clock: "soon", text: "Starts in 40 s", figure: "0:40", unit: "to go" });
    expect(countdownOf(starts, starts + 10_000)).toMatchObject({ clock: "now", text: "It's time to start", figure: "Now", share: 1 });
    expect(countdownOf(starts, starts + 3 * MIN)).toMatchObject({ clock: "late", text: "3 min past the start time" });
    expect(countdownOf(undefined, starts).clock).toBe("none");
  });
  it("closes the ring over the last quarter of an hour", () => {
    expect(countdownOf(starts, starts - 30 * MIN).share).toBe(0);
    expect(countdownOf(starts, starts - 7.5 * MIN).share).toBeCloseTo(0.5);
  });
  it("wakes up exactly when the words change", () => {
    expect(nextCountdownTick(starts, starts - 12 * MIN - 5_000)).toBe(5_000);
    expect(nextCountdownTick(starts, starts - 40_500)).toBe(500);
    expect(nextCountdownTick(undefined, starts)).toBeNull();
  });
});

describe("the words", () => {
  it("says who the room is waiting for", () => {
    const t = tableOf({ here: [here(ana, true)], host: rico, invited: [ana] });
    expect(roomWords(t, { host: rico, meId: "ana", clock: "early" }).line).toBe("Rico hosts this session and isn't here yet.");
    expect(roomWords(t, { host: rico, meId: "ana", clock: "now" }).line).toBe("Waiting for Rico, who hosts this session.");
    expect(roomWords(t, { host: rico, meId: "ana", clock: "now" }).count).toBe("1 here · 1 on the way");
  });
  it("tells the host who is with them, and when everyone waits on them", () => {
    const t = tableOf({ here: [here(rico, true), here(ana), here(bo)], host: rico, invited: [ana, bo] });
    expect(roomWords(t, { host: rico, meId: "rico", clock: "early" }).line).toBe("Ana and Bo are here with you.");
    expect(roomWords(t, { host: rico, meId: "rico", clock: "late" }).line).toBe("Everyone is waiting for you to start.");
  });
  it("greets the first one in, and says who starts a session with no host named", () => {
    expect(roomWords(tableOf({ here: [here(ana, true)] }), { meId: "ana", clock: "none" }).line).toBe("You're the first one here.");
    expect(roomWords(tableOf({ here: [here(ana, true), here(bo)] }), { meId: "ana", clock: "none" }).line).toBe("Whoever starts the session hosts it.");
  });
  it("says each arrival once", () => {
    const a = tableOf({ here: [here(ana, true)] });
    const b = tableOf({ here: [here(ana, true), here(bo)] });
    expect(arrivalsSaid(null, b)).toBe("");
    expect(arrivalsSaid(a, b)).toBe("Bo is here.");
    expect(arrivalsSaid(b, b)).toBe("");
  });
});

describe("lobbySignalOf", () => {
  it("reads ready and a wave from a person's live presence, nothing else", () => {
    expect(lobbySignalOf({ [LOBBY_KEY]: { ready: true, wave: { to: "ana", at: 5 }, junk: 1 } })).toEqual({ ready: true, wave: { to: "ana", at: 5 } });
    expect(lobbySignalOf({ [LOBBY_KEY]: { ready: "yes", wave: { to: 3, at: 5 } } })).toEqual({});
    expect(lobbySignalOf(undefined)).toEqual({});
  });
});

describe("lateInOf", () => {
  it("tells someone walking in who started it, who is here and what is on screen", () => {
    const late = lateInOf({ host: "Rico Diaz", startedAt: 0, now: 12 * MIN, people: 4, timerLeft: 2.5 * MIN, onScreen: "Ship on Fridays", hands: 2, meHost: false });
    expect(late).toEqual({ lead: "Rico started this session 12 min ago.", rest: "4 people are here. A timer has 3 min left. On screen now: \"Ship on Fridays\". 2 hands are up." });
  });
  it("says nothing in the first minute", () => {
    expect(lateInOf({ host: "Rico", startedAt: 0, now: 30_000, people: 2, timerLeft: null, onScreen: null, hands: 0, meHost: false })).toBeNull();
  });
});
