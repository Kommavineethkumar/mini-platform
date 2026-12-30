// What a note says is often one number or one letter, and what a person asks may be in a script without spaces.
import { describe, expect, it } from "vitest";
import { MemoryEngine } from "../src/core/memory";
import { DEFAULT_MEMORY_CONFIG } from "../src/core/memory/config";
import { relate } from "../src/core/memory/slots";
import { MemoryKv } from "../src/core/store";

const ctx = { workspace: "w1" };
const engine = () => new MemoryEngine({ kv: new MemoryKv(), config: { ...DEFAULT_MEMORY_CONFIG }, now: () => 1_000 });

describe("a note whose whole value is a number or a letter", () => {
  it.each([
    ["My parking spot is 7", "My parking spot is 9"],
    ["Ana is in team B", "Ana is in team C"],
    ["The gate code for the summer house in Goa is 4412", "The gate code for the summer house in Goa is 9031"],
  ])("“%s” is not said again by “%s”", async (old, fresh) => {
    const e = engine();
    await e.save({ text: old }, ctx, { author: "person" });
    const r = await e.save({ text: fresh }, ctx, { author: "person" });
    expect(r.status).toBe("saved");
    // Both are there and marked as disagreeing, so the person is asked which one holds.
    const notes = await e.items(ctx);
    expect(notes.map((i) => i.text).sort()).toEqual([old, fresh].sort());
    expect(notes.every((i) => i.conflictWith?.length === 1)).toBe(true);
  });

  it("takes the place of the old one when it says that it changed", async () => {
    const e = engine();
    await e.save({ text: "My parking spot is 7" }, ctx, { author: "person" });
    await e.save({ text: "My parking spot is now 9" }, ctx, { author: "person" });
    expect((await e.items(ctx)).map((i) => i.text)).toEqual(["My parking spot is now 9"]);
  });

  it("is still the same note when only the writing differs", () => {
    for (const [a, b] of [["The rent for the flat in Leeds is 1,200 a month", "The rent for the flat in Leeds is 1,200 a month."], ["Ana is in team B", "Ana is in Team B"], ["Ana's car is blue", "Anas car is blue"], ["Lunch is at 12", "Lunch is at 12!"]] as const) expect(relate(b, a).relation, b).toBe("same");
  });
});

describe("recall in scripts that put no space between words", () => {
  it.each([
    ["我喜欢咖啡", "你知道我喝不喝咖啡吗"],
    ["私は大阪に住んでいます", "大阪"],
    ["저는 매운 음식을 못 먹어요", "음식"],
    ["ฉันแพ้ถั่วลิสง", "ถั่วลิสง"],
    ["मुझे चाय पसंद है", "चाय"],
  ])("finds “%s” for “%s”", async (note, question) => {
    const e = engine();
    for (const text of [note, "Backups run on Sunday", "会议在星期五"]) await e.save({ text }, ctx, { author: "person" });
    expect((await e.recall(question, ctx)).map((h) => h.item.text)).toEqual([note]);
  });
});
