// What came of the cards that became tasks (taskOutcome.ts) in every copy of a session, and what a press on several cards says of
// itself (taskRun.ts).
import { describe, expect, it, vi } from "vitest";
import type { Standing } from "../src/cardTasks";
import { boardOf, veil, type Item } from "../src/model";
import { pickedTaskCards, recapShare } from "../src/nextJobs";
import { outlineText, partText, recapParts, recapText, type Says } from "../src/recapOrder";
import { couldBeTasks, couldWords, marksOf, outcomeLine, outcomesOf } from "../src/taskOutcome";
import { endWords, makeLabel, progressWords, runTasks, type RowState } from "../src/taskRun";

const by = { id: "u1", name: "Asha" };
const card = (id: string, text: string, lane: string, at: number, label?: "action" | "risk") => ({ id, value: { t: "card", text, lane, by, at, ...(label ? { label } : {}) } as Item });
const board = boardOf([
  card("a", "Book the boat", "actions", 1), card("b", "Ask Lisbon", "actions", 2), card("c", "Send the invite", "actions", 3), card("d", "Print badges", "notes", 4, "action"),
  card("e", "Check the weather", "notes", 5), { id: "v", value: { t: "vote", card: "b", by, at: 6 } as Item },
], "meeting", "u1");
const known = (column: string, done = false, holder?: string): { standing: Standing } => ({ standing: { is: "known", state: { id: "t", title: "T", column, done, ...(holder ? { holder } : {}) } } });
const came = outcomesOf(new Map([["a", known("Done", true, "Ben")], ["b", known("Doing", false, "Ben")], ["d", known("To do")], ["e", known("To do", false, "Cy")], ["c", { standing: { is: "unknown" } }]]));

const part = (id: string, says: Says) => recapParts("meeting", board, says).filter((p) => p.id === id).map((p) => partText(p, says)).join("");

describe("what came of the cards", () => {
  it("counts the tasks the Board told of, and says nothing without one", () => {
    expect(outcomeLine(came)).toBe("On the Board: 1 of 4 tasks done");
    expect(outcomeLine(new Map())).toBeNull();
    expect(outcomeLine(outcomesOf(new Map([["a", known("Done", true)], ["b", known("Done", true)]])))).toBe("On the Board: all 2 done");
    expect(outcomeLine(outcomesOf(new Map([["a", known("To do")]])))).toBe("On the Board: 1 task, not done yet");
  });

  it("ticks what is done and says who has the rest, in the summary, a lane and a note", () => {
    const tasks = marksOf(came), actions = "- [ ] Ask Lisbon (1 vote) (Ben, Doing)\n- [x] Book the boat\n- [ ] Send the invite\n- [ ] Print badges (Notes)\n";
    expect(part("actions", { tasks })).toBe(`## Actions\n\n${actions}`);
    expect(recapText("Offsite", "meeting", board, "today", { tasks })).toContain(`${actions}`);
    // A card that is a task is written as one in any lane.
    expect(part("notes", { tasks })).toBe("## Notes\n\n- [ ] Check the weather (Cy, To do)\n");
    const note = outlineText("meeting", board, false, "today", { tasks });
    expect(note).toContain("- [ ] Ask Lisbon (1 vote) (Ben, Doing)\n- [x] Book the boat\n");
    expect(note).toContain("- [ ] Check the weather (Cy, To do)");
    expect(outlineText("meeting", veil(board), true, "today", { tasks })).not.toMatch(/1 vote/);
  });

  it("changes nothing where no card has a task, and sends nobody's name to an app the person picks", () => {
    const none = marksOf(new Map());
    expect(recapText("Offsite", "meeting", board, "today", { tasks: none })).toBe(recapText("Offsite", "meeting", board, "today"));
    expect(outlineText("meeting", board, false, "today", { tasks: none })).toBe(outlineText("meeting", board, false, "today"));
    expect(part("actions", { tasks: none })).toBe("## Actions\n\n- [ ] Ask Lisbon (1 vote)\n- [ ] Book the boat\n- [ ] Send the invite\n- [ ] Print badges (Notes)\n");
    expect(JSON.stringify(recapShare({ session: "s", title: "Offsite", kind: "meeting" }, board, false, "today", { tasks: marksOf(came) }))).not.toContain("Ben");
  });
});

describe("several cards in one press", () => {
  const cards = ["a", "b", "c", "d"].map((id) => ({ id, text: `Card ${id}`, on: true }));

  it("offers the selected cards of any lane, all ticked", () => {
    expect(pickedTaskCards(board, new Set(["e", "c", "gone"]), false)).toEqual([{ id: "e", text: "Check the weather", on: true }, { id: "c", text: "Send the invite", on: true }]);
  });

  it("makes them one after another, goes on past a failure, and tells where each is", async () => {
    const steps: string[] = [];
    let busy = 0;
    const make = vi.fn(async (id: string) => {
      expect(++busy).toBe(1);
      await Promise.resolve();
      busy--;
      if (id === "b") throw new Error("no answer");
      return id === "a" ? { is: "made" as const, task: "t", found: false } : id === "c" ? { is: "taken" as const } : { is: "gone" as const };
    });
    const end = await runTasks(cards, make, (id, s) => steps.push(`${id} ${s?.is ?? "out"}`), () => true);
    expect(steps).toEqual(["a making", "a made", "b making", "b refused", "c making", "c taken", "d making", "d out"]);
    expect(end).toEqual({ made: 1, found: 0, taken: 1, refused: [{ text: "Card b", why: "No task was made. no answer" }] });
  });

  it("stops when the session is left", async () => {
    let here = true;
    const make = vi.fn(async () => { here = false; return { is: "made" as const, task: "t", found: false }; });
    expect(await runTasks(cards, make, () => {}, () => here)).toBeNull();
    expect(make).toHaveBeenCalledTimes(1);
  });

  it("says it in plain words", () => {
    const rows = (...is: ("made" | "making" | "waiting")[]) => new Map(is.map((x, i) => [String(i), { is: x } as RowState]));
    expect([progressWords(rows("made", "making", "waiting")), progressWords(rows("making")), makeLabel(3), makeLabel(1), makeLabel(0)]).toEqual(["Making 2 of 3 tasks…", "Making the task…", "Make 3 tasks", "Make 1 task", "Make tasks"]);
    const none = { made: 0, found: 0, taken: 0, refused: [] }, why = { text: "Card b", why: "No task was made. Priority is required." };
    expect(endWords({ ...none, made: 3 })).toBe("3 tasks added to the Board.");
    expect(endWords({ ...none, made: 3, found: 1, taken: 1 })).toBe("2 tasks added to the Board. 1 task was already there. Someone else was first with 1 card.");
    expect(endWords({ ...none, made: 1, refused: [why] })).toBe("1 task added to the Board. 1 card has no task yet.");
    expect(endWords({ ...none, refused: [why] }, true)).toBe("“Card b” has no task yet. No task was made. Priority is required.");
    expect(endWords({ ...none, refused: [why, { text: "Card c", why: "Other." }] }, true)).toBe("2 cards have no task yet. Open Make tasks again to see why.");
  });
});

it("says how many more cards could be tasks: the ones Make tasks ticks by itself that have none", () => {
  const cards = [{ id: "a", text: "A", on: true }, { id: "b", text: "B", on: true }, { id: "c", text: "C", on: false }];
  const link = { t: "task", card: "a", title: "A", by: { id: "u", name: "U" }, at: 1, state: "making" } as const;
  expect([couldBeTasks(cards, () => undefined), couldBeTasks(cards, (c) => (c === "a" ? link : undefined))]).toEqual([2, 1]);
  expect([couldWords(3, true), couldWords(1, true), couldWords(3, false), couldWords(1, false)]).toEqual(["3 more could be tasks", "1 more could be a task", "3 cards could be tasks on the Board", "1 card could be a task on the Board"]);
});
