// A run that several parts of a view need at once is read once, and again only once that reading has ended (src/ui/readRuns.ts).
import { expect, it } from "vitest";
import { readRuns } from "../src/ui/readRuns";
import type { Controller } from "../src/ui/controller";

it("reads each run once while it is being read, for every part that asks", async () => {
  const asked: string[] = [], ends: (() => void)[] = [];
  const c = { loadRun: (id: string) => { asked.push(id); return new Promise((done) => { ends.push(() => done(undefined)); }); } } as unknown as Controller;
  readRuns(c, ["a", "b", ""]);
  readRuns(c, ["b", "c"]);
  expect(asked).toEqual(["a", "b", "c"]);
  for (const end of ends) end();
  await Promise.resolve().then(() => {}).then(() => {}).then(() => {});
  readRuns(c, ["b"]);
  expect(asked).toEqual(["a", "b", "c", "b"]);
});

it("goes on after one that cannot be read, and does nothing in a view without a way to read", async () => {
  let asked = 0;
  const c = { loadRun: async () => { asked++; throw new Error("gone"); } } as unknown as Controller;
  readRuns(c, ["a"]);
  await new Promise((r) => setTimeout(r));
  readRuns(c, ["a"]);
  expect(asked).toBe(2);
  expect(() => readRuns({} as Controller, ["a"])).not.toThrow();
});
