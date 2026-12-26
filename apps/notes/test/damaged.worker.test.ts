// What is kept of a note may be cut short, or written by a newer Notes. A change never writes over what could not be read, and one
// such note never keeps the others from being listed.
import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { keptToChange, NOTHING } from "../src/gothrough/model";
import { changedLists, type KeptList } from "../src/lists/model";
import { fakeCtx } from "./fake-ctx";

const NEWER = { id: "n_newer", v: 9, blocks: [{ p: "What I said to Priya" }], pinned: false, createdAt: 1, updatedAt: 2 };

describe("a note that cannot be read", () => {
  it("is not written over by a change to its words, its pin or its kind", async () => {
    const { ctx, store } = fakeCtx();
    store.set("note:n_newer", structuredClone(NEWER));
    for (const change of [{ text: "Empty" }, { pinned: true }, { kind: "clip" as const }]) {
      await expect(worker["notes.update.v1"]({ id: "n_newer", ...change }, ctx)).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("could not be read. Nothing was changed") });
    }
    await expect(worker["notes.append.v1"]({ id: "n_newer", text: "More" }, ctx)).rejects.toMatchObject({ code: "conflict" });
    expect(store.get("note:n_newer")).toEqual(NEWER);
  });
  it("leaves every other note in the list, in search and in the widgets", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "Groceries\nmilk" }, ctx);
    store.set("note:n_newer", structuredClone(NEWER));
    for (const by of ["recent", "title"] as const) expect((await worker["notes.list.v1"]({ sort: by } as never, ctx)).notes.map((n) => n.id)).toEqual([id]);
    expect((await worker["notes.search.v1"]({ query: "milk" }, ctx)).notes.map((n) => n.id)).toEqual([id]);
    expect(JSON.stringify(await worker["notes.widget.recent.v1"]({}, ctx))).toContain("Groceries");
  });
});

describe("earlier versions that cannot be read", () => {
  it("are left as they are when the note is edited, and the edit is saved", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "First words" }, ctx);
    const kept = { v: 2, versions: ["everything it said last year"] };
    store.set(`rev:${id}`, structuredClone(kept));
    await worker["notes.update.v1"]({ id, text: "Quite other words" }, ctx);
    expect(store.get(`rev:${id}`)).toEqual(kept);
    expect(store.get(`note:${id}`)).toMatchObject({ text: "Quite other words" });
  });
  it("one of them does not hide the others, and stays", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "Now" }, ctx);
    const good = { id: "r_good", text: "Before", at: 1, savedAt: 1 }, odd = { id: "r_odd", blocks: [1], at: 2, savedAt: 2 };
    store.set(`rev:${id}`, [good, odd]);
    expect((await worker["notes.revisions.list.v1"]({ id }, ctx)).revisions.map((r) => r.id)).toEqual(["r_good"]);
    await worker["notes.update.v1"]({ id, text: "Quite other words" }, ctx);
    expect(store.get(`rev:${id}`)).toMatchObject([good, odd, { text: "Now" }]);
  });
});

describe("lists you keep", () => {
  const work: KeptList = { id: "l_1", name: "Work", at: 2, query: "", tags: ["work"], kind: null, quick: null };
  const newer = { id: "l_2", name: "Due this week", at: 3, due: "week" };
  it("one that cannot be read here stays when another is changed", () => {
    expect(changedLists({ v: 1, lists: [newer, work] }, (l) => l.map((x) => ({ ...x, name: "Job" })))).toEqual({ v: 1, lists: [{ ...work, name: "Job" }, newer] });
    expect(changedLists({ v: 1, lists: [newer, work] }, () => [])).toEqual({ v: 1, lists: [newer] });
  });
  it("are not written over when none of them can be read, and begin where there is nothing", () => {
    expect(() => changedLists({ v: 2, byId: { l_1: work } }, (l) => [work, ...l])).toThrow("could not be read");
    expect(changedLists(null, (l) => [work, ...l])).toEqual({ v: 1, lists: [work] });
  });
});

describe("going through a list", () => {
  it("answers and remarks that cannot be read are not written over", () => {
    expect(() => keptToChange({ v: 2, now: { steps: { a: "done" } } })).toThrow("could not be read");
    expect(() => keptToChange("{\"v\":1,\"now\"")).toThrow("could not be read");
    expect(keptToChange(null)).toEqual(NOTHING);
    expect(keptToChange({ v: 1, now: { started: 1, seen: 1, ms: 1, answers: [] } }).now).toMatchObject({ started: 1 });
  });
});
