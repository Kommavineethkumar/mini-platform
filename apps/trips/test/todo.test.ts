// What has to be done before a trip: who does it, what of it is a person's own, and what becomes of it when the trip is copied, shared or not any more.
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { duplicate, emptyContents, putBack, readContents, takeOut, type Contents, type Todo, type Trip } from "../src/core";
import { didWords } from "../src/did";
import { tripMarkdown } from "../src/files";
import { planText } from "../src/plan";
import { changesFrom, fromRoom, goingRow, leftWith, rowsFor, shownOf, toOwn, toShare, tripProblem, votesRow, type Whole } from "../src/team";
import { byDue, isMine, leftToDo, todoOut, toDoText, withDoer, withDone, withTodo } from "../src/todo";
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
    await undo(a.undo);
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
    expect(first).toEqual({ id: `${t.id}/todo/${item.id}`, title: "Get a visa", day: "2027-05-10", detail: "To do before Tuscany", open: { view: "main", params: { trip: t.id, tab: "plan" } }, done: { label: "Mark done", said: "Marked done", action: "trips.todo.update.v1", input: { trip: t.id, item: item.id, done: true } } });
    const r = await run("trips.todo.update.v1", first?.done?.input as never);
    expect((await dates()).map((d) => d.title)).toEqual(["Renew my passport"]);
    await undo(r.undo);
    expect(await dates()).toHaveLength(2);
  });
  it("counts nothing to do before a trip that is on", async () => {
    await run("trips.add.v1", { name: "Tuscany", from: "2027-05-04", to: "2027-05-21" });
    await run("trips.todo.add.v1", { text: "Get a visa" });
    expect((await run("trips.list.v1", {})).next).not.toHaveProperty("toDo");
    expect((await run("trips.next.v1", {})).text).toBe("Tuscany, day 2 of 18, 4 to 21 May.");
  });
});
