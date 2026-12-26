// Decisions and actions (outcomes.ts): what counts as one, what of a session stays private, what the Board adds, and looking for something.
import { LIVE_KEY } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { actionId } from "../src/actionItems";
import { calmCardId, calmPersonId } from "../src/calm";
import type { BoardRead } from "../src/cardTasks";
import { cardTaskId } from "../src/cardTaskItems";
import { copyWords, EVERYTHING, foundIn, groupRows, lookFor, namedIn, NO_NAME, peopleOf, rowOf, tallyOf, tallyText, whose, type SessionIn } from "../src/outcomes";
import type { Card, Entry, Item, Kind, Listed } from "../src/model";
import { parkId } from "../src/park";
import { ROUND_ID } from "../src/round";

const DAY = 86_400_000, NOW = 1_800_000_000_000;
const ME = { id: "me", name: "Mia" }, BEN = { id: "ben", name: "Ben Ortiz" }, PRI = { id: "pri", name: "Priya Nair" };
let clock = 0;
const card = (id: string, lane: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: id, lane, by: BEN, at: NOW - DAY + ++clock, ...o } });
const vote = (on: string, by: string): Entry<Item> => ({ id: `v:${on}:${by}`, value: { t: "vote", card: on, by: { id: by, name: by }, at: 1 } });
const answer = (on: string, text: string): Entry<Item> => ({ id: `a:${on}:pri`, value: { t: "answer", card: on, text, by: PRI, at: 2 } as Item });
const task = (on: string, id: string): Entry<Item> => ({ id: cardTaskId(on), value: { t: "task", card: on, title: on, by: BEN, at: 1, state: "made", task: id } });
const read = (entries: Entry<Item>[], kind: Kind = "brainstorm", o: Partial<SessionIn> = {}) => foundIn({ row: { session: "s1", kind }, entries, me: ME.id, now: NOW, ...o });
const found = (...a: Parameters<typeof read>) => read(...a).items;
const board = (tasks: { id: string; done?: boolean; holder?: string; column?: string }[]): BoardRead =>
  ({ tasks: new Map(tasks.map((t) => [t.id, { id: t.id, title: "", column: t.column ?? "Doing", done: !!t.done, ...(t.holder ? { holder: t.holder } : {}) }])), whole: true, asked: new Set(["t1", "t2", "gone"]) });
const rowsOf = (entries: Entry<Item>[], kind: Kind = "brainstorm", b: BoardRead | null = null) => { const f = found(entries, kind); return f.map((x) => rowOf(x, b, namedIn(f))); };

describe("what a session gives", () => {
  it("is what was decided, asked, to change and to do, and not what only talks", () => {
    const kinds = (e: Entry<Item>[], k: Kind) => found(e, k).map((f) => [f.card, f.outcome, f.settled]);
    expect(kinds([card("Blue", "decided", { label: "action" }), card("Idea", "ideas"), card("Ask", "ideas", { label: "action" }), card("Why", "shortlist", { label: "question" })], "brainstorm"))
      .toEqual([["Blue", "decision", false], ["Ask", "action", false], ["Why", "question", false]]);
    expect(kinds([card("Topic", "agenda"), card("Book", "actions"), card("Said", "notes")], "meeting")).toEqual([["Book", "action", false]]);
    expect(kinds([card("Nice", "good"), card("When", "question"), card("Font", "change"), answer("When", "Now")], "review")).toEqual([["When", "question", true], ["Font", "change", false]]);
    expect(found([card("Later", "todo"), card("Ready", "done")], "build").map((f) => [f.step, f.settled])).toEqual([["To build", false], ["Done", true]]);
  });
  it("says an action once when a later session on the list took it up", () => {
    const e = [card("Call", "actions", { taken: { session: "s2" } })];
    expect(found(e, "meeting", { listed: (s) => s === "s2" })).toEqual([]);
    expect(found(e, "meeting")).toHaveLength(1);
  });
});

describe("what stays private", () => {
  it("keeps hidden votes out of the numbers and the order", () => {
    const e = [card("a", "decided"), card("b", "decided"), vote("b", "x")];
    expect(found(e).map((f) => [f.card, f.votes])).toEqual([["b", 1], ["a", undefined]]);
    const hidden = found([...e, { id: "rules", value: { t: "rules", votes: 0, hidden: true, by: BEN, at: 1 } }]);
    expect(hidden.map((f) => [f.card, f.votes])).toEqual([["a", undefined], ["b", undefined]]);
  });
  it("leaves out cards face down in a writing round until it ends, and says when that is", () => {
    const e: Entry<Item>[] = [card("Secret", "decided", { at: NOW - 10 }), card("No name", "decided", { at: NOW - 9, by: undefined, anon: true }), card("Mine", "decided", { at: NOW - 8, by: ME }),
      { id: ROUND_ID, value: { t: "round", starts: NOW - 1000, ends: NOW + 1000, by: BEN, at: 1 } }];
    const now = read(e);
    expect(now.items.map((f) => f.card)).toEqual(["Mine"]);
    expect(now.until).toBe(NOW + 1000);
    expect(found(e, "brainstorm", { now: NOW + 1000 })).toHaveLength(3);
  });
  it("says nobody of a card written with names off, not even to its writer", () => {
    const [f] = found([card("I'll do it", "actions", { by: undefined, anon: true })], "meeting"), row = rowOf(f!, null, [ME, BEN]);
    expect(f).not.toHaveProperty("by");
    expect([f!.writer, whose(row), peopleOf([row])]).toEqual(["Anonymous", "", []]);
    expect(groupRows([row], "person", []).map((g) => g.title)).toEqual([NO_NAME]);
  });
  it("leaves out what the host hid, what is parked, and a running session that asked this person to leave", () => {
    const e = [card("Rude", "decided"), card("Later", "decided"), card("Fine", "decided")];
    const hid: Entry<Item> = { id: calmCardId("Rude"), value: { t: "calmc", card: "Rude", by: PRI, at: 1 } };
    const parked: Entry<Item> = { id: parkId("Later"), value: { t: "park", card: "Later", by: PRI, at: 1 } as Item };
    expect(found([...e, hid, parked], "brainstorm", { park: true }).map((f) => f.card)).toEqual(["Fine"]);
    expect(found([...e, hid, parked]).map((f) => f.card)).toEqual(["Later", "Fine"]);
    const out: Entry<Item> = { id: calmPersonId(ME.id), value: { t: "calmp", person: ME, quiet: false, out: true, by: PRI, at: 1 } };
    const live = { [LIVE_KEY]: { v: 1, title: "S", kind: "brainstorm", host: PRI, startedAt: 1, endedAt: null, timer: null, spotlight: null } };
    expect(read([...e, out], "brainstorm", { arrangement: live })).toEqual({ session: "s1", items: [], cards: 0 });
  });
});

describe("with the Board", () => {
  const e = [card("Send", "actions"), card("Book", "actions"), card("Lost", "actions"), task("Send", "t1"), task("Book", "t2"), task("Lost", "gone")];
  it("goes by where the task stands, and forgets one that was deleted there", () => {
    const [send, book, lost] = rowsOf(e, "meeting", board([{ id: "t1", holder: "Priya Nair" }, { id: "t2", done: true }]));
    expect([send!.open, send!.holder, book!.done, book!.open]).toEqual([true, "Priya Nair", true, false]);
    expect([lost!.task, lost!.open]).toEqual([undefined, true]);
  });
  it("says whose an action is by the task, the action item, the card's words, then its writer", () => {
    const item: Entry<Item> = { id: actionId("Item"), value: { t: "todo", card: "Item", owner: PRI, due: "2027-01-20", by: BEN, at: 1 } };
    const rows = rowsOf([card("Item", "actions"), item, card("Priya to call them", "actions"), card("I'll write it", "actions"), card("Buy milk", "actions", { by: PRI })], "meeting");
    expect(rows.map(whose)).toEqual(["Priya Nair", "Priya Nair", "Ben Ortiz", "Priya Nair"]);
    expect(rows[0]!.due).toBe("2027-01-20");
  });
  it("counts a decision as open only once there is something to do about it", () => {
    const rows = rowsOf([card("Blue", "decided"), card("Move", "decided"), task("Move", "t1")], "brainstorm", board([{ id: "t1" }]));
    expect(rows.map((r) => r.open)).toEqual([false, true]);
    expect(tallyText("decision", tallyOf(rows).decision)).toBe("in 1 session");
  });
});

describe("looking for something", () => {
  const titles = new Map([["s1", "Café plans"]]);
  const rows = rowsOf([card("Send the prices", "actions"), card("Old thing", "actions", { at: NOW - 40 * DAY, by: PRI }), card("Why now", "notes", { label: "question" }), answer("Why now", "Because of spring")], "meeting");
  const look = (o: Partial<typeof EVERYTHING>) => lookFor(rows, { ...EVERYTHING, ...o }, titles, NOW).map((r) => r.text);
  it("takes words, a session's title, an answer, a kind, a person, a time and what is open", () => {
    expect(look({})).toHaveLength(3);
    expect(look({ words: "PRICES send" })).toEqual(["Send the prices"]);
    expect(look({ words: "cafe" })).toHaveLength(3);
    expect(look({ words: "spring" })).toEqual(["Why now"]);
    expect(look({ outcome: "question" })).toEqual(["Why now"]);
    expect(look({ person: "priya nair" })).toEqual(["Old thing"]);
    expect(look({ time: "month" })).toEqual(["Send the prices", "Why now"]);
    expect(look({ state: "done" })).toEqual(["Why now"]);
  });
});

it("copies a list with boxes, answers and who has what, and never who wrote a card or how many voted", () => {
  const s: Listed = { session: "s1", title: "Offsite", kind: "brainstorm", by: BEN, at: NOW };
  const rows = rowsOf([card("Lisbon", "decided"), vote("Lisbon", "x"), card("Book rooms\nsoon", "ideas", { label: "action" }), task("Book rooms\nsoon", "t1"), card("Visas?", "ideas", { label: "question" }), answer("Visas?", "No")], "brainstorm", board([{ id: "t1", holder: "Priya Nair" }]));
  const text = copyWords(rows, [s], "in Team", NOW, "en-US");
  expect(text).toContain("# Decisions and actions in Team\n");
  expect(text).toContain("## Offsite\n");
  expect(text.split("\n").filter((l) => /^\s*- /.test(l))).toEqual(["- Decision: Lisbon", "- [ ] Book rooms soon (Priya Nair, Doing)", "- Question: Visas?", "  - Priya Nair: No"]);
  expect(text).not.toContain("Ben");
});
