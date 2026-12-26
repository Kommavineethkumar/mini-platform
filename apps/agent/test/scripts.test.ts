// Words of scripts whose vowel signs are characters of their own (Hindi, Tamil, Thai): cut at each sign, they find nothing.
import { describe, expect, it } from "vitest";
import { MemoryEngine, readMemoryConfig, type Who } from "../src/core/memory";
import { recall } from "../src/core/memory/actions";
import { words, wordsIn } from "../src/core/memory/text";
import { askedApps, searchApps } from "../src/core/search-apps";
import { MemoryKv, questionWords } from "../src/core/store";
import { normTag, taskHasTag } from "../src/core/work";
import { installedActions } from "./harness-eval/tasks/world";

const RENT = "मकान मालिक को किराया देना", GIFT = "அம்மாவுக்கு பிறந்தநாள் பரிசு", ELSE = "कल मौसम अच्छा था";
const person: Who = { author: "person" }, CTX = { workspace: "w", chatId: "c1" };

describe("words in every script", () => {
  it("are whole, with their vowel signs", () => {
    expect(wordsIn("किराया, 12000 (மார்ச்) ❤️ rent's")).toEqual(["किराया", "12000", "மார்ச்", "rent", "s"]);
    expect(words(RENT)).toEqual(["मकान", "मालिक", "को", "किराया", "देना"]);
    // The same word written with and without a joiner.
    expect(wordsIn("क्‍या")).toEqual(wordsIn("क्या"));
    expect(questionWords("किराया कब दिया?")).toEqual(["किराया", "कब", "दिया"]);
    expect([normTag("#किराया"), taskHasTag({ title: "Pay #किराया" }, "किराया")]).toEqual(["किराया", true]);
  });
  it.each([["Hindi", "किराया कितना है", RENT], ["Tamil", "பரிசு என்ன", GIFT]])("find a note in memory in %s", async (_language, query, note) => {
    const e = new MemoryEngine({ kv: new MemoryKv(), person: new MemoryKv(), config: readMemoryConfig({}) });
    for (const text of [ELSE, RENT, GIFT]) await e.save({ text }, CTX, person);
    const found = await recall(e, { query }, { who: person, ctx: CTX } as never) as { items: { text: string }[] };
    expect(found.items[0]?.text).toBe(note);
  });
  it.each([["Hindi", "किराया", RENT], ["Tamil", "பரிசு", GIFT]])("find a note across apps in %s", async (_language, question, note) => {
    const asked = askedApps({ question, apps: ["notes"] });
    if (!asked) throw new Error("nothing asked");
    const real = installedActions();
    const ask = async (a: { id: string }) => ({ is: "ok" as const, output: a.id === "notes.search.v1" ? { notes: [ELSE, RENT, GIFT].map((text, i) => ({ id: `n${i}`, title: text, text, updatedAt: 1 })) } : {} });
    expect((await searchApps(asked, { offered: real, installed: real, ask, now: Date.UTC(2026, 2, 12) })).things[0]?.title).toBe(note);
  });
});
