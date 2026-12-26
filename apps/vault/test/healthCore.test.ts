import { expect, it } from "vitest";
import type { Item } from "../src/core";
import { countWords, headline, overall, readHealth, type Health, type Rated } from "../src/healthCore";

const DAY = 86_400_000, NOW = 1_800_000_000_000;
const login = (id: string, over: Partial<Item> = {}): Item => ({ id, kind: "login", name: id, site: `https://${id}.example`, username: "ava", hasTotp: false, updatedAt: NOW - DAY, ...over });
const health = (ratings: Record<string, Rated>, groups: string[][] = []): Health => readHealth({ locked: false, logins: Object.entries(ratings).map(([id, r]) => ({ id, ...r })), reused: groups }) as Health;

it("reads only what is an answer, and nothing from a locked vault", () => {
  for (const answer of [null, undefined, {}, { ok: true }, { locked: true, logins: [], reused: [] }, { locked: false, logins: [] }]) expect(readHealth(answer)).toBeNull();
  const read = readHealth({ locked: false, logins: [{ id: "a", score: 1, why: "short" }, { id: "b", score: 9 }, { id: "c", score: 4, why: "made up" }, null], reused: [["a", "c"], ["a"], "x"] });
  expect([...(read?.ratings ?? [])]).toEqual([["a", { score: 1, why: "short" }], ["c", { score: 4 }]]);
  expect([...(read?.shared ?? [])]).toEqual([["a", ["c"]], ["c", ["a"]]]);
});

it("is 100 only when nothing is weak, shared or old, and goes up with each fix", () => {
  const items = ["a", "b", "c", "d"].map(id => login(id));
  const steps: [Record<string, Rated>, string[][]][] = [
    [{ a: { score: 0 }, b: { score: 1 }, c: { score: 4 }, d: { score: 4 } }, [["c", "d"]]],
    [{ a: { score: 4 }, b: { score: 1 }, c: { score: 4 }, d: { score: 4 } }, [["c", "d"]]],
    [{ a: { score: 4 }, b: { score: 3 }, c: { score: 4 }, d: { score: 4 } }, [["c", "d"]]],
    [{ a: { score: 4 }, b: { score: 3 }, c: { score: 2 }, d: { score: 4 } }, []],
  ];
  const scores = steps.map(([ratings, groups]) => overall(items, health(ratings, groups), NOW)?.score ?? -1);
  expect([...scores].sort((a, b) => a - b)).toEqual(scores);
  expect(new Set(scores).size).toBe(4);
  expect(scores[3]).toBe(100);
});

it("does not round a few bad ones away in a long list", () => {
  const items = Array.from({ length: 400 }, (_, i) => login(`s${i}`));
  const good = Object.fromEntries(items.map(i => [i.id, { score: 4 } as Rated]));
  expect(overall(items, health({ ...good, s7: { score: 1 } }), NOW)?.score).toBeLessThan(100);
  expect(overall(items, health(good), NOW)?.score).toBe(100);
});

it("counts a login Mini could not read as not known, and says nothing with none", () => {
  expect(overall([login("a"), login("b")], health({ a: { score: 4 } }), NOW)).toMatchObject({ score: 100, logins: 1, unread: 1 });
  expect(overall([login("a")], health({}), NOW)).toBeNull();
  expect(overall([], health({}), NOW)).toBeNull();
});

it("says how things stand in plain words", () => {
  const of = (weak: number, shared: number, old: number, fine: number) => ({ score: weak + shared + old ? 60 : 100, tone: "ok" as const, counts: { weak, shared, old, fine }, logins: weak + shared + old + fine, unread: 0 });
  expect(headline(of(0, 0, 0, 5))).toBe("Your passwords are in good shape");
  expect(headline(of(1, 0, 0, 5))).toBe("1 password is worth changing");
  expect(headline(of(1, 3, 2, 5))).toBe("4 passwords are worth changing");
  expect(headline(of(0, 0, 1, 5))).toBe("1 password has not been changed in a year");
  expect([countWords(of(2, 3, 1, 0).counts), countWords(of(2, 0, 0, 0).counts), countWords(of(0, 0, 0, 1).counts)]).toEqual(["2 weak, 3 used more than once and 1 not changed in a year", "2 weak", ""]);
});
