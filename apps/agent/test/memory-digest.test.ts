// Daily and weekly digests (design 6.5), the pure half: which days and weeks are rolled, what a digest says, how a
// task leaves it again, and when recall prefers the tasks themselves.
import { describe, expect, it } from "vitest";
import { DAY_PARTS, DEFAULT_MEMORY_CONFIG, MemoryEngine, WEEK_PARTS, dayLabel, dayStart, dropParts, renderDigest, readMemoryConfig, rollDigests, shadowed, weekStart, type MemoryConfig, type MemoryContext, type MemoryItem, type Shard, type Who } from "../src/core/memory";
import { searchText } from "../src/core/memory/helpers";
import { MemoryKv } from "../src/core/store";

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** Tuesday 14 November 2023, 00:00 UTC. */
const TUE = Date.UTC(2023, 10, 14);
const MON = TUE - DAY;
const cfg = DEFAULT_MEMORY_CONFIG;
const must = <T>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
let n = 0;
const newId = () => {
  n += 1;
  return `d_${n}`;
};

function ep(text: string, at: number, extra: Partial<MemoryItem> = {}): MemoryItem {
  n += 1;
  return {
    id: `e_${n}`, type: "episode", text, detail: "done", scope: "workspace", author: "agent", source: { kind: "run", at }, chats: ["c1"],
    origin: { workspace: "W1" }, createdAt: at, updatedAt: at, validFrom: at, uses: 0, importance: 3, status: "active", pinned: false, expiresAt: at + 30 * DAY,
    ...extra,
  } as MemoryItem;
}
const shardOf = (...items: MemoryItem[]): Shard => ({ v: 2, items, log: [] });
const digests = (s: Shard, period: "day" | "week") => s.items.filter((i) => i.digest?.period === period);

describe("days and weeks", () => {
  it("start where the person's calendar says, not where UTC does", () => {
    const lateTue = TUE + 22 * HOUR;
    expect(dayLabel(dayStart(lateTue))).toBe("2023-11-14");
    expect(dayLabel(dayStart(lateTue, 330), 330)).toBe("2023-11-15");
    expect(dayLabel(dayStart(TUE + HOUR, -480), -480)).toBe("2023-11-13");
    expect(dayStart(lateTue, 330)).toBe(TUE + DAY - 330 * 60_000);
  });

  it("put Monday first, and Sunday in the week before", () => {
    expect(weekStart(TUE + HOUR)).toBe(MON);
    expect(weekStart(MON)).toBe(MON);
    expect(weekStart(MON - 1)).toBe(MON - 7 * DAY);
    expect(dayLabel(weekStart(MON + 6 * DAY + 23 * HOUR))).toBe("2023-11-13");
  });
});

describe("rolling a finished day", () => {
  it("makes one digest of its tasks, in the order they were done, and leaves today alone", () => {
    const a = ep("Draft the release notes", TUE + 9 * HOUR);
    const b = ep("Check the staging deploy", TUE + 11 * HOUR, { chats: ["c2"] });
    const today = ep("Review the billing page", TUE + DAY + HOUR);
    const s = shardOf(today, b, a);
    const made = rollDigests(s, cfg, TUE + DAY + 2 * HOUR, newId);
    expect(made).toHaveLength(1);
    expect(s.items[0]).toBe(made[0]);
    expect(made[0]).toMatchObject({
      type: "episode", text: "Tasks on 2023-11-14", detail: "Draft the release notes; Check the staging deploy", scope: "workspace", author: "agent", status: "active",
      chats: ["c1", "c2"], origin: { workspace: "W1" }, expiresAt: TUE + DAY + cfg.keptDays * DAY,
      digest: { period: "day", from: TUE, to: TUE + DAY, parts: [{ id: a.id, chats: ["c1"], text: "Draft the release notes" }, { id: b.id, chats: ["c2"], text: "Check the staging deploy" }] },
    });
    expect(s.rolled).toEqual({ day: TUE + DAY, week: MON });
  });

  it("rolls each day once: nothing on the next sweep, and a digest the person forgot is not rebuilt", () => {
    const s = shardOf(ep("Draft the release notes", TUE + 9 * HOUR));
    const [d] = rollDigests(s, cfg, TUE + DAY + HOUR, newId);
    expect(rollDigests(s, cfg, TUE + DAY + 7 * HOUR, newId)).toEqual([]);
    s.items = s.items.filter((i) => i !== d);
    expect(rollDigests(s, cfg, TUE + 2 * DAY + HOUR, newId)).toEqual([]);
    expect(digests(s, "day")).toEqual([]);
  });

  it("catches up on every day missed, oldest first", () => {
    const s = shardOf(ep("Wednesday task", TUE + DAY + HOUR), ep("Tuesday task", TUE + HOUR));
    const made = rollDigests(s, cfg, TUE + 3 * DAY, newId);
    expect(made.map((i) => i.text)).toEqual(["Tasks on 2023-11-14", "Tasks on 2023-11-15"]);
    expect(s.items.slice(0, 2).map((i) => i.text)).toEqual(["Tasks on 2023-11-15", "Tasks on 2023-11-14"]);
  });

  it("uses the person's day when a time zone is given", () => {
    // 20:00 UTC on Tuesday is already Wednesday at +05:30.
    const s = shardOf(ep("Late evening task", TUE + 20 * HOUR));
    const made = rollDigests(s, cfg, TUE + DAY + 20 * HOUR, newId, 330);
    expect(made.map((i) => i.text)).toEqual(["Tasks on 2023-11-15"]);
  });

  it("never rolls a task twice when the time zone differs between two sweeps", () => {
    // The app's page knows the person's zone (+05:30); its worker may not, and rolls in UTC.
    const s = shardOf(ep("Evening task", TUE + 20 * HOUR), ep("Morning task", TUE + 3 * HOUR));
    const page = rollDigests(s, cfg, TUE + 19 * HOUR, newId, 330);
    expect(page.map((i) => [i.text, i.detail])).toEqual([["Tasks on 2023-11-14", "Morning task"]]);
    const worker = rollDigests(s, cfg, TUE + DAY + HOUR, newId, 0);
    expect(worker.map((i) => [i.text, i.detail])).toEqual([["Tasks on 2023-11-14", "Evening task"]]);
    expect(rollDigests(s, cfg, TUE + DAY + 20 * HOUR, newId, 330)).toEqual([]);
    const parts = s.items.flatMap((i) => i.digest?.parts ?? []).map((p) => p.text);
    expect(parts.sort()).toEqual(["Evening task", "Morning task"]);
  });

  it("leaves out tasks that only wait for a yes, tasks whose request was hidden, and other digests", () => {
    const s = shardOf(
      ep("Proposed from a flagged run", TUE + HOUR, { status: "proposed" }),
      ep("(hidden: looked like a credential)", TUE + 2 * HOUR),
      ep("A real task", TUE + 3 * HOUR),
      { ...ep("The staging server is called Orion", TUE + 4 * HOUR), type: "fact" },
    );
    const [d] = rollDigests(s, cfg, TUE + DAY + HOUR, newId);
    expect(d.digest?.parts.map((p) => p.text)).toEqual(["A real task"]);
    const again = shardOf(ep("Only proposed", TUE + HOUR, { status: "proposed" }));
    expect(rollDigests(again, cfg, TUE + DAY + HOUR, newId)).toEqual([]);
  });

  it("keeps a day's digest apart for each workspace and organisation the tasks came from", () => {
    const s = shardOf(ep("Mine", TUE + HOUR, { scope: "person", origin: { workspace: "W1" } }), ep("Work", TUE + 2 * HOUR, { scope: "person", origin: { workspace: "W2", org: "o1" } }));
    const made = rollDigests(s, cfg, TUE + DAY + HOUR, newId);
    expect(made.map((i) => [i.origin, i.digest?.parts.map((p) => p.text)])).toEqual([[{ workspace: "W1" }, ["Mine"]], [{ workspace: "W2", org: "o1" }, ["Work"]]]);
  });

  it("lists a bounded number of tasks, kept ones first, in short lines that fit an item", () => {
    const many = Array.from({ length: 20 }, (_, i) => ep(`Task number ${i + 1} ${"with a long request ".repeat(10)}`, TUE + (i + 1) * 60_000, { kept: i === 19 }));
    const s = shardOf(...many);
    const [d] = rollDigests(s, cfg, TUE + DAY + HOUR, newId);
    expect(d.digest?.parts).toHaveLength(DAY_PARTS);
    expect(d.digest?.parts.at(-1)?.id).toBe(many[19].id);
    expect(d.digest?.parts.every((p) => p.text.length <= 100)).toBe(true);
    expect(d.detail?.length).toBeLessThanOrEqual(400);
    expect(d.detail).toMatch(/\+\d+ more$/);
    expect(d.kept).toBeUndefined();
  });
});

describe("rolling a finished week", () => {
  const week = () => shardOf(ep("Monday one", MON + HOUR), ep("Monday two", MON + 2 * HOUR), ep("Tuesday one", TUE + HOUR), ep("Thursday one", TUE + 2 * DAY + HOUR));

  it("waits for the week to end, then takes one task from each day in turn", () => {
    const s = week();
    rollDigests(s, cfg, TUE + 4 * DAY, newId);
    expect(digests(s, "day")).toHaveLength(3);
    expect(digests(s, "week")).toEqual([]);
    const made = rollDigests(s, cfg, MON + 7 * DAY + HOUR, newId);
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ text: "Tasks in the week of 2023-11-13", detail: "Monday one; Tuesday one; Thursday one; Monday two", expiresAt: MON + 7 * DAY + cfg.digestWeeklyDays * DAY, digest: { period: "week", from: MON, to: MON + 7 * DAY } });
    expect(rollDigests(s, cfg, MON + 8 * DAY, newId)).toEqual([]);
  });

  it("rolls the days and the week together when nothing ran in between", () => {
    const s = week();
    const made = rollDigests(s, cfg, MON + 9 * DAY, newId);
    expect(made.map((i) => i.digest?.period)).toEqual(["day", "day", "day", "week"]);
    expect(s.rolled).toEqual({ day: MON + 9 * DAY, week: MON + 7 * DAY });
  });

  it("holds a bounded number of tasks however busy the week was", () => {
    const s = shardOf(...Array.from({ length: 5 }, (_, d) => Array.from({ length: 10 }, (_, i) => ep(`Day ${d} task ${i}`, MON + d * DAY + (i + 1) * 60_000))).flat());
    const made = rollDigests(s, cfg, MON + 7 * DAY + HOUR, newId);
    const w = must(made.at(-1), "last digest");
    expect(w.digest?.parts).toHaveLength(WEEK_PARTS);
    expect(w.digest?.parts.slice(0, 5).map((p) => p.text)).toEqual(["Day 0 task 0", "Day 1 task 0", "Day 2 task 0", "Day 3 task 0", "Day 4 task 0"]);
  });
});

describe("taking a task back out", () => {
  const rolled = () => {
    const a = ep("Draft the release notes", MON + HOUR);
    const b = ep("Check the staging deploy", MON + 2 * HOUR, { chats: ["c2"] });
    const c = ep("Plan the offsite", TUE + HOUR, { chats: ["c1", "c2"] });
    const s = shardOf(a, b, c);
    rollDigests(s, cfg, MON + 7 * DAY + HOUR, newId);
    for (const d of s.items.filter((i) => i.digest)) s.log.push({ id: newId(), at: 0, op: "digest", itemId: d.id, by: "agent" });
    return { s, a, b, c };
  };

  it("rewrites every digest that named it, so its words are gone from the day and the week", () => {
    const { s, a } = rolled();
    expect(dropParts(s, { ids: new Set([a.id]) })).toBe(true);
    const texts = s.items.filter((i) => i.digest).map((i) => `${i.text}: ${i.detail}`);
    expect(texts).toEqual(["Tasks in the week of 2023-11-13: Plan the offsite; Check the staging deploy", "Tasks on 2023-11-14: Plan the offsite", "Tasks on 2023-11-13: Check the staging deploy"]);
    expect(JSON.stringify(s.items.filter((i) => i.digest))).not.toContain("release notes");
    expect(digests(s, "day").find((i) => i.digest?.from === MON)?.chats).toEqual(["c2"]);
    expect(dropParts(s, { ids: new Set(["nothing"]) })).toBe(false);
  });

  it("deletes a digest left with nothing in it, and its history", () => {
    const { s, c } = rolled();
    dropParts(s, { ids: new Set([c.id]) });
    expect(digests(s, "day").map((i) => i.text)).toEqual(["Tasks on 2023-11-13"]);
    expect(s.log).toHaveLength(2);
    expect(s.log.every((e) => s.items.some((i) => i.id === e.itemId))).toBe(true);
  });

  it("forgets what only a deleted chat did, and lets go of what another chat also did", () => {
    const { s } = rolled();
    expect(dropParts(s, { chat: "c2" })).toBe(true);
    const w = digests(s, "week")[0];
    expect(w.detail).toBe("Draft the release notes; Plan the offsite");
    expect(w.chats).toEqual(["c1"]);
    expect(w.digest?.parts.map((p) => p.chats)).toEqual([["c1"], ["c1"]]);
  });

  it("only detaches the chat when notes are kept on deleting it, and never empties a pinned digest", () => {
    const kept = rolled();
    dropParts(kept.s, { chat: "c2", forget: false });
    expect(digests(kept.s, "week")[0].detail).toBe("Draft the release notes; Plan the offsite; Check the staging deploy");
    expect(digests(kept.s, "week")[0].chats).toEqual(["c1"]);
    const pinned = rolled();
    digests(pinned.s, "week")[0].pinned = true;
    dropParts(pinned.s, { chat: "c2" });
    expect(digests(pinned.s, "week")[0].digest?.parts).toHaveLength(3);
    expect(digests(pinned.s, "day").find((i) => i.digest?.from === MON)?.detail).toBe("Draft the release notes");
    // Naming the task itself always works, pinned or not.
    dropParts(pinned.s, { ids: new Set([pinned.b.id]) });
    expect(digests(pinned.s, "week")[0].digest?.parts).toHaveLength(2);
  });
});

describe("what recall reads", () => {
  it("finds a digest by any task in it, even past where its detail line was cut", () => {
    const d = { period: "day" as const, from: TUE, to: TUE + DAY, parts: Array.from({ length: 12 }, (_, i) => ({ id: `e${i}`, chats: [], text: `Task ${i} ${"padding words here ".repeat(4)}${i === 11 ? "zanzibar" : ""}` })) };
    const r = renderDigest(d);
    expect(r.detail).not.toContain("zanzibar");
    expect(searchText({ type: "episode", ...r, digest: d })).toContain("zanzibar");
  });

  it("leaves a digest out while the tasks themselves still say it, and brings it in once they lapse", () => {
    const a = ep("Draft the release notes", MON + HOUR);
    const b = ep("Plan the offsite", TUE + HOUR);
    const s = shardOf(a, b);
    rollDigests(s, cfg, MON + 7 * DAY + HOUR, newId);
    const ids = (set: Set<string>) => s.items.filter((i) => set.has(i.id)).map((i) => i.text).sort();
    expect(ids(shadowed(s.items))).toEqual(["Tasks in the week of 2023-11-13", "Tasks on 2023-11-13", "Tasks on 2023-11-14"]);
    // One task lapses: its day now answers for it; the week is still covered by the days.
    const lapsed = s.items.filter((i) => i !== a);
    expect(ids(shadowed(lapsed))).toEqual(["Tasks in the week of 2023-11-13", "Tasks on 2023-11-14"]);
    // The daily digests lapse too: the week is all that is left.
    expect(ids(shadowed(lapsed.filter((i) => i.digest?.period !== "day" && i !== b)))).toEqual([]);
  });
});

// ---------------------------------------------------------------- in the engine

const person: Who = { author: "person" };

function make(o: { config?: Partial<MemoryConfig>; tz?: number; start?: number } = {}) {
  const kv = new MemoryKv();
  let t = o.start ?? TUE + 10 * HOUR;
  const e = new MemoryEngine({ kv, person: new MemoryKv(), config: { ...DEFAULT_MEMORY_CONFIG, ...o.config }, now: () => t, tz: o.tz });
  const ctx: MemoryContext = { workspace: "W1", chatId: "c1" };
  const task = (prompt: string, runId: string, chatId = "c1") => e.recordTask({ prompt, outcome: "Done", runId, chatId }, ctx);
  const rolled = async (period?: "day" | "week") => (await e.items(ctx)).filter((i) => i.digest && (!period || i.digest.period === period));
  const found = async (q: string) => (await e.recall(q, ctx)).map((h) => h.item.text);
  return { e, kv, ctx, task, rolled, found, advance: (days: number) => { t += days * DAY; } };
}

describe("digests in the engine", () => {
  it("rolls yesterday's tasks the next day, once, and writes it in the change log", async () => {
    const m = make();
    await m.task("Draft the release notes for Orion", "r1");
    await m.task("Check the staging deploy", "r2", "c2");
    expect(await m.rolled()).toEqual([]);
    m.advance(1);
    expect((await m.rolled()).map((i) => [i.text, i.detail, i.chats])).toEqual([["Tasks on 2023-11-14", "Draft the release notes for Orion; Check the staging deploy", ["c1", "c2"]]]);
    const stored = (await m.kv.get("mem2.ws")) as Shard;
    expect(stored.rolled).toEqual({ day: TUE + DAY, week: MON });
    expect(stored.log.filter((x) => x.op === "digest").map((x) => x.itemId)).toEqual((await m.rolled()).map((i) => i.id));
    m.advance(0.5);
    expect(await m.rolled()).toHaveLength(1);
  });

  it("answers from the task while it lasts, from the day once it has lapsed, and from the week after that", async () => {
    const m = make();
    await m.task("Draft the release notes for Orion", "r1");
    m.advance(1);
    expect(await m.found("release notes")).toEqual(["Draft the release notes for Orion"]);
    m.advance(31);
    expect(await m.found("release notes")).toEqual(["Tasks on 2023-11-14"]);
    m.advance(60);
    expect((await m.rolled()).map((i) => i.digest?.period)).toEqual(["week"]);
    expect(await m.found("release notes")).toEqual(["Tasks in the week of 2023-11-13"]);
    m.advance(300);
    expect(await m.found("release notes")).toEqual([]);
  });

  it("ends the day where the person's clock does", async () => {
    const m = make({ tz: 330, start: TUE + 20 * HOUR });
    await m.task("Late evening task", "r1");
    m.advance(1);
    expect((await m.rolled()).map((i) => i.text)).toEqual(["Tasks on 2023-11-15"]);
  });

  it("forgetting a task takes it out of every digest, by id, by its words, or by undoing it", async () => {
    const m = make();
    const a = await m.task("Draft the release notes for Orion", "r1");
    const b = await m.task("Check the staging deploy", "r2");
    await m.task("Plan the offsite in Lisbon", "r3");
    m.advance(7);
    expect((await m.rolled()).map((i) => i.digest?.parts.length)).toEqual([3, 3]);
    await m.e.remove(must(a.item, "item").id, m.ctx);
    expect((await m.rolled()).map((i) => i.detail)).toEqual(["Check the staging deploy; Plan the offsite in Lisbon", "Check the staging deploy; Plan the offsite in Lisbon"]);
    expect((await m.e.forget("Plan the offsite in Lisbon", m.ctx)).removed).toHaveLength(1);
    expect(await m.e.undo(must(b.undo, "undo token"), m.ctx)).toBe(true);
    expect(await m.rolled()).toEqual([]);
    expect(JSON.stringify(await m.kv.get("mem2.ws"))).not.toMatch(/release notes|staging deploy|Lisbon/);
  });

  it("deleting a chat takes what only it did out of the digests, and keeps a task the person pinned", async () => {
    const m = make();
    await m.task("Draft the release notes for Orion", "r1", "c1");
    const pinned = await m.task("Check the staging deploy", "r2", "c2");
    await m.task("Plan the offsite in Lisbon", "r3", "c2");
    m.advance(1);
    await m.e.pin(must(pinned.item, "item").id, true, m.ctx);
    const res = await m.e.forgetChat("c2", m.ctx);
    expect(res.forgotten.map((i) => i.text)).toEqual(["Plan the offsite in Lisbon"]);
    expect((await m.rolled()).map((i) => [i.detail, i.chats])).toEqual([["Draft the release notes for Orion; Check the staging deploy", ["c1"]]]);
    expect((await m.e.learnedFrom("c1", m.ctx)).map((i) => i.text)).toEqual(["Draft the release notes for Orion"]);
    await m.e.forgetChat("c1", m.ctx, { forget: false });
    expect((await m.rolled())[0].digest?.parts).toHaveLength(2);
    expect((await m.rolled())[0].chats).toEqual([]);
  });

  it("deletes a digest when the chat behind all of it is deleted", async () => {
    const m = make();
    await m.task("Draft the release notes for Orion", "r1", "c9");
    m.advance(8);
    expect(await m.rolled()).toHaveLength(2);
    await m.e.forgetChat("c9", m.ctx);
    expect(await m.e.items(m.ctx, { all: true })).toEqual([]);
  });

  it("a run that finishes again the next day moves to that day's digest", async () => {
    const m = make();
    await m.task("Draft the release notes for Orion", "r1");
    m.advance(1);
    expect(await m.rolled()).toHaveLength(1);
    await m.task("Draft the release notes for Orion, second pass", "r1");
    expect(await m.rolled()).toEqual([]);
    m.advance(1);
    expect((await m.rolled()).map((i) => [i.text, i.detail])).toEqual([["Tasks on 2023-11-15", "Draft the release notes for Orion, second pass"]]);
  });

  it("a digest cannot be edited, kept longer or moved, and one the person forgets stays forgotten", async () => {
    const m = make();
    const a = await m.task("Draft the release notes for Orion", "r1");
    await m.task("Check the staging deploy", "r2");
    m.advance(1);
    const [d] = await m.rolled();
    expect(await m.e.edit(d.id, "Something else entirely", m.ctx)).toMatchObject({ status: "refused", code: "invalid" });
    expect(await m.e.keep(d.id, true, m.ctx)).toBe(false);
    expect(await m.e.move(d.id, "chat", m.ctx)).toMatchObject({ status: "refused", code: "invalid" });
    // Moving a task somewhere narrower takes its line with it.
    expect(await m.e.move(must(a.item, "item").id, "chat", m.ctx)).toMatchObject({ status: "saved" });
    expect((await m.rolled()).map((i) => [i.scope, i.detail]).sort()).toEqual([["chat", "Draft the release notes for Orion"], ["workspace", "Check the staging deploy"]]);
    await m.e.remove(d.id, m.ctx);
    m.advance(0.5);
    expect((await m.rolled()).map((i) => i.scope)).toEqual(["chat"]);
    expect((await m.e.items(m.ctx)).filter((i) => !i.digest).map((i) => i.text).sort()).toEqual(["Check the staging deploy", "Draft the release notes for Orion"]);
  });

  it("does not take room from notes, and is not made at all when the setting is off", async () => {
    const m = make({ config: { maxItemsPerScope: 2 } });
    await m.task("Draft the release notes for Orion", "r1");
    await m.task("Check the staging deploy", "r2");
    m.advance(31);
    expect((await m.e.items(m.ctx)).map((i) => i.digest?.period).sort()).toEqual(["day", "week"]);
    expect((await m.e.save({ text: "The staging server is called Orion", scope: "workspace" }, m.ctx, person)).status).toBe("saved");
    expect((await m.e.save({ text: "Deploys happen on Thursday mornings", scope: "workspace" }, m.ctx, person)).status).toBe("saved");
    expect(await m.e.save({ text: "The cafeteria closes at three on Fridays", scope: "workspace" }, m.ctx, person)).toMatchObject({ status: "refused", code: "limit" });

    const off = make({ config: { digests: false } });
    await off.task("Draft the release notes for Orion", "r1");
    off.advance(8);
    expect(await off.rolled()).toEqual([]);
    off.advance(30);
    expect(await off.e.items(off.ctx, { all: true })).toEqual([]);
  });

  it("reads the two digest settings, and keeps a weekly digest at least a week and at most ten years", () => {
    expect(readMemoryConfig({})).toMatchObject({ digests: true, digestWeeklyDays: DEFAULT_MEMORY_CONFIG.digestWeeklyDays });
    expect(readMemoryConfig({ memoryDigests: false, memoryDigestWeeklyDays: 30 })).toMatchObject({ digests: false, digestWeeklyDays: 30 });
    expect(readMemoryConfig({ memoryDigestWeeklyDays: 1 }).digestWeeklyDays).toBe(7);
    expect(readMemoryConfig({ memoryDigestWeeklyDays: 99_999 }).digestWeeklyDays).toBe(3650);
    expect(readMemoryConfig({ memoryDigests: "no", memoryDigestWeeklyDays: "long" })).toMatchObject({ digests: true, digestWeeklyDays: DEFAULT_MEMORY_CONFIG.digestWeeklyDays });
  });
});
