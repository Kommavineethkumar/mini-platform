// Live now (Labs, What's happening): which sessions people are in right now, from their presence on the list of sessions.
import { expect, it } from "vitest";
import { doingOf, doingText, hereOf, liveRooms, peopleText, sinceText } from "../src/liveNow";

const NOW = 1_800_000_000_000;
const here = (session: string, since: number, doing?: string) => ({ live: { here: { session, since, ...(doing ? { doing } : {}) } } });
const known = new Set(["s1", "s2"]);

it("reads only a well formed here", () => {
  expect(hereOf(here("s1", NOW))).toEqual({ session: "s1", since: NOW });
  expect(hereOf({ live: { here: { session: "", since: NOW } } })).toBeNull();
  expect(hereOf({ live: { here: { session: "s1", since: "soon" } } })).toBeNull();
  expect(hereOf({ live: null })).toBeNull();
  expect(hereOf({})).toBeNull();
  expect(hereOf(here("s1", NOW, `writing in ${"x".repeat(80)}`))?.doing?.length).toBe(48);
});

it("groups people by session, leaves me and unknown sessions out, busiest first", () => {
  const peers = [
    { id: "me", name: "Rico", hue: 1, ...here("s1", NOW - 60_000) },
    { id: "k", name: "Kenji", hue: 2, ...here("s2", NOW - 5 * 60_000, "writing in Ideas") },
    { id: "a", name: "Ana", hue: 3, ...here("s1", NOW - 10 * 60_000) },
    { id: "m", name: "Mia", hue: 4, ...here("s1", NOW - 2 * 60_000) },
    { id: "a", name: "Ana", hue: 3, ...here("s1", NOW - 60_000) },
    { id: "x", name: "Xu", hue: 5, ...here("gone", NOW) },
    { id: "y", name: "Yo", hue: 6 },
  ];
  const rooms = liveRooms(peers, "me", known, NOW);
  expect(rooms.map((r) => r.session)).toEqual(["s1", "s2"]);
  expect(rooms[0]?.people.map((p) => p.name)).toEqual(["Ana", "Mia"]);
  expect(rooms[0]?.since).toBe(NOW - 10 * 60_000);
  expect(peopleText(rooms[0]?.people ?? [])).toBe("Ana and Mia are here");
  expect(peopleText(rooms[1]?.people ?? [])).toBe("Kenji is here");
  expect(doingText(rooms[1]?.people ?? [])).toBe("Kenji is writing in Ideas");
  expect(doingText(rooms[0]?.people ?? [])).toBeNull();
});

it("counts a board's cards as the most anyone in it says, and drops a count that is not one", () => {
  const withCards = (session: string, cards: unknown) => ({ live: { here: { session, since: NOW, cards } } });
  expect(hereOf(withCards("s1", 3))?.cards).toBe(3);
  expect(hereOf(withCards("s1", -1))?.cards).toBeUndefined();
  expect(hereOf(withCards("s1", 2.5))?.cards).toBeUndefined();
  expect(hereOf(withCards("s1", "9"))?.cards).toBeUndefined();
  const rooms = liveRooms([
    { id: "a", name: "Ana", hue: 1, ...withCards("s1", 4) },
    { id: "k", name: "Kenji", hue: 2, ...withCards("s1", 6) },
    { id: "m", name: "Mia", hue: 3, ...here("s2", NOW) },
  ], "me", known, NOW);
  expect(rooms.find((r) => r.session === "s1")?.cards).toBe(6);
  expect(rooms.find((r) => r.session === "s2")?.cards).toBeUndefined();
});

it("says how long a room has been going", () => {
  expect(sinceText(NOW - 20_000, NOW)).toBe("just now");
  expect(sinceText(NOW - 23 * 60_000, NOW)).toBe("23 min");
  expect(sinceText(NOW - 65 * 60_000, NOW)).toBe("1 hr 5 min");
  expect(sinceText(NOW - 120 * 60_000, NOW)).toBe("2 hr");
  expect(sinceText(NOW + 60_000, NOW)).toBe("just now");
});

it("says what I am doing in a few words, never a card's text", () => {
  const title = (id: string) => (id === "ideas" ? "Ideas" : undefined);
  expect(doingOf({ lane: "ideas" }, title)).toBe("writing in Ideas");
  expect(doingOf({ lane: "other" }, title)).toBe("writing");
  expect(doingOf({ card: "c1" }, title)).toBe("changing a card");
  expect(doingOf(null, title)).toBeUndefined();
});

it("marks a session whose door someone keeps closed, and only for a true knock", () => {
  expect(hereOf({ live: { here: { session: "s1", since: NOW, knock: true } } })?.knock).toBe(true);
  expect(hereOf({ live: { here: { session: "s1", since: NOW, knock: "yes" } } })).toEqual({ session: "s1", since: NOW });
  const rooms = liveRooms([
    { id: "k", name: "Kenji", hue: 2, live: { here: { session: "s1", since: NOW, knock: true } } },
    { id: "a", name: "Ana", hue: 3, ...here("s1", NOW) },
    { id: "m", name: "Mia", hue: 4, ...here("s2", NOW) },
  ], "me", known, NOW);
  expect(rooms.find((r) => r.session === "s1")?.knock).toBe(true);
  expect(rooms.find((r) => r.session === "s2")?.knock).toBeUndefined();
});
