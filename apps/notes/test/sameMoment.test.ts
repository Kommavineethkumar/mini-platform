// Two that write one note at the same moment: whoever read it first must not put the older words back. The fake storage lets the
// other one in right after the note is read, where the real one has the time a call to the host takes.
import { expect, it } from "vitest";
import worker from "../src/worker";
import type { Note } from "../src/core";
import { fakeCtx } from "./fake-ctx";

const AGENT = { kind: "agent", runId: "run_1", appId: "dev.mini.agent" };
type Ctx = ReturnType<typeof fakeCtx>["ctx"];

async function setup(text = "Trip") {
  const f = fakeCtx(), { id } = await worker["notes.create.v1"]({ text }, f.ctx);
  const note = () => f.store.get(`note:${id}`) as Note;
  /** The same storage, in which `other` happens once, right after note `id` was read. */
  const while_ = (other: () => unknown, actor: unknown = f.ctx.actor): Ctx => {
    let done = false;
    return { ...f.ctx, actor: actor as Ctx["actor"], cap: async (c: string, op: string, args: any) => {
      const r = await f.ctx.cap(c, op, args);
      if (!done && op.startsWith("get") && args.key === `note:${id}`) { done = true; await other(); }
      return r as never;
    } };
  };
  const typed = () => worker["notes.update.v1"]({ id, text: "Trip to Rome" }, f.ctx);
  const versions = async () => (await worker["notes.revisions.list.v1"]({ id }, f.ctx)).revisions.map((r) => r.text);
  return { ...f, id, note, while_, typed, versions };
}

it("a pin keeps the words saved at that moment", async () => {
  const t = await setup();
  const { note } = await worker["notes.update.v1"]({ id: t.id, pinned: true }, t.while_(t.typed));
  expect(note).toMatchObject({ text: "Trip to Rome", pinned: true });
  expect(t.note()).toMatchObject({ text: "Trip to Rome", pinned: true });
});

it("a mark for agents keeps them too", async () => {
  const t = await setup();
  await worker["notes.update.v1"]({ id: t.id, agentAccess: "read" }, t.while_(t.typed));
  expect(t.note()).toMatchObject({ text: "Trip to Rome", agentAccess: "read" });
});

it("a move to Trash takes them along", async () => {
  const t = await setup();
  await worker["notes.delete.v1"]({ id: t.id }, t.while_(t.typed));
  expect(t.note()).toMatchObject({ text: "Trip to Rome", trashedAt: expect.any(Number) });
});

it("a delete that names the note as it was leaves it alone then", async () => {
  const t = await setup(), was = t.note().updatedAt;
  await expect(worker["notes.delete.v1"]({ id: t.id, expectedUpdatedAt: was }, t.while_(t.typed))).rejects.toMatchObject({ code: "conflict" });
  expect(t.note().trashedAt).toBeUndefined();
});

it("an earlier version put back keeps them in History", async () => {
  const t = await setup();
  await worker["notes.update.v1"]({ id: t.id, text: "Trip to Oslo" }, t.ctx);
  const revisionId = (await worker["notes.revisions.list.v1"]({ id: t.id }, t.ctx)).revisions[0].id;
  await worker["notes.revisions.restore.v1"]({ id: t.id, revisionId }, t.while_(t.typed));
  expect(t.note().text).toBe("Trip");
  expect(await t.versions()).toContain("Trip to Rome");
});

it("text put in place of the note keeps them in History", async () => {
  const t = await setup();
  await worker["notes.update.v1"]({ id: t.id, text: "Trip, planned" }, t.while_(t.typed));
  expect(t.note().text).toBe("Trip, planned");
  expect(await t.versions()).toContain("Trip to Rome");
});

it("a note that never stands still says so and is left as it is", async () => {
  const t = await setup();
  let n = 0;
  const ctx = { ...t.ctx, cap: async (c: string, op: string, args: any) => {
    const r = await t.ctx.cap(c, op, args);
    if (op.startsWith("get") && args.key === `note:${t.id}`) t.store.set(`note:${t.id}`, { ...t.note(), text: `Trip ${++n}`, updatedAt: t.note().updatedAt + 1 });
    return r as never;
  } };
  await expect(worker["notes.update.v1"]({ id: t.id, pinned: true }, ctx)).rejects.toMatchObject({ code: "conflict" });
  expect(t.note()).toMatchObject({ text: `Trip ${n}`, pinned: false });
});

it("what the person wrote a moment ago is in History when an agent rewrites the note, and not for each line one adds", async () => {
  const t = await setup();
  await t.typed(); // keeps "Trip"; the next save of this burst would keep nothing
  await worker["notes.update.v1"]({ id: t.id, text: "Trip to Rome\n- tickets\n- hotel" }, t.ctx);
  const agent = { ...t.ctx, actor: AGENT as never };
  await worker["notes.update.v1"]({ id: t.id, text: "Trip to Rome\n- tickets\n- hotel\n- insurance" }, agent);
  expect(await t.versions()).toEqual(["Trip"]);
  await worker["notes.update.v1"]({ id: t.id, text: "Trip to Rome\n- hotel\n- boots" }, t.ctx);
  const { undo } = await worker["notes.update.v1"]({ id: t.id, text: "Rome\n- hotel" }, agent);
  expect((await t.versions())[0]).toBe("Trip to Rome\n- hotel\n- boots");
  expect(undo?.action).toBe("notes.revisions.restore.v1");
});
