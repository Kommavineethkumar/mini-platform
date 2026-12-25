// Changes that were not saved and cannot be read now, cut short or written by a newer Tables, are the person's all the same.
import { beforeEach, expect, it } from "vitest";
import { type Draft, DRAFT_PREFIX, Keep, pathKey } from "../src/keep";
import { FakeHost } from "./host";

const PATH = "/files/a.csv", NOW = DRAFT_PREFIX.now + pathKey(PATH), ASIDE = DRAFT_PREFIX.aside + pathKey(PATH);
const newer = { v: 2, path: PATH, changes: { "0:1:1": "12" } };
const draft = (text: string, print = "p1"): Draft => ({ path: PATH, at: 5, size: 1, mtime: 1, print, rows: { 0: 3 }, cells: [{ sheet: 0, row: 1, col: 1, text }] });
const host = new FakeHost(), kv = host.mini.kv, get = (key: string) => kv.get(key, "ws-a");
let keep: Keep;
beforeEach(() => { host.reset(); keep = new Keep(kv, "ws-a"); });

it("are set aside when something new is typed, and the new changes are kept as always", async () => {
  await kv.set(NOW, newer, "ws-a");
  expect(await keep.draft(PATH)).toBeNull();
  expect(await keep.keepDraft(draft("7"))).toBe(true);
  expect(await get(ASIDE)).toEqual(newer);
  expect((await new Keep(kv, "ws-a").draft(PATH))?.cells[0]?.text).toBe("7");
  await keep.keepDraft(draft("8"));
  await keep.dropDraft(PATH);
  expect([await get(NOW), await get(ASIDE)]).toEqual([undefined, newer]);
});

it("stay when there is nothing to keep, or the file is saved", async () => {
  await kv.set(NOW, newer, "ws-a");
  await keep.draft(PATH);
  await keep.dropDraft(PATH);
  expect(await get(NOW)).toEqual(newer);
});

it("are not written over by another file version's changes, nor lost when the place for them is taken", async () => {
  await kv.set(ASIDE, newer, "ws-a");
  expect(await keep.keepDraft(draft("7"), "aside")).toBe(false);
  await kv.set(NOW, { ...newer, v: 3 }, "ws-a");
  await expect(keep.keepDraft(draft("7"))).rejects.toThrow("could not be read");
  expect([await get(NOW), await get(ASIDE)]).toEqual([{ ...newer, v: 3 }, newer]);
});
