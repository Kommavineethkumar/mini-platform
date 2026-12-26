import { afterEach, describe, expect, it } from "vitest";
import { canHelpBody, finishedBody, giveBackBody, handoverBody, movedBody, stuckBody, takeBody, trackBody, type HandoverComment } from "@mini/briefs/handover";
import { commentsWanted, movedLines, movedSince, notSaid, putMoved, READS, withoutSaid, type MovedInput, type MovedTask } from "../src/moved";

const LAST = 1000, people = [{ id: "me", name: "Asha Rao" }, { id: "ben", name: "Ben Smith" }, { id: "cy", name: "Cy" }];
const task = (id: string, o: Partial<MovedTask> = {}): MovedTask => ({ id, title: `Task ${id}`, column: "todo", assignee: "user:me", assigneeLabel: "Asha Rao", assignedBy: null, updatedAt: LAST + 50, commentCount: 1, ...o });
let n = 0;
const says = (by: string, body: string, at = LAST + 100, more: Partial<HandoverComment> = {}): HandoverComment => ({ id: `c${n++}`, author: { id: by, name: by }, from: null, body, createdAt: at, ...more });
const lines = (tasks: MovedTask[], comments: Record<string, HandoverComment[]> = {}, more: Partial<MovedInput> = {}) =>
  movedLines({ tasks, doneColumn: "done", people, me: "me", since: LAST, comments: new Map(Object.entries(comments)), today: "2026-12-10", ...more }).map(l => `${l.box}: ${l.text}`);

describe("what moved since the last check-in", () => {
  it("says what a Finished note says, with people named, and only my own note from since then", () => {
    const done = task("1", { title: "Write the copy", column: "done" });
    expect(lines([done], { 1: [says("me", finishedBody(["ben"], "It is in the shared folder.\n@{cy} has the pictures"))] })).toEqual(["done: Write the copy: It is in the shared folder. Cy has the pictures"]);
    expect(lines([done], { 1: [says("me", finishedBody(["ben"], "Old"), LAST - 1)] })).toEqual([]);
    expect(lines([done], { 1: [says("ben", finishedBody(["me"], "Theirs"))] })).toEqual([]);
    expect(lines([done], { 1: [says("me", finishedBody(["ben"]))] })).toEqual([]);
    expect(lines([done], { 1: [says("me", finishedBody([], "By a bot"), LAST + 1, { from: "bot:me/x" })] })).toEqual([]);
    expect(lines([{ ...done, column: "todo" }], { 1: [says("me", finishedBody([], "It came back out of Done"))] })).toEqual([]);
  });

  it("names a hand-over only while it stands and was written since then", () => {
    const given = task("1", { title: "Write the copy", assignee: "user:ben", assigneeLabel: "Ben", assignedBy: "user:me" });
    expect(lines([given], { 1: [says("me", handoverBody("ben", { next: "Pick a title" }))] })).toEqual(["done: Handed Write the copy to Ben Smith"]);
    expect(lines([given], { 1: [says("me", handoverBody("ben", {}), LAST)] })).toEqual([]);
    expect(lines([given])).toEqual([]); // only assigned: nobody can say when
    expect(lines([{ ...given, assignee: "user:cy" }], { 1: [says("me", handoverBody("ben", {}))] })).toEqual([]);
    const back = task("1", { assignedBy: "user:ben" });
    expect(lines([back], { 1: [says("me", handoverBody("ben", {})), says("ben", giveBackBody("me", "No time"), LAST + 200)] })).toEqual([]);
  });

  it("says that I took work over once I answered, in the place its task has", () => {
    const mine = task("1", { title: "Pick images", assignedBy: "user:ben", updatedAt: LAST - 500 });
    const gave = says("ben", handoverBody("me", {}), LAST - 500);
    expect(lines([mine], { 1: [gave] })).toEqual([]);
    expect(lines([mine], { 1: [gave, says("me", takeBody("ben"))] })).toEqual(["next: Pick images, taken over from Ben Smith"]);
    expect(lines([{ ...mine, due: "2026-12-01" }], { 1: [gave, says("me", takeBody("ben"))] })).toEqual(["blockers: Pick images, taken over from Ben Smith"]);
    expect(lines([mine], { 1: [gave, says("me", takeBody("ben"), LAST - 100)] })).toEqual([]);
    expect(lines([{ ...mine, assignedBy: "user:me" }], { 1: [says("me", takeBody())] })).toEqual([]);
  });

  it("says on each of my tasks what it waits for and who has it, and never a task this Board does not show", () => {
    const images = task("i", { title: "Pick images", assignee: "user:ben" }), free = task("f", { title: "Budget", assignee: null, assigneeLabel: null });
    const waits = (id: string, on: string[]) => task(id, { blockedBy: on.map(x => ({ id: x, title: "Kept elsewhere" })) });
    expect(lines([waits("1", ["i", "f", "hidden"]), waits("2", ["i"]), images, free])).toEqual(["blockers: Task 1 (waiting on “Pick images”, with Ben Smith; and “Budget”, which nobody has yet)", "blockers: Task 2 (waiting on “Pick images”, with Ben Smith)"]);
    expect(lines([waits("1", ["i"]), { ...images, column: "done" }])).toEqual([]);
    expect(lines([waits("1", ["i"]), { ...images, assignee: "user:me" }])).toEqual([]);
    expect(lines([{ ...waits("1", ["i"]), column: "done" }, images])).toEqual([]);
    expect(lines([{ ...waits("1", ["i"]), assignee: "user:cy" }, images])).toEqual([]);
  });

  it("reads the comments of few tasks, the newest first, and none that cannot say anything", () => {
    const many = Array.from({ length: 50 }, (_, i) => task(`d${i}`, { column: "done", updatedAt: LAST + i + 1 }));
    const wanted = commentsWanted(many, "me", LAST, "done");
    expect([wanted.length, wanted[0]?.id]).toEqual([READS, "d49"]);
    expect(commentsWanted([
      task("quiet", { column: "done", commentCount: 0 }), task("old", { column: "done", updatedAt: LAST }), task("own", { assignedBy: "user:me" }),
      task("theirs", { assignee: "user:ben", assignedBy: "user:cy" }), task("bot", { assignee: "bot:me/x", assignedBy: "user:me" }), task("given", { assignedBy: "user:ben", updatedAt: 1 }),
    ], "me", LAST, "done").map(t => t.id)).toEqual(["given", "own"]); // my own open task last, for "I'm stuck"
  });

  it("goes back a week for a first check-in, and never before the last one", () => {
    expect(movedSince(50, 100)).toBe(50);
    expect(movedSince(null, 8 * 86_400_000)).toBe(86_400_000);
  });
});

describe("putting the lines in", () => {
  const more = { key: "a", box: "done" as const, text: "Ship: It is out", instead: "Ship" }, plain = { key: "b", box: "blockers" as const, text: "Waiting for Ben: Pick images" };
  it("takes the place of the drafted line only, and leaves everything written as it is", () => {
    expect(putMoved({ done: "Mine\n- Ship\n- Later", next: "", blockers: "Typed " }, [more, plain]).words).toEqual({ done: "Mine\n- Ship: It is out\n- Later", next: "", blockers: "Typed\n- Waiting for Ben: Pick images" });
    expect(putMoved({ done: "Ship it well", next: "", blockers: "" }, [more])).toEqual({ words: { done: "Ship it well\n- Ship: It is out", next: "", blockers: "" }, added: 1 });
  });
  it("adds nothing twice, whatever box it is in, and a later draft does not list the task again", () => {
    const form = { done: "- Ship: It is out", next: "* waiting for Ben: pick images", blockers: "" };
    expect(notSaid(form, [more, plain])).toEqual([]);
    expect(putMoved(form, [more, plain])).toEqual({ words: form, added: 0 });
    // What was written under the project's own questions is not touched.
    const answers = [{ id: "q1", asked: "What did you learn?", text: "Ask early" }];
    expect(putMoved({ done: "", next: "", blockers: "", answers }, [more]).words.answers).toBe(answers);
    expect(withoutSaid(form, { done: "- Ship\n- Shipping", next: "- Plan", blockers: "" })).toEqual({ done: "- Shipping", next: "- Plan", blockers: "" });
  });
});

describe("where I said that I am stuck", () => {
  const poster = task("1", { title: "Print the poster", due: "2027-01-08" }), said = says("me", stuckBody("ben", "waiting for the printer", "To do"));
  const at = { now: LAST + 1000, places: new Map([["todo", "To do"], ["rev", "In review"]]) };
  const offer = (comments: HandoverComment[], t = poster, others: MovedTask[] = []) =>
    movedLines({ tasks: [t, ...others], doneColumn: "done", people, me: "me", since: LAST, comments: new Map([["1", comments]]), today: "2026-12-10", ...at });
  const words = (comments: HandoverComment[], t = poster, others: MovedTask[] = []) => offer(comments, t, others).map(l => `${l.box}: ${l.text}`);

  it("puts what is in the way under Blockers, with who offered help, however long before the last check-in", () => {
    expect(words([said])).toEqual(["blockers: Print the poster: waiting for the printer"]);
    expect(words([says("me", stuckBody("ben", "waiting for the printer"), LAST - 500)])).toEqual(["blockers: Print the poster: waiting for the printer"]);
    expect(words([said, says("cy", canHelpBody("me"), LAST + 200)])).toEqual(["blockers: Print the poster: waiting for the printer, Cy is helping"]);
    expect(words([says("me", stuckBody("ben"))])).toEqual(["blockers: Print the poster: I'm stuck"]);
  });
  it("says nothing once I am no longer stuck, the task is done or in review, or somebody else said it", () => {
    expect(words([said, says("me", trackBody("ben"), LAST + 200)])).toEqual([]);
    expect(words([said], { ...poster, column: "done" })).toEqual([]);
    expect(words([said], { ...poster, column: "rev" })).toEqual([]);
    expect(words([says("ben", stuckBody("me", "waiting for paper"))])).toEqual([]);
    expect(words([says("ben", stuckBody("me", "waiting for paper"))], { ...poster, assignee: "user:ben" })).toEqual([]);
  });
  it("is one line with what the task waits for", () => {
    expect(words([said], { ...poster, blockedBy: [{ id: "i" }] }, [task("i", { title: "Buy paper", assignee: "user:ben" })])).toEqual(["blockers: Print the poster: waiting for the printer (waiting on “Buy paper”, with Ben Smith)"]);
  });
  it("moves the drafted line from Up next, and is not there twice after another draft", () => {
    const form = putMoved({ done: "", next: "- Plan\n- Print the poster", blockers: "Mine" }, offer([said])).words;
    expect(form).toEqual({ done: "", next: "- Plan", blockers: "Mine\n- Print the poster: waiting for the printer" });
    expect(putMoved(form, offer([said])).added).toBe(0);
    expect(putMoved({ done: "", next: "", blockers: "- Print the poster (was due Mon 4 Jan)" }, offer([said])).words.blockers).toBe("- Print the poster: waiting for the printer");
    expect(withoutSaid(form, { done: "", next: "- Print the poster", blockers: "- Print the poster (waiting on “X”)", more: ["- Print the poster", "- Later"] })).toEqual({ done: "", next: "", blockers: "", more: ["- Later"] });
  });
  it("is not offered when the box already says it, by hand or before somebody offered help", () => {
    const helped = offer([said, says("cy", canHelpBody("me"), LAST + 200)]);
    for (const blockers of ["Waiting for the printer.", "Print the poster, still waiting for the printer", "- Print the poster: waiting for the printer"]) expect(notSaid({ done: "", next: "", blockers }, helped)).toEqual([]);
    expect(notSaid({ done: "", next: "", blockers: "The printer" }, helped)).toHaveLength(1);
  });
  it("says a new date in Up next while the task still has it", () => {
    const moved = says("me", movedBody("ben", "2027-01-04", "2027-01-08"));
    expect(words([moved])).toEqual(["next: Print the poster, moved to Friday 8 January"]);
    expect(words([moved], { ...poster, due: "2027-01-12" })).toEqual([]);
  });
});

describe("the day it goes by when it is not told one", () => {
  const zone = process.env.TZ;
  afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
  const took = (due: string, now: string) => movedLines({ tasks: [task("1", { title: "Pick images", assignedBy: "user:ben", due })], doneColumn: "done", people, me: "me", since: LAST, now: Date.parse(now),
    comments: new Map([["1", [says("ben", handoverBody("me", {}), LAST - 500), says("me", takeBody("ben"))]]]) }).map(l => l.box);
  it("is the person's own, not the one in London", () => {
    process.env.TZ = "America/New_York"; // Thursday evening here, Friday there: what is due on Thursday is not late yet
    expect(took("2026-12-10", "2026-12-10T21:00-05:00")).toEqual(["next"]);
    expect(took("2026-12-09", "2026-12-10T21:00-05:00")).toEqual(["blockers"]);
    process.env.TZ = "Asia/Kolkata"; // early on Friday here, Thursday there: what was due on Thursday is late
    expect(took("2026-12-10", "2026-12-11T01:00+05:30")).toEqual(["blockers"]);
  });
});
