// What people voted for and nobody took further (voteLeads.ts), giving a task nobody has (handToWhom.ts), and when a question may be
// asked again (asks.ts).
import { describe, expect, it, vi } from "vitest";
import { mayAskAgain, workdayAfter } from "../src/asks";
import { linksOf, readBoard, type BoardRead, type LinkEntry, type Outcome } from "../src/boardTasks";
import { isAsk, type ThreadView } from "../src/feedback";
import { giveTask, notGiven } from "../src/handToWhom";
import { madeWords } from "../src/LooseEnds";
import { ideaSession, leadsOf, undecided } from "../src/voteLeads";
import type { Doc, Shape, ShapeId } from "../src/model";
import { madeTasks } from "../src/outcomes";
import { ideaId, sessionId, type Session, type Stored } from "../src/workshop";

const ID = "aaaaaaaaaaaa", idea = (n: number) => ideaId(ID, `bbbbbbbbbbb${n}`);
const asha = { id: "u_a", name: "Asha" };
const session = (stage: "decide" | "published", o: Partial<Session> = {}): Session => ({ kind: "workshop", id: ID, title: "Pick one", facilitator: asha, stage, opened: { collect: 1, vote: 1, decide: 1 }, voters: 3,
  results: [{ idea: idea(1), text: "Lower the price", author: asha, votes: 5 }, { idea: idea(2), text: "Yearly discount", author: asha, votes: 3 }, { idea: idea(3), text: "Tell sales", author: asha, votes: 2 }, { idea: idea(4), text: "Ask press", author: asha, votes: 0 }],
  ...(stage === "published" ? { decision: { idea: idea(1), title: "Go to 10", rationale: "", review: null, followUps: [{ title: "Tell sales", assignee: asha, due: null }] },
    publication: { state: "published", by: asha, at: 2, decisionTask: { id: "d", title: "Go to 10" }, tasks: [{ id: "w1", title: "Tell sales", assignee: asha }] } } : {}), ...o } as Session);
const stored = (s: Session): Stored<unknown>[] => [{ id: sessionId("u_a"), value: s, by: "u_a", at: 1, seq: 1 }];
const note = (text: string, o: object = {}): Shape => ({ kind: "sticky", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", text, ...o } as Shape);
const doc = (o: Record<string, Shape>): Doc => new Map(Object.entries(o)) as unknown as Doc;
const link = (shape: string, title = "x", state: "made" | "making" = "made"): LinkEntry => ({ id: `canvas:${shape}`, value: { kind: "task", shape, title, name: "Asha", state, ...(state === "made" ? { task: "t9" } : {}) }, seq: 1, by: "u_a", at: 5 } as LinkEntry);
const leads = (o: Partial<Parameters<typeof leadsOf>[0]>) => leadsOf({ doc: doc({}), workshop: [], dots: null, links: new Map(), views: [], ...o });

describe("nothing came of these yet", () => {
  it("offers a finished workshop’s voted ideas, without the one chosen, its follow-ups and those nobody voted for", () => {
    expect(leads({ workshop: stored(session("published")) })).toEqual([{ key: idea(2), title: "Yearly discount", votes: 3, workshop: "Pick one", input: { title: "Yearly discount", notes: "From the workshop “Pick one”." } }]);
  });
  it("leaves a closed vote to the workshop until its decision is published", () => {
    expect(leads({ workshop: stored(session("decide")) })).toEqual([]);
    expect(undecided(stored(session("decide")))?.title).toBe("Pick one");
    expect(undecided(stored(session("published")))).toBeNull();
  });
  it("offers voted stickies most votes first, without the count in their words, and not those with a task on its way or a question", () => {
    const d = doc({ "s:1": note("Fix login\nOn Safari\n\n4 votes"), "s:2": note("Rename it\n12 votes"), "s:3": note("Has a task\n9 votes"), "s:4": note("Is asked about\n8 votes"), "s:5": note("No votes here"), "s:6": note("Dotted"), "s:7": note("Hidden\n7 votes", { hidden: true }) });
    const views = [{ id: "t:1", value: { kind: "thread", shape: "s:4", ask: {} }, replies: [], orphan: false }] as unknown as ThreadView[];
    const out = leads({ doc: d, dots: new Map([["s:6" as ShapeId, 2]]), views, links: linksOf([link("s:3", "x", "making")], "u_a", 10) });
    expect(out.map((l) => [l.title, l.votes])).toEqual([["Rename it", 12], ["Fix login", 4], ["Dotted", 2]]);
    expect(out[1]?.input).toEqual({ title: "Fix login", notes: "On Safari" });
  });
  it("does not bring the next ones up when the top of the vote has been dealt with", () => {
    const d = doc(Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`s:${i}`, note(`Idea ${i}\n${20 - i} votes`)])));
    expect(leads({ doc: d })).toHaveLength(5);
    expect(leads({ doc: d, links: linksOf([link("s:0"), link("s:1")], "u_a", 10) }).map((l) => l.title)).toEqual(["Idea 2", "Idea 3", "Idea 4"]);
  });
  it("lists an idea’s task as the workshop’s, never as made from something that is gone", () => {
    expect([ideaSession(idea(2)), ideaSession("s:1"), ideaSession("i:1")]).toEqual([ID, null, null]);
    expect(madeTasks(linksOf([link(idea(2), "Yearly discount")], "u_a", 10), () => false, stored(session("published")))[0]).toEqual({ task: "t9", title: "Yearly discount", from: { is: "workshop", name: "Pick one", was: "" } });
  });
  it("says what was made, what a teammate made first, and what was not", () => {
    const out = (...is: Outcome[]) => madeWords(is.map((x, i) => ({ title: `T${i}`, is: x })));
    expect(out({ is: "made", task: "a", found: false }, { is: "made", task: "b", found: false })).toEqual({ text: "2 tasks added to the Board. Nobody has them yet.", problem: null });
    expect(out({ is: "made", task: "a", found: false }, { is: "taken" }, { is: "refused", why: "No." })).toEqual({ text: "1 task added to the Board. Nobody has it yet. Someone else made one of these first.", problem: "“T2”: No." });
  });
});

describe("giving a task nobody has", () => {
  const ben = { id: "u_b", name: "Ben" };
  const board = (t: object | null): BoardRead => readBoard({ board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: t ? [{ id: "t1", title: "Write", columnId: "todo", ...t }] : [] }) as BoardRead;
  it("goes to the person who was picked, by address", async () => {
    const update = vi.fn().mockResolvedValue({});
    expect(await giveTask({ task: "t1", to: ben, read: async () => board({}), update })).toEqual({ is: "given" });
    expect(update).toHaveBeenCalledWith({ id: "t1", assignee: "user:u_b" });
  });
  it.each([[{ assignee: "Cleo" }, "Cleo has this task now, so nothing was changed."], [{ columnId: "done" }, "This task is done now, so nothing was changed."], [null, "This task is no longer on the Board."]])("changes nothing when it moved on meanwhile (%j)", async (t, words) => {
    const update = vi.fn(), out = await giveTask({ task: "t1", to: ben, read: async () => board(t), update });
    expect(update).not.toHaveBeenCalled();
    expect(out.is !== "given" && notGiven(out)).toBe(words);
  });
  it("does not give without looking first, and says why it was refused", async () => {
    const update = vi.fn().mockRejectedValue(Object.assign(new Error("You can only view this board"), { code: "forbidden" }));
    expect(await giveTask({ task: "t1", to: ben, read: async () => { throw new Error("no"); }, update })).toMatchObject({ is: "refused" });
    expect(update).not.toHaveBeenCalled();
    expect(await giveTask({ task: "t1", to: ben, read: async () => board({}), update })).toEqual({ is: "refused", why: "The task was not given to Ben. You can only view this board." });
  });
  it("asks the Board when only the answer was lost, and never claims what it cannot see", async () => {
    const lost = vi.fn().mockRejectedValue(Object.assign(new Error("late"), { code: "timeout" }));
    const reads = (after: object) => { let n = 0; return async () => board(n++ ? after : {}); };
    expect(await giveTask({ task: "t1", to: ben, read: reads({ assignee: "Ben" }), update: lost })).toEqual({ is: "given" });
    expect(await giveTask({ task: "t1", to: ben, read: reads({ assignee: "Cleo" }), update: lost })).toEqual({ is: "taken", by: "Cleo" });
    expect(await giveTask({ task: "t1", to: ben, read: reads({}), update: lost })).toMatchObject({ is: "refused", why: expect.stringContaining("could not confirm") });
  });
});

describe("asking again", () => {
  const at = (day: number, h: number) => new Date(2026, 11, day, h).getTime(); // 1 December 2026 is a Tuesday
  it("waits a working day, over a weekend too, and from when they said they are on it", () => {
    expect(workdayAfter(at(1, 10))).toBe(at(2, 10));
    expect(workdayAfter(at(4, 15))).toBe(at(7, 15));
    expect(workdayAfter(at(5, 9))).toBe(at(8, 0));
    expect([mayAskAgain({ at: at(1, 10) }, at(2, 9)), mayAskAgain({ at: at(1, 10) }, at(2, 11)), mayAskAgain({ at: at(1, 10), on: at(2, 9) }, at(2, 11))]).toEqual([false, true, false]);
  });
  it("keeps a few earlier notices, and refuses what is none", () => {
    const ask = { to: asha, by: asha, at: 1, note: "note-0001" };
    expect([isAsk(ask), isAsk({ ...ask, earlier: ["note-0000"] }), isAsk({ ...ask, earlier: [1] }), isAsk({ ...ask, earlier: Array(6).fill("note-0000") })]).toEqual([true, true, false, false]);
  });
});
