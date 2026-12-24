import { describe, expect, it } from "vitest";
import { keptHas, keptPeople, nameMatch, openTasks, readPerson, sharedEvents, teamPeople, threadWith, whoIsMeant } from "./people";

const board = { people: [{ id: "sam", name: "Sam Lee", email: "sam@acme.test" }, { id: "samira", name: "Samira Noor" }, { id: "me", name: "Vee" }, { id: "agent/x y", name: "A bot" }] };
const team = teamPeople(board, [{ id: "sam", name: "Sam Lee", place: "In Canvas" }, { id: "priya", name: "Priya", place: "Online" }], "me");
const kept = keptPeople({ people: [{ id: "k1", name: "Sam Ortiz", lastText: "last talked 5 weeks ago", how: "met in rehab", circles: ["Private"], found: "a note about Sam" }] });
const meant = (q: string, list = [...team, ...kept]) => { const m = whoIsMeant(readPerson(q), list); return m && { want: m.ask.want, who: m.people.map((x) => x.p.name), ...(m.what ? { what: m.what } : {}) }; };

describe("who the workspace holds", () => {
  it("is Board's people and whoever is here, without the person themself or anything that is not a person", () => {
    expect(team.map((p) => [p.name, p.state, p.email])).toEqual([["Sam Lee", "Here now, in Canvas", "sam@acme.test"], ["Samira Noor", "Not here now", undefined], ["Priya", "Here now", undefined]]);
  });
  it("does not say anyone is away where it cannot know", () => {
    expect(teamPeople(board, null, "me").map((p) => p.state)).toEqual(["In this workspace", "In this workspace"]);
  });
  it("keeps nothing of Keep in touch but a name and when you last talked", () => {
    expect(kept).toEqual([{ key: "kept:k1", id: "k1", from: "kept", name: "Sam Ortiz", here: false, state: "Last talked 5 weeks ago" }]);
    expect(keptHas({ person: { has: ["phone"], notes: [{ text: "secret" }], contact: { phone: "1" } } })).toEqual({ phone: true, email: false });
  });
});

describe("what the words ask", () => {
  it("finds a person by a part of their name, the best named first", () => {
    expect(nameMatch("sam", { name: "Sam Lee" })).toBe(3);
    expect(nameMatch("sam", { name: "Samira Noor" })).toBe(2);
    expect(nameMatch("am", { name: "Sam Lee" })).toBe(0);
    expect(meant("sam")).toEqual({ want: "person", who: ["Sam Lee", "Sam Ortiz", "Samira Noor"] });
    expect(meant("sam@ac")).toEqual({ want: "person", who: ["Sam Lee"] });
    expect(meant("s")).toBeNull();
  });
  it.each([
    ["tasks for sam", { want: "tasks", who: ["Sam Lee"] }], ["Sam's tasks", { want: "tasks", who: ["Sam Lee"] }], ["sams tasks", { want: "tasks", who: ["Sam Lee"] }],
    ["message sam lee", { want: "message", who: ["Sam Lee"] }], ["call sam lee", { want: "call", who: ["Sam Lee"] }], ["sam lee email", { want: "email", who: ["Sam Lee"] }],
    ["task for Sam: send budget", { want: "assign", who: ["Sam Lee"], what: "send budget" }], ["task for sam to send budget", { want: "assign", who: ["Sam Lee"], what: "send budget" }],
    ["task for sam lee send budget", { want: "assign", who: ["Sam Lee"], what: "send budget" }], ["task for sam", { want: "assign", who: ["Sam Lee"] }],
  ])("%s", (q, want) => { expect(meant(q)).toEqual(want); });
  it.each(["my tasks", "new tasks", "call sam at 5pm", "remind me to call sam", "task for the launch", "message", "text tools"])("%s names nobody", (q) => { expect(meant(q)).toBeNull(); });
});

describe("what you have together", () => {
  it("lists their open tasks, the soonest first, and not what is done", () => {
    const t = openTasks({ board: { columns: [{ id: "a", name: "To do" }, { id: "z", name: "Done" }] }, tasks: [{ id: "1", title: "Later", columnId: "a", column: "To do" }, { id: "2", title: "Over", columnId: "z", column: "Done" }, { id: "3", title: "Soon", columnId: "a", column: "To do", due: "2026-12-30" }, { id: "4", title: "Hidden", columnId: "a", private: true }] }, "b", "ws");
    expect([t.hits.map((h) => h.title), t.more, t.hits[0]?.workspace]).toEqual([["Soon", "Later"], 0, "ws"]);
  });
  it("lists only events you are both in, never a private one or a busy block", () => {
    const now = Date.parse("2026-12-24T10:00"), e = (id: string, more: object) => ({ id, title: id, start: "2026-12-24T15:00", end: "2026-12-24T16:00", yours: true, ...more });
    const events = [e("both", {}), e("theirs", { yours: false }), e("unknown", { yours: undefined }), e("mine", { private: true }), e("block", { busy: true }), e("over", { start: "2026-12-24T08:00", end: "2026-12-24T09:00" })];
    expect(sharedEvents({ own: true, events }, "s", "ws", now).map((h) => h.title)).toEqual(["both"]);
    expect(sharedEvents({ events }, "s", "ws", now)).toEqual([]);
  });
  it("finds the direct messages between the two of you, and no group or other person's", () => {
    const c = (id: string, members: string[], more = {}) => ({ id, kind: "dm", members, lastAt: 5, mine: [{ address: "user:me", unread: 2 }], last: { from: "user:sam", body: "Did you see @{user:bea}?" }, ...more });
    const list = { conversations: [c("group", ["user:me", "user:sam", "user:bea"], { lastAt: 9 }), c("bea", ["user:me", "user:bea"]), c("chan", ["user:me", "user:sam"], { kind: "channel" }), c("dm", ["user:me", "user:sam"])] };
    expect(threadWith(list, "me", "sam", "Sam Lee")).toEqual({ id: "dm", at: 5, unread: 2, line: "Sam: Did you see @someone?" });
    expect(threadWith(list, "me", "priya", "Priya")).toBeNull();
  });
});
