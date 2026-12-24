// What changed since you last read a shared note: the rules (src/since/model.ts) and what this device keeps (src/since/marks.ts).
import { afterEach, describe, expect, it, vi } from "vitest";
import { createReadMarks, marksPrefix } from "../src/since/marks";
import { MARKS_KEPT, TEXTS_KEPT, changedSince, markOf, overKept, readMark, sinceRows, sinceSentence, sumOf, wroteBy, type ReadMark, type SharedRow } from "../src/since/model";

const row = (text: string, seq: number, by = "usr_priya", at = 1000): SharedRow => ({ seq, by, at, value: { text, updatedAt: at } });

describe("changed since it was read", () => {
  const mark = markOf(row("One", 3), 5);
  it("counts a teammate's newer words and nothing else", () => {
    expect(changedSince(mark, row("Two", 4), "usr_me")).toBe(true);
    expect(changedSince(mark, row("Two", 4, "usr_me"), "usr_me")).toBe(false);
    // A pin or another kind writes the entry again with the same words.
    expect(changedSince(mark, row("One", 4), "usr_me")).toBe(false);
    // The room as this device last had it, before it is back online.
    expect(changedSince(mark, row("Zero", 2), "usr_me")).toBe(false);
    expect(changedSince(mark, { ...row("Two", 4), pending: true }, "usr_me")).toBe(false);
    expect(changedSince(undefined, row("Two", 4), "usr_me")).toBe(false);
    expect(changedSince(mark, undefined, "usr_me")).toBe(false);
  });
  it("still tells a change after the text was let go", () => {
    const { text: _text, ...bare } = mark;
    expect(changedSince(bare, row("Two", 4), "usr_me")).toBe(true);
    expect(changedSince(bare, row("One", 4), "usr_me")).toBe(false);
    expect(sumOf("One")).not.toBe(sumOf("Eno"));
  });
  it("names nobody when the last write was only a pin, long after the words changed", () => {
    expect(wroteBy(row("Two", 4))).toBe("usr_priya");
    expect(wroteBy({ ...row("Two", 4), at: 1000 + 60 * 60_000 })).toBeUndefined();
    expect(sinceSentence("Priya")).toBe("Priya changed this since you read it");
    expect(sinceSentence(undefined)).toBe("Someone changed this since you read it");
  });
  it("draws the changed lines, folds the rest, and draws nothing without the older text", () => {
    const same = ["a", "b", "c", "d", "e"].join("\n");
    const drawn = sinceRows(`Title\nOld line\n${same}`, `Title\nNew line\n${same}\nLast`);
    expect(drawn?.words).toBe("2 lines added, 1 line removed");
    expect(drawn?.rows.map((r) => (r.kind === "fold" ? `(${r.count})` : `${r.kind[0]} ${r.text}`))).toEqual(["s Title", "r Old line", "a New line", "s a", "s b", "(1)", "s d", "s e", "a Last"]);
    expect(sinceRows(undefined, "x")).toBeNull();
    expect(sinceRows("x", "x")).toBeNull();
    expect(sinceRows("x\n".repeat(3000), "y")).toBeNull();
  });
  it("refuses a stored value that is not a mark", () => {
    expect(readMark(JSON.parse(JSON.stringify(mark)))).toEqual(mark);
    for (const bad of [null, 3, "x", {}, { seq: "1", at: 1, sum: "" }]) expect(readMark(bad)).toBeNull();
  });
});

describe("what this device keeps", () => {
  afterEach(() => { vi.useRealTimers(); });
  const device = () => {
    const stored = new Map<string, unknown>();
    const kv = {
      get: async (k: string) => stored.get(k), list: async (p = "") => [...stored.keys()].filter((k) => k.startsWith(p)),
      set: vi.fn(async (k: string, v: unknown) => { stored.set(k, JSON.parse(JSON.stringify(v))); }), delete: async (k: string) => { stored.delete(k); },
    };
    let t = 0;
    const open = (self = "usr_me", scopeKey = "workspace:org_1/ws_1") => createReadMarks({ kv: kv as never, scopeKey, self, workspace: "ws_1", now: () => ++t });
    return { stored, kv, open };
  };

  it("is each person's own, in each team space", async () => {
    const d = device();
    const mine = d.open();
    mine.read("n_a", row("One", 1)); mine.called("usr_priya", " Priya "); mine.called("usr_me", "Me");
    await mine.flush();
    const again = d.open(), other = d.open("usr_other"), elsewhere = d.open("usr_me", "workspace:org_1/ws_2");
    await Promise.all([again.load(), other.load(), elsewhere.load()]);
    expect(again.get("n_a")?.text).toBe("One");
    expect(again.name("usr_priya")).toBe("Priya");
    expect(again.name("usr_me")).toBeUndefined();
    expect(other.ids()).toEqual([]);
    expect(elsewhere.ids()).toEqual([]);
  });

  it("drops the notes read longest ago, and before that only their text", async () => {
    const d = device(), marks = d.open();
    for (let i = 0; i < MARKS_KEPT + 5; i++) marks.read(`n_${i}`, row(`Text ${i}`, i + 1));
    marks.read("n_5", row("Text 5", 6), true);
    await marks.flush();
    expect(marks.ids()).toHaveLength(MARKS_KEPT);
    const kept = [...d.stored].filter(([k]) => k.startsWith(marksPrefix("workspace:org_1/ws_1", "usr_me"))).map(([k, v]) => [k.split(":").pop(), v as ReadMark] as const);
    expect(kept).toHaveLength(MARKS_KEPT);
    expect(kept.filter(([, m]) => m.text !== undefined)).toHaveLength(TEXTS_KEPT);
    // Opened again although nothing changed in it: it is one of the newest.
    expect(kept.find(([id]) => id === "n_5")?.[1].text).toBe("Text 5");
    expect(kept.some(([id]) => id === "n_0")).toBe(false);
    expect(overKept(new Map(kept as [string, ReadMark][]))).toEqual({ drop: [], bare: [] });
  });

  it("writes once for a note that is saved over and over, and forgets a deleted one", async () => {
    vi.useFakeTimers();
    const d = device(), marks = d.open();
    for (let i = 1; i <= 20; i++) marks.read("n_a", row(`Draft ${i}`, i, "usr_me"));
    await vi.advanceTimersByTimeAsync(1500);
    expect(d.kv.set).toHaveBeenCalledTimes(1);
    marks.read("n_a", row("Draft 20", 20, "usr_me"));
    await vi.advanceTimersByTimeAsync(1500);
    expect(d.kv.set).toHaveBeenCalledTimes(1);
    marks.forget("n_a");
    await vi.advanceTimersByTimeAsync(1500);
    expect(d.stored.size).toBe(0);
  });

  it("takes what another window read since, and keeps what it has not written yet", async () => {
    const d = device(), here = d.open(), there = d.open();
    here.read("n_a", row("One", 1)); await here.flush();
    there.read("n_a", row("Two", 2)); await there.flush();
    here.read("n_b", row("Mine", 3));
    await here.load();
    expect(here.get("n_a")?.text).toBe("Two");
    expect(here.get("n_b")?.text).toBe("Mine");
  });
});
