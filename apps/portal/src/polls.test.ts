import { describe, expect, it } from "vitest";
import type { Address } from "@mini/types";
import { EMPTY_POLL, checkPoll, chosenBy, closesAt, closingText, fieldTime, leading, parsePoll, pastedOptions, pollWords, pressed, share, turnout, withVote, type Poll } from "./polls";

const poll = (more: Partial<Poll> = {}): Poll => ({ message: "m1", seq: 1, question: "Lunch?", options: [{ text: "Pizza", votes: 2, by: ["bea", "cal"] }, { text: "Thai", votes: 1, by: ["amy"] }, { text: "Tacos", votes: 0, by: [] }],
  multiple: false, private: false, voters: 3, mine: [1], canVote: true, canClose: false, ...more });
const NOON = new Date(2026, 11, 26, 12, 0).getTime();

describe("a poll", () => {
  it("is told from its words only when they are the portal's", () => {
    expect(pollWords("Poll: Lunch?\n1. Pizza\n2. Thai")).toEqual({ question: "Lunch?", options: ["Pizza", "Thai"] });
    for (const x of ["Poll: Lunch?", "Poll: Lunch?\n1. Pizza", "Poll: Lunch?\n1. Pizza\n3. Thai", "Lunch?\n1. Pizza\n2. Thai", "Poll: Lunch?\nPizza\nThai"]) expect(pollWords(x)).toBeNull();
  });
  it("never holds names of a private one, whatever was sent", () => {
    const got = parsePoll({ message: "m1", seq: 1, question: "Q", private: true, voters: 1, mine: [0, 9, "x"], options: [{ text: "A", votes: 1, by: ["amy"] }, { text: "B", votes: 0 }] });
    expect(got?.options).toEqual([{ text: "A", votes: 1 }, { text: "B", votes: 0 }]);
    expect(got?.mine).toEqual([0]);
    expect(parsePoll({ message: "m1" })).toBeNull();
  });
  it("counts a press at once: another choice, none, and several where it takes several", () => {
    expect(pressed(poll(), 0)).toEqual([0]);
    expect(pressed(poll(), 1)).toEqual([]);
    expect(pressed(poll({ multiple: true }), 0)).toEqual([0, 1]);
    const moved = withVote(poll(), "amy", [0]);
    expect(moved.options.map((o) => [o.votes, o.by])).toEqual([[3, ["bea", "cal", "amy"]], [0, []], [0, []]]);
    expect([moved.voters, withVote(poll(), "amy", []).voters, withVote(poll({ mine: [], voters: 2 }), "amy", [2]).voters]).toEqual([3, 2, 3]);
  });
  it("says who is ahead, how many voted and when it closes", () => {
    expect([leading(poll()), leading(poll({ options: [{ text: "A", votes: 1 }, { text: "B", votes: 1 }] })), leading(poll({ options: [{ text: "A", votes: 0 }, { text: "B", votes: 0 }] }))]).toEqual([[0], [], []]);
    expect(share(poll(), { votes: 2 })).toBe(67);
    expect([turnout(poll(), 8), turnout(poll(), 2), turnout({ voters: 0 }, 8)]).toEqual(["3 of 8 people voted", "3 people voted", "No votes yet"]);
    expect(chosenBy({ by: ["bea", "amy"] }, { "user:bea": "Bea Lund" }, "user:amy" as Address)).toEqual(["You", "Bea Lund"]);
    expect(closingText({}, NOON)).toBe("");
    expect(closingText({ closesAt: NOON + 20 * 60_000 }, NOON)).toBe("Closes in 20 minutes");
    expect(closingText({ closesAt: NOON + 30_000 }, NOON)).toBe("Closes in less than a minute");
    expect(closingText({ closesAt: NOON + 86_400_000 }, NOON)).toMatch(/^Closes tomorrow at 12:00/);
    expect(closingText({ closesAt: NOON, closedAt: NOON - 3_600_000 }, NOON)).toMatch(/^Closed today at 11:00/);
  });
});

describe("asking one", () => {
  it("says what is missing where it is missing, and leaves empty lines out", () => {
    expect(checkPoll(EMPTY_POLL, NOON)).toEqual({ wrong: { question: "Write a question.", options: { 0: "Write an option.", 1: "Write an option." } } });
    expect(checkPoll({ ...EMPTY_POLL, question: "Lunch?", options: ["Pizza", "", " pizza "] }, NOON)).toEqual({ wrong: { options: { 2: "This option is there already." } } });
    expect(checkPoll({ ...EMPTY_POLL, question: " Lunch \n today? ", options: ["Pizza", "", "Thai"], private: true }, NOON)).toEqual({ ask: { question: "Lunch today?", options: ["Pizza", "Thai"], multiple: false, private: true } });
  });
  it("closes when the choice says, and never in the past", () => {
    const d = { ...EMPTY_POLL, question: "Lunch?", options: ["A", "B"] };
    expect(closesAt("day", "", NOON)).toBe(new Date(2026, 11, 27, 12, 0).getTime());
    expect([closesAt("never", "", NOON), closesAt("hour", "", NOON)]).toEqual([undefined, NOON + 3_600_000]);
    expect(checkPoll({ ...d, closing: "pick", picked: fieldTime(NOON - 60_000) }, NOON)).toEqual({ wrong: { closing: "Choose a time that is still to come." } });
    expect(checkPoll({ ...d, closing: "pick", picked: "" }, NOON)).toEqual({ wrong: { closing: "Choose a day and time." } });
    expect(checkPoll({ ...d, closing: "pick", picked: fieldTime(NOON + 60_000) }, NOON)).toMatchObject({ ask: { closesAt: NOON + 60_000 } });
  });
  it("takes a pasted list as options, without its bullets", () => {
    expect(pastedOptions(["", "Thai"], 0, "- Pizza\n2) Sushi\n\n• Tacos")).toEqual(["Pizza", "Sushi", "Tacos", "Thai"]);
    expect(pastedOptions(["", ""], 0, "one line")).toBeNull();
    expect(pastedOptions([""], 0, Array.from({ length: 14 }, (_, i) => `o${i}`).join("\n"))).toHaveLength(10);
  });
});
