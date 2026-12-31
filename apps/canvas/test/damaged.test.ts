// The list of the person's boards is the only way to them, and an idea not shared yet is nowhere else. Cut short, or written by a
// newer Canvas, neither is written over.
import { expect, it } from "vitest";
import { BoardBotsEngine } from "../src/boardBots";
import { boardsKey, renamed, updateBoards, withBoard } from "../src/boards";
import { placesKey, updatePlaces } from "../src/place";
import { changeDrafts } from "../src/workshopIo";

const WS = "local:ws_1";
const memory = (init: Record<string, unknown>) => {
  const m = new Map(Object.entries(init));
  return { m, get: async (k: string) => structuredClone(m.get(k)), set: async (k: string, v: unknown) => { m.set(k, structuredClone(v)); },
    compareExchange: async (k: string, was: unknown, next: unknown) => { if (JSON.stringify(m.get(k)) !== JSON.stringify(was)) return false; if (next === undefined) m.delete(k); else m.set(k, structuredClone(next)); return true; } };
};
const mine = { id: "canvas.copy.abcdefgh2345", title: "Kitchen", at: 1 }, newer = { id: "canvas.copy.zzzzzzzz2345", name: { en: "House" }, at: 2 };

it("a board that cannot be read stays on the list through a change, and a list that cannot is not written over", async () => {
  const key = boardsKey(WS), kv = memory({ [key]: { v: 1, boards: [newer, mine], gone: [] } });
  expect((await updateBoards(kv as never, WS, (b) => renamed(b, mine.id, "Garden"))).boards.map((b) => b.title)).toEqual(["Garden"]);
  expect(kv.m.get(key)).toEqual({ v: 1, boards: [{ ...mine, title: "Garden" }, newer], gone: [] });
  const whole = { v: 2, tree: [mine, newer] };
  kv.m.set(key, whole);
  await expect(updateBoards(kv as never, WS, (b) => withBoard(b, mine))).rejects.toThrow("Your boards could not be read. Nothing was changed");
  expect(kv.m.get(key)).toEqual(whole);
  kv.m.delete(key);
  await updateBoards(kv as never, WS, (b) => withBoard(b, mine));
  expect(kv.m.get(key)).toMatchObject({ boards: [mine] });
});

it("pins that cannot be read are not written over", async () => {
  const key = placesKey(WS), whole = { v: 2, places: ["x"] }, kv = memory({ [key]: whole });
  await expect(updatePlaces(kv as never, WS, () => true, () => ({ v: 1, pins: [] }))).rejects.toThrow("could not be read. Nothing was changed");
  expect(kv.m.get(key)).toEqual(whole);
});

it("ideas not shared yet: the same", async () => {
  const odd = { id: "z", sketch: [[1, 2]] }, idea = { id: "a", text: "A door", at: 1 }, kv = memory({ k: [odd] });
  await changeDrafts(kv as never, "k", WS, (d) => [...d, idea as never]);
  expect(kv.m.get("k")).toEqual([idea, odd]);
  await changeDrafts(kv as never, "k", WS, () => []);
  expect(kv.m.get("k")).toEqual([odd]);
  kv.m.set("k", { v: 2, ideas: [odd] });
  await expect(changeDrafts(kv as never, "k", WS, (d) => [...d, idea as never])).rejects.toThrow("could not be read. Nothing was changed");
  expect(kv.m.get("k")).toEqual({ v: 2, ideas: [odd] });
});

it("the bots a person put on a board are not written over when they could not be read or loaded", async () => {
  const bot = { key: "b1", botId: "bot_rev", title: "Reviewer", purpose: "design crits", added: 1 }, odd = { key: "b2", bot: { id: "bot_copy" } }, me = { id: "u1", name: "Lena" };
  const engine = (kv: unknown) => new BoardBotsEngine({ kv } as never, { bots: "bots", fired: "fired" }, me as never, 0);
  for (const whole of [{ v: 2, bots: [odd] }, '[{"key":"b1"']) {
    const kv = memory({ bots: whole }), e = engine(kv);
    await e.load();
    await expect(e.setBots([bot])).rejects.toThrow("The bots on this board could not be read. Nothing was changed");
    expect(kv.m.get("bots")).toEqual(whole);
  }
  const some = memory({ bots: [odd] }), beside = engine(some);
  await beside.load(); await beside.setBots([bot]);
  expect(some.m.get("bots")).toEqual([bot, odd]);
  const busy = memory({ bots: [bot] }), e = engine({ ...busy, get: async () => { throw new Error("busy"); } });
  await e.load();
  await expect(e.setBots([])).rejects.toThrow("Nothing was changed");
  expect(busy.m.get("bots")).toEqual([bot]);
});

it("two windows that put bots on a board, or take them off, keep each other's, and one pressed before the list was read takes none away", async () => {
  const bot = (key: string) => ({ key, botId: `bot_${key}`, title: key, added: 1 }), me = { id: "u1", name: "Lena" }, kv = memory({ bots: [bot("old")] });
  const engine = () => new BoardBotsEngine({ kv } as never, { bots: "bots", fired: "fired" }, me as never, 0), here = engine(), there = engine();
  await Promise.all([here.load(), there.load()]);
  await there.changeBots((now) => [...now, bot("theirs")]);
  await here.changeBots((now) => [...now, bot("mine")]);
  expect(kv.m.get("bots")).toEqual([bot("old"), bot("theirs"), bot("mine")]);
  expect(here.bots.map((b) => b.key)).toEqual(["old", "theirs", "mine"]);
  await there.changeBots((now) => now.filter((b) => b.key !== "old"));
  expect(kv.m.get("bots")).toEqual([bot("theirs"), bot("mine")]);
  await engine().changeBots((now) => [...now, bot("early")]);
  expect(kv.m.get("bots")).toEqual([bot("theirs"), bot("mine"), bot("early")]);
});
