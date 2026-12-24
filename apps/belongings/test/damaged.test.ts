// What is stored but cannot be read is never written over: made-up damage in storage, and the real actions on top of it.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";

let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
afterEach(() => restore());
const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => host.run<Actions[K]["output"]>(worker, action, input);
const PICTURE = "data:image/jpeg;base64,/9j/4AAQ";
/** A camera with one photo, and its key. */
const camera = async () => {
  const { id } = (await run("belongings.add.v1", { name: "Camera", price: 900, warrantyMonths: 24, bought: "2026-06-01" })).thing;
  await run("belongings.photo.add.v1", { id, photo: PICTURE, thumb: PICTURE });
  return { id, key: `thing:${id}` };
};
const damaged = (key: string, over: object) => { const v = { ...(host.kv.get(key) as object), ...over }; host.kv.set(key, v); return v; };

it("a thing keeps what cannot be read in it when something else about it changes, also through the bin", async () => {
  const { id, key } = await camera(), odd = { photos: { first: "p1", rest: ["p2"] }, past: "[{\"to\":\"An", price: { amount: "900.00", currency: "EUR" }, warranty: { years: 2 } };
  damaged(key, odd);
  await run("belongings.update.v1", { id, place: "Hall cupboard" });
  await run("belongings.lend.v1", { id, to: "Ana" });
  expect(host.kv.get(key)).toMatchObject({ place: "Hall cupboard", loan: { to: "Ana" }, ...odd });
  await run("belongings.delete.v1", { id });
  await run("belongings.restore.v1", { id });
  expect(host.kv.get(key)).toMatchObject(odd);
});

it.each([["photos", "The photos of “Camera”"], ["past", "Who had “Camera” before"]])("%s that cannot be read are never written over, and the person is told", async (field, what) => {
  const { id, key } = await camera();
  await run("belongings.lend.v1", { id, to: "Ana" });
  const kept = damaged(key, { [field]: { v: 2, list: "abc" } });
  await expect(field === "photos" ? run("belongings.photo.add.v1", { id, photo: PICTURE, thumb: PICTURE }) : run("belongings.returned.v1", { id })).rejects.toThrow(`${what} could not be read. Nothing was changed, and what was kept is still there. An update of Belongings, or a backup, may bring it back.`);
  expect(host.kv.get(key)).toEqual(kept);
});

it("one loan or photo that cannot be read goes along beside the others", async () => {
  const { id, key } = await camera(), odd = { person: "Ravi", from: "2026-07" }, photo = { file: "p9" }, was = host.kv.get(key) as { photos: string[] };
  damaged(key, { past: [odd], photos: [...was.photos, photo] });
  await run("belongings.lend.v1", { id, to: "Ana" });
  await run("belongings.returned.v1", { id });
  await run("belongings.photo.add.v1", { id, photo: PICTURE, thumb: PICTURE });
  const now = host.kv.get(key) as { past: unknown[]; photos: unknown[] };
  expect(now.past).toHaveLength(2); expect(now.past).toContainEqual(odd);
  expect(now.photos).toHaveLength(3); expect(now.photos).toContainEqual(photo);
  expect((await run("belongings.get.v1", { id })).pastLoans).toHaveLength(1);
});

it("a thing that cannot be read at all stays where it is", async () => {
  const { id, key } = await camera();
  host.kv.set(key, "{\"v\":1,\"id\"");
  await expect(run("belongings.update.v1", { id, name: "x" })).rejects.toThrow("not in the list");
  await run("belongings.add.v1", { name: "Drill" });
  expect(host.kv.get(key)).toBe("{\"v\":1,\"id\"");
});

it("a list that stopped halfway can be taken back, or brought in again without doubles", async () => {
  const chairs = [{ name: "Chair" }, { name: "Chair" }], rest = [{ name: "Table" }];
  const first = await run("belongings.import.v1", { name: "home.csv", things: chairs });
  // The next part never came. Another try begins with the first one again.
  expect((await run("belongings.import.last.v1", {})).last).toMatchObject({ id: first.import, things: 2 });
  const again = await run("belongings.import.v1", { name: "home.csv", things: chairs });
  expect(again.ids).toEqual([null, null]);
  await run("belongings.import.v1", { name: "home.csv", things: rest });
  expect((await run("belongings.list.v1", {})).things.map((t) => t.name)).toEqual(["Chair", "Chair", "Table"]);
  expect((await run("belongings.import.undo.v1", { import: first.import ?? "" })).removed).toBe(2);
});
