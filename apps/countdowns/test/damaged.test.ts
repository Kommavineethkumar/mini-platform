// What is stored but cannot be read here, damaged or written by a newer version, stays when something else is changed.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";

let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
afterEach(() => restore());
const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => host.run<Actions[K]["output"]>(worker, action, input);
const list = async () => (await run("countdowns.list.v1", {})).countdowns;
/** The key of a picture that is old enough to go. */
const PICTURE = `${new Date(2026, 9, 1).getTime().toString(36)}abc123`;
const exam = async (over: object) => {
  const { id } = (await run("countdowns.add.v1", { name: "Exam", date: "2027-03-14", steps: [{ id: "a", text: "Book" }] })).countdown, key = `count:${id}`;
  host.kv.set(key, { ...(host.kv.get(key) as object), ...over });
  return { id, key };
};
const NEWER = { place: "Hall 4", tone: "teal", cover: "forest", steps: [{ id: "a", text: "Book", who: "Ana" }, { id: "b", kind: "link", url: "x" }] };

it("shows a countdown with parts of a newer version, and keeps them when it is changed, ticked, deleted and brought back", async () => {
  const { id, key } = await exam(NEWER);
  expect(await list()).toMatchObject([{ id, name: "Exam", steps: [{ id: "a", text: "Book" }] }]);
  await run("countdowns.update.v1", { id, note: "Room 4" });
  expect(host.kv.get(key)).toMatchObject({ note: "Room 4", ...NEWER });
  await run("countdowns.step.tick.v1", { id, step: "a" });
  const ticked = { ...NEWER, steps: [{ id: "a", text: "Book", who: "Ana", done: true }, NEWER.steps[1]] };
  expect(host.kv.get(key)).toMatchObject({ note: "Room 4", ...ticked });
  await run("countdowns.delete.v1", { id });
  await run("countdowns.restore.v1", { id });
  expect(host.kv.get(key)).toMatchObject({ note: "Room 4", ...ticked });
});

it("does not write over steps that cannot be read at all, and says so", async () => {
  const { id, key } = await exam({ steps: { v: 2, list: "abc" } }), kept = host.kv.get(key);
  await expect(run("countdowns.update.v1", { id, steps: [{ text: "Pack" }] })).rejects.toThrow("The steps of “Exam” could not be read. Nothing was changed");
  expect(host.kv.get(key)).toEqual(kept);
});

it.each([["not a countdown this version knows", { date: { day: "2027-03-14" } }], ["cut short", null]])("keeps the picture of a countdown that is %s when others are tidied up", async (_what, over) => {
  const { key } = await exam({ photo: PICTURE });
  host.kv.set(`photo:${PICTURE}`, "data:image/jpeg;base64,/9j/4AAQ");
  host.kv.set(key, over ? { ...(host.kv.get(key) as object), ...over } : "{\"v\":1,\"id\"");
  const other = (await run("countdowns.add.v1", { name: "Trip", date: "2027-04-10", photo: `${new Date(2026, 9, 2).getTime().toString(36)}abc123` })).countdown;
  await run("countdowns.delete.v1", { id: other.id });
  expect(host.kv.get(`photo:${PICTURE}`)).toBeDefined();
});
