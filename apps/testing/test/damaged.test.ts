// Collections, values and made-up answers are the person's only copy: what cannot be read of them is not lost to the next change.
import { describe, expect, it } from "vitest";
import { Tests } from "../src/model";
import { fakeHost, json } from "./fakeHost";

const settle = () => new Promise((r) => setTimeout(r, 15));
const NOT_READ = "could not be read. Nothing was changed";
const set = (name: string) => ({ id: `s_${name}`, name, requests: [] }) as unknown as Parameters<Tests["addSet"]>[0];
async function two() {
  const h = fakeHost(() => json({})), m = new Tests(h.host, 0);
  await m.load();
  for (const name of ["Shop", "Mail"]) m.addSet(set(name));
  await m.flush(); await settle();
  return h;
}
const open = async (h: Awaited<ReturnType<typeof two>>) => { const m = new Tests(h.host, 0); await m.load(); return m; };

describe("collections", () => {
  it("are found again when the list of them cannot be read, and stay after the next change", async () => {
    const h = await two();
    h.kv.set("index", { v: 2, folders: [{ sets: ["x"] }] });
    const m = await open(h);
    expect(m.state.sets.map((s) => s.name).sort()).toEqual(["Mail", "Shop"]);
    m.addSet(set("New")); await m.flush(); await settle();
    expect((await open(h)).state.sets.map((s) => s.name)).toEqual(expect.arrayContaining(["Mail", "Shop"]));
  });
  it("one that cannot be read keeps its place in the list when another is added or deleted", async () => {
    const h = await two(), { order } = h.kv.get("index") as { order: string[] }, odd = order[0] ?? "", was = h.kv.get(`set:${odd}`), newer = { v: 2, id: odd, groups: [] };
    h.kv.set(`set:${odd}`, newer);
    const m = await open(h);
    m.addSet(set("New")); await m.flush(); await settle();
    m.removeSet(m.state.sets[0]?.id ?? ""); await settle();
    expect((h.kv.get("index") as { order: string[] }).order).toContain(odd);
    expect(h.kv.get(`set:${odd}`)).toEqual(newer);
    h.kv.set(`set:${odd}`, was); // an update reads it again
    expect((await open(h)).state.sets.map((s) => s.id)).toContain(odd);
  });
});
it("values that cannot be read are not written over, and the person is told", async () => {
  const h = await two(), newer = { v: 2, groups: { Local: { base: "http://localhost" } } };
  h.kv.set("values", newer);
  const m = await open(h);
  m.setValue("base", "https://a.test"); await settle();
  expect(h.kv.get("values")).toEqual(newer);
  expect(m.state.saveError).toContain(NOT_READ);
});
