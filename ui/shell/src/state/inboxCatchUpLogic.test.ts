import { expect, it } from "vitest";
import { catchUp, since } from "./inboxCatchUpLogic";
import { flatten, group, toItems, type InboxNote } from "./inboxLogic";

const note = (id: string, sender: string, o: Record<string, unknown> = {}) => ({ id, sender, kind: "task", taskId: `t_${id}`, commentId: "c", title: `Card ${id}`, body: "hi", workspaceId: null, projectId: null, readAt: null, createdAt: 5, ...o }) as unknown as InboxNote;
const given = (id: string, sender: string) => note(id, sender, { kind: "task_assigned", assignee: "user:u" });
const text = (...n: InboxNote[]) => catchUp(flatten(group(null, toItems("a", "o", "Acme", n), 9))).text;

it("takes the unread rows that were not there before", () => {
  const items = toItems("a", "o", "Acme", [note("1", "Ana"), note("2", "Ana"), note("3", "Ana", { readAt: 7 })]);
  expect(since(new Set([items[0].key]), items).map((i) => i.note.id)).toEqual(["2"]);
});
it("says one thing whole, and opens it", () => {
  const rows = flatten(group(null, toItems("a", "o", "Acme", [given("1", "Ana")]), 9));
  expect(catchUp(rows)).toEqual({ text: "While you were away, Ana assigned you Card 1.", open: rows[0].item.key });
});
it("says several in one sentence, what waits on the person first", () => {
  expect(text(given("1", "Ana"), note("2", "Ben"), note("3", "Ben"))).toBe("While you were away: 1 thing waits on you, and 2 more are new.");
  expect(text(given("1", "Ana"), given("2", "Ana"), note("3", "Ben"))).toBe("While you were away: 2 things wait on you, and 1 more is new.");
  expect(text(given("1", "Ana"), given("2", "Ana"))).toBe("While you were away: 2 things wait on you.");
  expect(text(note("1", "Ana"), note("2", "Ben"), note("3", "Ben"))).toBe("While you were away: 3 updates from Ana and Ben.");
  // Many about one thing are one update.
  expect(text(note("1", "Ana", { taskId: "t" }), note("2", "Ana", { taskId: "t" }))).toMatch(/^While you were away, Ana mentioned you in /);
});
