import type { Conversation, OrgNotification } from "@mini/types";
import { describe, expect, it } from "vitest";
import { notCheckedWords, otherOrgs, waitingIn, waitingWords, type Found } from "./elsewhere";
import type { MeOrg, OrgTask } from "./types";
import { needCounts, whatNeedsMe } from "./whatNeedsMe";

const TODAY = "2026-12-24";
const org = (id: string, name: string, role = "member") => ({ id, name, role, workspaces: [] }) as MeOrg;
const task = (id: string, due: string | null, o: object = {}) => ({ id, title: `Secret ${id}`, due, done: false, assignee: "user:me", workspaceId: "w", projectId: null, ...o }) as unknown as OrgTask;
const notice = (id: string, kind: string, o: object = {}) => ({ id, kind, sender: "Priya", title: "Plan", body: "", taskId: null, readAt: null, createdAt: 1, ...o }) as unknown as OrgNotification;
const chat = (id: string, unread: number) => ({ id, mine: [{ address: "user:me", unread, readSeq: 0 }] }) as unknown as Conversation;
const words = (f: Partial<Found>) => waitingWords(waitingIn({ tasks: [], notifications: [], conversations: [], ...f }, "me", TODAY));

describe("which organisations", () => {
  it("lists the others of the account once each, in the menu's order, whatever prefix an id has", () => {
    expect(otherOrgs([org("acct/a", "Acme"), org("b", " Northwind ", "admin"), org("acct/b", "Again"), org("c", "")], "a")).toEqual([
      { id: "b", name: "Northwind", role: "admin" }, { id: "c", name: "Another organisation", role: "member" },
    ]);
    expect(otherOrgs(undefined, "a")).toEqual([]);
    expect(otherOrgs([org("a", "Acme")], "acct/a")).toEqual([]);
  });
});

describe("what waits there", () => {
  it("counts by the rules of Needs you: due this week or overdue and mine, and only what is unread", () => {
    const found = {
      tasks: [task("t1", "2026-12-01"), task("t2", "2026-12-26"), task("t3", "2027-03-01"), task("t4", null), task("t5", "2026-12-01", { done: true })],
      notifications: [notice("n1", "message", { conversationId: "c1", messageId: "m1" }), notice("n2", "message", { conversationId: "c9", messageId: "m2", readAt: 5 })],
      // c1's unread is the mention, which is counted as one.
      conversations: [chat("c1", 4), chat("c2", 3), chat("c3", 0)],
    };
    expect(words(found)).toBe("2 tasks due, 3 unread messages, 1 mention");
    const own = needCounts(whatNeedsMe({ ...found, meId: "me", today: TODAY }).items);
    expect([own.task, own.mention]).toEqual([2, 1]);
  });

  it("counts a due task that also has a notice, and a notice that came twice, once", () => {
    expect(words({ tasks: [task("t1", TODAY)], notifications: [notice("n1", "task_assigned", { taskId: "t1" }), notice("n2", "task_assigned", { taskId: "t2" }), notice("n3", "task_assigned", { taskId: "t2" })] }))
      .toBe("1 task due, 1 task handed to you");
  });

  it("says each kind in words, and approvals only when they were counted", () => {
    expect(words({ approvals: 2, notifications: [notice("a", "review_requested", { taskId: "x" }), notice("b", "task_work", { taskId: "y" }), notice("c", "task_work", { taskId: "z" })] }))
      .toBe("2 approvals, 1 review, 2 updates from your bots");
    expect(words({ approvals: undefined })).toBe("");
    expect(words({ approvals: 0 })).toBe("");
  });

  it("passes over rows that are no notices", () => {
    expect(words({ notifications: [null, 3, {}, { id: 1, kind: "message" }, notice("ok", "message", { conversationId: "c", messageId: "m" })] as unknown as OrgNotification[] })).toBe("1 mention");
  });
});

it("names what could not be checked, up to two", () => {
  expect([[], ["Northwind"], ["Northwind", "Acme"], ["a", "b", "c"]].map(notCheckedWords)).toEqual(["", "Could not check Northwind.", "Could not check Northwind and Acme.", "Could not check 3 organisations."]);
});
