// Several engines write the same notes: a window's Memory sheet, a run in another window, a bot in the worker. Each has a
// queue of its own, so only storage can keep them apart. What one of them saved, corrected or forgot stays that way.
import { describe, expect, it } from "vitest";
import { MemoryEngine } from "../src/core/memory";
import { DEFAULT_MEMORY_CONFIG } from "../src/core/memory/config";
import { mergeShard } from "../src/core/memory/merge";
import { MemoryKv } from "../src/core/store";
import type { KvStore } from "../src/core/types";

const person = { author: "person" as const, source: { kind: "sheet" as const, at: 1 } };
const ctx = { workspace: "w1" };

/** The host's own store for what follows a person: it has no compare-and-swap. */
const plain = (kv: MemoryKv): KvStore => ({ get: (k) => kv.get(k), set: (k, v) => kv.set(k, v), delete: (k) => kv.delete(k) });

describe.each(["workspace", "person"] as const)("two writers of one memory (%s)", (scope) => {
  const setup = async () => {
    const kv = new MemoryKv(), own = new MemoryKv();
    const engine = () => new MemoryEngine({ kv, person: plain(own), config: { ...DEFAULT_MEMORY_CONFIG }, now: () => 1_000 });
    const [a, b] = [engine(), engine()];
    // Both have read what is there before either writes, as two open windows have.
    await Promise.all([a.items(ctx), b.items(ctx)]);
    const texts = async () => (await engine().items(ctx, { all: true })).filter((i) => i.status === "active").map((i) => i.text).sort();
    const raw = () => JSON.stringify([...kv.data, ...own.data]);
    return { a, b, texts, raw };
  };
  const say = (e: MemoryEngine, text: string) => e.save({ text, type: "fact", scope }, ctx, person as never);

  it("keeps every note that is saved at the same moment", async () => {
    const { a, b, texts } = await setup();
    const saved = await Promise.all([say(a, "The boiler was serviced in May"), say(b, "Ana's birthday is 4 June"), say(a, "The gate code changed"), say(b, "The van is blue")]);
    expect(saved.map((r) => r.status)).toEqual(["saved", "saved", "saved", "saved"]);
    expect(await texts()).toEqual(["Ana's birthday is 4 June", "The boiler was serviced in May", "The gate code changed", "The van is blue"].sort());
  });

  it("keeps a note forgotten while another writer saves one, and a correction beside it", async () => {
    const { a, b, texts } = await setup();
    const one = await say(a, "The boiler was serviced in May"), two = await say(a, "The van is blue");
    if (one.status === "refused" || two.status === "refused") throw new Error("not saved");
    await b.items(ctx);
    await Promise.all([a.forget(one.item?.id ?? "", ctx), say(b, "The gate code changed"), b.edit(two.item?.id ?? "", "The van is green", ctx)]);
    expect(await texts()).toEqual(["The gate code changed", "The van is green"]);
  });

  it("keeps a correction made while a finished task marks the same note as used", async () => {
    const { a, b, texts } = await setup();
    const id = (await say(a, "The van is blue")).item?.id ?? "";
    await b.items(ctx);
    await Promise.all([a.edit(id, "The van is green", ctx), b.noteUsed([id], ctx)]);
    expect(await texts()).toEqual(["The van is green"]);
    expect((await a.items(ctx))[0]?.uses).toBe(1);
  });

  it.each(["forgotten first", "corrected first"])("leaves no word of a note forgotten while another writer corrects it (%s)", async (order) => {
    const { a, b, texts, raw } = await setup();
    const id = (await say(a, "The spare key is under the pot")).item?.id ?? "";
    await b.items(ctx);
    const both = [() => a.forget(id, ctx), () => b.edit(id, "The spare key is at Ana's", ctx)];
    await Promise.all((order === "forgotten first" ? both : both.reverse()).map((go) => go()));
    if ((await texts()).length) await a.forget(id, ctx); // the correction came last: the note is there to forget
    expect(await texts()).toEqual([]);
    expect(raw()).not.toContain("spare key");
  });

  it("notes the same thing learned twice at once only once", async () => {
    const { a, b, texts } = await setup();
    await Promise.all([say(a, "The van is blue"), say(b, "The van is blue")]);
    expect(await texts()).toEqual(["The van is blue"]);
  });
});

it("keeps the line a removal is undone by when a write has to be made again", () => {
  const note = (id: string) => ({ id, type: "fact", text: `note ${id}`, status: "active" });
  const back = { id: "e1", at: 1, op: "back", itemId: "a", before: note("a") };
  // Stored already by the first try, and then another writer added a note.
  const out = mergeShard({ v: 2, items: [note("a")], log: [] }, { v: 2, items: [], log: [back] }, { v: 2, items: [note("b")], log: [back] });
  expect(out.items).toEqual([note("b")]);
  expect(out.log).toEqual([back]);
});
