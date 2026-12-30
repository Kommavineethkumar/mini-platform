// What has to be done before a trip: who does it, what of it is a person's own, and what becomes of it when the trip is copied, shared or not any more.
import { checkLauncherScreen, checkWidgetData } from "@mini/sdk";
import { createTestHost } from "@mini/sdk/testing";
import type { LauncherItem } from "@mini/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { duplicate, emptyContents, putBack, readContents, takeOut, type Contents, type Todo, type Trip } from "../src/core";
import { didWords } from "../src/did";
import { tripMarkdown } from "../src/files";
import { planText } from "../src/plan";
import { changesFrom, fromRoom, goingRow, leftWith, rowsFor, shownOf, toOwn, toShare, tripProblem, votesRow, type Whole } from "../src/team";
import { byDue, dayRead, dueNear, dueText, isMine, leftToDo, parseTodoLine, toDoLine, todoOut, toDoText, withDoer, withDone, withTodo } from "../src/todo";
import { movesText } from "../src/dialogs";
import worker, { type Actions, type Undo } from "../src/worker";
import { misfit, type Schema } from "./schema";

const ASHA = { id: "u1", name: "Asha" }, BEN = { id: "u2", name: "Ben" }, CARA = { id: "u3", name: "Cara" }, ID = "trip000001";
const TEAM = { scope: "w:1", project: "", place: "Mini HQ", by: ASHA, self: BEN };
const VISA = "todo000001", MONEY = "todo000002", KEYS = "todo000003";
const trip: Trip = { v: 1, id: ID, name: "Lisbon", from: "2027-05-14", to: "2027-05-17" };
const visa: Todo = { id: VISA, text: "Get a visa", all: true }, money: Todo = { id: MONEY, text: "Change money" }, keys: Todo = { id: KEYS, text: "Give Mia the keys", day: "2027-05-10", who: ASHA };
const at = (self: typeof BEN, ...going: (typeof BEN)[]) => ({ self, going });
/** The trip as Ben's Mini reads it from the room. */
function shared(todo: Todo[], did: [typeof BEN, string[]][] = [], going = [ASHA, BEN, CARA]): Whole {
  const back = fromRoom(ID, [...rowsFor({ trip, contents: { ...emptyContents(), todo } }), ...going.map(goingRow), ...did.map(([who, ids]) => votesRow("e", who, ids))], TEAM, emptyContents());
  if (!back) throw new Error("No trip");
  return back;
}

describe("who does it", () => {
  it("is one person, who can leave it, and another only when they mean to", () => {
    const taken = withDoer(money, BEN, "u2");
    expect(taken).toEqual({ ...money, who: BEN });
    expect(withDoer(taken, null, "u2")).toEqual(money);
    expect(withDoer(taken, BEN, "u1")).toBe(taken);
    for (const to of [ASHA, null, "everyone"] as const) expect(() => withDoer(taken, to, "u1")).toThrow("Ben does it already.");
    expect(withDoer({ ...taken, done: true }, ASHA, "u1", true)).toEqual({ ...money, who: ASHA });
    expect(withDoer(taken, "everyone", "u2")).toEqual({ ...money, all: true });
    expect(withDoer(visa, ASHA, "u1")).toEqual({ id: VISA, text: "Get a visa", who: ASHA });
  });
  it("is the only one to tick it, and whoever did what nobody had taken is who did it", () => {
    expect(withDone(money, true, undefined)).toEqual({ ...money, done: true });
    expect(withDone({ ...money, done: true }, false, undefined)).toEqual(money);
    expect(withDone(money, true, BEN)).toEqual({ ...money, who: BEN, done: true });
    expect(withDone(money, false, BEN)).toBe(money);
    expect(() => withDone(keys, true, BEN)).toThrow("Asha does it now.");
    expect(() => withDone(visa, true, BEN)).toThrow("Everyone does this for themselves.");
  });
  it("makes it that person's own, nobody's for everyone to think of, and one for all each one's own", () => {
    const all: Todo[] = [{ ...visa, did: [ASHA] }, money, keys, { id: "x", text: "Done", who: BEN, done: true }], ids = (some: Todo[]) => some.map((t) => t.id);
    expect(ids(all.filter((t) => isMine(t, at(BEN, ASHA, BEN))))).toEqual([VISA]);
    expect(ids(all.filter((t) => isMine(t, at(ASHA, ASHA, BEN))))).toEqual([KEYS]);
    expect(ids(all.filter((t) => isMine(t, at(BEN, ASHA))))).toEqual([]);
    expect(ids(leftToDo(all, at(BEN, ASHA, BEN)))).toEqual([VISA, MONEY]);
    expect(ids(leftToDo([money, { ...keys, done: true }], undefined))).toEqual([MONEY]);
    expect([toDoText(1), toDoText(2)]).toEqual(["1 thing to do before you go", "2 things to do before you go"]);
  });
  it("is told by ids, and one for all is done once all who go have done it", () => {
    const team = at(BEN, ASHA, BEN);
    expect(todoOut({ ...visa, did: [BEN] }, team)).toEqual({ id: VISA, text: "Get a visa", done: false, everyone: { did: ["u2"], left: ["u1"] } });
    expect(todoOut({ ...visa, did: [BEN, ASHA] }, team).done).toBe(true);
    expect(todoOut(visa, at(BEN)).done).toBe(false);
    expect(todoOut(keys, team)).toEqual({ id: KEYS, text: "Give Mia the keys", day: "2027-05-10", done: false, who: "u1" });
    expect(todoOut({ ...money, done: true }, undefined)).toEqual({ id: MONEY, text: "Change money", done: true });
    expect([visa, money, keys].sort(byDue).map((t) => t.id)).toEqual([KEYS, VISA, MONEY]);
  });
  it("is checked as it is typed", () => {
    expect(withTodo(keys, { day: "" })).toEqual({ id: KEYS, text: "Give Mia the keys", who: ASHA });
    expect(() => withTodo(keys, { text: " " })).toThrow("Say what has to be done");
    expect(() => withTodo(keys, { text: "x".repeat(201) })).toThrow("at most 200");
    expect(() => withTodo(keys, { day: "soon" })).toThrow("must be a date");
  });
});

describe("when it is due", () => {
  const TODAY = "2027-05-05", on = (day: string, more: object = {}): Todo => ({ id: `t${day}`, text: "Get a visa", day, ...more });
  it("is spoken of the day before, on the day and once after, to who has to do it", () => {
    const days = (all: Todo[], team?: Parameters<typeof dueNear>[1]) => dueNear(all, team, TODAY).map((d) => d.day);
    expect(days(["2027-05-03", "2027-05-04", "2027-05-05", "2027-05-06", "2027-05-07"].map((d) => on(d)))).toEqual(["2027-05-04", "2027-05-05", "2027-05-06"]);
    expect(days([on(TODAY, { done: true }), { id: "x", text: "No day" }])).toEqual([]);
    const team = at(BEN, ASHA, BEN), looks = at(CARA, ASHA, BEN);
    expect(dueNear([on(TODAY), on(TODAY, { who: ASHA }), on(TODAY, { who: BEN }), on(TODAY, { all: true }), on(TODAY, { all: true, did: [BEN] })], team, TODAY))
      .toEqual([{ day: TODAY, nobody: true }, { day: TODAY }, { day: TODAY }]);
    // Who does not go has only what they took on.
    expect(dueNear([on(TODAY), on(TODAY, { all: true })], looks, TODAY)).toEqual([]);
    expect(dueNear([on(TODAY, { who: CARA })], looks, TODAY)).toHaveLength(1);
    expect(leftToDo([on(TODAY)], looks)).toEqual([]);
    expect(leftToDo([on(TODAY, { done: true })], team)).toEqual([]);
  });
  it("is counted and never named, since others can see the reminder", () => {
    const say = (...all: [string, true?][]) => dueText(all.map(([day, nobody]) => ({ day, ...(nobody ? { nobody } : {}) })), TODAY);
    expect(say()).toBe("");
    expect(say(["2027-05-04"])).toBe("1 thing to do before you go was due yesterday");
    expect(say(["2027-05-05"], ["2027-05-05"])).toBe("2 things to do before you go are due today");
    expect(say(["2027-05-06"], ["2027-05-05"])).toBe("1 thing to do before you go is due today. 1 more is due tomorrow");
    expect(say(["2027-05-06"], ["2027-05-05"], ["2027-05-04"])).toBe("1 thing to do before you go was due yesterday. 2 more are due by tomorrow");
    expect(say(["2027-05-06", true])).toBe("1 thing to do before you go is due tomorrow and nobody does it yet");
    expect(say(["2027-05-06", true], ["2027-05-06", true])).toBe("2 things to do before you go are due tomorrow and nobody does them yet");
    expect(say(["2027-05-06", true], ["2027-05-06"])).toBe("2 things to do before you go are due tomorrow");
  });
  it("is the first thing said once it is due, and a number until then", () => {
    expect(toDoLine([], TODAY)).toBeNull();
    expect(toDoLine([on("2027-05-06"), money], TODAY)).toEqual({ title: "To do before you go", about: ["2 things"], urgent: false });
    expect(toDoLine([on("2027-05-05")], TODAY)).toEqual({ title: "Get a visa", about: ["Due today"], urgent: true });
    expect(toDoLine([on("2027-05-01"), money, keys], TODAY)).toEqual({ title: "Get a visa", about: ["Was due 1 May", "2 more things to do"], urgent: true });
  });
});

describe("a day typed with it", () => {
  // A Wednesday.
  const TODAY = "2027-05-05", read = (typed: string, last?: string) => parseTodoLine(typed, TODAY, last);
  it("is taken out of the words", () => {
    for (const [typed, day] of [
      ["Get a visa by 9 May", "2027-05-09"], ["Get a visa by 9 May 2028", "2028-05-09"], ["Get a visa, by the 9th of May.", "2027-05-09"], ["Get a visa by May 9", "2027-05-09"], ["Get a visa by may 9th, 2027", "2027-05-09"],
      ["Get a visa by 2 Sept", "2027-09-02"], ["Get a visa by 2 september", "2027-09-02"], ["Get a visa by 2 Jan", "2028-01-02"], ["Get a visa by 2027-05-09", "2027-05-09"], ["Get a visa by Sun 9 May", "2027-05-09"],
      ["Get a visa BY Friday", "2027-05-07"], ["Get a visa before Friday", "2027-05-06"], ["Get a visa by tue", "2027-05-11"], ["Get a visa before 1 June", "2027-05-31"], ["Get a visa by today", TODAY], ["Get a visa by tomorrow", "2027-05-06"], ["Get a visa before tomorrow", TODAY],
    ] as const) expect(read(typed), typed).toEqual({ text: "Get a visa", day });
    expect(read("Go by bus before Friday")).toEqual({ text: "Go by bus", day: "2027-05-06" });
  });
  it("stays in them when it is not clearly a day that is still to come", () => {
    for (const typed of [
      "Get a visa", "by 9 May", "Get a visa 9 May", "Get a visa by May", "Get a visa by 9", "Get a visa by 9/5/2027", "Get a visa by 31 June", "Get a visa by 9 May 10:00", "Get a visa by Wednesday", "Get a visa by next Friday", "Dry it by sun",
      "Get a visa by Mon 9 May", "Get a visa by 4 May 2027", "Get a visa before today", "Go by train", "Stand-by 9 May", "Tell Mia before we go", "Finish by May 40",
      "Drop by Friday", "Come by 9 May", "Stop by Fri", "Swing by 9 May", "Pop by tomorrow",
    ]) expect(read(typed), typed).toEqual({ text: typed });
    // The next one there is would be after the trip.
    expect(read("Get a visa by 3 May", "2027-05-17")).toEqual({ text: "Get a visa by 3 May" });
    expect(read("Get a visa by 3 May")).toEqual({ text: "Get a visa", day: "2028-05-03" });
    expect(read(`${"x".repeat(200)} by 9 May`).day).toBeUndefined();
  });
  it("is shown before it is added", () => {
    expect([dayRead("2027-05-09", TODAY), dayRead("2028-05-09", TODAY), dayRead(undefined, TODAY)]).toEqual(["By Sun 9 May", "By Tue 9 May 2028", ""]);
  });
});

describe("moving the trip", () => {
  it("says what goes along before it does", () => {
    expect(movesText(3, 0, 2)).toBe("3 things on the plan go 2 days later. Bookings keep their dates.");
    expect(movesText(1, 1, -1)).toBe("1 thing on the plan goes 1 day earlier, and so does the day for 1 thing to do before. Bookings keep their dates.");
    expect(movesText(2, 2, 7)).toBe("2 things on the plan go 7 days later, and so do the days for 2 things to do before. Bookings keep their dates.");
    expect(movesText(0, 1, 7)).toBe("The day for 1 thing to do before goes 7 days later. Bookings keep their dates.");
  });
});

describe("in the team's room", () => {
  it("is one entry for each thing, and one of each person's own for their ticks", () => {
    const back = shared([visa, money, { ...keys, done: true }], [[BEN, [VISA, "gone000001"]], [CARA, [VISA, KEYS]]]);
    expect(back.contents.todo).toEqual([{ ...visa, did: [BEN, CARA] }, money, { ...keys, done: true }]);
    expect(readContents(JSON.parse(JSON.stringify(back.contents)))).toEqual(back.contents);
    // A tick is nobody's change to the thing.
    expect(changesFrom(back, { ...back, contents: { ...back.contents, todo: [visa, money, { ...keys, done: true }] } })).toEqual([]);
    // Who does not go is not counted, until they go after all.
    expect(shared([visa], [[CARA, [VISA]]], [ASHA, BEN]).contents.todo).toEqual([visa]);
  });
  it("is read with care, whatever a teammate's Mini wrote", () => {
    const read = (value: object) => fromRoom(ID, [...rowsFor({ trip, contents: emptyContents() }), { id: `j.${VISA}`, value }], TEAM, emptyContents())?.contents.todo;
    expect(read({ text: "" })).toEqual([]);
    expect(read({ text: "A\u0000 b", day: "never", doing: "all", by: 4 })).toEqual([{ id: VISA, text: "A b" }]);
    expect(read({ text: "A", doing: ["by", null, true] })).toEqual([{ id: VISA, text: "A" }]);
    expect(read({ text: "A", doing: ["someday", BEN, true] })).toEqual([{ id: VISA, text: "A" }]);
    expect(tripProblem(`j.${VISA}`, { text: 4 })).not.toBeNull();
    expect(tripProblem(`j.${VISA}`, { text: "A", later: { x: 1 } })).toBeNull();
    expect([tripProblem("e.u2", []), tripProblem("e.u2", { ids: [] })]).toEqual(["It is not part of a shared trip.", null]);
  });
  it("shows the same in a form as it is kept", () => {
    for (const t of [visa, money, keys]) expect(shownOf(`j.${t.id}`, todoOut(t, at(BEN, ASHA, BEN)))).toBe(shownOf(`j.${t.id}`, t));
    expect(shownOf(`j.${VISA}`, visa)).not.toBe(shownOf(`j.${VISA}`, { ...visa, all: undefined }));
  });
  it("is told to the team without its words or a name", () => {
    const say = (before: Todo[], after: Todo[], undo?: boolean) => didWords(changesFrom({ trip, contents: { ...emptyContents(), todo: before } }, { trip, contents: { ...emptyContents(), todo: after } }), undo);
    const ben: Todo = { ...money, who: BEN };
    expect([
      say([], [money]), say([], [money, keys]), say([money], []), say([money], [{ ...money, text: "Euros" }]), say([money], [ben]), say([ben], [{ ...ben, done: true }]),
      say([money], [{ ...ben, done: true }]), say([{ ...ben, done: true }], [ben]), say([ben], [{ ...money, all: true }]), say([money], [ben], true),
    ]).toEqual([
      "added something to do", "added 2 things to do", "deleted something to do", "changed something to do", "changed who does what", "finished something to do",
      "finished something to do", null, "changed who does what", "took a change back",
    ]);
  });
});

describe("when the trip goes elsewhere", () => {
  const own: Whole = { trip, contents: { ...emptyContents(), todo: [money, { id: KEYS, text: "Give Mia the keys", done: true }] } };
  it("stays with who shares it, as theirs to do", () => {
    expect(toShare(own, ASHA, false).contents.todo).toEqual([{ ...money, by: ASHA, who: ASHA }, { id: KEYS, text: "Give Mia the keys", done: true, by: ASHA, who: ASHA }]);
  });
  it("is whole in a trip of one's own again, ticked as far as it was", () => {
    const back = shared([visa, money, { ...keys, done: true }], [[BEN, [VISA]]]);
    expect(toOwn(back).contents.todo).toEqual([{ id: VISA, text: "Get a visa", done: true }, money, { id: KEYS, text: "Give Mia the keys", day: "2027-05-10", done: true }]);
    expect(toOwn(shared([visa], [[CARA, [VISA]]])).contents.todo).toEqual([{ id: VISA, text: "Get a visa" }]);
  });
  it("leaves the others with what they do, or added while nobody does it", () => {
    const back = shared([{ ...visa, by: ASHA }, { ...money, by: BEN }, { ...keys, by: BEN }, { id: "todo000004", text: "Feed the cat", by: ASHA, who: BEN }]);
    expect(leftWith(back, "new")?.contents.todo.map((t) => t.text)).toEqual(["Change money", "Feed the cat"]);
    expect(leftWith(shared([keys]), "new")).toBeNull();
  });
  it("comes along to a copy with its days moved, nothing ticked and nobody on it", () => {
    let n = 0;
    const c: Contents = { ...emptyContents(), todo: [{ ...visa, by: ASHA, did: [BEN] }, { ...keys, done: true }] }, copy = (from: string) => { n = 0; return duplicate(trip, c, "new", "Again", from, () => `n${n++}`).contents.todo; };
    expect(copy("2028-05-12")).toEqual([{ id: "n0", text: "Get a visa" }, { id: "n1", text: "Give Mia the keys", day: "2028-05-08" }]);
    expect(copy("")).toEqual([{ id: "n0", text: "Get a visa" }, { id: "n1", text: "Give Mia the keys" }]);
  });
  it("is taken out and put back", () => {
    const { contents, names } = takeOut(own.contents, [KEYS], "k", "2027-05-01");
    expect([names, contents.todo]).toEqual([["Give Mia the keys"], [money]]);
    expect(putBack(contents, "k").todo).toEqual(own.contents.todo);
  });
  it("is in the person's own file, with their own ticks, and not in the plan that is sent to others", () => {
    const back = shared([visa, keys], [[BEN, [VISA]]]);
    expect(tripMarkdown(back.trip, back.contents, false, "2027-05-01")).toContain("## To do before you go\n\n- [ ] Give Mia the keys (by 10 May 2027)\n- [x] Get a visa\n");
    expect(tripMarkdown(trip, emptyContents(), false, "2027-05-01")).not.toContain("To do");
    expect(planText({ name: "Lisbon", when: "", status: "ahead" }, { days: [], outside: [], ideas: [] }, true)).not.toContain("visa");
  });
});

describe("the worker", () => {
  let host: ReturnType<typeof createTestHost>, restore: () => void;
  beforeEach(() => { host = createTestHost({ manifest, now: new Date(2027, 4, 5, 10) }); restore = host.clock.install(); });
  afterEach(() => restore());
  async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"], caller?: object): Promise<Awaited<Actions[K]["output"]>> {
    host.clock.advance(1);
    const out = await host.run(worker, action, input, caller) as Awaited<Actions[K]["output"]>;
    expect(misfit(JSON.parse(JSON.stringify(out)), (manifest.actions.find((a) => a.id === action)?.output ?? {}) as Schema), action).toBeNull();
    return out;
  }
  const undo = (u: Undo | undefined) => host.run(worker, u?.action ?? "", u?.input), list = async (trip?: string) => (await run("trips.get.v1", trip ? { trip } : {})).todo;
  const dates = async () => (await run("trips.dates.list.v1", { from: "2027-05-05", to: "2027-05-31" }, { actor: { kind: "app", appId: "dev.mini.schedule" } })).dates;

  it("adds, changes, ticks and deletes, each with a way back", async () => {
    await run("trips.add.v1", { name: "Tuscany", from: "2027-05-14", to: "2027-05-21" });
    expect(await list()).toBeUndefined();
    const a = await run("trips.todo.add.v1", { text: "get a visa", who: "me" }), b = await run("trips.todo.add.v1", { text: "Change money", day: "2027-05-12" });
    expect([a.item, b.item]).toEqual([{ id: a.item.id, text: "Get a visa", done: false }, { id: b.item.id, text: "Change money", day: "2027-05-12", done: false }]);
    expect((await list())?.map((t) => t.text)).toEqual(["Change money", "Get a visa"]);
    expect((await run("trips.list.v1", {})).next).toMatchObject({ toDo: 2 });
    expect((await run("trips.next.v1", {})).text).toBe("Tuscany, in 9 days, 14 to 21 May. 2 things to do before you go.");
    expect((await run("trips.next.v1", {})).todo).toBe("- [ ] Change money, by Wed 12 May\n- [ ] Get a visa");
    const done = await run("trips.todo.update.v1", { item: "visa", done: true });
    expect(done.item.done).toBe(true);
    expect((await run("trips.next.v1", {})).text).toContain("1 thing to do before you go.");
    // Ticked already: nothing changes, so there is nothing to take back.
    expect(await run("trips.todo.update.v1", { item: "visa", done: true })).toEqual({ item: done.item });
    await undo(done.undo);
    expect((await list())?.some((t) => t.done)).toBe(false);
    const moved = await run("trips.todo.update.v1", { item: "money", text: "Get euros", day: "" });
    expect(moved.item).toEqual({ id: b.item.id, text: "Get euros", done: false });
    await undo(moved.undo);
    expect((await list())?.[0]).toEqual(b.item);
    const gone = await run("trips.remove.v1", { items: [b.item.id] });
    expect(gone.removed).toEqual(["Change money"]);
    await undo(gone.undo);
    await undo(a.undo ?? undefined);
    expect(await list()).toEqual([b.item]);
    await expect(run("trips.todo.update.v1", { item: "dentist", done: true })).rejects.toThrow("There is no thing to do called “dentist”.");
    await expect(run("trips.todo.add.v1", { text: "" })).rejects.toThrow("Say what has to be done");
  });
  it("keeps the other ways back however many are ticked", async () => {
    await run("trips.add.v1", { name: "Tuscany" });
    const gone = await run("trips.remove.v1", { items: [(await run("trips.todo.add.v1", { text: "Visa" })).item.id] });
    const { item } = await run("trips.todo.add.v1", { text: "Money" });
    for (let i = 0; i < 30; i++) await run("trips.todo.update.v1", { item: item.id, done: i % 2 === 0 });
    await undo(gone.undo);
    expect((await list())?.map((t) => t.text)).toEqual(["Visa", "Money"]);
  });
  it("goes with a trip that is deleted and brought back, and with a copy", async () => {
    const { trip: t } = await run("trips.add.v1", { name: "Tuscany", from: "2027-05-14", to: "2027-05-21" });
    await run("trips.todo.add.v1", { text: "Get a visa", day: "2027-05-10" });
    await run("trips.todo.update.v1", { item: "visa", done: true });
    await undo((await run("trips.delete.v1", { trip: t.id })).undo);
    expect(await list()).toMatchObject([{ text: "Get a visa", done: true }]);
    const copy = await run("trips.duplicate.v1", { trip: t.id, from: "2028-05-14" });
    expect(await list(copy.trip.id)).toMatchObject([{ text: "Get a visa", day: "2028-05-10", done: false }]);
  });
  it("gives Schedule what has a day and is not done, also of a trip without dates, to tick off there", async () => {
    const { trip: t } = await run("trips.add.v1", { name: "Tuscany", from: "2027-08-14", to: "2027-08-21" }), { trip: open } = await run("trips.add.v1", { name: "Japan" });
    const { item } = await run("trips.todo.add.v1", { trip: t.id, text: "Get a visa", day: "2027-05-10" });
    await run("trips.todo.add.v1", { trip: t.id, text: "Change money" });
    await run("trips.todo.add.v1", { trip: open.id, text: "Renew my passport", day: "2027-05-08" });
    const [passport, first] = await dates();
    expect(passport).toMatchObject({ title: "Renew my passport", day: "2027-05-08", detail: "To do before Japan" });
    expect(first).toEqual({ id: `${t.id}/todo/${item.id}`, title: "Get a visa", day: "2027-05-10", detail: "To do before Tuscany", open: { view: "main", params: { trip: t.id, tab: "plan" } }, done: { label: "Mark done", said: "Marked done", action: "trips.todo.update.v1", input: { trip: t.id, item: item.id, done: true } }, move: { action: "trips.todo.update.v1", input: { trip: t.id, item: item.id }, day: "day" } });
    const done = first?.done, r = await run("trips.todo.update.v1", (done && "input" in done ? done.input : undefined) as never);
    expect((await dates()).map((d) => d.title)).toEqual(["Renew my passport"]);
    await undo(r.undo);
    expect(await dates()).toHaveLength(2);
  });
  it("leaves what an agent gives as its words as they are", async () => {
    await run("trips.add.v1", { name: "Tuscany", from: "2027-05-14", to: "2027-05-21" });
    const { item } = await run("trips.todo.add.v1", { text: "Get a visa by 9 May" });
    expect(item).toEqual({ id: item.id, text: "Get a visa by 9 May", done: false });
  });
  it("stands on the widget and the launcher: a number, and first of all what is due by now", async () => {
    await run("trips.add.v1", { name: "Tuscany", from: "2027-05-14", to: "2027-05-21" });
    const rows = async () => { const w = await run("trips.widget.next.v1", {}); expect(checkWidgetData(w)).toBeNull(); return w.items?.map((i) => [i.title, i.subtitle]); };
    const facts = async () => { const s = await run("trips.launcher.open.v1", {}); expect(checkLauncherScreen(s)).toBeNull(); return (s as { sections: { items: LauncherItem[] }[] }).sections[0]?.items[0]?.detail?.facts?.map((f) => [f.label, f.value]); };
    expect([await rows(), await facts()]).toEqual([[["Nothing planned yet", "Open the trip to add to it"]], [["When", "14 to 21 May"]]]);
    await run("trips.todo.add.v1", { text: "Get a visa", day: "2027-05-06" });
    expect(await rows()).toEqual([["To do before you go", "1 thing"]]);
    await run("trips.todo.add.v1", { text: "Change money" });
    await run("trips.plan.add.v1", { text: "20:00 dinner", day: "2027-05-14" });
    await run("trips.plan.add.v1", { text: "Uffizi", day: "2027-05-15" });
    await run("trips.packing.add.v1", { item: "Hat" });
    const next = ["Dinner", "Fri 14 May, 20:00"], pack = ["Packing", "0 of 1 packed"], count = ["To do before you go", "2 things"], uffizi = ["Uffizi", "Sat 15 May"];
    expect(await rows()).toEqual([next, pack, count, uffizi]);
    expect(await facts()).toEqual([["When", "14 to 21 May"], ["Next", "Dinner · Fri 14 May, 20:00"], pack, count]);
    host.clock.set(new Date(2027, 4, 6, 0, 1));
    expect(await rows()).toEqual([["Get a visa", "Due today · 1 more thing to do"], next, pack, uffizi]);
    // In the last days, over the packing list.
    host.clock.set(new Date(2027, 4, 12, 9));
    expect(await rows()).toEqual([["Get a visa", "Was due 6 May · 1 more thing to do"], next, ["Hat", undefined]]);
    expect((await facts())?.[0]).toEqual(["To do before you go", "Get a visa · Was due 6 May · 1 more thing to do"]);
    await run("trips.todo.update.v1", { item: "visa", done: true });
    expect(await rows()).toEqual([next, ["To do before you go", "1 thing"], ["Hat", undefined]]);
    host.clock.set(new Date(2027, 4, 14, 9));
    expect((await rows())?.map(([title]) => title)).toEqual(["Dinner", "Packing", "Uffizi"]);
    expect((await facts())?.map(([label]) => label)).toEqual(["When", "Next", "Packing"]);
  });
  it("counts nothing to do before a trip that is on", async () => {
    await run("trips.add.v1", { name: "Tuscany", from: "2027-05-04", to: "2027-05-21" });
    await run("trips.todo.add.v1", { text: "Get a visa" });
    expect((await run("trips.list.v1", {})).next).not.toHaveProperty("toDo");
    expect((await run("trips.next.v1", {})).text).toBe("Tuscany, day 2 of 18, 4 to 21 May.");
  });
});
