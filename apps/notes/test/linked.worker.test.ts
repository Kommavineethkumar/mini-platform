// What Notes says a note is called, for links to it from other apps (developer/linked-items.md): titles alone, and to whom.
import { describe, expect, it } from "vitest";
import { teamCopyOf } from "../src/about/pageLinks";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

type Ctx = ReturnType<typeof fakeCtx>["ctx"];
const PERSON = { kind: "app", appId: "dev.mini.platform" }, AGENT = { kind: "agent", appId: "dev.mini.agent" };
const as = (ctx: Ctx, actor: unknown, more: object = {}) => ({ ...ctx, actor, ...more } as Ctx);
const create = async (ctx: Ctx, text: string) => (await worker["notes.create.v1"]({ text } as never, ctx)).note;
const ask = (ctx: Ctx, input: object) => worker["notes.linked.items.v1"](input, ctx);

describe("notes.linked.items.v1", () => {
  it("names a note by its title, and never says what is in it", async () => {
    const { ctx } = fakeCtx();
    const rent = await create(ctx, "Rent notes\nThe landlord is Sam."), other = await create(ctx, "Shopping\nrent a van");
    const c = as(ctx, PERSON);
    expect(await ask(c, { keys: [`mine:${rent.id}`, "mine:nope"] })).toEqual({ items: [{ key: `mine:${rent.id}`, title: "Rent notes", kind: "Note" }] });
    expect((await ask(c, { query: "rent" })).items.map((i) => i.title)).toEqual(["Rent notes"]);
    expect((await ask(as(ctx, AGENT, { task: "run" }), { keys: [`mine:${other.id}`] })).items).toHaveLength(1);
  });
  it("leaves out a note in Trash, and a key that is not one of its own kind", async () => {
    const { ctx } = fakeCtx();
    const n = await create(ctx, "Rent notes"), c = as(ctx, PERSON);
    expect(await ask(c, { keys: [n.id] })).toEqual({ items: [] });
    await worker["notes.delete.v1"]({ id: n.id }, ctx);
    expect(await ask(c, { keys: [`mine:${n.id}`] })).toEqual({ items: [] });
    expect(await ask(c, { query: "rent" })).toEqual({ items: [] });
  });
  it("names a team's note from this device's copy, until the person's access is taken away", async () => {
    const { ctx, store } = fakeCtx(), at = { account: "acc", org: "org", workspace: "ws1" }, copy = teamCopyOf(at);
    if (!copy) throw new Error("no copy");
    store.set(`${copy.entries}t1`, { value: { id: "t1", text: "Team rent plan\nx", pinned: false, createdAt: 1, updatedAt: 1 }, seq: 1 });
    store.set(`${copy.entries}t2`, { value: { id: "t2", text: "Rent gone", pinned: false, createdAt: 1, updatedAt: 1 }, tomb: true, seq: 2 });
    const c = as(ctx, PERSON, { context: at });
    const row = { key: "t1", title: "Team rent plan", kind: "Note", detail: "Team notes" };
    expect(await ask(c, { keys: ["t1", "t2"] })).toEqual({ items: [row] });
    expect(await ask(c, { query: "rent" })).toEqual({ items: [row] });
    store.set(copy.removed, true);
    expect(await ask(c, { keys: ["t1"] })).toEqual({ items: [] });
    expect(await ask(c, { query: "rent" })).toEqual({ items: [] });
  });
  it("refuses another app", async () => {
    const { ctx } = fakeCtx();
    await expect(ask(as(ctx, { kind: "app", appId: "dev.acme.spy" }), { query: "a" })).rejects.toMatchObject({ code: "forbidden" });
  });
});
