// Session helper (Labs): what it works out from the cards. Pure, and the same on every screen.
import { describe, expect, it } from "vitest";
import {
  askedNoteId, earlierLabel, earlierOf, sinceOf, sinceText, eventNoteId, groupsOf, groupsText, helperInvite, helperLab, lastActivity, laneNames, likeness, notesOf, oldNotes,
  otherSide, promptText, quietDue, QUIET_AFTER_ACTIVITY_MS, QUIET_MS, stem, sumText, themeName, whyText, wordsOf, writerOf,
  type HelperNote,
} from "../src/helper";
import { boardOf, validEntry, type Entry, type Item } from "../src/model";

const rico = { id: "rico", name: "Rico" };
const ben = { id: "ben", name: "Ben" };
const card = (id: string, text: string, at: number, lane = "ideas", by = rico): Entry<Item> => ({ id, value: { t: "card", text, lane, by, at } });
const vote = (c: string, who: string, at: number): Entry<Item> => ({ id: `v:${c}:${who}`, value: { t: "vote", card: c, by: { id: who, name: who }, at } });
const board = (entries: Entry<Item>[]) => boardOf(entries, "brainstorm", "rico");
const note = (id: string, at: number, over: Partial<HelperNote> = {}): Entry<Item> => ({ id, value: { t: "helpnote", kind: "sum", why: "asked", text: "A note.", by: rico, at, ...over } });

describe("words", () => {
  it("cuts words back so their forms meet", () => {
    expect(stem("onboarding")).toBe(stem("onboard"));
    expect(stem("emails")).toBe(stem("email"));
  });
  it("leaves out small words", () => {
    const w = wordsOf("A faster Onboarding for the new team");
    expect([...w.values()]).toEqual(["faster", "onboarding", "team"]);
  });
  it("counts shared words", () => {
    expect(likeness(wordsOf("Faster onboarding emails"), wordsOf("Onboarding emails are slow"))).toBeGreaterThan(0.3);
    expect(likeness(wordsOf("Faster onboarding emails"), wordsOf("Fix the parking lot"))).toBe(0);
  });
});

describe("cards that say the same", () => {
  const entries = [
    card("a", "Shorter onboarding emails", 1),
    card("b", "Onboarding emails are too long", 2),
    card("c", "Send fewer onboarding emails", 3),
    card("d", "Fix the parking lot", 4),
    card("e", "Weekly demo day", 5, "shortlist"),
    card("f", "A demo day every Friday", 6, "shortlist"),
    vote("c", "ben", 7),
  ];
  it("groups them lane by lane, names the theme and leads with the most voted", () => {
    const groups = groupsOf(board(entries));
    expect(groups).toHaveLength(2);
    expect(groups[0]).toEqual({ name: "Onboarding and emails", lane: "ideas", cards: ["c", "a", "b"] });
    expect(groups[1]!.lane).toBe("shortlist");
    expect(groups[1]!.name).toMatch(/^Demo/);
  });
  it("leaves a card that is already under a stack to its stack", () => {
    const groups = groupsOf(board(entries), new Map([["b", "a"]]));
    expect(groups[0]!.cards).toEqual(["c", "a"]);
  });
  it("names a theme from the words most cards share", () => {
    expect(themeName([wordsOf("Cheaper lunch"), wordsOf("Better lunch options")], "x")).toBe("Lunch");
    expect(themeName([wordsOf("Alpha"), wordsOf("Beta")], "Fallback words here")).toBe("Fallback words here");
  });
  it("says so plainly", () => {
    expect(groupsText(groupsOf(board(entries)), laneNames("brainstorm"))).toMatch(/^2 themes stand out: Onboarding and emails \(3\) and Demo/);
    expect(groupsText([], laneNames("brainstorm"))).toMatch(/No cards look alike/);
  });
});

describe("sum up", () => {
  const entries = [card("a", "Ship it", 1), card("b", "Wait a week", 2, "ideas", ben), vote("a", "ben", 3), vote("a", "rico", 4)];
  it("counts cards and people, and names what leads", () => {
    const line = sumText({ board: board(entries), kind: "brainstorm", veiled: false, groups: [] });
    expect(line).toContain("2 cards from 2 people");
    expect(line).toContain("Most votes: “Ship it” (2)");
    expect(line).toContain("Nothing in Shortlist and Decided yet.");
  });
  it("never says votes while they are hidden", () => {
    const line = sumText({ board: board(entries), kind: "brainstorm", veiled: true, groups: [] });
    expect(line).not.toMatch(/vote/i);
  });
  it("opens with the part that ended", () => {
    expect(sumText({ board: board(entries), kind: "brainstorm", veiled: false, groups: [], ended: "The votes are in." })).toMatch(/^The votes are in\. 2 cards/);
  });
});

describe("the other side", () => {
  const c = board([card("a", "Move the standup to 10", 1)]).lanes[0]!.cards[0]!;
  it("asks questions, the same ones on every screen, new ones when asked again", () => {
    const one = otherSide(c, 0);
    expect(one.text).toContain("to test it, not to stop it");
    expect(one.asks).toHaveLength(3);
    expect(one.asks.every((q) => q.endsWith("?"))).toBe(true);
    expect(otherSide(c, 0)).toEqual(one);
    expect(otherSide(c, 1).asks).not.toEqual(one.asks);
  });
});

describe("prompts", () => {
  it("are built from the board when it can be, and are the same for the same key", () => {
    const b = board([card("a", "Who owns the budget?", 1)]);
    const p = promptText(b, "brainstorm", false, "k1");
    expect(p).toBe(promptText(b, "brainstorm", false, "k1"));
    expect(typeof p).toBe("string");
  });
  it("still has one for an empty board", () => {
    expect(promptText(board([]), "meeting", false, "k").length).toBeGreaterThan(10);
  });
});

describe("riding along", () => {
  const helper = helperInvite(rico, 1000);
  it("offers one prompt a while after people last did something", () => {
    expect(quietDue(helper, 5000, 6000, false)).toBe(5000 + QUIET_MS);
    expect(quietDue({ ...helper, mode: "asked" }, 5000, 6000, false)).toBeNull();
    expect(quietDue(helper, 5000, 6000, true)).toBeNull();
    expect(quietDue(helper, 0, 6000, false)).toBeNull();
    expect(quietDue(helper, 5000, 5000 + QUIET_AFTER_ACTIVITY_MS + 1, false)).toBeNull();
  });
  it("counts only what people did, not its own notes", () => {
    expect(lastActivity([card("a", "x", 10), note("hn:1", 99)])).toBe(10);
  });
  it("writes its own notes from one screen: whoever invited it, else the first here", () => {
    expect(writerOf(helper, ["ben", "rico"])).toBe("rico");
    expect(writerOf(helper, ["zoe", "ben"])).toBe("ben");
    expect(writerOf(helper, [])).toBeNull();
  });
});

describe("notes", () => {
  it("are newest first, and the oldest are cleared past the limit", () => {
    const list = Array.from({ length: 42 }, (_, i) => note(`hn:${i}`, i));
    const notes = notesOf(list);
    expect(notes[0]!.id).toBe("hn:41");
    expect(oldNotes(notes)).toEqual(["hn:2", "hn:1", "hn:0"]);
  });
  it("say who asked", () => {
    expect(whyText({ why: "asked", by: ben })).toBe("Ben asked");
    expect(whyText({ why: "quiet", by: ben })).toBe("The room went quiet");
  });
  it("are kept only in their own places, and only whole", () => {
    expect(validEntry("helper", helperInvite(rico, 1))).toBeNull();
    expect(validEntry("c1", helperInvite(rico, 1))).not.toBeNull();
    expect(validEntry(askedNoteId(5, "rico"), note("x", 5).value)).toBeNull();
    expect(validEntry(eventNoteId("quiet", "abc"), note("x", 5).value)).toBeNull();
    expect(validEntry("c1", note("x", 5).value)).not.toBeNull();
    expect(validEntry("hn:1", { ...note("x", 5).value, extra: 1 })).not.toBeNull();
    expect(validEntry("hn:1", { ...note("x", 5).value, kind: "shout" })).not.toBeNull();
    expect(validEntry("helper", { ...helperInvite(rico, 1), mode: "always" })).not.toBeNull();
  });
});

describe("the switch", () => {
  it("is on only when set to true", () => {
    expect(helperLab({ labsHelper: true })).toBe(true);
    expect(helperLab({ labsHelper: "yes" })).toBe(false);
    expect(helperLab(undefined)).toBe(false);
  });
});

describe("earlier notes", () => {
  it("are every note but the one on show, newest first", () => {
    const ns = [{ id: "c" }, { id: "b" }, { id: "a" }];
    expect(earlierOf(ns, "c").map((n) => n.id)).toEqual(["b", "a"]);
    expect(earlierOf(ns, null).map((n) => n.id)).toEqual(["c", "b", "a"]);
    expect(earlierLabel(1)).toBe("1 earlier note");
    expect(earlierLabel(3)).toBe("3 earlier notes");
  });
});

describe("what came of a prompt", () => {
  const cara = { id: "cara", name: "Cara" };
  const dev = { id: "dev", name: "Dev" };
  it("counts the cards written since, with who wrote them, and keeps names out during a round", () => {
    const b = board([card("a", "old", 1), card("b", "one", 20, "ideas", ben), card("c", "two", 30), card("d", "three", 40, "ideas", ben)]);
    expect(sinceOf(b, 10)).toEqual({ n: 3, names: ["Ben", "Rico"] });
    expect(sinceText(sinceOf(b, 10), false)).toBe("3 cards since, from Ben and Rico");
    expect(sinceText(sinceOf(b, 10), true)).toBe("3 cards since");
    expect(sinceText(sinceOf(b, 35), false)).toBe("1 card since, from Ben");
    expect(sinceText(sinceOf(b, 99), false)).toBe("");
    const many = board([card("a", "x", 20, "ideas", ben), card("b", "y", 21), card("c", "z", 22, "ideas", cara), card("d", "w", 23, "ideas", dev)]);
    expect(sinceText(sinceOf(many, 10), false)).toBe("4 cards since, from Ben, Rico and 2 more");
  });
});
