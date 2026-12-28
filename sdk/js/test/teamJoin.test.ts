// What becomes of two people's changes to one record, and the words the line has for it (src/teamJoin.ts, src/teamJoinView.ts).
import { describe, expect, it, vi } from "vitest";
import { addClash, asksOf, readClashes, takeApart, type Clash, type TeamClash } from "../src/teamJoin";
import { clashLine, clashRow, connectionWords, together, waitingRow, type JoinWords } from "../src/teamJoinView";
import type { TeamState } from "../src/teamRecords";

const clash = (o: Partial<Clash> = {}): Clash => ({ table: "deals", id: "a", op: "set", mine: { name: "Acme", stage: "Won" }, fields: ["stage"], by: "sam", name: "Sam", at: 1, ...o });

describe("taking two changes apart", () => {
  const base = { name: "Acme", stage: "New", owner: "" };
  it("sends what nobody else touched and asks about the rest", () => {
    expect(takeApart(base, { ...base, stage: "Won", owner: "Kim" }, { ...base, stage: "Lost" })).toEqual({ send: { name: "Acme", stage: "Lost", owner: "Kim" }, fields: ["stage"] });
    expect(takeApart(base, { ...base, stage: "Won" }, { ...base, stage: "Lost" })).toEqual({ fields: ["stage"] });
    expect(takeApart(base, { ...base, stage: "Won" }, { ...base, stage: "Won" })).toEqual({ fields: [] });
    expect(takeApart(base, { ...base, owner: "Kim" }, { ...base, stage: "Lost" })).toEqual({ send: { name: "Acme", stage: "Lost", owner: "Kim" }, fields: [] });
    // Two people moved or pinned the same one: the first one stays, and nobody is asked about it.
    expect(takeApart(base, { ...base, "~:at": "k", stage: "Won" }, { ...base, "~:at": "b", "~:pin": true })).toEqual({ send: { ...base, stage: "Won", "~:at": "b", "~:pin": true }, fields: [] });
  });
  it("asks nothing about archiving: twice is once, and between away and back the last one has it", () => {
    const old = (at: number, by: string) => ({ "~:old": { at, by } });
    expect(takeApart(base, { ...base, ...old(1, "Kim") }, { ...base, ...old(2, "Sam") })).toEqual({ fields: [] });
    expect(takeApart(base, { ...base, ...old(1, "Kim") }, { ...base, stage: "Won" })).toEqual({ send: { ...base, stage: "Won", ...old(1, "Kim") }, fields: [] });
    const away = { ...base, ...old(1, "Kim") };
    expect(takeApart(away, { ...base, owner: "Kim" }, { ...away, stage: "Won" })).toEqual({ send: { ...base, stage: "Won", owner: "Kim" }, fields: [] });
    expect(takeApart(away, base, { ...base, ...old(5, "Sam") })).toEqual({ send: base, fields: [] });
    // What else both changed is still asked.
    expect(takeApart(base, { ...base, ...old(1, "Kim"), stage: "Won" }, { ...base, ...old(2, "Sam"), stage: "Lost" })).toEqual({ fields: ["stage"] });
  });
  it("keeps the photos both added to one field, without what either took away", () => {
    const [a, b, c, d] = ["a", "b", "c", "d"].map((id) => ({ id, name: `${id}.jpg`, type: "image/jpeg", size: 10 }));
    const was = { name: "Wall", photos: [a, b] };
    expect(takeApart(was, { ...was, photos: [a, b, c] }, { ...was, photos: [b, d] })).toEqual({ send: { name: "Wall", photos: [b, d, c] }, fields: [] });
    expect(takeApart(was, { name: "Gate", photos: [a] }, { name: "Fence", photos: [a, b, d] })).toEqual({ send: { name: "Fence", photos: [a, d] }, fields: ["name"] });
    expect(takeApart({ photos: [] }, { photos: [a] }, { photos: [b] })).toEqual({ send: { photos: [b, a] }, fields: [] });
    // More than a field holds is still asked about.
    const many = Array.from({ length: 12 }, (_, i) => ({ ...a!, id: `x${i}` }));
    expect(takeApart({ photos: [] }, { photos: [a] }, { photos: many })).toEqual({ fields: ["photos"] });
  });
  it("keeps what each put in one list, as two terms somebody paid, without what either took out", () => {
    const list = (was: unknown, mine: unknown, theirs: unknown) => takeApart({ paid: was } as never, { paid: mine } as never, { paid: theirs } as never);
    expect(list(["x"], ["x", "y"], ["x", "z"])).toEqual({ send: { paid: ["x", "z", "y"] }, fields: [] });
    expect(list(null, ["y"], ["z"])).toEqual({ send: { paid: ["z", "y"] }, fields: [] });
    expect(list(["x", "w"], ["w", "y"], ["x"])).toEqual({ send: { paid: ["y"] }, fields: [] });
    expect(list(["x"], ["x", "y"], [])).toEqual({ send: { paid: ["y"] }, fields: [] });
    expect(list([], ["y"], ["y", "z"])).toEqual({ fields: [] });
    // One entry both wrote anew, another order, one entry twice, or more than a field holds: that is for a person to say.
    expect(list(["x"], ["x1"], ["x2"])).toEqual({ fields: ["paid"] });
    expect(list(["x", "w"], ["w", "x"], ["x", "w", "z"])).toEqual({ fields: ["paid"] });
    expect(list(["8"], ["8", "8"], ["8", "6"])).toEqual({ fields: ["paid"] });
    expect(list([], ["y"], Array.from({ length: 100 }, (_, i) => `z${i}`))).toEqual({ fields: ["paid"] });
  });
  it("keeps the labels both put on a record, without what either took off, and never asks", () => {
    const L = "~:labels", was = { name: "Wall", [L]: ["Rush", "Big"] };
    expect(takeApart(was, { ...was, [L]: ["Rush", "Big", "Paid"] }, { ...was, [L]: ["Big", "paid", "New"] })).toEqual({ fields: [] });
    expect(takeApart(was, { ...was, [L]: ["Big", "Mine"] }, { ...was, [L]: ["Rush", "Big", "Theirs"] })).toEqual({ send: { name: "Wall", [L]: ["Big", "Theirs", "Mine"] }, fields: [] });
    expect(takeApart({ name: "Wall" }, { name: "Gate", [L]: ["A"] }, { name: "Fence", [L]: ["B"] })).toEqual({ send: { name: "Fence", [L]: ["B", "A"] }, fields: ["name"] });
    expect(takeApart(was, { ...was, [L]: [] }, { ...was, name: "Gate" })).toEqual({ send: { name: "Gate", [L]: [] }, fields: [] });
  });
  it("a field one of them emptied and the other filled is a question too", () => {
    const { fields } = takeApart(base, { name: "Acme", owner: "" }, { ...base, stage: "Lost" });
    expect(fields).toEqual(["stage"]);
  });
  it("asks nothing about what the app set by itself, nor about why", () => {
    const auto = { did: [{ field: "stage", from: "New", at: 5, set: { owner: { was: "", is: "Kim" } } }] };
    const mine = { ...base, stage: "Won", owner: "Kim", _auto: auto };
    expect(takeApart(base, mine, { ...base, owner: "Dana" })).toMatchObject({ send: { stage: "Won", owner: "Dana" }, fields: [] });
    expect(takeApart(base, mine, { ...base, stage: "Lost", _auto: { did: [] } })).toMatchObject({ fields: ["stage"] });
    // Typed over since: that is this person's own word again.
    expect(takeApart(base, { ...mine, owner: "Lee" }, { ...base, owner: "Dana" })).toMatchObject({ fields: ["owner"] });
  });
});

describe("what is kept until the person chooses", () => {
  it("a second clash about a record adds to the first", () => {
    const all = addClash(addClash(new Map(), clash()), clash({ mine: { name: "Acme", stage: "Lost", owner: "Kim" }, fields: ["owner"], at: 2 }));
    expect([...all.values()]).toEqual([clash({ mine: { name: "Acme", stage: "Won", owner: "Kim" }, fields: ["stage", "owner"], at: 2 })]);
  });
  it("holds a hundred, and reads back only what is whole and of these shared records", () => {
    let all = new Map<string, Clash>();
    for (let i = 0; i < 120; i++) all = addClash(all, clash({ id: `r${i}` }));
    expect([all.size, all.has("deals/r0"), all.has("deals/r119")]).toEqual([100, false, true]);
    const kept = JSON.parse(JSON.stringify({ round: 5, rows: [clash(), { table: "deals" }, null] }));
    expect([...readClashes(kept, 5).values()]).toEqual([clash()]);
    expect(readClashes(kept, 6).size).toBe(0);
    expect(readClashes("x", 5).size).toBe(0);
  });
  it("asks about the record as it is now", () => {
    expect(asksOf(clash(), { name: "Acme", stage: "Lost" }, "")).toMatchObject([{ kind: "field", mine: "Won", theirs: "Lost", by: "Sam" }]);
    expect(asksOf(clash(), { name: "Acme", stage: "Won" }, "Sam")).toEqual([]);
    expect(asksOf(clash(), undefined, "Lee")).toMatchObject([{ kind: "gone", by: "Lee", changed: ["stage"] }]);
    expect(asksOf(clash({ op: "del", fields: [] }), undefined, "Sam")).toEqual([]);
    expect(asksOf(clash({ op: "del", fields: [] }), { name: "Acme", stage: "Lost" }, "Sam")).toMatchObject([{ kind: "removed", changed: ["stage"] }]);
  });
});

describe("the words", () => {
  const words: JoinWords = {
    title: (_t, v) => String(v.name), field: (f) => f[0]?.toUpperCase() + f.slice(1), value: (_t, _f, v) => String(v ?? ""), changes: () => "Stage: Won",
    long: (_t, f) => f === "note", when: () => "2 min ago", first: (s) => s.split(" ")[0] ?? "",
  };
  const team = { takeBack: vi.fn(async () => {}), clashes: () => [], settleClash: vi.fn(async () => {}) };
  const ask = (o: Partial<TeamClash> = {}): TeamClash => ({ key: "deals/a/stage", table: "deals", id: "a", kind: "field", field: "stage", mine: "Won", theirs: "Lost", value: { name: "Acme" }, by: "Sam Lee", at: 1, ...o });
  const labels = (c: TeamClash, readOnly = false) => { const r = clashRow([c], team, words, readOnly); return [r?.act, ...(r?.acts ?? [])].map((a) => a?.label); };

  it("a change that waits can be taken back", async () => {
    const row = waitingRow({ table: "deals", id: "a", what: "changed", value: { name: "Acme" }, was: { name: "Acme" }, at: 1 }, team, words, false);
    expect(row).toMatchObject({ text: "You changed Acme", more: "Stage: Won", when: "2 min ago", act: { label: "Take back" } });
    await row.act?.run?.();
    expect(team.takeBack).toHaveBeenCalledWith("deals", "a");
  });
  it("each question has its own answers, and someone who may only look cannot go over anything", async () => {
    expect(clashRow([ask()], team, words, false)).toMatchObject({ text: "Stage of Acme", more: "You: Won\nSam: Lost" });
    expect(labels(ask())).toEqual(["Use mine", "Keep Sam's"]);
    expect(labels(ask({ by: "" }))).toEqual(["Use mine", "Keep theirs"]);
    expect(labels(ask({ field: "note", mine: "a", theirs: "b" }))).toEqual(["Keep both", "Use mine", "Keep Sam's"]);
    expect(labels(ask({ field: "note", mine: "a", theirs: "" }))).toEqual(["Use mine", "Keep Sam's"]);
    expect(labels(ask({ kind: "gone", field: undefined }))).toEqual(["Bring it back", "Leave it removed"]);
    expect(labels(ask({ kind: "removed", field: undefined }))).toEqual(["Keep it", "Remove it anyway"]);
    expect(labels(ask(), true)).toEqual(["Keep Sam's"]);
    expect(clashRow([ask({ theirs: "" })], team, words, false)?.more).toBe("You: Won\nSam: empty");
  });
  it("the fields of one record are one question, so nobody's answer ends up under somebody else's name", async () => {
    const both = [ask({ field: "stage", mine: "Approved", theirs: "Sent back" }), ask({ key: "deals/a/by", field: "by", mine: "Kim", theirs: "Sam" })];
    const note = ask({ key: "deals/a/note", field: "note", mine: "a", theirs: "b" }), other = ask({ key: "deals/b/stage", id: "b" });
    expect(together([...both, note, other], words)).toEqual([both, [note], [other]]);
    const row = clashRow(both, team, words, false);
    expect(row).toMatchObject({ text: "Acme", more: "You: Stage: Approved · By: Kim\nSam: Stage: Sent back · By: Sam", act: { label: "Use mine", about: "Acme" }, acts: [{ label: "Keep Sam's" }] });
    await row?.act?.run?.();
    expect(team.settleClash).toHaveBeenLastCalledWith(["deals/a/stage", "deals/a/by"], "mine");
    expect(clashLine(both, team, words)?.text).toBe("You and Sam both changed Acme.");
  });
  it("the line says who with, and one press leaves everything as it is", async () => {
    expect(clashLine([], team, words)).toBeNull();
    const line = clashLine([ask()], team, words);
    expect(line).toMatchObject({ text: "You and Sam both changed Acme.", more: "What Sam did is kept until you choose." });
    expect(clashLine([ask(), ask({ key: "deals/b/stage", id: "b", by: "Lee" })], team, words)).toMatchObject({ text: "You and others changed 2 of the same things.", more: "What they did is kept until you choose." });
    await line?.choices.find((c) => c.label === "Leave it")?.run?.();
    expect(team.settleClash).toHaveBeenLastCalledWith("deals/a/stage", "theirs");
  });
  it("counts what waits, and says how it went", () => {
    const says = (s: Partial<TeamState>) => connectionWords(s as TeamState);
    expect(says({ offline: true })).toBe("You are offline. Changes are sent when you are back.");
    expect(says({ offline: true, waiting: 1 })).toBe("You are offline. 1 change waits and is sent when you are back.");
    expect(says({ offline: true, waiting: 3 })).toBe("You are offline. 3 changes wait and are sent when you are back.");
    expect(says({ back: { sent: 3, came: 2 } })).toBe("You are back. 3 changes were sent, and 2 from others came in.");
    expect(says({ back: { sent: 0, came: 1 } })).toBe("You are back. 1 from others came in.");
    expect(says({})).toBeUndefined();
  });
});
