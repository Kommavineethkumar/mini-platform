// When a runbook is planned: what a plan may be, what Schedule is given and asked, and the plans of several people in the room of a workspace.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readShared, readSharedSnippet } from "../src/commandShare";
import { PLAN_AHEAD, PLAN_KEPT, PLAN_SOON, dayField, eventFor, eventOf, momentOf, nextHour, planKey, readFollowed, readPlan, soonFirst, timeField, wayBack, whenWords } from "../src/plan";
import { markOf, newStep, readMark, readRunbook } from "../src/runbook";
import type { TeamRunbook } from "../src/runbookRoom";
import { readNote, readRecord } from "../src/runThrough";
import { UNDO_MS, openShareRoom, type ShareRoom } from "../src/shareRoom";
import { readSuggestion, readWorked } from "../src/suggest";
import { device, portal, teamScope } from "./teamNet";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const BOOK = "b~abcdefgh1234~usr_kim";
const NOW = new Date(2026, 5, 10, 14, 20).getTime();
const at = (day: number, hour: number, minute = 0) => new Date(2026, 5, day, hour, minute).getTime();

describe("a plan", () => {
  const good = { v: 1, kind: "plan", by: "Kim", at: NOW, when: NOW + HOUR };

  it("is nothing when Terminal could not have written it, and an older Terminal leaves it out", () => {
    expect(readPlan({ ...good, by: "Ki\u202em", more: "x" })).toEqual(good);
    for (const bad of [null, [], "plan", { ...good, v: 2 }, { ...good, kind: "tick" }, { ...good, at: "x" }, { ...good, when: 0 }, { ...good, when: "soon" }, { ...good, when: NOW + 0.5 },
      { ...good, when: Number.POSITIVE_INFINITY }, { ...good, when: NOW + PLAN_AHEAD + 2 * DAY }, { ...good, when: NOW - 2 * DAY }]) expect(readPlan(bad)).toBeNull();
    // What 1.30 reads an entry with. It knows no key that begins with this letter either.
    for (const read of [readShared, readSharedSnippet, readRunbook, readMark, readNote, readRecord, readSuggestion, readWorked]) expect(read(good)).toBeNull();
  });

  it("is one for each person and runbook, under its writer's own name", () => {
    expect(planKey(BOOK, "usr_sam")).toBe("d~abcdefgh1234~usr_sam");
    expect(markOf(planKey(BOOK, "usr_sam"), "usr_sam")).toEqual({ book: "abcdefgh1234", step: null });
    expect(markOf(planKey(BOOK, "usr_sam"), "usr_kim")).toBeNull();
  });

  it("is for a day and a time that are ahead, on this device's clock", () => {
    expect(nextHour(NOW)).toBe(at(10, 15));
    expect(nextHour(at(10, 23, 5))).toBe(at(11, 0));
    expect([dayField(at(9, 8, 5)), timeField(at(9, 8, 5))]).toEqual(["2026-06-09", "08:05"]);
    expect(momentOf("2026-06-10", "15:00", NOW)).toEqual({ when: at(10, 15) });
    for (const [day, time] of [["", "15:00"], ["2026-06-10", ""], ["2026-6-1", "15:00"], ["2026-13-01", "15:00"]] as const) expect(momentOf(day, time, NOW)).toEqual({ problem: "Pick a day and a time." });
    expect(momentOf("2026-06-10", "14:20", NOW)).toEqual({ problem: expect.stringContaining("has passed") });
    expect(momentOf("2028-06-10", "14:20", NOW)).toEqual({ problem: "Pick a day within the next year." });
  });

  it("is said with today and tomorrow, and with the year only when it is another one", () => {
    expect(whenWords(at(10, 15), NOW)).toMatch(/^today, /);
    expect(whenWords(at(11, 0), NOW)).toMatch(/^tomorrow, /);
    expect(whenWords(at(9, 23), NOW)).toMatch(/^yesterday, /);
    expect(whenWords(at(20, 15), NOW)).not.toContain("2026");
    expect(whenWords(NOW + 300 * DAY, NOW)).toContain("2027");
  });
});

describe("the list", () => {
  const book = (key: string, ...whens: number[]) => ({ key, plans: whens.map((when) => ({ when })) });
  const order = (...books: ReturnType<typeof book>[]) => soonFirst(books, NOW).map((b) => b.key).join(" ");

  it("has what is planned within a day first, the soonest at the top, and the others as they were", () => {
    expect(order(book("new"), book("later", NOW + 5 * HOUR), book("far", NOW + 3 * DAY), book("soon", NOW + HOUR), book("old"))).toBe("soon later new far old");
    expect(order(book("a"), book("same1", NOW + HOUR), book("same2", NOW + HOUR))).toBe("same1 same2 a");
    expect(order()).toBe("");
  });

  it("goes by the plan that comes next: one that is past, now, or more than a day away puts nothing first", () => {
    expect(order(book("a"), book("past", NOW - HOUR), book("now", NOW), book("over", NOW + PLAN_SOON + 1))).toBe("a past now over");
    expect(order(book("a", NOW + 2 * HOUR), book("b", NOW - HOUR, NOW + HOUR), book("edge", NOW + PLAN_SOON))).toBe("b a edge");
  });
});

describe("Schedule", () => {
  it("has ways back that were followed read as pairs of ids, and nothing else", () => {
    expect(readFollowed([["p1", BOOK], ["p1"], [1, 2], "x", null, ["p", "x".repeat(300)], ["", BOOK]])).toEqual([["p1", BOOK], ["", BOOK]]);
    for (const bad of [undefined, null, "x", {}]) expect(readFollowed(bad)).toEqual([]);
  });

  it("is given the name, the time and the way back, and nothing else of the runbook", () => {
    const book = { key: BOOK, title: "Deploy", steps: [{ text: "Secret step", command: "ssh prod" }], by: "Kim" };
    expect(eventFor(book, NOW, "acc_1/prj_1")).toEqual({ intent: "create.event", data: { title: "Deploy", start: NOW, back: { view: "main", params: { runbook: BOOK, project: "prj_1" } } } });
  });

  it("leads back to that runbook, in the project it is shared in", () => {
    const { params } = eventFor({ key: BOOK, title: "Deploy" }, NOW, "acc_1/prj_1").data.back;
    expect(wayBack(params, "acc_2/prj_1")).toEqual({ key: BOOK, here: true }); // the same project on another computer
    expect(wayBack(params, "acc_1/prj_2")).toEqual({ key: BOOK, here: false });
    expect(wayBack(eventFor({ key: BOOK, title: "" }, NOW, undefined).data.back.params, undefined)).toEqual({ key: BOOK, here: true });
    for (const bad of [undefined, null, {}, { runbook: 3 }, { runbook: "s~abcdefgh1234~usr_kim" }, { runbook: "b~../~x" }, { runbook: `${BOOK}${"x".repeat(300)}` }]) expect(wayBack(bad, undefined)).toBeNull();
  });

  it("is believed only on what it says: the event at that time, else the next, else none, and not known when it holds some back", () => {
    const e = (id: string, start: unknown, runbook = BOOK) => ({ id, start, end: 1, params: { runbook } });
    expect(eventOf({ events: [e("a", 50), e("b", 40), e("c", 90)] }, BOOK, 90)).toEqual({ id: "c", start: 90 });
    expect(eventOf({ events: [e("a", 50), e("b", 40)] }, BOOK, 90)).toEqual({ id: "b", start: 40 });
    expect(eventOf({ events: [e("a", 50, "b~other0000000~usr_kim"), e("", 50), e("c", "soon"), null] }, BOOK, 50)).toBeNull();
    expect(eventOf({ events: [] }, BOOK, 50)).toBeNull();
    expect(eventOf({ events: [], incomplete: true }, BOOK, 50)).toBeUndefined();
    for (const bad of [undefined, null, {}, { events: "x" }]) expect(eventOf(bad, BOOK, 50)).toBeUndefined();
  });
});

describe("in the room", () => {
  const SAM = { id: "usr_sam", name: "Sam" }, KIM = { id: "usr_kim", name: "Kim" }, LEE = { id: "usr_lee", name: "Lee" };
  const QUEUE = { title: "Restart the staging queue", steps: ["Stop the worker", "Start it again"].map((text) => ({ ...newStep(), text })) };
  const opened: { close(): void }[] = [];
  let net: ReturnType<typeof portal>;
  const join = async (who: typeof SAM, role: "member" | "viewer" = "member") => {
    const room = await openShareRoom(device(teamScope(role, who), net).collab);
    if (!room) throw new Error("no room");
    opened.push(room);
    await vi.waitFor(() => expect(room.status).toBe("live"));
    return room;
  };
  const raw = async (who: typeof SAM) => { const r = await device(teamScope("member", who), net).collab.room("shared-commands", { scope: "team" }); opened.push(r); return r; };
  const one = (r: ShareRoom): TeamRunbook => { const b = r.runbooks()[0]; if (!b) throw new Error("no runbook"); return b; };
  const held = () => [...net.entries].filter(([k, e]) => k.startsWith("d~") && "value" in e).map(([k]) => k).sort();
  const soon = () => nextHour(Date.now()) + DAY;
  beforeEach(() => { net = portal(); });
  afterEach(() => { for (const r of opened.splice(0)) r.close(); vi.useRealTimers(); });

  it("two people who plan it each have their own, the soonest first, and either can change or take off only theirs", async () => {
    const sam = await join(SAM), kim = await join(KIM), when = soon();
    const { key } = await sam.shareRunbook(QUEUE);
    expect(one(kim).plans).toEqual([]);
    expect(await sam.plan(key, when + HOUR)).toBe(false);
    expect(await kim.plan(key, when)).toBe(false);
    expect(one(sam).plans).toMatchObject([{ by: "Kim", mine: false, when }, { by: "You", mine: true, when: when + HOUR, waiting: false }]);
    expect(one(kim).plans.map((p) => p.by)).toEqual(["You", "Sam"]);
    await sam.plan(key, when - HOUR);
    expect(one(kim).plans).toMatchObject([{ by: "Sam", when: when - HOUR }, { by: "You", when }]);
    const undo = await sam.unplan(key);
    expect(one(kim).plans.map((p) => p.by)).toEqual(["You"]);
    await undo();
    expect(one(kim).plans).toMatchObject([{ by: "Sam", when: when - HOUR }, { by: "You" }]);
    // Only the time goes: no step, no name of the runbook.
    expect(net.entries.get(planKey(key, SAM.id))).toMatchObject({ value: { v: 1, kind: "plan", by: "Sam", at: expect.any(Number), when: when - HOUR } });
  });

  it("goes by who wrote it, whatever name the entry gives", async () => {
    const sam = await join(SAM), lee = await raw(LEE);
    const { key } = await sam.shareRunbook(QUEUE);
    await lee.update(planKey(key, SAM.id), { v: 1, kind: "plan", by: "Sam", at: Date.now(), when: soon() });
    expect(one(sam).plans).toEqual([]);
    await lee.update(planKey(key, LEE.id), { v: 1, kind: "plan", by: "Sam", at: Date.now(), when: Date.now() * 100 });
    expect(one(sam).plans).toEqual([]);
    await lee.update(planKey(key, LEE.id), { v: 1, kind: "tick", by: "Lee", at: Date.now(), run: "" });
    expect(one(sam).plans).toEqual([]);
  });

  it("stands until the runbook was run through, by anyone, and comes back when a step is unticked", async () => {
    const sam = await join(SAM), kim = await join(KIM);
    const { key } = await sam.shareRunbook(QUEUE);
    const [a, b] = one(sam).steps.map((s) => s.id) as [string, string];
    await sam.plan(key, soon());
    await new Promise((r) => setTimeout(r, 5));
    await kim.tick(key, a, true);
    expect(one(kim).plans).toHaveLength(1);
    await kim.tick(key, b, true);
    expect(one(kim).plans).toEqual([]);
    await kim.tick(key, b, false);
    expect(one(kim).plans).toHaveLength(1);
    await kim.tick(key, b, true);
    // Started over, the old plan was for the time before. A new one is for the next time.
    await kim.startOver(key);
    expect(one(sam)).toMatchObject({ done: 0, plans: [] });
    await new Promise((r) => setTimeout(r, 5));
    await sam.plan(key, soon());
    expect(one(kim).plans).toHaveLength(1);
  });

  it("whose time is past still says so for a week, and then goes, first from the screen and then from the room", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const sam = await join(SAM), when = soon();
    const { key } = await sam.shareRunbook(QUEUE);
    await sam.plan(key, when);
    vi.setSystemTime(when + PLAN_KEPT - 1);
    expect(one(sam).plans).toMatchObject([{ when }]);
    vi.setSystemTime(when + PLAN_KEPT + 1);
    expect(one(sam).plans).toEqual([]);
    expect(held()).toEqual([planKey(key, SAM.id)]);
    // His next mark, on any runbook, takes it out of the room.
    const { key: other } = await sam.shareRunbook({ ...QUEUE, title: "Another" });
    await sam.plan(other, when + 30 * DAY);
    expect(held()).toEqual([planKey(other, SAM.id)]);
  });

  it("goes with the runbook: mine at once and back with Undo, a teammate's after the minute for Undo", async () => {
    const sam = await join(SAM), kim = await join(KIM), when = soon();
    const { key } = await sam.shareRunbook(QUEUE);
    await sam.plan(key, when);
    await kim.plan(key, when);
    vi.useFakeTimers();
    const undo = await sam.stop(key);
    expect(kim.runbooks()).toEqual([]);
    expect(held()).toEqual([planKey(key, KIM.id)]);
    await undo();
    expect(one(kim).plans.map((p) => p.by).sort()).toEqual(["Sam", "You"]);
    await sam.stop(key);
    await vi.advanceTimersByTimeAsync(UNDO_MS + 1);
    expect(held()).toEqual([]);
    await expect(kim.plan(key, when)).rejects.toThrow("This runbook is no longer shared.");
  });

  it("waits without a connection and says so, is a viewer's to read alone, and a full room refuses it in words", async () => {
    const sam = await join(SAM), kim = await join(KIM), vic = await join(LEE, "viewer"), when = soon();
    const { key } = await sam.shareRunbook(QUEUE);
    net.offline(true);
    expect(await sam.plan(key, when)).toBe(true);
    expect(one(sam).plans).toMatchObject([{ waiting: true }]);
    expect(one(kim).plans).toEqual([]);
    net.offline(false);
    await vi.waitFor(() => expect(one(sam).plans).toMatchObject([{ waiting: false }]));
    expect(one(vic).plans).toMatchObject([{ by: "Sam", when }]);
    await expect(vic.plan(key, when)).rejects.toThrow("You can read what is shared here, but not add to it");
    net.fill(true);
    await expect(kim.plan(key, when)).rejects.toThrow("There is no room left");
    expect(one(sam).plans).toHaveLength(1);
  });
});
