// Daily and weekly digests (design 6.5), the pure half: which days and weeks are rolled, what a digest says, how a
// task leaves it again, and when recall prefers the tasks themselves.
import { describe, expect, it } from "vitest";
import { DAY_PARTS, DEFAULT_MEMORY_CONFIG, WEEK_PARTS, dayLabel, dayStart, dropParts, renderDigest, rollDigests, shadowed, weekStart, type MemoryItem, type Shard } from "../src/core/memory";
import { searchText } from "../src/core/memory/helpers";

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** Tuesday 14 November 2023, 00:00 UTC. */
const TUE = Date.UTC(2023, 10, 14);
const MON = TUE - DAY;
const cfg = DEFAULT_MEMORY_CONFIG;
let n = 0;
const newId = () => `d_${(n += 1)}`;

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
    expect(s.rolled).toEqual({ day: TUE, week: MON - 7 * DAY });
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

  it("leaves out tasks that only wait for a yes, tasks whose request was hidden, and other digests", () => {
    const s = shardOf(
      ep("Proposed from a flagged run", TUE + HOUR, { status: "proposed" }),
      ep("(hidden: looked like a credential)", TUE + 2 * HOUR),
      ep("A real task", TUE + 3 * HOUR),
      { ...ep("The staging server is called Orion", TUE + 4 * HOUR), type: "fact" },
    );
    const [d] = rollDigests(s, cfg, TUE + DAY + HOUR, newId);
    expect(d.digest!.parts.map((p) => p.text)).toEqual(["A real task"]);
    const again = shardOf(ep("Only proposed", TUE + HOUR, { status: "proposed" }));
    expect(rollDigests(again, cfg, TUE + DAY + HOUR, newId)).toEqual([]);
  });

  it("keeps a day's digest apart for each workspace and organisation the tasks came from", () => {
    const s = shardOf(ep("Mine", TUE + HOUR, { scope: "person", origin: { workspace: "W1" } }), ep("Work", TUE + 2 * HOUR, { scope: "person", origin: { workspace: "W2", org: "o1" } }));
    const made = rollDigests(s, cfg, TUE + DAY + HOUR, newId);
    expect(made.map((i) => [i.origin, i.digest!.parts.map((p) => p.text)])).toEqual([[{ workspace: "W1" }, ["Mine"]], [{ workspace: "W2", org: "o1" }, ["Work"]]]);
  });

  it("lists a bounded number of tasks, kept ones first, in short lines that fit an item", () => {
    const many = Array.from({ length: 20 }, (_, i) => ep(`Task number ${i + 1} ${"with a long request ".repeat(10)}`, TUE + (i + 1) * 60_000, { kept: i === 19 }));
    const s = shardOf(...many);
    const [d] = rollDigests(s, cfg, TUE + DAY + HOUR, newId);
    expect(d.digest!.parts).toHaveLength(DAY_PARTS);
    expect(d.digest!.parts.at(-1)!.id).toBe(many[19].id);
    expect(d.digest!.parts.every((p) => p.text.length <= 100)).toBe(true);
    expect(d.detail!.length).toBeLessThanOrEqual(400);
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
    expect(made.map((i) => i.digest!.period)).toEqual(["day", "day", "day", "week"]);
    expect(s.rolled).toEqual({ day: MON + 8 * DAY, week: MON });
  });

  it("holds a bounded number of tasks however busy the week was", () => {
    const s = shardOf(...Array.from({ length: 5 }, (_, d) => Array.from({ length: 10 }, (_, i) => ep(`Day ${d} task ${i}`, MON + d * DAY + (i + 1) * 60_000))).flat());
    const made = rollDigests(s, cfg, MON + 7 * DAY + HOUR, newId);
    const w = made.at(-1)!;
    expect(w.digest!.parts).toHaveLength(WEEK_PARTS);
    expect(w.digest!.parts.slice(0, 5).map((p) => p.text)).toEqual(["Day 0 task 0", "Day 1 task 0", "Day 2 task 0", "Day 3 task 0", "Day 4 task 0"]);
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
    expect(digests(s, "day").find((i) => i.digest!.from === MON)!.chats).toEqual(["c2"]);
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
    expect(w.digest!.parts.map((p) => p.chats)).toEqual([["c1"], ["c1"]]);
  });

  it("only detaches the chat when notes are kept on deleting it, and never empties a pinned digest", () => {
    const kept = rolled();
    dropParts(kept.s, { chat: "c2", forget: false });
    expect(digests(kept.s, "week")[0].detail).toBe("Draft the release notes; Plan the offsite; Check the staging deploy");
    expect(digests(kept.s, "week")[0].chats).toEqual(["c1"]);
    const pinned = rolled();
    digests(pinned.s, "week")[0].pinned = true;
    dropParts(pinned.s, { chat: "c2" });
    expect(digests(pinned.s, "week")[0].digest!.parts).toHaveLength(3);
    expect(digests(pinned.s, "day").find((i) => i.digest!.from === MON)!.detail).toBe("Draft the release notes");
    // Naming the task itself always works, pinned or not.
    dropParts(pinned.s, { ids: new Set([pinned.b.id]) });
    expect(digests(pinned.s, "week")[0].digest!.parts).toHaveLength(2);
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
