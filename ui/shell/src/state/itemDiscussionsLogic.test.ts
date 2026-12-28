// Item discussions' rules: what a teammate's index entry may say, changes on top of each other, unread, order, marks, text.
import { describe, expect, it } from "vitest";
import type { Address, ChatMessage } from "@mini/types";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import {
  DECISIONS_MAX, MARKS_MAX, applyChange, decidedRows, decisionsFull, countLabel, entryValue, infoFor, keepInfos, listRows, markSeq, missedOps, parseEntry, parseMarks, patchIndex, seqIn, unreadIn, withWords, type Decision, type DiscussionEntry, type TaskFrom, TASKS_MAX, afterRead, resolvedWords,
} from "./itemDiscussionsLogic";
import { continuesRun, handoverBody, lineOf, linkParts, shownDecisions, taskNotes, wireBody, withInstead } from "./itemThreadLogic";

const APP = "dev.mini.canvas", KEY = "board-1";
const ID = discussionEntryId(APP, KEY);
const value = { v: 1, app: APP, view: "main", key: KEY, title: "Launch plan", conversation: "cnv_1", count: 3, lastSeq: 3, lastAt: 100, lastBy: "usr_p", lastByName: "Priya" };
const read = (over: Record<string, unknown> = {}, id = ID) => parseEntry({ id, value: { ...value, ...over }, seq: 7 });
const kept = (over: Record<string, unknown> = {}): DiscussionEntry => { const e = read(over); if (!e) throw new Error("not a valid entry"); return e; };
const entry = (over: Partial<DiscussionEntry> = {}): DiscussionEntry => ({ ...kept(), ...over });
const base = { app: APP, view: "main", key: KEY, title: "Launch plan", conversation: "cnv_1" };
const sara = { id: "usr_s", name: "Sara" }, priya = { id: "usr_p", name: "Priya" };

describe("an index entry, written by a teammate", () => {
  it("reads back what was written", () => {
    const e = applyChange(applyChange(null, base, { kind: "hand", seq: 1, at: 50, by: sara, to: priya }), base, { kind: "resolve", at: 60, by: priya, via: "Claude" });
    expect(e.resolved).toEqual({ by: priya, at: 60, via: "Claude" });
    expect([resolvedWords(e.resolved as never, "usr_x"), resolvedWords({ by: priya, at: 1 }, "usr_p")]).toEqual(["Resolved by Priya via Claude", "You resolved this"]);
    expect(parseEntry({ id: e.id, value: entryValue(e), seq: 0 })).toEqual(e);
  });

  it("carries the agent that handed it over, cleaned, and drops a name that is none", () => {
    const e = applyChange(null, base, { kind: "hand", seq: 1, at: 50, by: sara, to: priya, via: "Claude" });
    expect(parseEntry({ id: e.id, value: entryValue(e), seq: 0 })?.with?.via).toBe("Claude");
    const raw = entryValue(e) as { with: Record<string, unknown> };
    const via = (v: unknown) => parseEntry({ id: e.id, value: { ...raw, with: { ...raw.with, via: v } }, seq: 0 })?.with?.via;
    expect([via("Cl\u202eaude\n"), via("x".repeat(200))?.length, via(3), via(" ")]).toEqual(["Claude", 80, undefined, undefined]);
  });

  it("is dropped when a part that matters is not usable", () => {
    expect(read()).toMatchObject({ app: APP, key: KEY, title: "Launch plan", count: 3, seq: 7, last: priya });
    const bad: Record<string, unknown>[] = [
      { v: 2 }, { app: "a b" }, { app: 3 }, { key: "" }, { key: "x\u0000" }, { key: "k".repeat(121) }, { title: "" }, { title: 4 }, { conversation: "a/../b" }, { conversation: undefined },
      { count: -1 }, { count: 1.5 }, { count: "3" }, { lastSeq: NaN }, { lastSeq: Infinity }, { lastSeq: 1e15 }, { lastAt: "now" }, { lastAt: -1 }, { lastAt: 1e300 }, { lastBy: "" }, { lastBy: {} },
    ];
    for (const b of bad) expect(read(b), JSON.stringify(b)).toBeNull();
    for (const v of [null, 3, "x", [], [value]]) expect(parseEntry({ id: ID, value: v, seq: 1 })).toBeNull();
  });

  it("counts only under its own item's id", () => {
    expect(read({}, "other")).toBeNull();
    expect(read({ key: "board-2" })).toBeNull();
  });

  it("keeps the entry and drops an extra that is not usable", () => {
    const e = kept({ view: "../x", resolved: { by: 3, at: 1 }, with: { to: "usr_p", by: "usr_s", at: "soon" }, count: 9 });
    expect(e.view).toBeUndefined();
    expect(e.resolved).toBeUndefined();
    expect(e.with).toBeUndefined();
    expect(e.count).toBe(3); // never more than there are
  });

  it("cannot stay on top of the list with a time to come, and allows for a clock that is ahead", () => {
    const now = Date.now();
    expect(kept({ lastAt: 8.6e15 }).lastAt).toBeLessThanOrEqual(Date.now());
    expect(kept({ lastAt: now + 600_000 }).lastAt).toBe(now + 600_000);
    const later = applyChange(kept({ lastAt: 8.6e15 }), base, { kind: "said", seq: 4, at: Date.now() + 1, by: sara });
    expect(later.last.id).toBe("usr_s");
  });

  it("cleans names, and has a word for a missing one", () => {
    expect(kept({ lastByName: "Pri\u202eya\n" }).last.name).toBe("Priya");
    expect(kept({ lastByName: undefined }).last.name).toBe("A teammate");
    expect(kept({ lastByName: "x".repeat(500) }).last.name).toHaveLength(80);
  });
});

describe("a change on the newest entry", () => {
  it("starts an entry with the first message", () => {
    expect(applyChange(null, base, { kind: "said", seq: 1, at: 5, by: sara })).toMatchObject({ id: ID, count: 1, lastSeq: 1, lastAt: 5, last: sara, conversation: "cnv_1" });
  });

  it("keeps the later message when two are written at once", () => {
    const later = applyChange(entry(), base, { kind: "said", seq: 5, at: 200, by: sara });
    expect(later).toMatchObject({ count: 5, lastSeq: 5, lastAt: 200, last: sara });
    expect(applyChange(later, base, { kind: "said", seq: 4, at: 150, by: priya })).toMatchObject({ count: 5, lastSeq: 5, last: sara });
  });

  it("leaves a resolved item resolved after a message, and opens it on Reopen or a hand-over", () => {
    const done = applyChange(entry(), base, { kind: "resolve", at: 9, by: priya });
    expect(done.resolved).toEqual({ by: priya, at: 9 });
    expect(applyChange(done, base, { kind: "said", seq: 4, at: 10, by: sara }).resolved).toBeTruthy();
    expect(applyChange(done, base, { kind: "reopen" }).resolved).toBeUndefined();
    expect(applyChange(done, base, { kind: "hand", seq: 4, at: 10, by: sara, to: priya })).toMatchObject({ with: { to: priya, by: sara, at: 10 }, lastSeq: 4 });
    expect(applyChange(done, base, { kind: "hand", seq: 4, at: 10, by: sara, to: priya }).resolved).toBeUndefined();
  });

  it("Done clears who it is with and nothing else", () => {
    const held = applyChange(entry({ resolved: { by: priya, at: 1 } }), base, { kind: "done" });
    expect(held.with).toBeUndefined();
    expect(held.resolved).toBeTruthy();
    expect(held.count).toBe(3);
  });

  it("goes back to what the Portal says when the entry claimed more, and takes the item's name now", () => {
    for (const c of [{ kind: "resolve", at: 9, by: sara }, { kind: "reopen" }, { kind: "done" }, { kind: "undecide", id: "m" }] as const) expect(applyChange(entry({}), { ...base, title: "The name before" }, c).title).toBe("Launch plan");
    expect(applyChange(entry({ lastSeq: 9999, count: 9999 }), { ...base, title: "New name" }, { kind: "heal", seq: 4, at: 7, by: sara })).toMatchObject({ count: 4, lastSeq: 4, title: "New name" });
  });
});

describe("the tasks made from its messages", () => {
  const x = (n: number, over: Partial<TaskFrom> = {}): TaskFrom => ({ id: `msg_${n}`, task: `tsk_${n}`, by: priya, at: n * 10, ...over });
  const all = (...list: TaskFrom[]) => list.reduce((e, task) => applyChange(e, base, { kind: "task", task }), entry());

  it("reads back what was written, newest first, and stays through all that is said and done after", () => {
    let e = all(x(1), x(3), x(2, { id: "msg_1" }));
    expect(e.tasks).toEqual([x(3), x(2, { id: "msg_1" }), x(1)]);
    expect(parseEntry({ id: e.id, value: JSON.parse(JSON.stringify(entryValue(e))), seq: e.seq })).toEqual(e);
    expect(entryValue(entry())).not.toHaveProperty("tasks");
    for (const c of [{ kind: "said", seq: 4, at: 5, by: sara }, { kind: "hand", seq: 5, at: 6, by: sara, to: priya }, { kind: "resolve", at: 7, by: sara }, { kind: "undecide", id: "msg_1" }] as const) e = applyChange(e, base, c);
    expect(e.tasks?.map((t) => t.task)).toEqual(["tsk_3", "tsk_2", "tsk_1"]);
  });

  it("has a task once, and only the newest of very many", () => {
    expect(all(x(1), x(1, { by: sara, at: 99 })).tasks).toEqual([x(1)]);
    const many = all(...Array.from({ length: TASKS_MAX + 2 }, (_, n) => x(n + 1))).tasks ?? [];
    expect(many).toHaveLength(TASKS_MAX);
    expect(many.at(-1)?.task).toBe("tsk_3");
  });

  it("checks each one a teammate wrote, and keeps the rest of the entry", () => {
    const raw = { id: "msg_1", task: "tsk_1", by: "usr_p", byName: "Priya", at: 5 };
    for (const b of [{ id: "a/../b" }, { task: "../x" }, { task: 3 }, { task: "" }, { by: "" }, { at: -1 }, { at: "now" }]) {
      const e = kept({ tasks: [{ ...raw, ...b }, { ...raw, task: "tsk_2" }] });
      expect(e.tasks?.map((t) => t.task), JSON.stringify(b)).toEqual(["tsk_2"]);
    }
    for (const b of [null, "x", {}, 3, [null, 4, "x", []]]) expect(kept({ tasks: b }).tasks).toBeUndefined();
    expect(kept({ tasks: Array.from({ length: 5000 }, (_, i) => ({ ...raw, task: `t${i}` })) }).tasks).toHaveLength(TASKS_MAX);
  });
});

describe("what was decided", () => {
  const d = (n: number, over: Partial<Decision> = {}): Decision => ({ id: `msg_${n}`, seq: n, text: `Decision ${n}`, by: priya, at: n * 10, ...over });
  const all = (...list: Decision[]) => list.reduce((e, x) => applyChange(e, base, { kind: "decide", decision: x }), entry());
  const ids = (e: DiscussionEntry) => (e.decided ?? []).map((x) => x.id);

  it("reads back what was written, newest first", () => {
    const e = all(d(1), d(3), d(2));
    expect(ids(e)).toEqual(["msg_3", "msg_2", "msg_1"]);
    expect(parseEntry({ id: e.id, value: entryValue(e), seq: e.seq })).toEqual(e);
    expect(entryValue(entry())).not.toHaveProperty("decided");
  });

  it("stays through a message, a hand-over and Resolve, and keeps the name of whoever marked it first", () => {
    let e = all(d(1));
    for (const c of [{ kind: "said", seq: 4, at: 5, by: sara }, { kind: "hand", seq: 5, at: 6, by: sara, to: priya }, { kind: "resolve", at: 7, by: sara }, { kind: "decide", decision: d(1, { by: sara, at: 99 }) }] as const) e = applyChange(e, base, c);
    expect(e.decided).toEqual([d(1)]);
    expect(applyChange(e, base, { kind: "undecide", id: "msg_1" }).decided).toBeUndefined();
    expect(applyChange(e, base, { kind: "undecide", id: "other" }).decided).toEqual([d(1)]);
  });

  it("takes five, and no sixth", () => {
    const five = all(...[1, 2, 3, 4, 5].map((n) => d(n)));
    expect(five.decided).toHaveLength(DECISIONS_MAX);
    expect(decisionsFull(five, "msg_6")).toBe(true);
    expect(decisionsFull(five, "msg_2")).toBe(false);
    expect(ids(applyChange(five, base, { kind: "decide", decision: d(6) }))).toEqual(ids(five));
  });

  it("takes the place of another, also in a full list, keeps what that one was, and gives the place back", () => {
    const two = all(d(1), d(2, { was: { ...d(9) } })), put = applyChange(two, base, { kind: "decide", decision: d(3), instead: "msg_2" });
    // Only the one before is kept, not the one before that.
    expect(put.decided).toEqual([d(3, { was: d(2) }), d(1)]);
    expect(parseEntry({ id: put.id, seq: 1, value: JSON.parse(JSON.stringify(entryValue(put))) })?.decided).toEqual(put.decided);
    expect(applyChange(put, base, { kind: "undecide", id: "msg_3", back: d(2, { was: d(9) }) }).decided).toEqual(two.decided);
    // Somebody took the new one off in the meantime: nothing comes back by itself. The one before is gone: it is not named any more.
    expect(applyChange(all(d(1)), base, { kind: "undecide", id: "msg_3", back: d(2) }).decided).toEqual([d(1)]);
    expect(applyChange(put, base, { kind: "undecide", id: "msg_2" }).decided).toEqual([d(3), d(1)]);
    // Two people replaced the same one. Undo of the second does not bring back what the first replaced.
    const twice = applyChange(put, base, { kind: "decide", decision: d(4), instead: "msg_2" });
    expect(applyChange(twice, base, { kind: "undecide", id: "msg_4", back: d(2) }).decided).toEqual(put.decided);
    // Taken off by somebody else first: it is a decision like any other.
    expect(applyChange(all(d(1)), base, { kind: "decide", decision: d(3), instead: "msg_2" }).decided).toEqual([d(3), d(1)]);
    const full = all(...Array.from({ length: DECISIONS_MAX }, (_, n) => d(n + 1)));
    expect(ids(applyChange(full, base, { kind: "decide", decision: d(7), instead: "msg_2" }))).toEqual(expect.arrayContaining(["msg_7", "msg_1"]));
    expect(ids(applyChange(full, base, { kind: "decide", decision: d(7), instead: "msg_8" }))).toEqual(ids(full));
  });

  it("checks each one a teammate wrote, and keeps the rest of the entry", () => {
    const raw = { id: "msg_1", seq: 2, text: "Yes", by: "usr_p", byName: "Priya", at: 5 };
    const bad = [{ id: "a/../b" }, { id: 3 }, { seq: 0 }, { seq: 1.5 }, { seq: "2" }, { text: "" }, { text: "\u200b" }, { text: 3 }, { by: "" }, { at: -1 }, { at: "now" }];
    for (const b of bad) { const e = kept({ decided: [{ ...raw, ...b }] }); expect(e.decided, JSON.stringify(b)).toBeUndefined(); expect(e.count).toBe(3); }
    for (const b of [null, "x", {}, 3, [null, 4, "x", []]]) expect(kept({ decided: b }).decided).toBeUndefined();
    const long = kept({ decided: [{ ...raw, text: `Ship\n\u202eit ${"x".repeat(5000)}` }, raw, ...Array.from({ length: 5000 }, (_, i) => ({ ...raw, id: `m${i}`, at: 1 }))] }).decided;
    expect(long).toHaveLength(DECISIONS_MAX);
    expect(long?.find((x) => x.id === "msg_1")?.text).toMatch(/^Ship it x+$/);
    expect(long?.every((x) => x.text.length <= 120)).toBe(true);
  });

  it("is listed by item, the newest decision first", () => {
    const a = { ...all(d(1), d(9)), id: "a" }, b = { ...all(d(5)), id: "b", resolved: { by: sara, at: 1 } };
    expect(decidedRows([entry(), b, a]).map((e) => e.id)).toEqual(["a", "b"]);
  });

  it("shows the message's own words; what cannot be read is a note; what is not there is nothing", () => {
    const m = (n: number, body: string) => ({ id: `msg_${n}`, conversation: "cnv_1", seq: n, from: "user:usr_p" as Address, body, mentions: [], hops: 0, at: n });
    const { shown, look } = shownDecisions([d(1), d(2), d(3), d(4), d(5)], [m(1, "Said one")], { msg_2: m(2, "Said two"), msg_3: null, msg_4: "unread" }, () => "Someone");
    expect(shown.map((x) => [x.line, x.from])).toEqual([["Said one", "message"], ["Said two", "message"], ["Decision 4", "noted"]]);
    expect(look.map((x) => x.id)).toEqual(["msg_5"]);
  });

  it("looks for a decision under a name every object has like for any other", () => {
    const own = ["constructor", "__proto__", "toString"].map((id, i) => d(i + 1, { id }));
    expect(shownDecisions(own, [], {}, () => "Someone")).toEqual({ shown: [], look: own });
  });
});

describe("what comes of a message", () => {
  const nameOf = (a: string) => (a === "user:usr_p" ? "Priya" : "Someone");
  const said = (body: string) => ({ body, mentions: [...body.matchAll(/@\{([^}]+)\}/g)].map((x) => x[1] as Address) });

  it("is one line, with names for mentions and an item's link in words", () => {
    expect(lineOf(said(`Ask @{user:usr_p}\n\nand @{user:usr_x} about mini://open?app=${APP}&item=k`), nameOf)).toBe("Ask @Priya and @Someone about an item in Canvas");
    expect(lineOf(said("\u200b \n"), nameOf)).toBe("");
  });

  it("is cut between characters, never inside one", () => {
    const line = lineOf(said("👍".repeat(400)), nameOf);
    expect([...line]).toHaveLength(120);
    expect(line.endsWith("👍…")).toBe(true);
  });

  it("gives a task its whole words only when the title is not all of them, and the way back", () => {
    const o = { title: "Do it", where: "From a comment by Priya.", link: "mini://x" };
    expect(taskNotes(said("Do it"), nameOf, o)).toBe("From a comment by Priya.\n\nmini://x");
    expect(taskNotes(said("Do it\nsoon, @{user:usr_p}"), nameOf, { ...o, link: null })).toBe("From a comment by Priya.\n\nDo it\nsoon, @Priya");
    expect([...taskNotes(said("é".repeat(16_000)), nameOf, o)].length).toBeLessThan(10_000);
  });
});

describe("the index as it is read", () => {
  const raw = (key: string, seq: number, over: Record<string, unknown> = {}) => ({ id: discussionEntryId(APP, key), value: { ...value, key, ...over }, seq, by: "usr_p", at: 1 });
  const doc = (head: number, entries: ReturnType<typeof raw>[], o: { whole?: boolean; gone?: string[] } = {}) => ({ head, entries, gone: o.gone ?? [], whole: o.whole ?? false });
  const keys = (m: ReadonlyMap<string, DiscussionEntry>) => [...m.values()].map((e) => `${e.key}@${e.seq}`).sort();

  it("takes changes, never an older one, and lets go of what was deleted or is no longer readable", () => {
    const one = patchIndex(new Map(), doc(2, [raw("a", 1), raw("b", 2)], { whole: true }));
    expect(keys(one)).toEqual(["a@1", "b@2"]);
    expect(keys(patchIndex(one, doc(3, [raw("a", 3)])))).toEqual(["a@3", "b@2"]);
    expect(keys(patchIndex(one, doc(3, [raw("b", 1)])))).toEqual(["a@1", "b@2"]);
    expect(keys(patchIndex(one, doc(3, [], { gone: [discussionEntryId(APP, "a")] })))).toEqual(["b@2"]);
    expect(keys(patchIndex(one, doc(3, [raw("a", 3, { v: 2 })])))).toEqual(["b@2"]);
  });

  it("a whole read replaces what is known, but not what came after it was made", () => {
    const now = patchIndex(new Map(), doc(9, [raw("old", 2), raw("live", 9)]));
    expect(keys(patchIndex(now, doc(5, [raw("a", 5), raw("live", 4)], { whole: true })))).toEqual(["a@5", "live@9"]);
  });

  it("leaves an answer aside that events have already passed: it would bring back what was deleted since", () => {
    // Asked for what came after 4; the events for "b" being written (5) and deleted (6) came first.
    const held = { head: 6, entries: patchIndex(new Map(), doc(6, [raw("a", 4)])) };
    expect(afterRead(held, 4, doc(5, [raw("b", 5)]), parseEntry)).toBe(held);
    const next = afterRead(held, 6, doc(7, [raw("b", 7)]), parseEntry);
    expect([next.head, keys(next.entries)]).toEqual([7, ["a@4", "b@7"]]);
  });

  it("starts over when a room that was asked for changes answers with everything", () => {
    const held = { head: 9, entries: patchIndex(new Map(), doc(9, [raw("a", 9), raw("b", 2)])) };
    const next = afterRead(held, 9, doc(3, [raw("a", 3)], { whole: true }), parseEntry);
    expect([next.head, keys(next.entries)]).toEqual([3, ["a@3"]]);
  });

  it("knows when an event's changes start too far on", () => {
    expect(missedOps(4, doc(5, []), 1)).toBe(false);
    expect(missedOps(4, doc(6, []), 1)).toBe(true);
    expect(missedOps(4, doc(6, []), 2)).toBe(false);
    expect(missedOps(9, doc(6, []), 1)).toBe(false);
  });
});

describe("what is unread", () => {
  it("is what came after my mark, and nothing when I wrote last", () => {
    expect(unreadIn(entry(), 0, "usr_s")).toBe(3);
    expect(unreadIn(entry(), 2, "usr_s")).toBe(1);
    expect(unreadIn(entry(), 9, "usr_s")).toBe(0);
    expect(unreadIn(entry(), 0, "usr_p")).toBe(0);
  });

  it("offers an item to who may write, and an existing discussion to who may only read", () => {
    expect(infoFor(undefined, true, 0, "usr_s")).toEqual({ available: true, comments: 0, unread: 0, resolved: false });
    expect(infoFor(undefined, false, 0, "usr_s").available).toBe(false);
    expect(infoFor(entry(), false, 1, "usr_s")).toEqual({ available: true, comments: 3, unread: 2, resolved: false });
  });

  it("keeps the same map while nothing changed", () => {
    const a = new Map([["x", infoFor(entry(), true, 0, "usr_s")]]);
    expect(keepInfos(a, new Map([["x", infoFor(entry(), true, 0, "usr_s")]]))).toBe(a);
    const b = new Map([["x", infoFor(entry(), true, 1, "usr_s")]]);
    expect(keepInfos(a, b)).toBe(b);
    expect(keepInfos(a, new Map())).toHaveProperty("size", 0);
  });
});

describe("the list", () => {
  it("puts what is with me first, then the newest, and splits resolved off", () => {
    const old = entry({ id: "old", lastAt: 1, with: { to: sara, by: priya, at: 1 } });
    const fresh = entry({ id: "fresh", lastAt: 9 }), mid = entry({ id: "mid", lastAt: 5, with: { to: priya, by: sara, at: 1 } });
    const shut = entry({ id: "shut", lastAt: 99, resolved: { by: priya, at: 1 } });
    expect(listRows([mid, shut, fresh, old], "open", "usr_s").map((e) => e.id)).toEqual(["old", "fresh", "mid"]);
    expect(listRows([mid, shut, fresh, old], "resolved", "usr_s").map((e) => e.id)).toEqual(["shut"]);
  });
});

describe("read marks on this computer", () => {
  it("move forward only, and are kept per person", () => {
    const a = markSeq({}, "acc|me", "c1", 3);
    expect(a).toEqual({ "acc|me": { c1: 3 } });
    expect(markSeq(a, "acc|me", "c1", 2)).toBe(a);
    expect(markSeq(a, "acc|you", "c1", 1)).toEqual({ "acc|me": { c1: 3 }, "acc|you": { c1: 1 } });
  });

  it("keep the newest when there are too many", () => {
    let all = {};
    for (let i = 0; i <= MARKS_MAX; i++) all = markSeq(all, "w", `c${i}`, 1);
    all = markSeq(all, "w", "c1", 2);
    const kept = Object.keys((all as Record<string, object>).w);
    expect(kept).toHaveLength(MARKS_MAX);
    expect(kept).not.toContain("c0");
    expect(kept.at(-1)).toBe("c1");
  });

  it("know nothing of a conversation called like a part every object has", () => {
    for (const id of ["constructor", "__proto__", "toString"]) {
      expect(seqIn({}, id)).toBe(0);
      const e = kept({ conversation: id });
      expect(unreadIn(e, seqIn({}, id), "usr_x")).toBe(3);
      expect(seqIn(markSeq({}, "w", id, 2).w, id)).toBe(2);
    }
  });

  it("read back only what is a mark", () => {
    expect(parseMarks({ w: { a: 1, b: "2", c: -1 }, x: 3 })).toEqual({ w: { a: 1 } });
    for (const v of [null, [], "x"]) expect(parseMarks(v)).toEqual({});
  });
});

describe("text", () => {
  it("says the same to somebody else, and leaves a longer name that begins alike", () => {
    const p = (id: string, name: string) => ({ address: `user:${id}` as const, name }), asha = p("a", "Asha"), rao = p("r", "Asha Rao"), ben = p("b", "Ben");
    expect(withInstead({ text: "@Asha, @Asha Rao and @Ashanti: @Asha?", picked: [asha, rao] }, asha, ben)).toEqual({ text: "@Ben, @Asha Rao and @Ashanti: @Ben?", picked: [rao, ben] });
    expect(withInstead({ text: "@A.B (x) $&", picked: [p("a", "A.B (x)")] }, p("a", "A.B (x)"), p("c", "$& Cy")).text).toBe("@$& Cy $&");
  });
  it("finds web addresses and nothing else", () => {
    expect(linkParts("see https://a.example/x?y=1, or (http://b.example/z).")).toEqual([
      { text: "see " }, { url: "https://a.example/x?y=1" }, { text: ", or (" }, { url: "http://b.example/z" }, { text: ")." },
    ]);
    for (const t of ["javascript:alert(1)", "file:///etc/passwd", "<b>x</b>", "https://", "https://user:pw@a.example"]) expect(linkParts(t), t).toEqual([{ text: t }]);
    expect(linkParts("")).toEqual([]);
    expect(linkParts("https://a.example/w_(x)")).toEqual([{ url: "https://a.example/w_(x)" }]);
    expect(linkParts("(see https://a.example/w_(x).).")).toEqual([{ text: "(see " }, { url: "https://a.example/w_(x)" }, { text: ".)." }]);
  });

  it("reads the longest comment at once, whatever its address ends in", () => {
    for (const end of [".", ")", ").", "("]) {
      const long = `https://a.example/${end.repeat(50_000)}x https://a.example/${end.repeat(50_000)}`, t0 = performance.now(), parts = linkParts(long);
      expect(performance.now() - t0, end).toBeLessThan(500);
      expect(parts.map((p) => ("url" in p ? p.url : p.text)).join("")).toBe(long);
    }
  });

  it("sends a picked name as its address, and never guesses between two of one name", () => {
    const p1 = { address: "user:p1" as Address, name: "Priya" }, p2 = { address: "user:p2" as Address, name: "Priya" }, pl = { address: "user:pl" as Address, name: "Priya Lal" };
    expect(wireBody("  hey @Priya, and @Priya Lal ", [p1, pl, p1])).toBe("hey @{user:p1}, and @{user:pl}");
    expect(wireBody("hey @Priya", [p1, p2])).toBe("hey @Priya");
    expect(wireBody("mail me@Priya", [p1])).toBe("mail me@Priya");
  });

  it("words a hand-over, with and without a note", () => {
    expect(handoverBody("usr_p", " the last slide ")).toBe("@{user:usr_p} over to you: the last slide");
    expect(handoverBody("usr_p", " ")).toBe("@{user:usr_p} over to you.");
    expect(withWords({ to: priya, by: sara, at: 1 }, "usr_x")).toBe("With Priya, from Sara");
    expect(withWords({ to: priya, by: sara, at: 1 }, "usr_p")).toBe("With you, from Sara");
    expect(withWords({ to: priya, by: sara, at: 1 }, "usr_s")).toBe("With Priya, from you");
    expect(withWords({ to: priya, by: sara, at: 1, via: "Claude" }, "usr_p")).toBe("With you, from Sara via Claude");
  });

  it("names the count button", () => {
    expect(countLabel({ available: true, comments: 3, unread: 1, resolved: false })).toBe("Discussion, 3 comments, 1 unread");
    expect(countLabel({ available: true, comments: 1, unread: 0, resolved: true })).toBe("Discussion, 1 comment, resolved");
  });

  it("groups one person's messages within five minutes", () => {
    const at = new Date(2026, 0, 5, 10).getTime();
    const m = (from: string, t: number, o = {}) => ({ from, at: t, ...o }) as ChatMessage;
    expect(continuesRun(m("user:a", at), m("user:a", at + 60_000))).toBe(true);
    expect(continuesRun(m("user:a", at), m("user:b", at + 60_000))).toBe(false);
    expect(continuesRun(m("user:a", at), m("user:a", at + 6 * 60_000))).toBe(false);
    expect(continuesRun(m("user:a", at), m("user:a", at + 1, { subject: "handover" }))).toBe(false);
    expect(continuesRun(undefined, m("user:a", at))).toBe(false);
    // What her agent wrote does not run on from what she wrote, or its name would not show.
    expect(continuesRun(m("user:a", at), m("user:a", at + 1, { via: "external:Claude" }))).toBe(false);
    expect(continuesRun(m("user:a", at, { via: "external:Claude" }), m("user:a", at + 1, { via: "external:Claude" }))).toBe(true);
  });
});
