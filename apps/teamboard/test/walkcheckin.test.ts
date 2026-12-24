// Stand-up to check-in (Labs), the pure part: what the form starts with, what is sent, where it says it goes, and what Mini's
// answers mean. Read back with Check-ins' own code where the two have to agree.
import { describe, expect, it } from "vitest";
import { parseCheckin } from "../../checkin/src/checkinBody";
import { markdown } from "../../checkin/src/core";
import { checkinWidget } from "../../checkin/src/widget";
import type { Person, Task } from "../src/core";
import { walkStops } from "../src/walk";
import { CHECKIN_MAX, isEmpty, lengthOf, placeWords, postedWords, prefill, readFailure, readPosted, sendable, shownIn, tooLong } from "../src/walkPost";

const columns = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const people: Person[] = [{ id: "ana", name: "Ana", email: "a@x.test", role: "member" }, { id: "zoe", name: "Zoe", email: "z@x.test", role: "member" }];
let n = 0;
const task = (who: string | null, o: Partial<Task> = {}): Task => ({
  id: `t${++n}`, title: `Task ${n}`, order: n, boardId: "b", workspaceId: "w", projectId: null, column: "todo", notes: "", assignee: who ? `user:${who}` as Task["assignee"] : null, assigneeLabel: who,
  due: null, labels: [], fields: {}, createdBy: { id: "u", name: "U" }, via: null, createdAt: n, updatedAt: 1_000, commentCount: 0, ...o,
});
const TODAY = "2026-03-11";
const fill = (tasks: Task[], personal = false) =>
  prefill({ stops: walkStops({ tasks, columns, doneColumn: "done", people, meId: "ana", personal, today: TODAY, since: 500 }), people, personal, today: TODAY });

describe("what the form starts with", () => {
  it("puts each task where it belongs, with who has it, and never writes you or an email for a person", () => {
    const w = fill([
      task("ana", { title: "Ship  the\nAPI", column: "done" }), task("ana", { title: "Docs", column: "doing" }), task("zoe", { title: "Late one", column: "doing", due: "2026-03-09" }),
      task("zoe", { title: "Stuck", due: "2026-03-10", blockedBy: [{ id: "x", title: "API keys" }, { id: "y", title: "Other" }] }), task(null, { title: "Free", labels: ["blocked"] }),
      task(null, { title: "Bot’s", assignee: "bot:ana/b1", assigneeLabel: "Builder" }),
    ]);
    expect(w).toEqual({
      done: "- Ship the API\n  Ana",
      next: "- Docs\n  Ana, in progress\n- Late one\n  Zoe, overdue 2 days\n- Bot’s\n  Bot: Builder",
      blockers: "- Stuck\n  Zoe, waits on “API keys” and 1 more, overdue 1 day\n- Free\n  Unassigned, blocked",
    });
  });
  it("names nobody on a personal board, and leaves a part with nothing in it empty", () => {
    expect(fill([task(null, { title: "Mine", column: "doing" }), task(null, { title: "Later" })], true)).toEqual({ done: "", next: "- Mine\n  in progress\n- Later", blockers: "" });
  });
  it("lists a few and says how many more, taking turns between people", () => {
    const w = fill([...Array.from({ length: 14 }, (_, i) => task("ana", { title: `A${i}` })), task("zoe", { title: "Z0" }), task("zoe", { title: "Z1" })]).next.split("\n");
    expect(w.filter((l) => l.startsWith("- "))).toHaveLength(10);
    expect(w).toContain("- Z1");
    expect(w.at(-1)).toBe("and 6 more on the board");
    expect(fill(Array.from({ length: 11 }, () => task("ana"))).next).not.toContain("more on the board"); // never "and 1 more"
  });
  it("always starts with something that fits, however long the names are", () => {
    const long = "é".repeat(400);
    const w = fill(["todo", "done", "doing"].flatMap((column) => Array.from({ length: 12 }, () => task("ana", { title: long, column, blockedBy: column === "todo" ? [{ id: "x", title: long }] : [] }))));
    expect(lengthOf(w)).toBeLessThan(CHECKIN_MAX);
    expect(w.done).toMatch(/…\n {2}Ana/);
    expect(w.next).toMatch(/and \d+ more on the board$/);
  });
  it("reads back in Check-ins as one line per task, by the task's own name", () => {
    const w = fill([task("ana", { title: "Fix login", blockedBy: [{ id: "x", title: "Keys" }] }), task("zoe", { title: "Write docs" })]);
    const parts = parseCheckin(markdown(w));
    expect(parts?.done).toEqual([]);
    expect(parts?.next.map((e) => e.text)).toEqual(["Write docs"]);
    expect(parts?.blockers.map((e) => [e.text, e.more])).toEqual([["Fix login", ["Ana, waits on “Keys”"]]]);
  });
});

describe("what may be sent", () => {
  it("counts the text as Check-ins makes it, and says by how much it is too long only where there is a limit", () => {
    const w = { done: " one ", next: "👍", blockers: "" };
    expect(lengthOf(w)).toBe([...markdown(w)].length);
    const long = { ...w, next: "x".repeat(CHECKIN_MAX) };
    expect(tooLong(long, true)).toBe(`This is ${lengthOf(long) - CHECKIN_MAX} characters too long for a check-in. Shorten it to post it.`);
    expect(tooLong(long, false)).toBe("");
    expect(tooLong(w, true)).toBe("");
  });
  it("drops characters nobody can see and the space around, and knows when nothing is left", () => {
    expect(sendable({ done: "a\u0000b\r\n\tc \n", next: " ", blockers: "\u0007" })).toEqual({ done: "ab\n\tc", next: "", blockers: "" });
    expect(isEmpty({ done: " ", next: "\n", blockers: "\u0007" })).toBe(true);
  });
  it("says where it goes, and that a whole workspace's board shares nothing", () => {
    expect(placeWords({ kind: "project", name: "Launch" })).toBe("Posted in your name to the check-ins of “Launch”, where everyone on it can read it.");
    expect(placeWords({ kind: "project" })).toContain("this project");
    expect(placeWords({ kind: "workspace" })).toContain("on this device, where only you see it");
    expect(postedWords({ kind: "personal" })).toBe("Kept in Check-ins on this device.");
  });
});

describe("what an answer means", () => {
  it("tells posted, asked, refused and unsure apart", () => {
    expect(readPosted({ status: "ok", output: { update: { id: "u1" } } })).toEqual({ is: "posted" });
    expect(readPosted({ status: "ok", output: {} })).toEqual({ is: "unsure", over: true });
    expect(readPosted({ status: "pending", request: "r1" })).toEqual({ is: "ask", request: "r1" });
    expect(readPosted({ status: "denied", error: { code: "denied_by_rule", message: "A rule blocks it." } })).toEqual({ is: "refused", message: "A rule blocks it.", early: true });
    const replay = (detail: object) => readPosted({ status: "denied", error: { code: "conflict", message: "x", detail } });
    expect(replay({ reason: "already_ran", outcome: "ok" })).toEqual({ is: "posted" });
    expect(replay({ reason: "already_ran", outcome: "error", errorCode: "forbidden" }).is).toBe("refused");
    expect(replay({ reason: "already_ran", outcome: "error", errorCode: "upstream_error" })).toEqual({ is: "unsure", over: true });
    expect(replay({ reason: "in_progress" })).toEqual({ is: "unsure", over: false });
    expect(replay({ reason: "outcome_unknown" })).toEqual({ is: "unsure", over: true });
    expect(readPosted(undefined)).toEqual({ is: "unsure", over: true });
  });
  it("calls a failure a refusal only when it says so", () => {
    expect(readFailure({ code: "network_error" })).toEqual({ is: "unsure", over: false });
    expect(readFailure(new Error("?"))).toEqual({ is: "unsure", over: false });
    for (const code of ["timeout", "upstream_error", "worker_error", "internal"]) expect(readFailure({ code })).toEqual({ is: "unsure", over: true });
    expect(readFailure({ code: "forbidden", message: "Guests may not post." })).toEqual({ is: "refused", message: "Guests may not post.", early: true });
    expect(readFailure({ code: "invalid_input", message: "x", detail: { name: "Error", detail: { reason: "secret_detected" } } })).toMatchObject({ is: "refused", message: expect.stringContaining("secret") });
  });
  it("finds a check-in in the list Check-ins itself gives, by time, health, words and person", () => {
    const now = 10_000_000, words = { done: "- Fix **login**\n  Ana", next: "", blockers: "- Keys missing\n  Zoe, blocked" };
    for (const health of ["on_track", "at_risk"] as const) for (const shared of [true, false]) {
      const sent = { input: { ...words, health }, since: now, me: "Ana" };
      const list = (o: object = {}) => checkinWidget({ feed: [{ id: "u1", health, body: markdown(words), createdAt: now + 50, author: { name: "Ana" }, ...o }], shared, now: now + 100 });
      expect(shownIn(list(), sent, shared)).toBe(true);
      expect(shownIn(list({ createdAt: now - 120_000 }), sent, shared)).toBe(false);
      expect(shownIn(list({ health: "off_track" }), sent, shared)).toBe(false);
      expect(shownIn(list({ body: markdown({ ...words, done: "- Else", blockers: "- Else" }) }), sent, shared)).toBe(false);
      if (shared) expect(shownIn(list({ author: { name: "Zoe" } }), sent, shared)).toBe(false);
    }
    expect(shownIn(null, { input: { ...words, health: "at_risk" }, since: now, me: "Ana" }, true)).toBe(false);
  });
});
