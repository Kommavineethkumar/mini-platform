// Starters of the person's own (src/core/starters.ts): what is kept of an app, and a list that two windows can change.
import { describe, expect, it } from "vitest";
import { commit, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import type { KvLike } from "../src/core/persist";
import { findIn, makeReady, READY } from "../src/core/ready";
import { hasOf, MAX_STARTERS, openStarters, ownEntry, ownId, STARTERS_KEY, starterFrom, starterKey } from "../src/core/starters";
import type { Draft } from "../src/core/types";

const memory = () => { const m = new Map<string, unknown>(); return { m, kv: { get: async (k: string) => m.get(k), set: async (k: string, v: unknown) => { m.set(k, structuredClone(v)); } } satisfies KvLike }; };
const app = async (id: string, over: Partial<Draft> = {}): Promise<Draft> => {
  const { html, header, plan } = await makeReady(id);
  const d = { ...draftOf("focus"), projectId: "p1", name: header.name, ...over };
  return withApp(d, await commit(undefined, { html, header, plan, ask: "Make it", say: "Done", status: "done" }));
};
let n = 0;
const book = (kv: KvLike | null) => openStarters(kv, () => ++n, () => `s${++n}`);

describe("what is kept", () => {
  it("is the page, its plan, and the name and icon the person gave the app", async () => {
    const kept = starterFrom(await app("stock", { name: "Our shelves", icon: { glyph: "tag" } }));
    expect(kept?.html).toContain("<h1>Shop stock</h1>");
    expect(kept?.header).toMatchObject({ name: "Our shelves", icon: "tag" });
    expect(kept?.plan).toContain("APP: Shop stock");
    expect(starterFrom(draftOf("focus"))).toBeNull();
  });
  it("says what is in an app of any kind", async () => {
    const jobs = hasOf((await makeReady("jobsearch")).html);
    expect(jobs[0]).toBe("3 screens: Board, Next steps and All jobs");
    expect(jobs[1]).toBe("Keeps jobs and notes");
    expect(hasOf("<!doctype html><html><head><title>A</title></head><body><h1>A</h1></body></html>")).toHaveLength(1);
  });
});

describe("the list", () => {
  it("keeps, updates, renames, removes and puts back", async () => {
    const { m, kv } = memory(), b = book(kv), d = await app("stock");
    const kept = starterFrom(d);
    if (!kept) throw new Error("nothing kept");
    const row = await b.keep(kept, { about: "  For   the shop ", from: "p1" });
    expect(await b.rows()).toEqual([expect.objectContaining({ id: row.id, name: "Shop stock", about: "For the shop", from: "p1" })]);
    expect((await b.read(row.id)).html).toBe(kept.html);
    const again = await b.keep({ ...kept, html: `${kept.html}<!-- 2 -->` }, { about: "New words", from: "p1" }, row.id);
    expect(again.id).toBe(row.id);
    expect(ownEntry(again).id).not.toBe(ownEntry(row).id);
    expect(ownId(ownEntry(again).id)).toBe(row.id);
    expect(await b.rows()).toHaveLength(1);
    await b.say(row.id, { name: "Shelves", about: "" });
    expect((await b.rows())[0]).toMatchObject({ name: "Shelves", about: "" });
    const back = await b.remove(row.id);
    expect(await b.rows()).toEqual([]);
    expect(m.get(starterKey(row.id))).toBeNull();
    await expect(b.read(row.id)).rejects.toThrow("not here any more");
    await back();
    expect((await b.rows())[0]?.name).toBe("Shelves");
    expect((await b.read(row.id)).html).toContain("<!-- 2 -->");
  });
  it("takes a change on the list as it is, and never writes over one it cannot read", async () => {
    const { m, kv } = memory(), kept = starterFrom(await app("stock"));
    if (!kept) throw new Error("nothing kept");
    const one = book(kv), two = book(kv);
    await one.keep(kept, { about: "" });
    await two.keep(kept, { about: "" });
    await Promise.all([one.keep(kept, { about: "a" }), one.keep(kept, { about: "b" })]);
    expect(await two.rows()).toHaveLength(4);
    m.set(STARTERS_KEY, "something newer");
    await expect(one.keep(kept, { about: "" })).rejects.toThrow("could not be read");
    expect(m.get(STARTERS_KEY)).toBe("something newer");
    m.set(STARTERS_KEY, [{ id: "../x", name: "Odd" }, null, { id: "ok", name: "Fine", at: 3, has: ["a", 4] }]);
    expect(await one.rows()).toEqual([{ id: "ok", name: "Fine", about: "", icon: "", has: ["a"], at: 3 }]);
  });
  it("holds so many and says so", async () => {
    const { m, kv } = memory(), kept = starterFrom(await app("stock"));
    m.set(STARTERS_KEY, Array.from({ length: MAX_STARTERS }, (_, i) => ({ id: `x${i}`, name: `S${i}`, at: i })));
    if (kept) await expect(book(kv).keep(kept, { about: "" })).rejects.toThrow(`You can keep ${MAX_STARTERS} starters.`);
  });
  it("lasts while Builder is open where there is no storage, and is found by its words with the others", async () => {
    const b = book(null), kept = starterFrom(await app("stock"));
    if (!kept) throw new Error("nothing kept");
    const row = await b.keep({ ...kept, header: { ...kept.header, name: "Pantry" } }, { about: "Food for the scout camp" });
    expect(findIn([ownEntry(row), ...READY], "Scout camp").map((r) => r.name)).toEqual(["Pantry"]);
  });
});
