// Agent's one deep copy, with the engine's `structuredClone` and in a worker of an older Mini, which had none.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { snapshot } from "../src/core/bot-import";
import { deepCopy } from "../src/core/copy";
import { DEFAULT_MEMORY_CONFIG, MemoryEngine } from "../src/core/memory";
import { MemoryKv } from "../src/core/store";

/** The kept line of the last change made to a note. */
async function lastEdit(kv: MemoryKv, id: string): Promise<{ id: string; before: { text: string } }> {
  for (const v of kv.data.values()) {
    const line = (v as { log?: { id: string; op: string; itemId: string; before?: { text: string } }[] }).log?.filter((l) => l.op === "edit" && l.itemId === id).at(-1);
    if (line?.before) return { id: line.id, before: line.before };
  }
  throw new Error("The change was not kept.");
}

afterEach(() => { vi.unstubAllGlobals(); });

for (const old of [false, true]) describe(old ? "in a worker of an older Mini" : "where the engine has its own copy", () => {
  const start = () => { if (old) vi.stubGlobal("structuredClone", undefined); };

  it("copies deeply, and keeps what JSON would lose or change", () => {
    start();
    const a: Record<string, unknown> = { gone: undefined, list: [1, undefined, { deep: true }], when: new Date(5), map: new Map([["k", { v: 1 }]]), set: new Set([1, 2]), big: 10n, nan: Number.NaN };
    a.self = a;
    const b = deepCopy(a);
    expect(b).not.toBe(a);
    expect(b.self).toBe(b);
    expect("gone" in b).toBe(true);
    expect(b.list).toEqual([1, undefined, { deep: true }]);
    expect((b.list as unknown[])[2]).not.toBe((a.list as unknown[])[2]);
    expect(b.when).toEqual(new Date(5));
    expect((b.map as Map<string, unknown>).get("k")).toEqual({ v: 1 });
    expect((b.map as Map<string, unknown>).get("k")).not.toBe((a.map as Map<string, unknown>).get("k"));
    expect(b.set).toEqual(new Set([1, 2]));
    expect([b.big, b.nan]).toEqual([10n, Number.NaN]);
  });

  it("refuses a function, and a stored key named __proto__ stays a key", () => {
    start();
    expect(() => deepCopy({ f: () => 1 })).toThrow();
    const b = deepCopy(JSON.parse('{"__proto__":{"x":1}}') as Record<string, unknown>);
    expect(Object.keys(b)).toEqual(["__proto__"]);
    expect(Object.getPrototypeOf(b)).toBe(Object.prototype);
  });

  it("memory saves, edits and undoes a note", async () => {
    start();
    const kv = new MemoryKv(), ctx = { workspace: "w1", chatId: "c1" };
    const e = new MemoryEngine({ kv, person: new MemoryKv(), config: DEFAULT_MEMORY_CONFIG, now: () => 1_700_000_000_000 });
    const saved = await e.save({ text: "The staging server is called Orion" }, ctx, { author: "person" });
    const id = saved.item?.id ?? "";
    const edited = await e.edit(id, "The staging server is called Vega", ctx);
    expect(edited.status).toBe("saved");
    expect((await e.items(ctx)).map((i) => i.text)).toEqual(["The staging server is called Vega"]);
    const entry = await lastEdit(kv, id);
    expect(entry.before.text).toBe("The staging server is called Orion");
    expect(await e.undo(entry.id, ctx)).toBe(true);
    expect((await e.items(ctx)).map((i) => i.text)).toEqual(["The staging server is called Orion"]);
  });

  it("a bot import takes a copy of what it replaces", () => {
    start();
    const cur = { id: "c1", title: "Bot", updatedAt: 3, botIdentity: { name: "Bot" } };
    const before = snapshot(cur as never) as { botIdentity?: { name: string } };
    cur.botIdentity.name = "Changed";
    expect(before.botIdentity?.name).toBe("Bot");
  });
});

it("nothing in Agent's core calls structuredClone but the one copy", () => {
  const root = join(import.meta.dirname, "../src/core");
  const calls = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f) && f !== "copy.ts")
    .flatMap((f) => readFileSync(join(root, f), "utf8").split("\n").flatMap((l, i) => (/\bstructuredClone\s*\(/.test(l) ? [`${f}:${i + 1}`] : [])));
  expect(calls, "Use deepCopy from core/copy.ts: a worker of an older Mini has no structuredClone.").toEqual([]);
});
