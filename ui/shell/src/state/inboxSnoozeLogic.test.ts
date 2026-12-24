import { expect, it } from "vitest";
import { toItems, workKey, type InboxItem, type InboxNote } from "./inboxLogic";
import { NOTES_KEPT, SNOOZES_MAX, backWords, beyond, nextDue, parseSnoozes, putAway, snoozeKey, snoozeOf, untilChoices, untilWords, withSnooze, withoutSnooze, type Snooze } from "./inboxSnoozeLogic";

const NOW = new Date(2026, 11, 23, 10, 30).getTime(); // a Wednesday
const item = (id: string, conversationId: string, createdAt: number, readAt: number | null = null, org = "org_1"): InboxItem =>
  toItems("a_1", org, "Acme", [{ id, kind: "message", conversationId, messageId: `m_${id}`, title: conversationId, body: "hello", sender: "Ana", workspaceId: null, projectId: null, createdAt, readAt } as unknown as InboxNote])[0];
const ids = (items: readonly InboxItem[]) => items.map((i) => i.note.id).sort();

it("reads the stored list and leaves out what is not a snooze", () => {
  const s = snoozeOf([item("1", "a", 5)], NOW + 10, NOW);
  expect(parseSnoozes(undefined)).toEqual([]);
  expect(parseSnoozes([null, 3, {}, { ...s, until: "x" }, { ...s, item: { ...s.item, note: null } }, s])).toEqual([s]);
  expect(parseSnoozes(Array.from({ length: SNOOZES_MAX + 3 }, (_, i) => snoozeOf([item("1", `c${i}`, 5)], NOW, i)))).toHaveLength(SNOOZES_MAX);
});
it("keeps one snooze for each piece of work, by its newest update and without its words", () => {
  const first = snoozeOf([item("1", "a", 5), item("2", "a", 9)], NOW + 10, 1), again = snoozeOf([item("2", "a", 9)], NOW + 99, 2);
  expect([first.item.note.id, (first.item.note as { body: string }).body]).toEqual(["2", ""]);
  expect(withSnooze([first], again)).toEqual([again]);
  expect(withoutSnooze([again], snoozeKey(first))).toEqual([]);
});

it("takes the whole piece of work away until its time, the soonest first", () => {
  const items = [item("1", "a", 5), item("2", "a", 9), item("3", "b", 7), item("4", "c", 6)];
  const list = [snoozeOf(items.slice(0, 2), NOW + 20, 1), snoozeOf([items[2]], NOW + 10, 2)];
  const away = putAway(items, list, NOW);
  expect(ids(away.here)).toEqual(["4"]);
  expect(away.away.map((a) => ids(a.rows))).toEqual([["3"], ["1", "2"]]);
  const due = putAway(items, list, NOW + 10);
  expect([ids(due.here), [...due.back]]).toEqual([["3", "4"], [workKey(items[2])]]);
});
it("brings it back early when something new arrives", () => {
  const s = snoozeOf([item("1", "a", 5)], NOW + 20, 1);
  const { here, back } = putAway([item("1", "a", 5), item("2", "a", 6)], [s], NOW);
  expect([ids(here), back.size]).toEqual([["1", "2"], 1]);
  // Reading something newer elsewhere does not.
  expect(putAway([item("1", "a", 5), item("2", "a", 6, 7)], [s], NOW).here).toEqual([]);
});
it("is unread when it is back, also when it had been read, and changes nothing it was given", () => {
  const items = [item("1", "a", 5, 6), item("2", "a", 9, 9)], s = snoozeOf(items, NOW, 1);
  const { here } = putAway(items, [s], NOW);
  expect(here.map((i) => [i.note.id, i.note.readAt])).toEqual([["1", 6], ["2", null]]);
  expect(items[1].note.readAt).toBe(9);
});

it("does not bring back a task that was finished or went to somebody else meanwhile", () => {
  const read = item("1", "a", 5, 8), settled: InboxItem = { ...read, note: { ...read.note, settled: true } }, s = snoozeOf([read], NOW, 1);
  const { here, away, back } = putAway([settled], [s], NOW);
  expect([here.map((i) => i.note.readAt), away.length, back.size]).toEqual([[8], 0, 0]);
  // Something else about it is still unread: that comes back.
  expect(putAway([settled, item("2", "a", 6)], [s], NOW).back.size).toBe(1);
});

it("still has one that is older than what the Portal answers with, but not one that is gone", () => {
  const s = snoozeOf([item("old", "a", 5)], NOW, 1), other = snoozeOf([item("x", "b", 5, null, "org_2")], NOW, 1);
  const full = Array.from({ length: NOTES_KEPT }, (_, i) => item(`n${i}`, "z", 100 + i));
  expect(ids(beyond(full, [s, other], "a_1", "org_1"))).toEqual(["old"]);
  expect(beyond(full.slice(1), [s], "a_1", "org_1")).toEqual([]);
  expect(beyond([...full, s.item], [s], "a_1", "org_1")).toEqual([]);
});
it("knows when the next one is due", () => {
  const s = (until: number): Snooze => snoozeOf([item("1", "a", 5)], until, 1);
  expect(nextDue([s(NOW - 1), s(NOW + 9), s(NOW + 4)], NOW)).toBe(NOW + 4);
  expect(nextDue([s(NOW)], NOW)).toBeNull();
});

it("offers an hour and the sidebar's own times, and says them in words", () => {
  const c = untilChoices(NOW);
  expect(c.map((x) => x.words)).toEqual(["In an hour", "Tonight", "Tomorrow", "Weekend", "Next week"]);
  expect(c.map((x) => untilWords(x.until, NOW))).toEqual(["until 11:30", "until tonight", "until tomorrow", "until Sat 9:00", "until Mon 9:00"]);
  expect([backWords("Launch plan", 0), backWords("Launch plan", 2)]).toEqual(["Launch plan is back", "Launch plan and 2 more are back"]);
});
