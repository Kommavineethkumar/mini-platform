import { describe, expect, it } from "vitest";
import { type Away, awayId, awayOf, awayTimes, checkRoom, doneAgain, DONES_KEPT, doneId, doneOps, entryProblem, factsBack, factsId, factsSince, goneOps, handFor, handId, keyOf, lastText, mayThank, namesText, noteId, noteText, onItFor, onItId, partners, partsId, partsText, readParts, readShared, SHARED_MAX, thanksForMe, thanksId, turnId, turnText, waitingFor, type FactsValue, type SharedEntry, type SharedValue } from "../src/shared";

const TODAY = "2026-12-24", C = "bins1";
const facts = (more: Partial<FactsValue> = {}): FactsValue => ({ v: 1, name: "Take out the bins", every: 1, unit: "week", log: [], ...more });
const entry = (id: string, value: SharedValue, by: string, at = 0): SharedEntry => ({ id, value, by, at });
const did = (who: string, day: string, note?: string) => entry(doneId(C, day, who), { name: who, ...(note ? { note } : {}) }, who);
const takes = (who: string, since: number, to?: { id: string; round: string; at: number }) => entry(turnId(C, who), { name: who, since, ...(to ? { to: { ...to, name: to.id } } : {}) }, who);
const one = (more: SharedEntry[], f = facts(), me = "Ben") => { const c = readShared([entry(factsId(C), f, "Asha"), ...more], me, TODAY)[0]; if (!c) throw new Error("no chore"); return c; };

describe("what is in the room", () => {
  it("takes only the entries it writes itself", () => {
    expect(entryProblem(factsId(C), facts())).toBeNull();
    // What an older Portal makes of "brought back" here and "renamed" there.
    expect(entryProblem(factsId(C), { ...facts(), gone: null, notes: null, putOff: null })).toBeNull();
    expect(entryProblem(doneId(C, TODAY, "me"), { name: "Ben", note: "New bags" })).toBeNull();
    expect(entryProblem(turnId(C, "me"), { name: "Ben", since: 1, to: { id: "x", name: "Asha", round: "", at: 2 } })).toBeNull();
    for (const [id, value] of [
      ["x:bins1", facts()], [factsId(C), { ...facts(), every: 0 }], [factsId(C), { ...facts(), name: "" }], [factsId(C), { ...facts(), gone: "soon" }],
      [`d:${C}:yesterday:me`, { name: "Ben" }], [doneId(C, TODAY, "me"), { name: "Ben", note: "x".repeat(301) }], [turnId(C, "me"), { name: "Ben" }], [turnId(C, "me"), { name: "Ben", since: 1, to: "Asha" }], [thanksId(C, TODAY, "me"), "thanks"],
    ] as [string, unknown][]) expect(entryProblem(id, value), id).not.toBeNull();
  });
  it("reads the person's id whole, colons and all", () => expect(keyOf(doneId(C, TODAY, "acc:7"))).toEqual({ kind: "d", chore: C, day: TODAY, who: "acc:7" }));
  it("does not count what somebody wrote in another's name", () => {
    const c = one([entry(doneId(C, TODAY, "Asha"), { name: "Asha" }, "Ben"), entry(turnId(C, "Asha"), { name: "Asha", since: 1 }, "Ben")]);
    expect(c.history).toEqual([]);
    expect(c.line).toEqual([]);
  });
  it("shows a name without what would turn the text around", () => expect(one([entry(doneId(C, TODAY, "x"), { name: "\u202EBen\n" }, "x")]).history[0]?.by?.name).toBe("Ben"));
});

describe("done", () => {
  it("counts from the last day anyone did it, days before sharing too", () => {
    const c = one([did("Asha", "2026-12-20", "New bags"), did("Ben", "2026-12-13")], facts({ log: ["2026-12-06"] }));
    expect(c.row.when).toBe("due in 3 days");
    expect(c.history.map((h) => [h.day, h.by?.name, h.note])).toEqual([["2026-12-20", "Asha", "New bags"], ["2026-12-13", "Ben", undefined], ["2026-12-06", undefined, undefined]]);
    expect(lastText(c, "Ben")).toBe("last done 20 Dec by Asha");
  });
  it("names both when two did it on the same day", () => expect(lastText(one([did("Asha", TODAY), did("Ben", TODAY)]), "Ben")).toBe("last done today by Asha and you"));
  it("takes a teammate's tomorrow as today, and a date further on as nobody's", () => {
    expect(one([did("Asha", "2026-12-25")]).row.doneToday).toBe(true);
    expect(one([did("Asha", "2027-06-01")]).history).toEqual([]);
  });
  it("keeps the last days of its own and no one else's business", () => {
    const old = Array.from({ length: DONES_KEPT + 3 }, (_, i) => did("Ben", `2026-10-${String(i + 1).padStart(2, "0")}`));
    const ops = doneOps([...old, did("Asha", "2026-01-01"), entry(thanksId(C, "2026-01-01", "Ben"), { name: "Ben" }, "Ben")], C, TODAY, { id: "Ben", name: "Ben" }, "");
    expect(ops[0]).toEqual({ op: "set", id: doneId(C, TODAY, "Ben"), value: { name: "Ben" } });
    expect(ops.slice(1).map((o) => o.id)).toEqual([...["01", "02", "03", "04"].map((d) => doneId(C, `2026-10-${d}`, "Ben")), thanksId(C, "2026-01-01", "Ben")]);
  });
});

describe("whose turn", () => {
  it("is whoever did it longest ago, and first those who never did, in the order they joined", () => {
    const turns = [takes("Asha", 1), takes("Ben", 2), takes("Cara", 3)];
    expect(one(turns).line.map((p) => p.id)).toEqual(["Asha", "Ben", "Cara"]);
    expect(one([...turns, did("Asha", "2026-12-10")]).line.map((p) => p.id)).toEqual(["Ben", "Cara", "Asha"]);
    // Cara did it out of turn: only Cara goes to the end.
    expect(one([...turns, did("Asha", "2026-12-10"), did("Cara", "2026-12-17")]).line.map((p) => p.id)).toEqual(["Ben", "Asha", "Cara"]);
  });
  it("is nobody's while only one person takes turns", () => expect(turnText(one([takes("Ben", 1)]), "Ben")).toBeUndefined());
  it("goes to whom it was passed for this time only", () => {
    const turns = [takes("Asha", 1, { id: "Cara", round: "", at: 5 }), takes("Ben", 2), takes("Cara", 3)];
    const passed = one(turns);
    expect([passed.turn?.id, passed.passedBy?.id, passed.line.map((p) => p.id)]).toEqual(["Cara", "Asha", ["Cara", "Asha", "Ben"]]);
    expect(turnText(passed, "Cara")).toBe("Your turn");
    expect(turnText(passed, "Ben")).toBe("Cara's turn");
    const after = one([...turns, did("Cara", "2026-12-20")]);
    expect([after.turn?.id, after.passedBy]).toEqual(["Asha", undefined]);
  });
  it("stays put when it was passed to someone who has left, and follows the newest word when passed twice", () => {
    expect(one([takes("Asha", 1, { id: "Dev", round: "", at: 5 }), takes("Ben", 2)]).turn?.id).toBe("Asha");
    expect(one([takes("Asha", 1, { id: "Cara", round: "", at: 5 }), takes("Ben", 2), takes("Cara", 3, { id: "Ben", round: "", at: 6 })]).turn?.id).toBe("Ben");
  });
});

describe("who is on it", () => {
  const on = (who: string, more: object = {}, at = 0) => entry(onItId(C, who), { name: who, day: TODAY, round: "2026-12-10", ...more }, who, at);
  const late = facts({ log: ["2026-12-10"] }), turns = [takes("Asha", 1), takes("Ben", 2)];
  it("takes only a day and the time it is about", () => {
    expect(entryProblem(onItId(C, "acc:7"), { name: "Asha", day: TODAY, round: "" })).toBeNull();
    for (const bad of [{ name: "Asha", round: "" }, { name: "Asha", day: "now", round: "" }, { name: "Asha", day: TODAY }]) expect(entryProblem(onItId(C, "Asha"), bad)).toBe("day");
  });
  it("says so in place of whose turn it is, and moves no turn", () => {
    const c = one([...turns, on("Ben")], late);
    expect([c.on?.name, c.turn?.name, turnText(c, "Ben"), turnText(c, "Asha")]).toEqual(["Ben", "Asha", "You are on it", "Ben is on it"]);
  });
  it("is whoever began first, by the Portal's clock", () => expect(one([on("Asha", {}, 9), on("Ben", {}, 3)], late).on?.name).toBe("Ben"));
  it("counts no more once it is done, or on the next day", () => {
    expect(one([on("Ben"), did("Asha", TODAY)], late).on).toBeUndefined();
    expect(one([on("Ben", { day: "2026-12-23" })], late).on).toBeUndefined();
    // Said an hour ago further west, where it is still the day before.
    expect(one([on("Ben", { day: "2026-12-23" }, new Date(`${TODAY}T01:00`).getTime())], late).on?.name).toBe("Ben");
  });
  it("counts for nothing when somebody else wrote it in a person's name", () => expect(one([entry(onItId(C, "Asha"), { name: "Asha", day: TODAY, round: "2026-12-10" }, "Ben")], late).on).toBeUndefined());
  it("can be said while nobody is, and taken back only by whoever said it", () => {
    expect(onItFor(one([], late), "Ben")).toBe("on-it");
    expect(onItFor(one([on("Ben")], late), "Ben")).toBe("not-on-it");
    expect(onItFor(one([on("Asha")], late), "Ben")).toBeUndefined();
    expect(onItFor(one([did("Asha", TODAY)], late), "Ben")).toBeUndefined();
  });
  it("leaves whoever has the turn without a reminder while somebody else is on it", () => {
    const all = (more: SharedEntry[]) => waitingFor([entry(factsId(C), late, "Asha"), ...turns, ...more], "Asha", TODAY);
    expect([all([]), all([on("Asha")]), all([on("Ben")])]).toEqual([1, 1, 0]);
  });
});

describe("a note for next time", () => {
  const note = (who: string, day: string, text = "The filter is nearly empty", at = 0) => entry(noteId(C, who), { name: who, day, note: text }, who, at);
  it("takes only what it writes itself", () => {
    expect(entryProblem(noteId(C, "acc:7"), { name: "Asha", day: "2026-12-20", note: "Bring gloves" })).toBeNull();
    for (const bad of [{ name: "Asha", note: "x" }, { name: "Asha", day: "2026-12-20", note: " " }, { name: "Asha", day: "2026-12-20", note: "x".repeat(301) }, { name: "Asha", day: "2026-12-20", note: 4 }]) expect(entryProblem(noteId(C, "Asha"), bad)).toBe("note");
  });
  it("is there for everyone, whoever wrote first on top, and named to the others", () => {
    const c = one([note("Asha", "2026-12-20", "Bring gloves", 9), note("Ben", "2026-12-20", "It leaks", 4)]);
    expect(c.notes).toEqual([{ by: { id: "Ben", name: "Ben" }, day: "2026-12-20", note: "It leaks" }, { by: { id: "Asha", name: "Asha" }, day: "2026-12-20", note: "Bring gloves" }]);
    expect([noteText(c, "Ben"), noteText(c, "Cara"), noteText(one([note("Asha", "2026-12-20")]), "Asha")]).toEqual(["Note from Asha", "Note from Ben and Asha", undefined]);
  });
  it("stays when its writer does the chore that day, before or after, and goes once it is done again", () => {
    const left = (...done: SharedEntry[]) => one([note("Asha", "2026-12-20", "It leaks", 5), ...done]).notes.length;
    expect([left(did("Asha", "2026-12-20")), left(did("Ben", "2026-12-19"))]).toEqual([1, 1]);
    expect([left(did("Ben", "2026-12-21")), left(did("Asha", "2026-12-21"))]).toEqual([0, 0]);
  });
  it("goes when somebody else does it later that day, and stays when they had done it before", () => {
    const ben = (at: number) => entry(doneId(C, "2026-12-20", "Ben"), { name: "Ben" }, "Ben", at);
    expect([5, 1].map((at) => one([note("Asha", "2026-12-20", "It leaks", 3), ben(at)]).notes.length)).toEqual([0, 1]);
  });
  it("counts for nothing when somebody else wrote it in a person's name", () => expect(one([entry(noteId(C, "Asha"), { name: "Asha", day: "2026-12-20", note: "Hm" }, "Ben")]).notes).toEqual([]));
});

describe("asking for a hand", () => {
  const asking = (who: string, since: number, round = "", note?: string) => entry(turnId(C, who), { name: who, since, ask: { round, ...(note ? { note } : {}) } }, who);
  const offers = (who: string, to: string, round = "", at = 0) => entry(handId(C, who), { name: who, for: to, round }, who, at);
  const ben = asking("Ben", 1, "", "Late on Thursday"), asha = takes("Asha", 2);
  it("takes only what it writes itself", () => {
    expect(entryProblem(ben.id, ben.value)).toBeNull();
    expect(entryProblem(handId(C, "acc:7"), { name: "Asha", for: "Ben", round: "" })).toBeNull();
    expect(entryProblem(ben.id, { name: "Ben", since: 1, ask: "please" })).toBe("ask");
    expect(entryProblem(ben.id, { name: "Ben", since: 1, ask: { round: "", note: "x".repeat(301) } })).toBe("ask");
    expect(entryProblem(handId(C, "Asha"), { name: "Asha", round: "" })).toBe("for");
  });
  it("is said to everyone, and leaves the turn where it is until someone offers", () => {
    const c = one([ben, asha]);
    expect(c.asks).toEqual({ by: { id: "Ben", name: "Ben" }, note: "Late on Thursday" });
    expect([c.turn?.id, turnText(c, "Ben"), turnText(c, "Asha")]).toEqual(["Ben", "You asked for a hand", "Ben asks for a hand"]);
    expect([handFor(c, "Ben"), handFor(c, "Asha"), handFor(one([takes("Ben", 1), asha]), "Ben"), handFor(one([takes("Ben", 1), asha]), "Asha")]).toEqual([undefined, "help", "ask-hand", undefined]);
  });
  it("gives this turn to the first who offers, from outside the line too, and the next one to whoever asked", () => {
    const c = one([ben, asha, offers("Cara", "Ben", "", 5), offers("Asha", "Ben", "", 9)]);
    expect([c.turn?.id, c.helps?.note, c.asks, c.line.map((p) => p.id)]).toEqual(["Cara", "Late on Thursday", undefined, ["Ben", "Asha"]]);
    expect([turnText(c, "Cara"), turnText(c, "Ben"), turnText(c, "Asha")]).toEqual(["You do it for Ben", "Cara does it for you", "Cara does it for Ben"]);
    const after = one([ben, asha, offers("Asha", "Ben"), did("Asha", "2026-12-20")]);
    expect([after.turn?.id, after.asks, after.helps]).toEqual(["Ben", undefined, undefined]);
  });
  it("works for the only one who takes turns", () => expect(turnText(one([ben]), "Asha")).toBe("Ben asks for a hand"));
  it("does not hold for an older turn, for someone whose turn it is not, or for an offer to somebody else", () => {
    expect(one([asking("Ben", 1, "2026-12-01"), asha]).asks).toBeUndefined();
    expect(one([takes("Ben", 1), asking("Asha", 2)]).asks).toBeUndefined();
    expect(one([ben, asha, offers("Asha", "Cara")]).turn?.id).toBe("Ben");
    expect(one([ben, asha, entry(handId(C, "Cara"), { name: "Cara", for: "Ben", round: "" }, "Ben")]).turn?.id).toBe("Ben");
    expect(one([takes("Ben", 1), asha, offers("Asha", "Ben")]).helps).toBeUndefined();
  });
});

describe("being away", () => {
  const off = (who: string, ...times: Away[]) => entry(awayId(who), { name: who, times }, who);
  const turns = [takes("Asha", 1), takes("Ben", 2), takes("Cara", 3)], week = { from: "2026-12-20", until: "2026-12-28" };
  const names = (more: SharedEntry[]) => one([...turns, ...more]).line.map((p) => p.id);
  it("passes someone over, and only from the first day until the day they are back", () => {
    const c = one([...turns, off("Asha", week)]);
    expect([c.turn?.id, c.line.map((p) => p.id), c.back.get("Asha")]).toEqual(["Ben", ["Ben", "Cara", "Asha"], "2026-12-28"]);
    expect(turnText(c, "Asha")).toBe("Ben's turn");
    expect(names([off("Asha", { from: "2026-12-20", until: TODAY })])[0]).toBe("Asha");
    expect(names([off("Asha", { from: "2026-12-25", until: "2026-12-28" })])[0]).toBe("Asha");
    expect(names([off("Asha", { from: TODAY, until: "2026-12-25" })])[0]).toBe("Ben");
  });
  it("lets no turn wait for the day they are back", () => {
    // Asha's turn came while she was away, and Ben did it. Back again, it is Cara's, then Asha's.
    const away = off("Asha", { from: "2026-12-10", until: "2026-12-20" });
    expect(names([away, did("Ben", "2026-12-15")])).toEqual(["Cara", "Asha", "Ben"]);
    // The day she left and the day she came back: only the first is a day away.
    expect(names([away, did("Ben", "2026-12-10")])).toEqual(["Cara", "Asha", "Ben"]);
    expect(names([away, did("Ben", "2026-12-20")])).toEqual(["Asha", "Cara", "Ben"]);
  });
  it("does not count what somebody else wrote in their name", () => {
    expect(names([entry(awayId("Asha"), { name: "Asha", times: [week] }, "Ben")])[0]).toBe("Asha");
  });
  it("holds a turn passed to someone who is away for nobody, and is nobody's turn when all are away", () => {
    expect(one([takes("Asha", 1, { id: "Cara", round: "", at: 5 }), takes("Ben", 2), takes("Cara", 3), off("Cara", week)])).toMatchObject({ turn: { id: "Asha" } });
    const none = one([...turns, off("Asha", week), off("Ben", week), off("Cara", week)]);
    expect([none.turn, turnText(none, "Ben"), none.line.length]).toEqual([undefined, undefined, 3]);
  });
  it("keeps the times that are over, and ends the one that is running today", () => {
    const over = { from: "2026-12-01", until: "2026-12-05" }, was = { name: "Asha", times: [over, week] };
    expect(awayOf([off("Asha", over, week)], "Asha", TODAY)).toEqual(week);
    expect(awayOf([off("Asha", over)], "Asha", TODAY)).toBeUndefined();
    expect(awayTimes(was, null, TODAY)).toEqual([over, { from: "2026-12-20", until: TODAY }]);
    expect(awayTimes({ name: "Asha", times: [{ from: "2026-12-26", until: "2026-12-28" }] }, null, TODAY)).toEqual([]);
    expect(awayTimes(was, { from: "2026-12-20", until: "2027-01-02" }, TODAY)).toEqual([over, { from: "2026-12-20", until: "2027-01-02" }]);
    expect(awayTimes({ name: "Asha", times: Array.from({ length: 6 }, (_, i) => ({ from: `2026-1${i % 2}-0${i + 1}`, until: `2026-1${i % 2}-1${i}` })) }, week, TODAY)).toHaveLength(6);
  });
  it("refuses days that cannot be", () => {
    const tried = (from: string, until: string) => () => awayTimes(undefined, { from, until }, TODAY);
    expect(tried("2026-12-28", "2026-12-28")).toThrow("The day you are back comes after the day you leave.");
    expect(tried("2026-12-01", TODAY)).toThrow("Pick a day after today to be back.");
    expect(tried(TODAY, "2028-01-01")).toThrow("Pick days within one year.");
    expect(tried("", "2026-12-28")).toThrow("comes after the day you leave");
    expect([[week], [], [{ from: "2026-12-28", until: "2026-12-20" }], [{ from: "soon", until: "2026-12-20" }], "x"].map((times) => entryProblem(awayId("acc:7"), { name: "Asha", times }))).toEqual([null, null, "times", "times", "times"]);
    expect(keyOf("a:")).toBeNull();
  });
});

describe("parts", () => {
  const kitchen = facts({ parts: ["Counters", "Floor", "Bin"] }), T = "2026-12-20";
  const ticks = (who: string, round: string, ...parts: string[]) => entry(partsId(C, who), { name: who, round, parts }, who);
  it("takes only the entries it writes itself", () => {
    expect(entryProblem(factsId(C), kitchen)).toBeNull();
    expect(entryProblem(factsId(C), { ...kitchen, parts: null })).toBeNull();
    expect(entryProblem(partsId(C, "acc:7"), { name: "Asha", round: "", parts: ["Floor"] })).toBeNull();
    expect(entryProblem(doneId(C, T, "Ben"), { name: "Ben", with: [{ id: "Asha", name: "Asha" }] })).toBeNull();
    for (const parts of ["Floor", [1], ["x".repeat(61)], Array.from({ length: 13 }, String)]) {
      expect(entryProblem(factsId(C), facts({ parts: parts as string[] }))).toBe("not a chore");
      expect(entryProblem(partsId(C, "Asha"), { name: "Asha", round: "", parts })).toBe("parts");
    }
    expect(entryProblem(partsId(C, "Asha"), { name: "Asha", parts: [] })).toBe("parts");
    expect(entryProblem(doneId(C, T, "Ben"), { name: "Ben", with: ["Asha"] })).toBe("with");
  });
  it("say who did which, for this time only", () => {
    const room = [did("Cara", T), ticks("Asha", T, "Floor", "Gone since"), ticks("Ben", T, "Floor", "Bin"), entry(partsId(C, "Dev"), { name: "Dev", round: T, parts: ["Counters"] }, "Ben")];
    const c = one(room, kitchen);
    expect(c.parts.map((p) => [p.name, p.by.map((x) => x.id)])).toEqual([["Counters", []], ["Floor", ["Asha", "Ben"]], ["Bin", ["Ben"]]]);
    expect([partsText(c), partners(c, "Ben").map((p) => p.id)]).toEqual(["2 of 3 parts done", ["Asha"]]);
    expect(partsText(one([...room, ticks("Cara", T, "Counters")], kitchen))).toBe("All parts done");
    const after = one([...room, did("Asha", "2026-12-23")], kitchen);
    expect([after.parts.flatMap((p) => p.by), partsText(after)]).toEqual([[], undefined]);
    expect([one(room).parts, partsText(one(room))]).toEqual([[], undefined]);
  });
  it("count as a turn for whoever did one, just before whoever finished it", () => {
    const turns = [takes("Asha", 1), takes("Ben", 2), takes("Cara", 3)], ben = { id: "Ben", name: "Ben" };
    const c = one([...turns, did("Cara", "2026-12-13"), entry(doneId(C, T, "Asha"), { name: "Asha", with: [ben] }, "Asha")], kitchen);
    expect(c.line.map((p) => p.id)).toEqual(["Cara", "Ben", "Asha"]);
    expect(c.history[0]).toMatchObject({ by: { id: "Asha" }, with: [ben] });
    expect(lastText(c, "Ben")).toBe("last done 20 Dec by Asha and you");
  });
  it("are read from lines, once each, and refused when there are too many or one is too long", () => {
    expect(readParts(" - Counters\n\n* Mop   the floor\ncounters\nBin ")).toEqual(["Counters", "Mop the floor", "Bin"]);
    expect(readParts(" \n")).toEqual([]);
    expect(() => readParts("x".repeat(61))).toThrow("A part can be 60 letters long at most. Shorten “xxxxxxxxxxxxxxxxxxxx…”.");
    expect(() => readParts(Array.from({ length: 13 }, (_, i) => `Part ${i}`).join("\n"))).toThrow("A chore can have 12 parts at most. Put some of them together.");
  });
});

describe("a teammate where it is tomorrow already", () => {
  const T = "2026-12-25", tick = entry(partsId(C, "Ben"), { name: "Ben", round: T, parts: ["Floor"] }, "Ben");
  const both = (today: string) => { const c = readShared([entry(factsId(C), facts({ parts: ["Floor", "Bin"], putOff: { to: "2027-01-05", from: T } }), "Asha"), did("Asha", T), tick], "Ben", today)[0]; if (!c) throw new Error("no chore"); return c; };
  it("means the same time, so a part ticked and a day put off count on both sides", () => {
    for (const today of [TODAY, T]) expect(both(today), today).toMatchObject({ round: T, parts: [{ by: [{ id: "Ben" }] }, { by: [] }], row: { due: "2027-01-05" } });
  });
});

describe("thanks", () => {
  const thanked = (who: string, day: string) => entry(thanksId(C, day, who), { name: who }, who);
  it("is offered for the newest time someone else did it, once, for a week", () => {
    const c = one([did("Asha", "2026-12-20"), did("Cara", "2026-12-12")]);
    expect(c.history.map((h) => mayThank(h, c, "Ben", TODAY))).toEqual([true, false]);
    const again = one([did("Asha", "2026-12-20"), thanked("Ben", "2026-12-20")]);
    expect(again.history.map((h) => mayThank(h, again, "Ben", TODAY))).toEqual([false]);
    const mine = one([did("Ben", "2026-12-20")]);
    expect(mine.history.map((h) => mayThank(h, mine, "Ben", TODAY))).toEqual([false]);
    const old = one([did("Asha", "2026-12-10")]);
    expect(old.history.map((h) => mayThank(h, old, "Ben", TODAY))).toEqual([false]);
  });
  it("reaches whoever did it, and nobody can thank themselves", () => {
    const room = [did("Ben", "2026-12-20"), thanked("Asha", "2026-12-20"), thanked("Cara", "2026-12-20"), thanked("Ben", "2026-12-20")];
    expect(thanksForMe(one(room), "Ben", TODAY)).toBe("Asha and Cara said thank you");
    expect(thanksForMe(one(room, facts(), "Asha"), "Asha", TODAY)).toBeUndefined();
  });
});

describe("the list", () => {
  it("leaves out what was taken off, and clears all of it a month later", () => {
    const room = (gone: string) => [entry(factsId(C), facts({ gone }), "Asha"), did("Ben", "2026-11-01"), entry(factsId("other"), facts({ name: "Water the plants" }), "Asha")];
    expect(readShared(room("2026-12-20"), "Ben", TODAY).map((c) => c.chore.name)).toEqual(["Water the plants"]);
    expect(goneOps(room("2026-12-20"), TODAY)).toEqual([]);
    expect(goneOps(room("2026-11-20"), TODAY).map((o) => o.id)).toEqual([factsId(C), doneId(C, "2026-11-01", "Ben")]);
  });
  it("lets go of old thanks, also of someone who only ever says thanks", () => {
    const thanked = (who: string, day: string) => entry(thanksId(C, day, who), { name: who }, who);
    const room = [entry(factsId(C), facts(), "Asha"), did("Ben", "2026-10-01"), thanked("Asha", "2026-10-01"), did("Ben", "2026-12-20"), thanked("Asha", "2026-12-20")];
    expect(goneOps(room, TODAY).map((o) => o.id)).toEqual([thanksId(C, "2026-10-01", "Asha")]);
  });
  it("keeps the last days of each chore when there is no room left, whoever did it", () => {
    const day = (n: number): string => new Date(Date.UTC(2026, 11, 24 - n)).toISOString().slice(0, 10), people = Array.from({ length: 10 }, (_, i) => `P${i}`);
    const room = (days: number) => [entry(factsId(C), facts(), "Asha"), ...people.flatMap((p) => Array.from({ length: days }, (_, n) => did(p, day(n))))];
    expect(goneOps(room(100), TODAY)).toEqual([]);
    const full = room(160), go = new Set(goneOps(full, TODAY).map((o) => o.id)), left = full.filter((e) => !go.has(e.id));
    // Two days, whole: the sixteen newest entries are of these.
    expect(left.map((e) => keyOf(e.id)?.day).filter(Boolean).sort()).toEqual([...people.map(() => day(1)), ...people.map(() => day(0))]);
    expect(one(left).round).toBe(TODAY);
  });
  it("says when it is full", () => {
    expect(() => checkRoom(SHARED_MAX - 1)).not.toThrow();
    expect(() => checkRoom(SHARED_MAX)).toThrow("At most 60 chores can be shared in one place. Take one off the shared list first.");
  });
  it("names people as a person would", () => {
    const p = (id: string) => ({ id, name: id });
    expect(namesText([p("Ben"), p("Asha")], "Ben")).toBe("Asha and you");
    expect(namesText([p("Asha"), p("Cara"), p("Dev"), p("Eli")], "Ben")).toBe("Asha, Cara and 2 others");
  });
});

it("takes back one's own change and nothing anyone made since", () => {
  const was = facts({ place: "Hall", putOff: { to: "2026-12-30", from: null } }), made: FactsValue = { ...was, name: "New name" };
  delete made.putOff;
  expect(factsBack(was, made, { ...made, notes: "Theirs" })).toEqual({ ...was, notes: "Theirs" });
  expect(factsBack(was, made, { ...made, name: "Their name" })).toEqual({ ...was, name: "Their name" });
  expect(factsBack(made, was, { ...was, putOff: { from: null, to: "2026-12-30" } })).toEqual(made);
});

describe("an entry that was corrected", () => {
  it("takes along when it was marked done and the days it said, and only as many of them as the room holds", () => {
    expect(doneAgain({ value: { name: "Ben", note: "New bags" }, at: 5 })).toEqual({ name: "Ben", note: "New bags", at: 5 });
    expect(doneAgain({ value: { name: "Ben", at: 5 }, at: 9 }, { was: "2026-12-20", now: "2026-12-21" })).toEqual({ name: "Ben", at: 5, before: ["2026-12-20"] });
    // Back where it was: that day is no former day any more, the other one is.
    expect(doneAgain({ value: { name: "Ben", at: 5, before: ["2026-12-20"] }, at: 9 }, { was: "2026-12-21", now: "2026-12-20" })).toEqual({ name: "Ben", at: 5, before: ["2026-12-21"] });
    let v: SharedValue = { name: "Ben" };
    for (let i = 1; i <= 20; i++) v = doneAgain({ value: v, at: i }, { was: `2026-11-${String(i).padStart(2, "0")}`, now: "2026-12-01" });
    expect(entryProblem(doneId(C, "2026-12-01", "Ben"), v)).toBeNull(); expect(v).toMatchObject({ at: 1 });
  });
  it("is read only when both are what they should be", () => {
    for (const more of [{ at: "today" }, { before: "2026-12-20" }, { before: ["soon"] }, { before: Array.from({ length: 9 }, () => TODAY) }]) expect(entryProblem(doneId(C, TODAY, "me"), { name: "Ben", ...more }), JSON.stringify(more)).not.toBeNull();
  });
  it("still is the time that others spoke of, until it is done again", () => {
    const passed = [takes("Asha", 1, { id: "Cara", round: "2026-12-20", at: 3 }), takes("Ben", 2), takes("Cara", 3)], moved = entry(doneId(C, "2026-12-18", "Ben"), { name: "Ben", at: 1, before: ["2026-12-20"] }, "Ben", 9);
    expect(turnText(one([...passed, moved]), "Ben")).toBe("Cara's turn");
    // The same when the corrected one is not the last any more.
    expect(turnText(one([...passed, moved, did("Dan", "2026-12-19")]), "Ben")).toBe("Cara's turn");
    expect(turnText(one([...passed, moved, did("Dan", "2026-12-22")]), "Ben")).toBe("Asha's turn");
  });
});

it("tells which part of a change someone else changed since, and takes a rhythm back whole", () => {
  const was = facts({ notes: "Blue" }), made = facts({ notes: "Red", every: 2, unit: "month" });
  expect(factsSince(was, made, made).theirs).toEqual([]);
  expect(factsSince(was, made, { ...made, name: "Bins" }).theirs).toEqual([]);
  const now = { ...made, every: 3 };
  expect(factsSince(was, made, now).theirs).toEqual([["every", "unit"]]);
  expect(factsBack(was, made, now)).toEqual({ ...now, notes: "Blue" });
});
