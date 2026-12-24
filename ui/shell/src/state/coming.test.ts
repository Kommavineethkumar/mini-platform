// The rules of a first day that is ready before somebody is here: what is kept, how the person is found, and who was invited.
import { describe, expect, it } from "vitest";
import { COMING_MS, asHello, cleanMail, cleanName, comingId, comingValue, invitedNames, invitedTo, keptFor, mailKey, parseComing, waiting, whatWords, type Coming } from "./coming";
import { helloSaid, newcomers } from "./firstDay";
import { thingsFirst } from "./newHere";

const NOW = 1_800_000_000_000, KEY = "a".repeat(32), OTHER = "b".repeat(32);
const one = (over: Partial<Coming> = {}): Coming => ({ id: comingId(KEY, "asha"), seq: 1, key: KEY, name: "Priya", by: { id: "asha", name: "Asha" }, at: NOW, words: "Hi", task: { id: "t1", title: "Write" }, ...over });

describe("who it is for", () => {
  it("is found by the address they join with, whichever way it was typed, and in one organisation only", async () => {
    expect([cleanMail("  Priya@Acme.TEST "), cleanMail("priya"), cleanMail("a b@c.d"), cleanMail("<a@b.c>"), cleanMail(`${"x".repeat(260)}@a.b`)]).toEqual(["priya@acme.test", null, null, null, null]);
    const key = await mailKey("org", "priya@acme.test");
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(await mailKey("org", "priya@acme.test")).toBe(key);
    expect(await mailKey("org2", "priya@acme.test")).not.toBe(key);
    expect(cleanName(" Priya\n\u200bR ")).toBe("Priya R");
  });
});

describe("what is kept", () => {
  const entry = (value: unknown, by = "asha", id = comingId(KEY, by)) => ({ id, value, seq: 3, by, at: NOW });
  it("comes back as it was written, by the person the Portal names, and without the address", () => {
    const value = comingValue({ key: KEY, name: "Priya", byName: "Asha", words: "Hi", task: { id: "t1", title: "Write" } });
    expect(parseComing(entry(value))).toEqual(one({ seq: 3 }));
    expect(JSON.stringify(value)).not.toContain("@");
    expect(parseComing(entry(value, "ben", comingId(KEY, "asha")))).toBeNull();
    for (const bad of [null, { v: 2 }, { ...value, key: "x" }, { ...value, words: undefined, task: undefined }, { ...value, words: "", task: { id: 3 } }]) expect(parseComing(entry(bad))).toBeNull();
  });
  it("waits until they are here or it is old, and its task is marked for them", () => {
    const all = [one(), one({ id: "2", key: OTHER, name: "Sam", at: NOW - 5, task: null }), one({ id: "3", key: "c".repeat(32), at: NOW - COMING_MS })];
    expect(waiting(all, new Set(), NOW).map((c) => c.name)).toEqual(["Priya", "Sam"]);
    expect(waiting(all, new Set([KEY]), NOW).map((c) => c.name)).toEqual(["Sam"]);
    expect([...keptFor(all.slice(0, 2))]).toEqual([["t1", "Priya"]]);
    expect(keptFor(all.slice(0, 1), all[0].id).size).toBe(0);
    expect([whatWords(one()), whatWords(one({ words: "" })), whatWords(one({ task: null }))]).toEqual(["“Write” and a few words", "“Write”", "a few words"]);
  });
});

describe("once they are here", () => {
  const hello = asHello(one(), "priya");
  it("is a hello that says it was ready", () => {
    expect(hello).toMatchObject({ to: "priya", ahead: true, event: null });
    expect(helloSaid(hello, "Priya", "asha")).toBe("You had “Write” and a few words ready for Priya");
  });
  it("still tells whoever had it ready that they came, and nobody else a second time", () => {
    const people = [{ userId: "asha", name: "Asha", role: "member" }, { userId: "ben", name: "Ben", role: "member" }, { userId: "priya", name: "Priya", role: "member" }], crew = { ids: ["asha", "ben", "priya"], since: { priya: NOW } };
    expect(newcomers(crew, people, "asha", [hello]).map((m) => m.userId)).toEqual(["priya"]);
    expect(newcomers(crew, people, "ben", [hello])).toEqual([]);
  });
  it("leads with the task that was kept, to be taken, unless somebody has it by now", () => {
    const task = (assignee: string | null) => ({ id: "t1", title: "Write", column: "todo", due: null, assignee, updatedAt: 1 }), board = (a: string | null) => ({ tasks: [task(a)], done: "done" }), kept = new Map([["t1", "Asha"]]);
    expect(thingsFirst(board(null), [], "priya", true, (d) => d, kept)[0]).toMatchObject({ kind: "task", taskId: "t1", sub: "Kept for you by Asha", take: true });
    expect(thingsFirst(board("user:priya"), [], "priya", true, (d) => d, kept)[0]).not.toHaveProperty("take");
    expect(thingsFirst(board("user:ben"), [], "priya", true, (d) => d, kept)).toEqual([]);
  });
});

describe("who was invited", () => {
  const invite = (id: string, email: string, over: object = {}) => ({ id, email, status: "pending", createdBy: { id: "asha" }, createdAt: 1, expiresAt: NOW + 5, workspaceIds: ["ws"], projectIds: ["p"], ...over });
  it("is only by me, to this place, and not taken up or over", () => {
    const raw = { invites: [invite("1", "Sam@a.test"), invite("2", "kim@a.test", { createdAt: 9 }), invite("3", "sam@a.test", { createdAt: 0 }), invite("4", "x@a.test", { status: "accepted" }), invite("5", "x@a.test", { createdBy: { id: "ben" } }), invite("6", "x@a.test", { expiresAt: NOW - 1 }), invite("7", "x@a.test", { workspaceIds: ["other"], projectIds: [] }), "junk"] };
    expect(invitedTo(raw, "asha", { kind: "workspace", id: "ws" }, NOW)).toEqual([{ id: "2", mail: "kim@a.test" }, { id: "1", mail: "sam@a.test" }]);
    expect(invitedTo(raw, "asha", { kind: "project", id: "p" }, NOW)).toHaveLength(2);
    expect(invitedTo(null, "asha", { kind: "workspace", id: "ws" }, NOW)).toEqual([]);
    expect([1, 2, 3].map((n) => invitedNames(["a", "b", "c"].slice(0, n).map((mail) => ({ id: mail, mail }))))).toEqual(["a", "a and b", "a and 2 others"]);
  });
});
