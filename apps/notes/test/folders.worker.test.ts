// Folders through the worker actions, against the in-memory `storage.kv`.
import { describe, expect, it } from "vitest";
import type { Note } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const note = (store: Map<string, unknown>, id: string) => store.get(`note:${id}`) as Note;
const titles = (r: { notes: { title: string }[] }) => r.notes.map((n) => n.title).sort();

async function library() {
  const made = fakeCtx();
  const { ctx } = made;
  const work = (await worker["notes.folders.create.v1"]({ name: "Work" }, ctx)).folder;
  const q3 = (await worker["notes.folders.create.v1"]({ name: "Q3", parent: work.id }, ctx)).folder;
  const home = (await worker["notes.folders.create.v1"]({ name: "Home" }, ctx)).folder;
  const plan = await worker["notes.create.v1"]({ text: "# Plan\n\nship the launch #work", folder: q3.id }, ctx);
  const memo = await worker["notes.create.v1"]({ text: "# Memo\n\nlaunch memo", folder: work.id, pinned: true }, ctx);
  const shop = await worker["notes.create.v1"]({ text: "# Shopping\n\nmilk", folder: home.id }, ctx);
  const loose = await worker["notes.create.v1"]({ text: "# Loose\n\nlaunch day" }, ctx);
  return { ...made, work, q3, home, plan, memo, shop, loose };
}

describe("folders (worker)", () => {
  it("a note can live in a folder; folders nest", async () => {
    const { ctx, store, work, q3, plan, loose } = await library();
    expect(q3.parent).toBe(work.id);
    expect(note(store, plan.id).folder).toBe(q3.id);
    expect(plan.note.folder).toBe(q3.id);
    // A note in no folder stores no `folder` key at all: it is exactly what a note was before folders.
    expect(note(store, loose.id)).toEqual({ id: loose.id, text: "# Loose\n\nlaunch day", pinned: false, createdAt: expect.any(Number), updatedAt: expect.any(Number) });
    const listed = await worker["notes.folders.list.v1"](undefined, ctx);
    expect(listed.folders.map((f) => [f.path, f.depth])).toEqual([["Home", 1], ["Work", 1], ["Work / Q3", 2]]);
  });

  it("lists and searches inside a folder, with the folders inside it", async () => {
    const { ctx, work, q3, home } = await library();
    expect(titles(await worker["notes.list.v1"]({ folder: work.id }, ctx))).toEqual(["Memo", "Plan"]);
    expect(titles(await worker["notes.list.v1"]({ folder: q3.id }, ctx))).toEqual(["Plan"]);
    expect(titles(await worker["notes.list.v1"]({ folder: home.id }, ctx))).toEqual(["Shopping"]);
    expect(titles(await worker["notes.list.v1"](undefined, ctx))).toEqual(["Loose", "Memo", "Plan", "Shopping"]);
    expect(titles(await worker["notes.search.v1"]({ query: "launch", folder: work.id }, ctx))).toEqual(["Memo", "Plan"]);
    expect(titles(await worker["notes.search.v1"]({ query: "launch", folder: home.id }, ctx))).toEqual([]);
    expect(titles(await worker["notes.search.v1"]({ query: "launch" }, ctx))).toEqual(["Loose", "Memo", "Plan"]);
    await expect(worker["notes.list.v1"]({ folder: "f_gone" }, ctx)).rejects.toThrow("That folder is no longer there.");
    await expect(worker["notes.search.v1"]({ query: "x", folder: "nope" }, ctx)).rejects.toThrow(/"folder" must be a folder id/);
  });

  it("moves a note into a folder and out again without touching its text, pin, tags or edit time", async () => {
    const { ctx, store, home, plan } = await library();
    const before = note(store, plan.id);
    const moved = (await worker["notes.update.v1"]({ id: plan.id, folder: home.id }, ctx)).note;
    expect(moved.folder).toBe(home.id);
    expect(note(store, plan.id)).toEqual({ ...before, folder: home.id });
    const out = (await worker["notes.update.v1"]({ id: plan.id, folder: null }, ctx)).note;
    expect(out.folder).toBeUndefined();
    const { folder: _folder, ...plain } = before;
    expect(note(store, plan.id)).toEqual(plain);
    expect("folder" in note(store, plan.id)).toBe(false);
    await expect(worker["notes.update.v1"]({ id: plan.id, folder: "f_gone" }, ctx)).rejects.toThrow("That folder is no longer there.");
    await expect(worker["notes.create.v1"]({ text: "x", folder: "f_gone" }, ctx)).rejects.toThrow("That folder is no longer there.");
  });

  it("an edit keeps the note in its folder", async () => {
    const { ctx, store, q3, plan } = await library();
    await worker["notes.update.v1"]({ id: plan.id, text: "# Plan\n\nchanged", pinned: true }, ctx);
    expect(note(store, plan.id).folder).toBe(q3.id);
  });

  it("moving a folder moves its notes: no note is rewritten, and they are found under the new place", async () => {
    const { ctx, store, calls, work, q3, home, plan } = await library();
    const before = note(store, plan.id);
    const noteWrites = () => calls.filter((c) => /^set/.test(c.op) && String(c.args.key).startsWith("note:")).length;
    const writes = noteWrites();
    const out = await worker["notes.folders.update.v1"]({ id: q3.id, parent: home.id }, ctx);
    expect(out.folder).toMatchObject({ id: q3.id, parent: home.id, path: "Home / Q3" });
    expect(noteWrites()).toBe(writes);
    expect(note(store, plan.id)).toEqual(before);
    expect(titles(await worker["notes.list.v1"]({ folder: home.id }, ctx))).toEqual(["Plan", "Shopping"]);
    expect(titles(await worker["notes.list.v1"]({ folder: work.id }, ctx))).toEqual(["Memo"]);
    // To the top, and a rename, by the same action.
    expect((await worker["notes.folders.update.v1"]({ id: q3.id, parent: null, name: "Quarter 3" }, ctx)).folder).toEqual({ id: q3.id, name: "Quarter 3", path: "Quarter 3", depth: 1 });
    await expect(worker["notes.folders.update.v1"]({ id: work.id, parent: work.id }, ctx)).rejects.toThrow("A folder cannot be moved into itself.");
  });

  it("deleting a folder sends its notes, and those of the folders inside it, to Trash", async () => {
    const { ctx, store, work, q3, plan, memo, shop, loose } = await library();
    const out = await worker["notes.folders.delete.v1"]({ id: work.id }, ctx);
    expect(out).toEqual({ deleted: true, folders: 2, trashed: 2 });
    expect(note(store, plan.id).trashedAt).toEqual(expect.any(Number));
    expect(note(store, memo.id).trashedAt).toEqual(expect.any(Number));
    // Everything else stays where it was.
    expect(note(store, shop.id).trashedAt).toBeUndefined();
    expect(note(store, loose.id).trashedAt).toBeUndefined();
    expect((await worker["notes.folders.list.v1"](undefined, ctx)).folders.map((f) => f.name)).toEqual(["Home"]);
    expect(titles(await worker["notes.trash.list.v1"](undefined, ctx))).toEqual(["Memo", "Plan"]);
    expect(titles(await worker["notes.list.v1"](undefined, ctx))).toEqual(["Loose", "Shopping"]);
    // Nothing is deleted for good: a note comes back out of Trash with its text and pin, in no folder.
    const back = await worker["notes.restore.v1"]({ id: memo.id }, ctx);
    expect(back.note).toMatchObject({ title: "Memo", pinned: true });
    expect(back.note.folder).toBeUndefined();
    expect(titles(await worker["notes.list.v1"](undefined, ctx))).toEqual(["Loose", "Memo", "Shopping"]);
    // Deleting it again changes nothing.
    expect(await worker["notes.folders.delete.v1"]({ id: q3.id }, ctx)).toEqual({ deleted: false, folders: 0, trashed: 0 });
  });

  it("a folder is only gone once its notes are in Trash: a failed move leaves the folder to try again", async () => {
    const { ctx, store, work, plan } = await library();
    const cap = ctx.cap;
    let fail = true;
    ctx.cap = (async (capability: string, op: string, args: { key?: string }) => {
      if (fail && /^set/.test(op) && args.key === `note:${plan.id}`) throw new Error("disk full");
      return cap(capability, op, args);
    }) as typeof ctx.cap;
    await expect(worker["notes.folders.delete.v1"]({ id: work.id }, ctx)).rejects.toThrow(/Not every note could be moved to Trash, so the folder was kept/);
    expect((await worker["notes.folders.list.v1"](undefined, ctx)).folders.map((f) => f.name)).toEqual(["Home", "Work", "Q3"]);
    fail = false;
    expect(await worker["notes.folders.delete.v1"]({ id: work.id }, ctx)).toMatchObject({ deleted: true, folders: 2 });
    expect(note(store, plan.id).trashedAt).toEqual(expect.any(Number));
  });

  it("refuses a write once the workspace has changed, and changes nothing", async () => {
    const { ctx, store, work } = await library();
    const before = JSON.stringify([...store]);
    for (const run of [
      () => worker["notes.folders.create.v1"]({ name: "New", expectedWorkspace: "local:other" }, ctx),
      () => worker["notes.folders.update.v1"]({ id: work.id, name: "Renamed", expectedWorkspace: "local:other" }, ctx),
      () => worker["notes.folders.delete.v1"]({ id: work.id, expectedWorkspace: "local:other" }, ctx),
    ]) await expect(run()).rejects.toThrow("Workspace changed; return to the original workspace to save.");
    expect(JSON.stringify([...store])).toBe(before);
  });

  it("tags and existing notes are untouched by folders", async () => {
    const { ctx, store } = fakeCtx();
    const old: Note = { id: "n_old1", text: "# Old\n\n#keep this", pinned: true, createdAt: 1, updatedAt: 2 };
    store.set("note:n_old1", structuredClone(old));
    const f = (await worker["notes.folders.create.v1"]({ name: "Box" }, ctx)).folder;
    await worker["notes.folders.update.v1"]({ id: f.id, name: "Crate" }, ctx);
    await worker["notes.folders.delete.v1"]({ id: f.id }, ctx);
    expect(store.get("note:n_old1")).toEqual(old);
    expect((await worker["notes.search.v1"]({ query: "#keep" }, ctx)).notes.map((n) => n.id)).toEqual(["n_old1"]);
  });

  it("deleting a folder in a large library reads it a window at a time and trashes only that folder's notes", async () => {
    const { ctx, store } = fakeCtx();
    const f = (await worker["notes.folders.create.v1"]({ name: "Big" }, ctx)).folder;
    for (let i = 0; i < 300; i++) {
      const id = `n_${String(i).padStart(4, "0")}`;
      store.set(`note:${id}`, { id, text: `note ${i}`, pinned: false, createdAt: i, updatedAt: i, ...(i % 3 === 0 ? { folder: f.id } : {}) });
    }
    expect(await worker["notes.folders.delete.v1"]({ id: f.id }, ctx)).toEqual({ deleted: true, folders: 1, trashed: 100 });
    expect([...store.values()].filter((n) => typeof (n as Note).trashedAt === "number")).toHaveLength(100);
  });
});

// Two windows (or a window and an agent) change the folders at once: each reads the one stored list, changes it and writes
// it. The write is a compare-and-set, read again when the list changed meanwhile, so neither change is lost.
describe("folders (worker): two writers at once", () => {
  /** `during` runs once, inside the first folder change, after it has read the list and before it writes it. */
  function racing(during: (ctx: ReturnType<typeof fakeCtx>["ctx"]) => Promise<void>) {
    const made = fakeCtx();
    const plain = made.ctx.cap.bind(made.ctx);
    const other = { ...made.ctx, cap: plain } as typeof made.ctx;
    let raced = false;
    made.ctx.cap = (async (c: string, op: string, args: { key?: string }) => {
      const out = await plain(c, op, args as never);
      if (!raced && op.startsWith("get") && args.key === "folders") { raced = true; await during(other); }
      return out;
    }) as typeof made.ctx.cap;
    return { ...made, other };
  }
  const names = async (ctx: ReturnType<typeof fakeCtx>["ctx"]) => (await worker["notes.folders.list.v1"](undefined, ctx)).folders.map((f) => f.name).sort();

  it("two folders made at the same moment are both kept", async () => {
    const { ctx } = racing(async (other) => { await worker["notes.folders.create.v1"]({ name: "Home" }, other); });
    await worker["notes.folders.create.v1"]({ name: "Work" }, ctx);
    expect(await names(ctx)).toEqual(["Home", "Work"]);
  });

  it("a rename and a new folder at the same moment are both kept; a name taken meanwhile is refused", async () => {
    const { ctx, other } = racing(async (o) => { await worker["notes.folders.create.v1"]({ name: "Home" }, o); });
    const work = (await worker["notes.folders.create.v1"]({ name: "Work" }, other)).folder;
    await worker["notes.folders.update.v1"]({ id: work.id, name: "Office" }, ctx);
    expect(await names(ctx)).toEqual(["Home", "Office"]);
    // the name it wanted was taken by the other writer between its read and its write: the rules are applied to the list as it is
    const b = racing(async (o) => { await worker["notes.folders.create.v1"]({ name: "Taxes" }, o); });
    await expect(worker["notes.folders.create.v1"]({ name: "Taxes" }, b.ctx)).rejects.toThrow();
    expect(await names(b.ctx)).toEqual(["Taxes"]);
  });

  it("a folder deleted while another is made keeps the new one", async () => {
    const { ctx, other } = racing(async (o) => { await worker["notes.folders.create.v1"]({ name: "Home" }, o); });
    const work = (await worker["notes.folders.create.v1"]({ name: "Work" }, other)).folder;
    expect(await worker["notes.folders.delete.v1"]({ id: work.id }, ctx)).toMatchObject({ deleted: true, folders: 1 });
    expect(await names(ctx)).toEqual(["Home"]);
  });

  it("a host without the conditional write still saves, one writer at a time", async () => {
    const made = fakeCtx();
    const plain = made.ctx.cap.bind(made.ctx);
    made.ctx.cap = (async (c: string, op: string, args: unknown) => { if (op === "compareExchangeMany") throw new Error("storage.kv has no operation compareExchangeMany"); return plain(c, op, args as never); }) as typeof made.ctx.cap;
    await worker["notes.folders.create.v1"]({ name: "Work" }, made.ctx);
    await worker["notes.folders.create.v1"]({ name: "Home" }, made.ctx);
    expect(await names(made.ctx)).toEqual(["Home", "Work"]);
  });
});
