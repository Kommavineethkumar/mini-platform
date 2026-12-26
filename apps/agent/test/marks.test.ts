import { anchorOf, lettersOf, locate } from "@mini/sdk/passage";
import { describe, expect, it } from "vitest";
import { addMark, addPin, changeMark, chatsMarkdown, dropMark, findMarks, inChatOrder, type Mark, MARKS, markedChats, marksMarkdown, NO_MARKS, readMarks, restoreMarks, tagCounts, tagsFrom } from "../src/core/marks";

const mk = (id: string, o: Partial<Mark> = {}): Mark => ({ id, item: "i1", color: "yellow", text: `words ${id}`, before: "", after: "", place: 0, at: 1, ...o });

describe("highlights in answers", () => {
  it("finds a passage again in an answer that was drawn anew, and tells two equal ones apart", () => {
    const was = lettersOf("Go by train. It is quiet. Go by train."), a = anchorOf(was, 26, 38, 1200);
    expect(a?.text).toBe("Go by train.");
    const now = lettersOf("First: Go by  train.\ufffcIt is quiet.\ufffcGo by train.");
    expect(a && locate(now, a)).toMatchObject({ from: 34, same: true });
    expect(a && locate(lettersOf("Take the plane instead, it is faster."), a)).toBeNull();
  });
  it("joins what a new highlight lies over, with their notes and tags, and can put them back", () => {
    let all = addMark(addMark(NO_MARKS, mk("a", { note: "one", tags: ["Trip"] })), mk("b", { note: "two", tags: ["trip", "food"] }));
    const was = all.marks;
    all = addMark(all, mk("c", { note: "one" }), ["a", "b"]);
    expect(all.marks).toEqual([expect.objectContaining({ id: "c", note: "one\ntwo", tags: ["Trip", "food"] })]);
    expect(restoreMarks(all, was, "c").marks.map((m) => m.id)).toEqual(["a", "b"]);
  });
  it("changes the colour, clears a note and tags that were emptied, and stops at its most", () => {
    const all = addMark(NO_MARKS, mk("a", { note: "x", tags: ["t"] }));
    expect(changeMark(all, "a", { color: "pink" }).marks[0]).toMatchObject({ color: "pink", note: "x", tags: ["t"] });
    expect(Object.keys(changeMark(all, "a", { note: "  ", tags: [] }).marks[0] ?? {})).not.toEqual(expect.arrayContaining(["note"]));
    expect(dropMark(all, "a").marks).toEqual([]);
    expect(() => addMark({ marks: Array.from({ length: MARKS.perChat }, (_, i) => mk(`${i}`)), pins: [] }, mk("z"))).toThrow(/up to 200 highlights/);
  });
  it("reads tags as they are typed, each once", () => {
    expect(tagsFrom("travel, To check ,travel, #food")).toEqual(["travel", "To check", "food"]);
    expect(tagsFrom("#one #two words")).toEqual(["one", "two words"]);
  });
  it("leaves out what it cannot read, and a chat that is gone", () => {
    expect(readMarks({ marks: [mk("a"), { id: "b" }, null], pins: "x" })).toEqual({ marks: [mk("a")], pins: [] });
    expect(readMarks("odd")).toEqual(NO_MARKS);
    const all = { c1: { marks: [mk("a", { at: 1 }), mk("b", { at: 9 })], pins: [] }, c2: { marks: [mk("c", { at: 5 })], pins: [] }, gone: { marks: [mk("d")], pins: [] } };
    expect(markedChats(all, new Map([["c1", "One"], ["c2", "Two"]])).map((x) => [x.title, x.marks.map((m) => m.id)])).toEqual([["One", ["b", "a"]], ["Two", ["c"]]]);
  });
  it("is found by its words, note, tag, colour and chat", () => {
    const chats = markedChats({ c1: { marks: [mk("a", { text: "Go before eight", tags: ["Trip"], color: "blue" }), mk("b", { note: "tell Priya" })], pins: [] } }, new Map([["c1", "Lisbon"]]));
    const ids = (f: Parameters<typeof findMarks>[1]) => findMarks(chats, f).flatMap((x) => x.marks.map((m) => m.id));
    expect(ids({ query: "eight lisbon" })).toEqual(["a"]);
    expect(ids({ query: "priya" })).toEqual(["b"]);
    expect(ids({ query: "#trip" })).toEqual(["a"]);
    expect(ids({ query: "", color: "yellow" })).toEqual(["b"]);
    expect(ids({ query: "", tag: "trip" })).toEqual(["a"]);
    expect(tagCounts(chats)).toEqual([{ tag: "Trip", count: 1 }]);
  });
  it("goes out as quotes, with the person's note marked as theirs", () => {
    expect(marksMarkdown([{ text: "One\nTwo", note: "mine", tags: ["to check"] }])).toBe("> One\n>\n> Two\n\nMy note: mine\n\n#to-check");
    expect(chatsMarkdown([{ chat: "a", title: "A", at: 1, marks: [mk("x")] }, { chat: "b", title: "B", at: 1, marks: [mk("y")] }])).toBe("## A\n\n> words x\n\n## B\n\n> words y");
  });
  it("keeps pinned messages once each, by one line of their words", () => {
    const pin = { item: "i1", who: "you" as const, text: `a\n b ${"x".repeat(300)}`, at: 1 }, all = addPin(NO_MARKS, pin);
    expect(all.pins[0]?.text.startsWith("a b x")).toBe(true);
    expect(all.pins[0]?.text.length).toBeLessThan(210);
    expect(addPin(all, pin)).toBe(all);
    expect(() => addPin({ marks: [], pins: Array.from({ length: MARKS.pins }, (_, i) => ({ ...pin, item: `${i}` })) }, pin)).toThrow(/up to 10 messages/);
  });
  it("stands in the order of the chat", () => {
    expect(inChatOrder([mk("b", { item: "i2" }), mk("a", { place: 9 }), mk("c", { place: 2 })], ["i1", "i2"]).map((m) => m.id)).toEqual(["c", "a", "b"]);
  });
});
