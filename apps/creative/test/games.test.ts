// Game modes (Labs): an idea battle, a bracket and a hot seat as pure rules. Who meets whom, who goes through, when a
// match closes by itself, which cards a game takes, and what a game may hold in a session's room. Picks and builds are
// their own entries, so a game never changes a card's votes.
import { describe, expect, it } from "vitest";
import { itemProblem, validEntry, type CardView, type Entry, type Item } from "../src/model";
import {
  ALL_IN_MS, battleMatches, bracketOf, cannotStart, closeStep, dueIn, flavourOf, GAME_ID, gameCards, gameDone, gameOf, gamesLab, leftoversOf,
  matchOf, newGame, pickId, picksOf, putAway, roundName, seedOrder, standingsOf, STEP_MS, tallyOf, totalOf, winnerOf, buildsOf, type Game, type Pick,
} from "../src/games";

const me = { id: "me", name: "Rico" };
const ben = { id: "ben", name: "Ben" };
const asha = { id: "asha", name: "Asha" };
const ids = (n: number) => Array.from({ length: n }, (_, i) => `c${i + 1}`);
const pick = (g: Game, step: number, card: string, by = me, at = g.stepAt + 100): Entry<Item> =>
  ({ id: pickId(g.starts, step, by.id), value: { t: "pick", game: g.starts, step, card, by, at } });
const view = (id: string, votes: number, at: number, by?: { id: string; name: string }): CardView =>
  ({ id, votes, card: { t: "card", text: id, lane: "ideas", at, ...(by ? { by } : {}) } }) as unknown as CardView;

describe("game modes", () => {
  it("are on only when the setting is exactly true", () => {
    expect(gamesLab({ labsGames: true })).toBe(true);
    expect(gamesLab({ labsGames: "true" })).toBe(false);
    expect(gamesLab(undefined)).toBe(false);
  });

  it("keep the game, picks and builds each in their own place, with only their own keys", () => {
    const g = newGame("battle", ids(4), me, 1000);
    expect(itemProblem(g)).toBeNull();
    expect(validEntry(GAME_ID, g)).toBeNull();
    expect(validEntry("c9", g)).not.toBeNull();
    expect(itemProblem({ ...g, extra: 1 })).not.toBeNull();
    expect(itemProblem({ ...g, mode: "darts" })).not.toBeNull();
    expect(itemProblem({ ...g, won: ["c1"] })).not.toBeNull();
    const p = pick(g, 0, "c1");
    expect(validEntry(p.id, p.value)).toBeNull();
    expect(validEntry(pickId(g.starts, 0, "ben"), p.value)).not.toBeNull();
    expect(validEntry("v:c1:me", p.value)).not.toBeNull();
    const b = { t: "build", game: g.starts, card: "c1", text: "And a map", by: ben, at: 1200 };
    expect(validEntry("gb:1000:abc", b)).toBeNull();
    expect(validEntry("c1", b)).not.toBeNull();
    expect(itemProblem({ ...b, text: "x".repeat(141) })).not.toBeNull();
    expect(itemProblem({ ...b, text: " " })).not.toBeNull();
  });

  it("deal an idea battle the same on every screen, each pair once, no card playing itself", () => {
    const a = battleMatches(ids(6), 42);
    expect(battleMatches(ids(6), 42)).toEqual(a);
    expect(a).toHaveLength(9);
    const seen = new Set(a.map(([x, y]) => [x, y].sort().join("|")));
    expect(seen.size).toBe(a.length);
    for (const [x, y] of a) expect(x).not.toBe(y);
    const per = new Map<string, number>();
    for (const [x, y] of a) { per.set(x, (per.get(x) ?? 0) + 1); per.set(y, (per.get(y) ?? 0) + 1); }
    expect([...per.values()].every((n) => n === 3)).toBe(true);
    // Four cards or fewer: every card meets every other.
    expect(battleMatches(ids(4), 1)).toHaveLength(6);
    expect(battleMatches(ids(3), 1)).toHaveLength(3);
  });

  it("seed a bracket so the top two can only meet in the final, and give byes to the top seeds", () => {
    expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
    const v = bracketOf(ids(5), []);
    expect(v.rounds).toHaveLength(3);
    expect(v.rounds[0]?.filter((s) => s.match === -1).map((s) => s.winner)).toEqual(["c1", "c4", "c2", "c3"].filter((c) => c !== "c4"));
    expect(v.champion).toBeNull();
  });

  it("play a bracket through to one champion", () => {
    let g = newGame("bracket", ids(5), me, 1000);
    expect(totalOf(g)).toBe(4);
    expect(matchOf(g)).toEqual(["c4", "c5"]);
    while (!gameDone(g)) {
      const pair = matchOf(g) as [string, string];
      g = closeStep(g, pair[1], me, g.stepAt + 1);
    }
    expect(g.won).toHaveLength(4);
    expect(bracketOf(g.cards, g.won).champion).toBe(g.won[3]);
    expect(closeStep(g, "c1", me, 99_999)).toBe(g);
  });

  it("send the higher seed through a level bracket match, and call a level battle a draw", () => {
    const br = newGame("bracket", ids(4), me, 1000);
    expect(winnerOf(br, ["c4", "c1"], { a: 1, b: 1, aBy: [], bBy: [] })).toBe("c1");
    expect(winnerOf(br, ["c4", "c1"], { a: 0, b: 0, aBy: [], bBy: [] })).toBe("c1");
    expect(winnerOf(br, ["c4", "c1"], { a: 2, b: 1, aBy: [], bBy: [] })).toBe("c4");
    const bt = newGame("battle", ids(4), me, 1000);
    expect(winnerOf(bt, ["c4", "c1"], { a: 1, b: 1, aBy: [], bBy: [] })).toBe("");
  });

  it("count each person's latest pick once, and call out an upset", () => {
    const g = newGame("bracket", ids(4), me, 1000);
    const pair = matchOf(g) as [string, string];
    const entries = [pick(g, 0, pair[0], me, 1100), pick(g, 0, pair[1], ben, 1200), pick(g, 0, pair[1], asha, 1300)];
    const t = tallyOf(picksOf(entries, g).get(0), pair);
    expect([t.a, t.b]).toEqual([1, 2]);
    // An old game's picks do not count.
    expect(picksOf([pick({ ...g, starts: 5 }, 0, pair[0])], g).size).toBe(0);
    expect(flavourOf(g, pair, t, winnerOf(g, pair, t))).toBe("upset");
  });

  it("close a match when time is up, or a moment after everyone here has picked", () => {
    const g = newGame("battle", ids(4), me, 1000);
    expect(dueIn(g, undefined, ["me", "ben"], 1000)).toBe(STEP_MS.battle);
    expect(dueIn(g, undefined, ["me"], 1000 + STEP_MS.battle)).toBe(0);
    const ps = picksOf([pick(g, 0, "c1", me, 2000), pick(g, 0, "c2", ben, 3000)], g).get(0);
    expect(dueIn(g, ps, ["me", "ben"], 3000)).toBe(ALL_IN_MS);
    expect(dueIn(g, ps, ["me", "ben", "asha"], 3000)).toBe(STEP_MS.battle - 2000);
    const seat = newGame("hotseat", ids(2), me, 1000);
    expect(dueIn(seat, ps, ["me", "ben"], 3000)).toBe(STEP_MS.hotseat - 2000);
    expect(dueIn(putAway(g, me, 2000), ps, ["me"], 3000)).toBeNull();
  });

  it("rank an idea battle by points, a win worth a point and a draw half of one", () => {
    let g = newGame("battle", ids(3), me, 7);
    for (let i = 0; i < totalOf(g); i++) {
      const pair = matchOf(g) as [string, string];
      g = closeStep(g, pair.includes("c1") ? "c1" : "", me, 2000 + i);
    }
    const s = standingsOf(g);
    expect(s[0]).toMatchObject({ card: "c1", wins: 2, points: 2 });
    expect(s[1]).toMatchObject({ draws: 1, points: 0.5 });
    expect(s.reduce((n, x) => n + x.wins + x.draws + x.losses, 0)).toBe(totalOf(g) * 2);
  });

  it("take the most voted cards unless votes are hidden, and give a hot seat one card per writer", () => {
    const cards = [view("a", 0, 1, me), view("b", 5, 2, ben), view("c", 2, 3, me), view("d", 1, 4, asha)];
    expect(gameCards("bracket", cards, false)).toEqual(["b", "c", "d", "a"]);
    expect(gameCards("bracket", cards, true)).toEqual(["a", "b", "c", "d"]);
    expect(gameCards("hotseat", cards, false).sort()).toEqual(["b", "c", "d"]);
    expect(gameCards("hotseat", [view("a", 0, 1, me), view("c", 2, 3, me)], false)).toHaveLength(2);
    expect(cannotStart("bracket", 2)).not.toBeNull();
    expect(cannotStart("hotseat", 1)).toBeNull();
  });

  it("find the game, its builds per card and anything an old game left behind", () => {
    const g = newGame("hotseat", ids(2), me, 1000);
    const entries: Entry<Item>[] = [
      { id: GAME_ID, value: g },
      { id: "gb:1000:x", value: { t: "build", game: 1000, card: "c1", text: "Second", by: ben, at: 1300 } },
      { id: "gb:1000:y", value: { t: "build", game: 1000, card: "c1", text: "First", by: asha, at: 1200 } },
      { id: "gb:900:z", value: { t: "build", game: 900, card: "c1", text: "Old", by: asha, at: 900 } },
    ];
    expect(gameOf(entries)).toEqual(g);
    expect(buildsOf(entries, g).get("c1")?.map((b) => b.text)).toEqual(["First", "Second"]);
    expect(leftoversOf(entries).sort()).toEqual(["gb:1000:x", "gb:1000:y", "gb:900:z"]);
  });

  it("name bracket rounds from the final back", () => {
    expect(roundName(0, 3)).toBe("Final");
    expect(roundName(1, 3)).toBe("Semi-final");
    expect(roundName(2, 3)).toBe("Quarter-final");
  });

  it("keep a pick from being a vote", () => {
    const g = newGame("battle", ids(3), me, 1000);
    const p = pick(g, 0, "c1").value as Pick;
    expect(p.t).toBe("pick");
    expect(validEntry(`v:c1:${me.id}`, p)).not.toBeNull();
  });
});
