// A bot's history: every save keeps the settings as they were, the last ten of them, under a key that goes with the
// bot. These tests pin what a version holds, what the list says changed, how it stays small, and what Restore writes.
import { describe, expect, it } from "vitest";
import {
  BOT_HISTORY_MAX,
  BOT_HISTORY_MAX_BYTES,
  type BotVersion,
  appendBotVersion,
  botVersionOf,
  numberedVersions,
  readBotHistory,
  recordBotVersion,
  restorePatch,
  versionChanges,
  versionChangesLine,
  versionNumberAt,
  versionDiff,
  versionFacts,
} from "../src/core/bot-history";
import { K, MemoryKv, convKeys } from "../src/core/store";
import type { Conversation } from "../src/core/types";

const bot = (extra: Partial<Conversation> = {}): Conversation => ({
  id: "b1",
  title: "Scout",
  createdAt: 1,
  updatedAt: 1,
  history: [],
  items: [],
  bot: true,
  botRole: "Researcher",
  botInstructions: "Be brief.",
  botMode: "ask",
  ...extra,
} as Conversation);

const version = (at: number, extra: Partial<Conversation> = {}): BotVersion => botVersionOf(bot(extra), at);

describe("what a version holds", () => {
  it("keeps the name, who the bot is and how it behaves, as they were", () => {
    const v = version(50, { botIdentity: { tagline: "Finds things out", starters: ["What changed?"] }, botMaxSteps: 0, botSkills: ["notes"] });
    expect(v).toMatchObject({ at: 50, title: "Scout", settings: { botRole: "Researcher", botInstructions: "Be brief.", botMode: "ask", botMaxSteps: 0, botSkills: ["notes"], botIdentity: { tagline: "Finds things out", starters: ["What changed?"] } } });
  });

  it("does not keep the picture, schedules, triggers, handoffs or anything a run wrote", () => {
    const v = version(50, {
      botIdentity: { tagline: "T", look: { seed: "s", hue: 10, picture: true } },
      botTriggers: [{ id: "t1", kind: "event", label: "Deploys", enabled: true }],
      botHandoffs: [{ id: "h1", targetBotId: "b2", targetBotTitle: "Relay", on: "always" }],
      botHealth: { totalRuns: 3 },
    } as Partial<Conversation>);
    expect(v.settings.botIdentity?.look).toEqual({ seed: "s", hue: 10 });
    expect(Object.keys(v.settings)).not.toContain("botTriggers");
    expect(Object.keys(v.settings)).not.toContain("botHandoffs");
    expect(Object.keys(v.settings)).not.toContain("botHealth");
    expect(JSON.stringify(v)).not.toContain("picture");
  });

  it("is a copy: changing the bot afterwards does not change the version", () => {
    const c = bot({ botSkills: ["notes"] });
    const v = botVersionOf(c, 5);
    c.botSkills?.push("mail");
    expect(v.settings.botSkills).toEqual(["notes"]);
  });
});

describe("what the list says changed", () => {
  it("names each part in a person's words", () => {
    const older = version(1, { botIdentity: { tagline: "A" } });
    const newer = version(2, { title: "Scout 2", botInstructions: "Be thorough.", botPersona: "friendly", botIdentity: { tagline: "B", greeting: "Hello" }, botMaxSteps: 5, botAllowedActions: ["notes.create.v1"] });
    expect(versionChanges(older, newer)).toEqual(["name", "tagline", "first words", "instructions", "tone", "limits", "apps it may use"]);
  });

  it("says avatar for a change to the look, and one word for several limits", () => {
    const older = version(1, { botIdentity: { look: { seed: "a" } } });
    const newer = version(2, { botIdentity: { look: { seed: "a", hue: 200 } }, botMaxSteps: 3, botTokenBudget: 1000, botMaxRunsPerHour: 2, botCircuitThreshold: 4 });
    expect(versionChanges(older, newer)).toEqual(["avatar", "limits"]);
  });

  it("does not call it a new avatar when a save only writes down the look the bot already had", () => {
    // A bot with no look is drawn from its own id; the first profile save stores that id as the seed.
    const plain = botVersionOf(bot(), 1);
    const written = botVersionOf(bot({ botIdentity: { look: { seed: "b1" } } }), 2);
    expect(versionChanges(plain, written)).toEqual([]);
    expect(versionChanges(written, botVersionOf(bot({ botIdentity: { look: { seed: "b1", hue: 40 } } }), 3))).toEqual(["avatar"]);
    expect(versionChanges(written, botVersionOf(bot({ botIdentity: { look: { seed: "other" } } }), 3))).toEqual(["avatar"]);
  });

  it("reads as one plain sentence", () => {
    expect(versionChangesLine(["name"])).toBe("Changed the name");
    expect(versionChangesLine(["name", "tone"])).toBe("Changed the name and tone");
    expect(versionChangesLine(["name", "tone", "limits"])).toBe("Changed the name, tone and limits");
    expect(versionChangesLine([])).toBe("Nothing changed");
  });

  it("has nothing to compare the oldest kept version with", () => {
    expect(versionChanges(undefined, version(1))).toEqual([]);
  });
});

describe("keeping the list small", () => {
  it("keeps the newest ten, newest first", () => {
    let list: BotVersion[] = [];
    for (let i = 1; i <= BOT_HISTORY_MAX + 3; i++) list = appendBotVersion(list, version(i, { botRole: `Role ${i}` }));
    expect(list).toHaveLength(BOT_HISTORY_MAX);
    expect(list[0]?.at).toBe(BOT_HISTORY_MAX + 3);
    expect(list.at(-1)?.at).toBe(4);
  });

  it("does not add a version that is the same as the newest one", () => {
    const list = appendBotVersion([version(1)], version(2));
    expect(list.map((v) => v.at)).toEqual([1]);
  });

  it("drops the oldest versions before it grows past the size cap", () => {
    const big = "x".repeat(20_000);
    let list: BotVersion[] = [];
    for (let i = 1; i <= BOT_HISTORY_MAX; i++) list = appendBotVersion(list, version(i, { botInstructions: `${i}${big}`, botIdentity: { about: `${i}`, greeting: `${i}${big}` } }), 100_000);
    expect(new TextEncoder().encode(JSON.stringify(list)).length).toBeLessThanOrEqual(100_000);
    expect(list.length).toBeGreaterThan(0);
    expect(list.length).toBeLessThan(BOT_HISTORY_MAX);
    expect(list[0]?.at).toBe(BOT_HISTORY_MAX);
  });

  it("keeps nothing rather than write one version that is over the cap by itself", () => {
    expect(appendBotVersion([version(1)], version(2, { botInstructions: "y".repeat(5000) }), 2000)).toEqual([]);
  });

  it("has a cap well under the host's one mebibyte limit for a value", () => {
    expect(BOT_HISTORY_MAX_BYTES).toBeLessThanOrEqual(400_000);
  });
});

describe("recording a save", () => {
  it("starts history with the bot as it was, then the bot as saved", async () => {
    const kv = new MemoryKv();
    const before = bot({ updatedAt: 40 });
    const after = bot({ botInstructions: "Be thorough." });
    const list = await recordBotVersion(kv, "b1", before, after, 100);
    expect(list.map((v) => [v.at, v.settings.botInstructions])).toEqual([[100, "Be thorough."], [40, "Be brief."]]);
    expect(await readBotHistory(kv, "b1")).toEqual(list);
    expect(await kv.get(K.botHistory("b1"))).toEqual(list);
  });

  it("adds one version for the next save", async () => {
    const kv = new MemoryKv();
    await recordBotVersion(kv, "b1", bot({ updatedAt: 40 }), bot({ botRole: "Writer" }), 100);
    const list = await recordBotVersion(kv, "b1", bot({ botRole: "Writer" }), bot({ botRole: "Editor" }), 200);
    expect(list.map((v) => v.settings.botRole)).toEqual(["Editor", "Writer", "Researcher"]);
  });

  it("gives every version a moment of its own, so one can be picked out even when saves land in the same millisecond", async () => {
    const kv = new MemoryKv();
    await recordBotVersion(kv, "b1", bot({ updatedAt: 100 }), bot({ botRole: "Writer" }), 100);
    const list = await recordBotVersion(kv, "b1", bot({ botRole: "Writer" }), bot({ botRole: "Editor" }), 100);
    expect(list.map((v) => v.settings.botRole)).toEqual(["Editor", "Writer", "Researcher"]);
    expect(new Set(list.map((v) => v.at)).size).toBe(3);
    expect(list.map((v) => v.at)).toEqual([...list.map((v) => v.at)].sort((a, b) => b - a));
  });

  it("first keeps a change made somewhere history was not looking, so nothing is lost", async () => {
    const kv = new MemoryKv();
    await recordBotVersion(kv, "b1", bot({ updatedAt: 40 }), bot({ botRole: "Writer" }), 100);
    // The role became "Imported" by another route (a pack import, an older window), then a person saved again.
    const list = await recordBotVersion(kv, "b1", bot({ botRole: "Imported", updatedAt: 150 }), bot({ botRole: "Editor" }), 200);
    expect(list.map((v) => v.settings.botRole)).toEqual(["Editor", "Imported", "Writer", "Researcher"]);
  });

  it("adds nothing for a save that changed nothing history keeps", async () => {
    const kv = new MemoryKv();
    const first = await recordBotVersion(kv, "b1", bot({ updatedAt: 40 }), bot({ botRole: "Writer" }), 100);
    const again = await recordBotVersion(kv, "b1", bot({ botRole: "Writer" }), bot({ botRole: "Writer", botScheduleHint: "Every day at 09:00" }), 200);
    expect(again).toEqual(first);
  });

  it("marks a version that was made by restoring an older one", async () => {
    const kv = new MemoryKv();
    await recordBotVersion(kv, "b1", bot({ updatedAt: 40 }), bot({ botRole: "Writer" }), 100);
    const list = await recordBotVersion(kv, "b1", bot({ botRole: "Writer" }), bot(), 200, 40);
    expect(list[0]).toMatchObject({ at: 200, restoredFrom: 40 });
    expect(list[1]?.restoredFrom).toBeUndefined();
  });

  it("reads a damaged or foreign value as no history, never as a crash", async () => {
    const kv = new MemoryKv();
    await kv.set(K.botHistory("b1"), { not: "a list" });
    expect(await readBotHistory(kv, "b1")).toEqual([]);
    await kv.set(K.botHistory("b1"), [{ at: "soon" }, null, version(7)]);
    expect((await readBotHistory(kv, "b1")).map((v) => v.at)).toEqual([7]);
  });

  it("is deleted with the bot", () => {
    expect(convKeys("b1")).toContain(K.botHistory("b1"));
  });
});

describe("what Restore writes", () => {
  it("puts back every part the version holds and clears what it did not have", () => {
    const v = version(1, { botIdentity: { tagline: "Old" }, botPersona: "concise" });
    const patch = restorePatch(v, false);
    expect(patch).toMatchObject({ title: "Scout", titleSet: true, botRole: "Researcher", botInstructions: "Be brief.", botMode: "ask", botPersona: "concise", botIdentity: { tagline: "Old" } });
    // Named with no value, so the store clears them: the bot had no fallback model or step limit then.
    for (const k of ["botFallbackModel", "botMaxSteps", "botSkills", "botThinking"]) {
      expect(k in patch).toBe(true);
      expect((patch as Record<string, unknown>)[k]).toBeUndefined();
    }
    expect("botTriggers" in patch).toBe(false);
    expect("botHandoffs" in patch).toBe(false);
  });

  it("leaves the picture as the bot has it now", () => {
    const v = version(1, { botIdentity: { tagline: "Old", look: { seed: "s" } } });
    expect(restorePatch(v, true).botIdentity).toEqual({ tagline: "Old", look: { seed: "s", picture: true } });
    expect(restorePatch(v, false).botIdentity).toEqual({ tagline: "Old", look: { seed: "s" } });
    // A version with no identity at all still keeps the fact that the bot has a picture.
    expect(restorePatch(version(1), true).botIdentity).toEqual({ look: { picture: true } });
  });
});

describe("a version's number", () => {
  const role = (n: number) => version(n * 10, { botRole: `Role ${n}` });
  const withN = (v: BotVersion, n?: number): BotVersion => (n === undefined ? v : { ...v, n });

  it("makes the first save v1 and the next v2", () => {
    const first = appendBotVersion([], role(1));
    expect(first).toEqual([{ ...role(1), n: 1 }]);
    const both = appendBotVersion(first, role(2));
    expect(both.map((v) => v.n)).toEqual([2, 1]);
  });

  it("numbers a legacy list from the oldest kept, and writes the numbers at the next save", () => {
    const legacy = [role(3), role(2), role(1)];
    expect(numberedVersions(legacy).map((v) => v.n)).toEqual([3, 2, 1]);
    expect(appendBotVersion(legacy, role(4)).map((v) => v.n)).toEqual([4, 3, 2, 1]);
  });

  it("never reuses a number once old versions roll off", () => {
    let list: BotVersion[] = [];
    for (let i = 1; i <= 12; i++) list = appendBotVersion(list, role(i));
    expect(list).toHaveLength(BOT_HISTORY_MAX);
    expect(list[0]?.n).toBe(12);
    expect(list.at(-1)?.n).toBe(3);
  });

  it("keeps stored numbers and makes them strictly increasing", () => {
    const list = [withN(role(3), 7), withN(role(2), 7), withN(role(1), 2)];
    expect(numberedVersions(list).map((v) => v.n)).toEqual([8, 7, 2]);
  });

  it("counts a missing, non-number or non-integer number as missing", () => {
    const list = [withN(role(3), 1.5), { ...role(2), n: "4" as unknown as number }, role(1)];
    expect(numberedVersions(list).map((v) => v.n)).toEqual([3, 2, 1]);
  });

  it("gives the same bot no new version and no new number", () => {
    const list = appendBotVersion(appendBotVersion([], role(1)), role(2));
    expect(appendBotVersion(list, version(999, { botRole: "Role 2" }))).toEqual(list);
  });

  it("says the number of a kept version, and nothing for one that is not kept", () => {
    const list = [role(2), role(1)];
    expect(versionNumberAt(list, 10)).toBe(1);
    expect(versionNumberAt(list, 20)).toBe(2);
    expect(versionNumberAt(list, 15)).toBeUndefined();
  });

  it("numbers the first save's before and after 1 and 2", async () => {
    const kv = new MemoryKv();
    const list = await recordBotVersion(kv, "b1", bot({ updatedAt: 40 }), bot({ botRole: "Writer" }), 100);
    expect(list.map((v) => [v.settings.botRole, v.n])).toEqual([["Writer", 2], ["Researcher", 1]]);
  });

  it("leaves the number out of what Restore writes, and gives a restore the next number", async () => {
    const v = { ...role(1), n: 1 };
    expect(Object.keys(restorePatch(v, false))).not.toContain("n");
    const kv = new MemoryKv();
    await recordBotVersion(kv, "b1", bot({ updatedAt: 40 }), bot({ botRole: "Writer" }), 100);
    const list = await recordBotVersion(kv, "b1", bot({ botRole: "Writer", updatedAt: 100 }), bot({ botRole: "Researcher" }), 200, 40);
    expect(list[0]).toMatchObject({ n: 3, restoredFrom: 40 });
  });
});

describe("what a version removed and added, in plain words (AGT-43)", () => {
  it("gives the old text as Removed and the new as Added", () => {
    const older = version(1, { botInstructions: "Never send mail without asking." });
    const newer = version(2, { botInstructions: "Ask before sending." });
    expect(versionDiff(older, newer)).toEqual([{ label: "instructions", removed: ["Never send mail without asking."], added: ["Ask before sending."] }]);
  });

  it("names only the items of a list that came and went", () => {
    const older = version(1, { botSkills: ["notes", "mail"], botAllowedActions: ["notes.create.v1"] });
    const newer = version(2, { botSkills: ["notes", "files"], botAllowedActions: [] });
    expect(versionDiff(older, newer)).toEqual([
      { label: "skills", removed: ["mail"], added: ["files"] },
      { label: "apps it may use", removed: ["notes.create.v1"], added: [] },
    ]);
  });

  it("says limits, access and first words in words, and a setting first set has nothing removed", () => {
    const older = version(1, { botMode: "ask" });
    const newer = version(2, { botMode: "read", botMaxSteps: 7, botIdentity: { greeting: "Hello", starters: ["What changed?"] } });
    expect(versionDiff(older, newer)).toEqual([
      { label: "first words", removed: [], added: ["Greets with “Hello”", "Suggests “What changed?”"] },
      { label: "access", removed: ["Asks before acting"], added: ["Read only"] },
      { label: "limits", removed: [], added: ["At most 7 steps a run"] },
    ]);
  });

  it("a reordered list has neither, and the oldest version has no changes", () => {
    expect(versionDiff(version(1, { botSkills: ["a", "b"] }), version(2, { botSkills: ["b", "a"] }))).toEqual([{ label: "skills", removed: [], added: [] }]);
    expect(versionDiff(undefined, version(1))).toEqual([]);
  });

  it("lists everything a version holds, leaving out what it had nothing for", () => {
    const facts = versionFacts(version(1, { botIdentity: { tagline: "Finds things out" } }));
    expect(facts).toEqual([
      ["name", ["Scout"]],
      ["tagline", ["Finds things out"]],
      ["role", ["Researcher"]],
      ["instructions", ["Be brief."]],
      ["access", ["Asks before acting"]],
    ]);
  });
});
