import { expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { lookKey, lookValue, nextKey, nextValue, noteKey, noteValue, tooKey, tooValue, type Part } from "@mini/types/lookBacks";
import { madeKey, madeValue, parsePoll, pollKey, pollPickId, pollPickValue, pollValue, type PollWords } from "@mini/types/teamPolls";
import worker from "../src/worker";
import { fakePortal, type FakePortal } from "./fakePortal";

// biome-ignore lint/suspicious/noExplicitAny: answers of several actions, read field by field
type Out = Record<string, any>;
const claude = { actor: { kind: "external", agentId: "a1", name: "Claude" } } as Partial<WorkerCtx>;
const run = (name: string, input: unknown, p: FakePortal): Promise<Out> => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)[`platform.team.${name}.v1`](input, p.ctx(claude));
const now = Date.now(), DAY = 864e5;
const LUNCH = { text: "Where do we eat?", answers: ["Soup", "Pizza"], several: false };

type Row = { id: string; value: unknown; by: string };
const place = (rows: Row[] = [], init: Parameters<typeof fakePortal>[0] = {}) => {
  const p = fakePortal(init);
  p.rooms.asked = new Map(rows.map((r, i) => [r.id, { value: r.value, seq: i + 1, by: r.by, at: now - 1000 + i }]));
  return p;
};
const poll = (id: string, over: Partial<PollWords> = {}, by = "u_ben"): Row => ({ id: pollKey(id, by), by, value: pollValue({ question: LUNCH, byName: "Ben", asked: now - 5000, ...over }) });
const pick = (id: string, by: string, picks: number[], via?: string): Row => ({ id: pollPickId({ id }, by), by, value: pollPickValue({ id, by: "u_ben", asked: now - 5000, question: LUNCH }, picks, via) });

it("lists open and closed polls with who picked what", async () => {
  const r = await run("polls", {}, place([poll("one"), pick("one", "u_ben", [1]), pick("one", "u_asha", [0], "Codex"), poll("two", { question: { ...LUNCH, text: "Move the call?" }, closed: { people: 0 } }), { id: "poll:three:u_ben", by: "u_vic", value: pollValue({ question: LUNCH, byName: "Ben", asked: now }) }]));
  expect(r.open).toEqual([{ poll: pollKey("one", "u_ben"), from: "Ben", at: expect.any(String), text: "Where do we eat?", answers: [{ text: "Soup", by: ["You via Codex"] }, { text: "Pizza", by: ["Ben"] }], open: true, people: 2, answered: true }]);
  expect(r.closed).toMatchObject([{ text: "Move the call?", open: false, people: 0, closed: expect.any(String) }]);
  expect(r.untrusted).toBeTruthy();
  // The name is the one the place has, not the one written beside it. Whoever has left is known only by that.
  expect((await run("polls", {}, place([poll("one", { byName: "Asha" }), poll("two", { byName: "Mia" }, "u_gone")]))).open.map((x: Out) => x.from)).toEqual(["Ben", "Mia"]);
});

it("says which tasks came of a closed poll, and how they stand on the board", async () => {
  const rows = [poll("one", { closed: { people: 1 } }), { id: madeKey("one", "u_asha", "x1"), by: "u_asha", value: madeValue({ task: "t1", title: "Book a table" }) }];
  const board = { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [{ id: "t1", title: "Book a table for six", column: "done" }] };
  expect((await run("polls", {}, place(rows, { board }))).closed).toMatchObject([{ tasks: [{ title: "Book a table for six", done: true }] }]);
  expect((await run("polls", {}, place(rows, { refuse: { "projects/p1/board": { status: 500, code: "x", message: "x" } } }))).closed[0].tasks).toEqual([{ title: "Book a table" }]);
});

it("asks the poll the person was shown, with the agent's name", async () => {
  const p = place([poll("one")]), closes = new Date(now + DAY).toISOString();
  const r = await run("poll.ask", { text: "Which day for the demo?", answers: ["Monday", "Tuesday"], closes }, p);
  const e = p.rooms.asked.get(r.poll);
  expect(e && parsePoll({ ...e, id: r.poll })).toMatchObject({ byName: "Asha", via: "Claude", question: { text: "Which day for the demo?", answers: ["Monday", "Tuesday"], several: false }, until: Date.parse(closes) });
  for (const [input, words] of [
    [{ text: "where do we eat?", answers: ["A", "B"] }, /open poll here already/], [{ text: "X?", answers: ["A"] }, /2 to 5 answers/], [{ text: "X?", answers: ["A", "a"] }, /the same/],
    [{ text: "X?", answers: ["A", " "] }, /one line of 1 to/], [{ text: "two\nlines", answers: ["A", "B"] }, /one line/], [{ text: "X?", answers: ["A", "B"], closes: "tomorrow" }, /closes must be a time/],
  ] as const) await expect(run("poll.ask", input, p)).rejects.toThrow(words);
  expect(p.rooms.asked.size).toBe(2);
  const full = place(["a", "b", "c", "d", "e"].map((id) => poll(id, { question: { ...LUNCH, text: `Poll ${id}?` } })));
  await expect(run("poll.ask", { text: "One more?", answers: ["A", "B"] }, full)).rejects.toThrow(/5 polls are the most/);
  await expect(run("poll.ask", { text: "One more?", answers: ["A", "B"] }, place([], { refuse: { "POST orgs/o1/collab": { status: 403, code: "forbidden", message: "Viewers only read.", reason: "read_only" } } }))).rejects.toThrow(/may look here but not change it/);
});

it("answers with what the person picked, and takes it back", async () => {
  const p = place([poll("one"), pick("one", "u_ben", [1]), poll("two", { question: { ...LUNCH, text: "Over?" }, closed: { people: 0 } })]), ask = { poll: pollKey("one", "u_ben"), text: LUNCH.text };
  expect(await run("poll.answer", { ...ask, pick: ["Pizza"] }, p)).toMatchObject({ changed: true, poll: { answers: [{ by: [] }, { by: ["Ben", "You via Claude"] }], people: 2, answered: true } });
  expect(await run("poll.answer", { ...ask, pick: ["Pizza"] }, p)).toMatchObject({ changed: false, note: expect.stringMatching(/already/) });
  expect((await run("poll.answer", { ...ask, pick: [] }, p)).poll).toMatchObject({ people: 1 });
  for (const [input, words] of [
    [{ ...ask, pick: ["Salad"] }, /not one of its answers/], [{ ...ask, pick: ["Soup", "Pizza"] }, /takes one answer/], [{ ...ask, text: "Where do we sleep?", pick: ["Soup"] }, /That poll asks “Where do we eat\?”/],
    [{ ...ask, poll: "poll:none:u_ben", pick: ["Soup"] }, /not here any more/], [{ poll: pollKey("two", "u_ben"), text: "Over?", pick: ["Soup"] }, /closed/],
  ] as const) await expect(run("poll.answer", input, p)).rejects.toThrow(words);
});

const look = (id: string, over: { closed?: number } = {}): Row => ({ id: lookKey(id, "u_ben"), by: "u_ben", value: lookValue({ about: `Work ${id}`, byName: "Ben", asked: now - 9000, ...over }) });
const note = (id: string, by: string, n: string, part: Part, text: string): Row => ({ id: noteKey(id, by, n), by, value: noteValue({ part, text, byName: by === "u_ben" ? "Ben" : "Asha", asked: now - 3000 }) });

it("reads a look back by its parts, with how its next steps stand on the board", async () => {
  const rows = [look("a"), note("a", "u_ben", "1", "well", "We shipped"), note("a", "u_asha", "2", "change", "Test sooner"), { id: tooKey("a", "u_asha"), by: "u_asha", value: tooValue(["u_ben:1"]) },
    { id: nextKey("a", "u_ben", "x"), by: "u_ben", value: nextValue({ task: "t1", title: "Test sooner" }) }, { id: nextKey("a", "u_ben", "y"), by: "u_ben", value: nextValue({ task: "gone", title: "Old one" }) }, look("b", { closed: now - 2000 })];
  const board = { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [{ id: "t1", title: "Test much sooner", column: "done" }] };
  const r = await run("lookbacks", {}, place(rows, { board }));
  expect(r.looks).toMatchObject([
    { look: "a", about: "Work a", from: "Ben", open: true, went_well: [{ from: "Ben", text: "We shipped", too: ["You"] }], did_not: [], change: [{ from: "You", text: "Test sooner" }], people: 2, next: [{ title: "Test much sooner", done: true, link: expect.stringMatching(/^mini:/) }, { title: "Old one" }] },
    { look: "b", open: false, closed: expect.any(String), next: [] },
  ]);
  expect(r.looks[0].next[1]).not.toHaveProperty("done");
  // Without the board the steps are there, and nothing is said of how they stand.
  expect((await run("lookbacks", { limit: 1 }, place(rows, { refuse: { "projects/p1/board": { status: 500, code: "x", message: "x" } } })))).toMatchObject({ more: 1, looks: [{ next: [{ title: "Test sooner" }, { title: "Old one" }] }] });
});

it("writes one note for the person, where they were shown it goes", async () => {
  const p = place([look("a"), look("b", { closed: now - 2000 })]), ask = { look: "a", about: "Work a", part: "did_not", text: "The build was slow" };
  expect(await run("lookback.note", ask, p)).toEqual({ added: true, about: "Work a" });
  expect((await run("lookbacks", {}, p)).looks[0].did_not).toEqual([{ from: "You", via: "Claude", text: "The build was slow" }]);
  for (const [input, words] of [
    [ask, /wrote that there already/], [{ ...ask, about: "Work c" }, /is about “Work a”/], [{ ...ask, part: "hard" }, /part must be one of went_well, did_not, change/], [{ ...ask, look: "b", about: "Work b" }, /closed/], [{ ...ask, look: "z" }, /not here any more/], [{ ...ask, text: "a\nb" }, /one line/],
  ] as const) await expect(run("lookback.note", input, p)).rejects.toThrow(words);
  const full = place([look("a"), ...Array.from({ length: 15 }, (_, i) => note("a", "u_asha", `n${i}`, "well", `Note ${i}`))]);
  await expect(run("lookback.note", ask, full)).rejects.toThrow(/15 notes are the most/);
});
