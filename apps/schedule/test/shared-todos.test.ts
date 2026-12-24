import { describe, expect, it } from "vitest";
import { addSharedSaid, addSharedTip, findSharedTodos, givenTo, stepsFrom } from "../src/sharedTodos";
import { TEAM_NOTES } from "../src/sharedNotes";

const me = { id: "u1", name: "Rico" }, asha = { id: "u2", name: "Asha Rao" }, ben = { id: "u3", name: "Ben" }, other = { id: "u4", name: "Ben Cole" };
const people = [me, asha, ben];
const from = (texts: string[], has: string[] = [], room = 40) => stepsFrom(texts.map((text) => ({ text })), { people, me, has, room });
const client = (out: unknown, ids = [TEAM_NOTES]) => ({ actions: async () => ({ actions: ids.map((id) => ({ id })) }), invoke: async () => out });

describe("whose a to-do is", () => {
  it("is the teammate named after an @, by their whole name or a first name only one has", () => {
    expect(givenTo("Send the deck @Asha Rao", people)).toEqual({ text: "Send the deck", who: asha });
    expect(givenTo("@asha: send the deck.", people)).toEqual({ text: "send the deck.", who: asha });
    expect(givenTo("Ask @Ben, then write it", people)).toEqual({ text: "Ask, then write it", who: ben });
  });
  it("is nobody's when the name fits two, is part of another word or an address, or nobody has it", () => {
    for (const text of ["Ask @Ben", "Write to a@Ben.example", "Ask @Benjamin", "Ask @Zoe"]) expect(givenTo(text, [me, { id: "u5", name: "Ben Two" }, other]).who).toBeNull();
    expect(givenTo("Ask @Ben Cole", [me, ben, other]).who).toBe(other);
  });
  it("keeps the words of one that is a name and nothing else", () => expect(givenTo("@Ben", people)).toEqual({ text: "@Ben", who: ben }));
});

describe("what is offered", () => {
  it("is each open to-do the meeting does not list yet, once, for whoever it names or the person here", () => {
    expect(from(["Book the room", "book the room.", "Send the deck @Ben", "Call them"], ["Call them!"])).toEqual([
      { text: "Book the room", who: me, due: "" }, { text: "Send the deck", who: ben, due: "" }]);
  });
  it("stops where the meeting is full, and cuts one that is too long for a step", () => {
    expect(from(["One", "Two", "Three"], [], 2)).toHaveLength(2);
    expect(from(["x".repeat(400)])[0]?.text).toHaveLength(200);
    expect(from(["…", "—"])).toEqual([]);
  });
  it("says what a press adds and for whom", () => {
    const one = from(["Send the deck @Ben"]), two = from(["Send the deck @Ben", "Book the room"]);
    expect(addSharedSaid(one)).toBe("Add “Send the deck” from the shared notes");
    expect(addSharedSaid(two)).toBe("Add 2 to-dos from the shared notes");
    expect(addSharedTip(two, me.id)).toBe("Send the deck (Ben); Book the room (you)");
  });
});

it("reads only an answer it knows, and nothing from a Notes that does not say", async () => {
  const todos = [{ text: " Send\nit " , due: "2026-12-30" }, { text: "Call", due: "soon" }, { text: "" }, "x", null];
  expect(await findSharedTodos(client({ team: true, noteId: "n", todos }), "k")).toEqual([{ text: "Send it", due: "2026-12-30" }, { text: "Call" }]);
  for (const c of [client({ team: true, noteId: "n" }), client({ team: false, todos }), client(null), client({ team: true, todos }, [])]) expect(await findSharedTodos(c, "k")).toEqual([]);
  expect(await findSharedTodos({ actions: async () => { throw new Error("no"); }, invoke: async () => null }, "k")).toEqual([]);
});
