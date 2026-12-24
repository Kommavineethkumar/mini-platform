// @vitest-environment happy-dom
// What came of the tasks a person handed over, which of them count as one time off, and when the line about them shows.
import { beforeEach, describe, expect, it } from "vitest";
import { askBackBody, finishedBody, giveBackBody, handoverBody, takeBackBody, takeBody, trackBody } from "@mini/briefs/handover";
import { backOne, cameOf, likelyGiven, lineOf, pressLabel, pressWords, rememberGiven, remembered, roundOf, roundWords, shutLine, type BackJob } from "../src/cameBack";
import type { MyTask } from "../src/core";
import { asha, ben, cy, lost, refused, world } from "./hand-world";

const DAY = 86_400_000, NOW = new Date(2027, 0, 11, 9).getTime(), who = { account: "acct", org: "o" };
const ago = (days: number, more = 0) => NOW - days * DAY + more;
const ids = (r: readonly { id: string }[] | null) => r?.map((g) => g.id);
beforeEach(() => localStorage.clear());

describe("one time off", () => {
  it("is the newest group of tasks, and a single one after it does not take its place", () => {
    const given = [{ id: "old", at: ago(40) }, { id: "a", at: ago(8) }, { id: "b", at: ago(7) }, { id: "single", at: ago(1) }];
    expect(ids(roundOf(given))).toEqual(["b", "a"]);
    expect(ids(roundOf([{ id: "single", at: ago(1) }]))).toEqual(["single"]);
    expect(roundOf([])).toEqual([]);
  });
  it("says the day, or the two days it was spread over", () => {
    expect(roundWords([{ id: "a", at: ago(8) }, { id: "b", at: ago(8) }], NOW)).toBe("You handed over 2 tasks on 3 January");
    expect(roundWords([{ id: "a", at: ago(8) }, { id: "b", at: ago(9) }], NOW)).toBe("You handed over 2 tasks between 2 January and 3 January");
  });
});

describe("the line about it", () => {
  const w = world(asha);
  const tasks = [w.add("a", { holder: ben, by: asha }), w.add("b", { holder: ben, by: asha })];
  const give = (at: number, ...which: string[]) => { for (const id of which) rememberGiven(who, "a", id, at); };
  const line = (now = NOW, seen: MyTask[] = tasks) => ids(lineOf(remembered(who, "a", now), seen, "a", now));
  it("shows once a whole day lies between, for several tasks only, and to the person who gave them only", () => {
    give(NOW, "a"); expect(line(ago(-5))).toBeUndefined();
    give(NOW, "b");
    expect(line(ago(-1))).toBeUndefined();
    expect(line(ago(-2))).toEqual(["a", "b"]);
    expect(remembered(who, "b", NOW).given).toEqual([]);
    expect(remembered({ ...who, org: "other" }, "a", NOW).given).toEqual([]);
  });
  it("goes when it is put away or was looked at, and comes for the next time off", () => {
    give(ago(9), "a", "b");
    expect(line()).toEqual(["a", "b"]);
    shutLine(who, "a", ago(9), NOW);
    expect(line()).toBeUndefined();
    give(ago(3), "a", "b");
    expect(line()).toEqual(["a", "b"]);
  });
  it("says nothing when every task is back with me, or none can be seen any more", () => {
    give(ago(9), "a", "b");
    expect(line(NOW, tasks.map((t) => ({ ...t, assignee: "user:a" }) as MyTask))).toBeUndefined();
    expect(line(NOW, [])).toBeUndefined();
  });
  it("reads what is not its own as nothing kept", () => {
    give(ago(3), "a");
    const key = localStorage.key(0) ?? "";
    for (const bad of ["no", "[]", "null", '{"given":{"a":"x"},"shut":"y"}', '{"given":4}']) { localStorage.setItem(key, bad); expect(remembered(who, "a", NOW)).toEqual({ given: [], shut: 0 }); }
  });
});

describe("what came of a task", () => {
  const came = (set: (w: ReturnType<typeof world>) => void, board: { write?: boolean } = {}, more: Partial<MyTask> = {}) => {
    const w = world(asha);
    w.add("t", { holder: ben, by: asha, ...more }); w.say("t", asha, handoverBody("b", {}));
    const at = Date.now() - 1000;
    set(w);
    const name = new Map([asha, ben, cy].map((p) => [p.id, p.name])), task = w.tasks.get("t") as MyTask;
    const c = cameOf(task, w.comments("t"), { write: board.write !== false, doneColumn: "done" }, { meId: "a", at, now: Date.now(), nameOf: (id) => name.get(id) ?? "A teammate" });
    return { came: c.came, words: c.words, said: c.said, way: c.way, look: c.look };
  };
  it("nobody answered: it can come back at once, but not for somebody who can only look at the board", () => {
    expect(came(() => {})).toMatchObject({ came: "waiting", words: "Ben has not answered", way: "take" });
    expect(came(() => {}, { write: false }).way).toBeUndefined();
  });
  it("somebody has it: it can only be asked for, with the last thing they wrote", () => {
    expect(came((w) => w.say("t", ben, takeBody("a")))).toMatchObject({ came: "working", words: "Ben has this", said: undefined, way: "ask" });
    expect(came((w) => { w.say("t", ben, takeBody("a")); w.say("t", ben, trackBody("a", "Doing")); })).toMatchObject({ said: "Ben, today: On track", way: "ask" });
    expect(came((w) => w.say("t", ben, "@{a} the printer wants it from @{c}"))).toMatchObject({ came: "working", said: "Ben, today: the printer wants it from Cy", way: "ask" });
  });
  it("asked for already: it is not offered again", () => {
    expect(came((w) => { w.say("t", ben, takeBody("a")); w.say("t", asha, askBackBody("b")); })).toMatchObject({ came: "working", words: "You asked Ben for it back", way: undefined });
  });
  it("finished: what was done, and that it waits for a look", () => {
    const done = (w: ReturnType<typeof world>) => w.tasks.set("t", { ...w.tasks.get("t"), column: "done" } as MyTask);
    expect(came((w) => { w.say("t", ben, finishedBody(["a"], "Printed and sent")); done(w); })).toMatchObject({ came: "finished", words: "Ben, today: Printed and sent", look: true, way: undefined });
    expect(came(done)).toMatchObject({ came: "finished", words: "Ben had it. Nothing was written about what was done." });
  });
  it("given back, taken back, passed on, or with nobody", () => {
    expect(came((w) => { w.give("t", asha, ben); w.say("t", ben, giveBackBody("a", "No time")); })).toMatchObject({ came: "elsewhere", words: "Ben gave it back to you: No time", way: undefined });
    expect(came((w) => { w.give("t", asha, asha); w.say("t", asha, takeBackBody("b")); })).toMatchObject({ came: "elsewhere", words: "You have it again" });
    expect(came((w) => { w.give("t", cy, ben); w.say("t", cy, "Started"); })).toMatchObject({ came: "elsewhere", words: "Ben passed it on to Cy", said: "Cy, today: Started", way: undefined });
    expect(came((w) => w.tasks.set("t", { ...w.tasks.get("t"), assignee: null, assigneeLabel: null } as MyTask))).toMatchObject({ came: "elsewhere", words: "Nobody has it now" });
  });
});

it("looks, without a note on this device, only at tasks that I may have handed over", () => {
  const w = world(asha), one = { commentCount: 1, updatedAt: ago(3) };
  w.add("given", { holder: ben, by: asha, ...one }); w.add("back", { holder: asha, by: ben, ...one }); w.add("on", { holder: cy, by: ben, createdBy: { id: "a", name: "Asha" }, ...one });
  w.add("silent", { holder: ben, by: asha, ...one, commentCount: 0 }); w.add("theirs", { holder: cy, by: ben, createdBy: { id: "b", name: "Ben" }, ...one }); w.add("old", { holder: ben, by: asha, ...one, updatedAt: ago(200) }); w.add("mine", one);
  expect(likelyGiven([...w.tasks.values()], "a", NOW).map((t) => t.id).sort()).toEqual(["back", "given", "on"]);
});

describe("one task back", () => {
  const nameOf = (id: string) => (id === "c" ? "Cy" : "Ben");
  const setup = (answered: boolean) => {
    const w = world(asha);
    w.add("t", { holder: ben, by: asha }); w.say("t", asha, handoverBody("b", {}));
    if (answered) w.say("t", ben, takeBody("a"));
    return w;
  };
  const job = (way: "take" | "ask"): BackJob => ({ id: "t", title: "t", way, holder: { id: "b", name: "Ben" }, me: "a", since: Date.now(), doneColumn: "done" });
  it("never takes a task from somebody who answered, passed it on or finished it meanwhile", async () => {
    const answered = setup(true);
    expect((await backOne(answered.api, job("take"), nameOf, false)).step).toMatchObject({ at: "kept", why: "Ben answered a moment ago, so it stays with them. Ask for it back instead." });
    const gone = setup(false); gone.give("t", cy, ben);
    expect((await backOne(gone.api, job("take"), nameOf, false)).step).toMatchObject({ at: "kept", why: "Cy has this task now, so it was left as it is." });
    const done = setup(false); done.tasks.set("t", { ...done.tasks.get("t"), column: "done" } as MyTask);
    expect((await backOne(done.api, job("take"), nameOf, false)).step).toMatchObject({ at: "kept", retry: false });
    expect([answered, gone, done].flatMap((w) => w.writes())).toEqual([]);
  });
  it("asks nobody for a task that is finished, with somebody else, or was asked for already", async () => {
    const done = setup(true); done.tasks.set("t", { ...done.tasks.get("t"), column: "done" } as MyTask);
    expect((await backOne(done.api, job("ask"), nameOf, false)).step).toMatchObject({ at: "kept", why: "It is finished now, so there is nothing to ask for." });
    const gone = setup(true); gone.give("t", cy, ben);
    expect((await backOne(gone.api, job("ask"), nameOf, false)).step).toMatchObject({ at: "kept" });
    const twice = setup(true); twice.say("t", asha, askBackBody("b"));
    expect((await backOne(twice.api, job("ask"), nameOf, false)).step).toEqual({ at: "done" });
    expect([done, gone, twice].flatMap((w) => w.writes())).toEqual([]);
  });
  it("does not call a question refused when its answer was lost, and sends it only once", async () => {
    const w = setup(true);
    w.trouble.on = (c) => { if (c === "say") return "lost"; if (c === "comments") throw lost(); return undefined; };
    expect((await backOne(w.api, job("ask"), nameOf, false)).step).toMatchObject({ at: "kept", retry: true, unsure: true });
    w.trouble.on = () => undefined;
    expect((await backOne(w.api, job("ask"), nameOf, true)).step).toEqual({ at: "done" });
    expect(w.said("t").filter((b) => b === askBackBody("b"))).toHaveLength(1);
    const no = setup(true); no.trouble.on = (c) => { if (c === "say") throw refused("forbidden", 403); return undefined; };
    expect((await backOne(no.api, job("ask"), nameOf, false)).step).not.toHaveProperty("unsure");
  });
});

it("says before the press what happens and who is told", () => {
  const b = { id: "b", name: "Ben" }, c = { id: "c", name: "Cy" };
  expect(pressWords([{ way: "take", holder: b }, { way: "take", holder: b }, { way: "ask", holder: c }])).toBe("2 tasks come back to you at once, and Ben will be told. Cy will be asked for 1 task, and keeps it until it is given back.");
  expect(pressWords([{ way: "ask", holder: b }, { way: "ask", holder: c }])).toBe("Ben and Cy will be asked for 2 tasks, and keep them until they are given back.");
  expect([[], [{ way: "take" as const }], [{ way: "ask" as const }], [{ way: "take" as const }, { way: "ask" as const }]].map(pressLabel)).toEqual(["Take back", "Take back 1 task", "Ask for 1 task", "Take back 1, ask for 1"]);
});
