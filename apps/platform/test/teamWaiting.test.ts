// Who waits for whom, for an agent: tasks, hand-overs and questions both ways, and asking about a task the person gave.
import { expect, it } from "vitest";
import type { WorkerCtx } from "@mini/sdk/worker";
import { entryValue, type DiscussionEntry } from "@mini/types/discussionIndex";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import worker from "../src/worker";
import { fakePortal, type FakePortal } from "./fakePortal";

// biome-ignore lint/suspicious/noExplicitAny: read field by field
type Out = Record<string, any>;
const act = (id: string) => (p: FakePortal, input: unknown = {}, over: Partial<WorkerCtx> = {}): Promise<Out> => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<Out>>)[id](input, p.ctx(over));
const waiting = act("platform.team.waiting.v1"), ask = act("platform.team.task.ask.v1");
const H = 3_600_000, NOW = Date.now(), iso = (at: number) => new Date(at).toISOString();
const day = (n: number) => { const d = new Date(NOW + n * 24 * H); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const said = (id: string, author: string, body: string, createdAt: number, from: string | null = null) => ({ id, author: { id: author, name: author }, body, createdAt, from });
const given = (id: string, who: [string, string], at: number, words: unknown[] = [], over: Record<string, unknown> = {}) =>
  ({ id, title: `Task ${id}`, workspaceId: "w1", projectId: "p1", due: null, assignee: `user:${who[0]}`, holder: { id: who[0], name: who[1] }, given: { at, said: words }, ...over });
const mine = (id: string, by: [string, string], at: number, over: Record<string, unknown> = {}) => ({ id, title: `Task ${id}`, createdBy: { id: by[0], name: by[1] }, createdAt: at, done: false, columnName: "Doing", due: null, workspaceId: "w1", projectId: null, ...over });
const BEN: [string, string] = ["u_ben", "Ben"], VIC: [string, string] = ["u_vic", "Vic"], ASHA: [string, string] = ["u_asha", "Asha"];
const handed = (key: string, by: [string, string], to: [string, string], at: number, last: [string, string] = by, lastAt = at, over: Record<string, unknown> = {}): [string, unknown] =>
  [discussionEntryId("dev.mini.notes", key), entryValue({ app: "dev.mini.notes", key, title: `Note ${key}`, id: "", seq: 0, conversation: `c_${key}`, count: 1, lastSeq: 1, lastAt, last: { id: last[0], name: last[1] }, with: { to: { id: to[0], name: to[1] }, by: { id: by[0], name: by[1] }, at }, ...over } as unknown as DiscussionEntry)];

it("says where each task the person gave stands, what is past its date first and then what waits longest", async () => {
  const p = fakePortal({ mine: [], given: [
    given("new", BEN, NOW - H),
    given("old", BEN, NOW - 90 * H, [said("1", "u_ben", "I have this. @{u_asha}", NOW - 80 * H)]),
    given("asked", BEN, NOW - 70 * H, [said("1", "u_asha", "@{u_ben} How is **this** going?", NOW - 2 * H)]),
    given("done", VIC, NOW - 60 * H, [said("1", "u_vic", "Finished. @{u_asha}\nSent to print", NOW - H)]),
    given("wrote", VIC, NOW - 50 * H, [said("1", "u_vic", "Half way", NOW - H), said("2", "u_vic", "A report", NOW, "bot:u_vic/b")]),
    given("late", VIC, NOW - 2 * H, [], { due: day(-2) }),
    given("soon", VIC, NOW - 40 * H, [], { due: day(2), workspaceId: "w9", projectId: null }),
    { id: "x" }, null,
  ] });
  const r = await waiting(p);
  expect(r.onOthers.tasks.map((t: Out) => [t.task, t.to, t.stands, t.late ?? false])).toEqual([
    ["late", "Vic", "no_answer", true], ["old", "Ben", "they_have_it", false], ["asked", "Ben", "you_asked", false], ["done", "Vic", "finished", false],
    ["wrote", "Vic", "they_wrote", false], ["soon", "Vic", "no_answer", false], ["new", "Ben", "no_answer", false],
  ]);
  expect(r.onOthers.tasks[2]).toEqual({ task: "asked", title: "Task asked", to: "Ben", since: iso(NOW - 70 * H), stands: "you_asked", at: iso(NOW - 2 * H), said: "How is **this** going?", where: "Launch", link: expect.stringMatching(/^mini:\/\/open\?/) });
  // A board of a workspace the person's list does not name: the task is told, its place is not made up.
  expect(r.onOthers.tasks[5].where).toBeUndefined();
  expect(r).toMatchObject({ place: { kind: "project", name: "Launch" }, gaps: [], untrusted: { source: "your team" }, onYou: { tasks: [], items: [], questions: [] } });
  expect(p.sent).toEqual([]);
});

it("keeps to the people of a meeting, tells a guest from a teammate, and says what they say of their day", async () => {
  const status = (text: string) => ({ v: 1, text, at: 1, until: NOW + 5 * H });
  const p = fakePortal({
    given: [given("g1", BEN, NOW - H), given("g2", VIC, NOW - H), given("g3", ["u_dee", "Dee"], NOW - H)],
    mine: [mine("m1", BEN, NOW - H), mine("m2", ASHA, NOW - H), mine("m3", VIC, NOW - H)],
    items: [handed("in", BEN, ASHA, NOW - H), handed("out", ASHA, VIC, NOW - H)],
    status: [["u_ben", status("Out from 3 pm")]],
  });
  const r = await waiting(p, { people: ["Asha", "Ben", " vic@acme.test ", "Dana Guest", "Ben"] });
  expect(r.people).toEqual([{ name: "Ben", status: { text: "Out from 3 pm", until: expect.any(String) } }, { name: "Vic" }]);
  expect([r.notHere, r.gaps]).toEqual([["Dana Guest"], []]);
  expect([r.onOthers.tasks, r.onOthers.items, r.onYou.tasks, r.onYou.items].map((l) => l.map((x: Out) => x.task ?? x.key))).toEqual([["g1", "g2"], ["out"], ["m1", "m3"], ["in"]]);
  // Only guests: nothing is between them and the person, rather than everything.
  const guests = await waiting(p, { people: ["Dana Guest"] });
  expect(guests).toMatchObject({ people: [], notHere: ["Dana Guest"], onOthers: { tasks: [], items: [], questions: [] }, onYou: { tasks: [], items: [], questions: [] } });
  for (const bad of [{ people: [] }, { people: "Ben" }, { people: ["Ben", 3] }, { people: Array(13).fill("Ben") }, { person: "Ben", people: ["Vic"] }]) await expect(waiting(p, bad)).rejects.toMatchObject({ code: "invalid_input" });
  expect(p.sent).toEqual([]);
});

it("tells whose work the person looks after, with what is due before they are back", async () => {
  const cover = { id: "u_asha", name: "Asha", note: "The demo is on Friday" }, back = new Date(NOW + 5 * 24 * H).setHours(0, 0, 0, 0);
  const p = fakePortal({
    given: [], mine: [], theirs: { u_ben: [mine("later", ASHA, NOW, { due: day(5) }), mine("second", ASHA, NOW, { due: day(4) }), mine("first", ASHA, NOW, { due: day(-1), projectId: "p1" }), mine("none", ASHA, NOW), mine("done", ASHA, NOW, { due: day(1), done: true }), mine("else", ASHA, NOW, { due: day(1), workspaceId: "w9" })] },
    status: [["u_ben", { v: 1, text: "Away", at: 1, until: back, day: day(5), cover }], ["u_vic", { v: 1, text: "Out", at: 1, until: back, cover: { id: "u_ben", name: "Ben" } }], ["u_sam", { v: 1, text: "Gone", at: 1, until: NOW - H, cover }]],
  });
  const r = await waiting(p);
  expect(r.covering).toEqual([{ for: "Ben", says: "Away", until: day(5), note: "The demo is on Friday", tasks: [expect.objectContaining({ task: "first", due: day(-1), late: true, where: "Launch", link: expect.stringContaining("task%3Afirst") }), expect.objectContaining({ task: "second", due: day(4) })] }]);
  expect(await waiting(p, { limit: 1 })).toMatchObject({ covering: [{ tasks: [{ task: "first" }] }], more: { "covering.Ben": 1 } });
  expect(await waiting(p, { person: "Vic" })).not.toHaveProperty("covering");
  // That part is not everything: without it, the rest is still told.
  const q = fakePortal({ given: [], mine: [], refuse: { "core/status": { status: 503, code: "unavailable", message: "Not now." } } });
  expect(await waiting(q)).toMatchObject({ gaps: [expect.stringMatching(/looks after could not be read: Not now/)] });
});

it("says what is with the person, and keeps to one teammate when asked", async () => {
  const p = fakePortal({
    given: [given("g1", BEN, NOW - H), given("g2", VIC, NOW - H)],
    mine: [mine("m1", BEN, NOW - 5 * H, { due: day(-1) }), mine("m2", ASHA, NOW - 9 * H), mine("m3", VIC, NOW - H), mine("m4", BEN, NOW, { done: true })],
    items: [handed("in", BEN, ASHA, NOW - 3 * H), handed("out", ASHA, BEN, NOW - 4 * H, BEN, NOW - H), handed("out2", ASHA, VIC, NOW - 2 * H), handed("between", VIC, BEN, NOW - H), handed("closed", BEN, ASHA, NOW - H, BEN, NOW - H, { resolved: { by: { id: "u_ben", name: "Ben" }, at: NOW } })],
  });
  const r = await waiting(p);
  expect(r.onYou.tasks.map((t: Out) => [t.task, t.addedBy, t.late ?? false, t.column])).toEqual([["m1", "Ben", true, "Doing"], ["m2", "You", false, "Doing"], ["m3", "Vic", false, "Doing"]]);
  expect(r.onYou.items).toEqual([{ app: "dev.mini.notes", key: "in", title: "Note in", from: "Ben", since: iso(NOW - 3 * H), stands: "no_answer", link: expect.any(String) }]);
  expect(r.onOthers.items.map((i: Out) => [i.key, i.to, i.stands])).toEqual([["out", "Ben", "they_wrote"], ["out2", "Vic", "no_answer"]]);
  const ben = await waiting(p, { person: "Ben" });
  expect([ben.onOthers.tasks, ben.onOthers.items, ben.onYou.tasks, ben.onYou.items].map((l) => l.map((x: Out) => x.task ?? x.key))).toEqual([["g1"], ["out"], ["m1"], ["in"]]);
  const few = await waiting(p, { limit: 1 });
  expect([few.onYou.tasks.length, few.more]).toEqual([1, { "onOthers.tasks": 1, "onOthers.items": 1, "onYou.tasks": 2 }]);
  await expect(waiting(p, { person: "me" })).rejects.toThrow(/Say a teammate/);
});

it("lists the invitations nobody answered yet, the person's and those to their own meetings", async () => {
  const p = fakePortal({ mine: [], given: [] }), at = Math.floor(NOW / H) * H + 30 * H, asha = { id: "u_asha", name: "Asha" }, ben = { id: "u_ben", name: "Ben" }, vic = { id: "u_vic", name: "Vic" };
  const event = (title: string, host: object, attendees: object[], over: object = {}): [string, { value: unknown; seq: number; by: string; at: number }] => [title, { value: { title, kind: "meeting", start: at, end: at + H, host, attendees, ...over }, seq: 1, by: "u_ben", at: 1 }];
  p.rooms.schedule = new Map([event("Weekly", ben, [asha], { repeat: "daily" }), event("Mine", asha, [ben, vic]), event("Theirs", ben, [vic]), event("Far", ben, [asha], { start: at + 30 * 24 * H, end: at + 31 * 24 * H }), event("Said", vic, [asha])]);
  const said = (e: string, who: string, answer: string): [string, { value: unknown; seq: number; by: string; at: number }] => { const d = new Date(at); return [`${e}~${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}~${who}`, { value: { answer, start: at, of: at, name: who }, seq: 2, by: who, at: 1 }]; };
  p.rooms["schedule-replies"] = new Map([said("Mine", "u_vic", "no"), said("Said", "u_asha", "maybe")]);
  const r = await waiting(p);
  expect(r.onYou.meetings).toEqual([{ event: "Weekly", title: "Weekly", start: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/), end: expect.any(String), host: "Ben" }]);
  expect(r.onOthers.meetings).toEqual([expect.objectContaining({ title: "Mine", notYet: ["Ben"] })]);
  const vics = await waiting(p, { person: "Vic" });
  expect([vics.onYou.meetings, vics.onOthers.meetings, vics.gaps]).toEqual([undefined, undefined, []]);
  // Without the answers, nobody is said to owe one.
  const q = fakePortal({ mine: [], given: [], refuse: { "schedule-replies": { status: 500, code: "internal", message: "No." } } });
  q.rooms.schedule = p.rooms.schedule;
  const blind = await waiting(q);
  expect([blind.onYou.meetings, blind.onOthers.meetings, blind.gaps]).toEqual([undefined, undefined, ["Who is coming could not be read just now."]]);
});

it("says what could not be read, and fails only when nothing could", async () => {
  const p = fakePortal({ mine: [], refuse: { "tasks/given": { status: 404, code: "not_found", message: "Not found." } } });
  expect((await waiting(p)).gaps).toEqual(["Tasks given to others could not be read: Not found."]);
  await expect(waiting(fakePortal({ refuse: { "orgs/o1/": { status: 403, code: "forbidden", message: "No longer yours." } } }))).rejects.toThrow("No longer yours.");
});

it("asks whoever has a task the person gave them, and nobody else", async () => {
  const p = fakePortal({ given: [given("t1", BEN, NOW - 30 * H)] }), input = { task: "t1", title: "Task  t1", to: "Ben", text: "How is this going?" };
  expect(await ask(p, input)).toEqual({ asked: true, to: "Ben", after: expect.any(Number) });
  expect(p.sent).toEqual([expect.objectContaining({ method: "POST", path: "tasks/t1/comments", body: { body: "@{u_ben} How is this going?" } })]);
  await expect(ask(p, { ...input, title: "Another" })).rejects.toThrow(/called “Task t1”/);
  await expect(ask(p, { ...input, to: "Vic" })).rejects.toThrow("Ben has this task now, not Vic.");
  await expect(ask(p, { ...input, task: "t2" })).rejects.toThrow(/not a task Asha gave/);
  await expect(ask(p, { ...input, task: "../me" })).rejects.toThrow(/task must be/);
  await expect(ask(p, { ...input, text: "  " })).rejects.toThrow(/question/i);
  expect(p.sent).toHaveLength(1);
});
