// Changes across apps made all together or not at all (core/together.ts, core/together-run.ts).
import { describe, expect, it, vi } from "vitest";
import { staysDone } from "../src/core/going-back";
import { runTurn } from "../src/core/loop";
import { findInterruptedRuns, OWNER_TIMEOUT_MS, resumeRun } from "../src/core/resume";
import { changeRules } from "../src/core/person-rules";
import { AgentStore, MemoryKv } from "../src/core/store";
import { parseTogether, planTogether, saysNotDone, withValues, type Together } from "../src/core/together";
import { leaveOff } from "../src/core/together-run";
import type { ActionInfo, CompleteRequest, InvokeResponse, Run } from "../src/core/types";
import { FakePlatform, action, done, opts, text, tool, type OkResponse } from "./fake";

const says = (a: ActionInfo, properties: Record<string, unknown>): ActionInfo => ({ ...a, output: { type: "object", properties } }) as ActionInfo;
/** An app that says in its manifest that its answer names an undo. */
const goesBack = (a: ActionInfo, properties: Record<string, unknown> = {}): ActionInfo => says(a, { ...properties, undo: { type: "object" } });
const ID = { type: "object", properties: { id: { type: "string" }, name: { type: "string" } } };
const ACTIONS = [
  action("trips.list.v1"), goesBack(action("trips.add.v1", "local"), { trip: ID }), action("trips.remove.v1", "local"), goesBack(action("trips.booking.add.v1", "local")), action("trips.booking.remove.v1", "local"),
  goesBack(action("bills.add.v1", "local")), action("bills.delete.v1", "local"), action("creative.board.add.v1", "local"), action("mail.send.v1", "external"), action("browser.click.v1", "local"),
  action("notes.create.v1", "local"), action("notes.delete.v1", "local"), action("notes.get.v1"),
];
const next = done("tool_use");
type C = [string, Record<string, unknown>];
const group = (changes: C[], id = "g") => tool(id, "change_together", { title: "Plan Lisbon", changes: changes.map(([t, input]) => ({ tool: t, input })) });
const TRIP: C = ["trips__add__v1", { name: "Lisbon" }], BILL: C = ["bills__add__v1", { name: "Rent" }];
const BOOKING: C = ["trips__booking__add__v1", { trip: "{{1.trip.id}}", title: "Hotel" }], DRAW: C = ["creative__board__add__v1", { text: "Pack" }], MAIL: C = ["mail__send__v1", { to: "ada", text: "Booked" }];
/** Apps that keep what they were told, and answer with their own undo. */
function apps(fails: Record<string, InvokeResponse | OkResponse | Error> = {}) {
  const kept = new Map<string, unknown>();
  const invoke = (a: string, input: unknown): InvokeResponse | OkResponse => {
    const f = fails[a];
    if (f instanceof Error) throw f;
    if (f) return f;
    const app = a.split(".")[0], i = input as { id?: string };
    if (/\.(remove|delete)\.v1$/.test(a)) {
      kept.delete(i.id ?? "");
      return { status: "ok", output: { removed: true } };
    }
    const id = `${app}_${kept.size + 1}`;
    if (a === "notes.get.v1") return kept.has(i.id ?? "") ? { status: "ok", output: { note: { id: i.id, text: (kept.get(i.id ?? "") as { text: string }).text } } } : { status: "denied", invocation: "", error: { code: "not_found", message: "Gone" } } as InvokeResponse;
    kept.set(id, input);
    if (a === "trips.add.v1") return { status: "ok", output: { trip: { id, name: "Lisbon" }, undo: { action: "trips.remove.v1", input: { id }, title: "Remove Lisbon" } } };
    if (a === "trips.booking.add.v1") return { status: "ok", output: { id, undo: { action: "trips.booking.remove.v1", input: { id } } } };
    if (a === "bills.add.v1") return { status: "ok", output: { id, undo: { action: "bills.delete.v1", input: { id } } } };
    if (a === "notes.create.v1") return { status: "ok", output: { id, title: "Note" } };
    return { status: "ok", output: { id } };
  };
  return { kept, invoke };
}
function setup(changes: C[], fails: Parameters<typeof apps>[0] = {}, after = [text("Done."), done()]) {
  const a = apps(fails);
  const p = new FakePlatform({ actions: ACTIONS, script: [[group(changes), next], after], invoke: a.invoke });
  const lists: { task: string; mode: string; changes: { action: string; input: unknown; stays?: true }[] }[] = [];
  p.changeTogether = async (task, o) => { lists.push({ task, ...o }); return { request: "req_list", expiresAt: 9e12, changes: o.changes.map(() => ({ asks: "list" as const })) }; };
  return { p, ...a, lists };
}
const said = (r: CompleteRequest | undefined, id = "g") => r?.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).find((b) => b.type === "tool_result" && b.toolUseId === id) as { content: string; isError?: boolean };
const listOf = (run: Run) => run.steps.find((s) => s.together)!;
const states = (t: Together | undefined) => t?.changes.map((c) => c.state);
const did = (p: FakePlatform) => p.invocations.map((i) => i.action);

describe("the list", () => {
  const find = (c: C[]) => c.map(([t, input]) => ({ tool: t, input, action: ACTIONS.find((a) => a.id === t.replaceAll("__", "."))! }));
  it("puts what can't be put back last, with what is built on it, and renumbers what they take", () => {
    const r = planTogether(find([MAIL, TRIP, DRAW, ["trips__booking__add__v1", { trip: "{{2.trip.id}}" }], BILL]));
    if ("error" in r) throw new Error(r.error);
    expect(r.changes.map((c) => [c.asked, c.stays])).toEqual([[2, false], [4, false], [5, false], [1, true], [3, true]]);
    expect(r.changes[1].input).toEqual({ trip: "{{1.trip.id}}" });
  });
  it.each([
    [[["trips__list__v1", {}], TRIP], /changes nothing/], [[["browser__click__v1", {}], TRIP], /web page/], [[BOOKING, TRIP], /listed before it/],
    [[TRIP, ["bills__add__v1", { name: "{{1.id}}" }]], /no "id"\. It has: trip\.id, trip\.name/],
  ] as [C[], RegExp][])("says what is wrong with %j", (changes, why) => {
    const r = planTogether(find(changes));
    expect("error" in r && r.error).toMatch(why);
  });
  it("lets a change take a value from an app that says nothing of its answers", () => {
    const quiet = { tool: "capital__backlog__add__v1", input: {}, action: { ...ACTIONS.find((a) => a.id === "trips.add.v1")!, id: "capital.backlog.add.v1", output: { type: "object", properties: {} } } };
    const r = planTogether([quiet, ...find([["bills__add__v1", { name: "{{1.item.title}}" }]])]);
    expect(r).not.toHaveProperty("error");
  });
  it("takes two to twelve different changes", () => {
    expect(parseTogether({ title: "x", changes: [{ tool: "a" }] })).toHaveProperty("error");
    expect(parseTogether({ title: "x", changes: [{ tool: "a" }, { tool: "a" }] })).toHaveProperty("error", expect.stringContaining("same as change 1"));
    expect(parseTogether({ title: "", changes: [{ tool: "a" }, { tool: "b" }] })).toMatchObject({ title: "2 changes" });
  });
  it("takes only a plain value from an answer", () => {
    expect(withValues({ a: ["{{1.x.0}}"], b: "see {{1.x.0}}" }, new Map([[1, { x: ["v"] }]]))).toEqual({ input: { a: ["v"], b: "see {{1.x.0}}" } });
    expect(withValues({ a: "{{1.x}}" }, new Map([[1, { x: { y: 1 } }]]))).toEqual({ missing: "x" });
  });
});

it("hears an app say that it did nothing, without an error", () => {
  const add = (output: unknown) => saysNotDone("schedule.event.create.v1", { title: "Dentist" }, output);
  expect(add({ created: false, message: "That time has already passed." })).toBe("That time has already passed.");
  expect(add({ created: false, id: "e1", message: "That is already on your schedule." })).toBeUndefined();
  expect(add({ created: true, id: "e2", title: "Dentist" })).toBeUndefined();
  expect(saysNotDone("schedule.event.undo.v1", { id: "e1" }, { removed: false, message: "That event is no longer on your schedule." })).toContain("no longer");
});

describe("all of it", () => {
  it("asks once for the whole list, then makes each change and hands on what one answered", async () => {
    const { p, lists } = setup([TRIP, BOOKING, BILL, MAIL]);
    const r = await runTurn(p, { text: "plan Lisbon", options: opts({ mode: "ask" }) });
    expect(lists).toHaveLength(1);
    expect(lists[0]).toMatchObject({ mode: "ask", changes: [{ action: "trips.add.v1" }, { action: "trips.booking.add.v1", input: { trip: "{{1.trip.id}}" } }, { action: "bills.add.v1" }, { action: "mail.send.v1", stays: true }] });
    expect(p.waits).toEqual(["req_list"]);
    expect(did(p)).toEqual(["trips.add.v1", "trips.booking.add.v1", "bills.add.v1", "mail.send.v1"]);
    expect(p.invocations[1].input).toMatchObject({ trip: "trips_1" });
    expect(listOf(r.run).together).toMatchObject({ status: "made", title: "Plan Lisbon" });
    expect(states(listOf(r.run).together)).toEqual(["made", "made", "made", "made"]);
    expect(said(p.requests[1])).toMatchObject({ content: expect.stringContaining("All 4 changes were made together.") });
    // The list itself is not a step of the work: only its changes count.
    expect(r.run.steps.filter((s) => s.kind === "tool" && s.countsTowardLimit !== false)).toHaveLength(4);
  });
  it("calls a thing of the list by its name, never by an id nobody can read", async () => {
    const { p, invoke } = setup([TRIP, ["trips__remove__v1", { id: "{{1.trip.id}}" }], ["bills__delete__v1", { id: "b_9f8e7d6c5b" }]]);
    p.invokeImpl = invoke;
    const r = await runTurn(p, { text: "plan", options: opts() });
    const titles = listOf(r.run).together!.changes.map((c) => c.title);
    expect(titles[1]).toContain("Lisbon");
    expect(titles.join()).not.toMatch(/trips_1|b_9f8/);
  });
  it("changes nothing when the person says no", async () => {
    const { p } = setup([TRIP, BILL]);
    p.waitImpl = () => ({ status: "denied", note: "Not this month" });
    const r = await runTurn(p, { text: "plan Lisbon", options: opts({ mode: "ask" }) });
    expect(did(p)).toEqual([]);
    expect(listOf(r.run)).toMatchObject({ status: "denied", error: "You said no: Not this month", together: { status: "none" } });
    expect(said(p.requests[1])).toMatchObject({ isError: true, content: expect.stringContaining("Not this month") });
    expect(r.run.unresolved).toEqual(["Plan Lisbon (denied)"]); // whatever the answer says, the chat says it was not done
  });
  it("goes on without a question where the mode asks none, and on a Mini that has no lists", async () => {
    for (const none of [true, false]) {
      const { p } = setup([TRIP, BILL]);
      p.changeTogether = none ? async (_t, o) => ({ changes: o.changes.map(() => ({ asks: "no" as const })) }) : async () => { throw Object.assign(new Error("Unknown op"), { code: "not_found" }); };
      await runTurn(p, { text: "plan Lisbon", options: opts() });
      expect(p.waits).toEqual([]);
      expect(did(p)).toEqual(["trips.add.v1", "bills.add.v1"]);
    }
  });
  it("only says what it would do in a dry run", async () => {
    const { p, lists } = setup([TRIP, BOOKING]);
    const r = await runTurn(p, { text: "plan Lisbon", options: opts({ dryRun: true }) });
    expect([lists, did(p)]).toEqual([[], []]);
    expect(listOf(r.run)).toMatchObject({ simulated: true, status: "ok" });
  });
  it("is asked for as one by one when a rule forbids one of them: nothing is asked or changed", async () => {
    const { p, lists } = setup([TRIP, BILL]);
    await runTurn(p, { text: "plan Lisbon", options: opts({ mode: "ask", permissionRules: [{ id: "r", actionPattern: "bills.*", decision: "deny", scope: "chat", createdAt: 1 }] as never }) });
    expect([lists, did(p)]).toEqual([[], []]);
    expect(said(p.requests[1])).toMatchObject({ isError: true, content: expect.stringMatching(/^Nothing was changed\. Change 2:/) });
  });
  it("loads every tool of the list that was not offered yet at once, so it is sent again only once", async () => {
    const { p } = setup([TRIP, BILL], {}, [group([TRIP, BILL], "g2"), next]);
    p.script.push([text("Done."), done()]);
    p.actions = [...ACTIONS, ...Array.from({ length: 260 }, (_, i) => action(`other${i}.do.v1`, "local"))];
    const r = await runTurn(p, { text: "hello", options: opts() });
    expect(p.requests[0]?.tools?.map((t) => t.name)).not.toContain("trips__add__v1");
    expect(said(p.requests[1]).content).toMatch(/Nothing was changed: "trips__add__v1", "bills__add__v1" were not loaded/);
    expect(listOf(r.run).together?.status).toBe("made");
  });
  it("is not offered where nothing may change, nor to a helper", async () => {
    for (const o of [{ mode: "read" as const }, { interactionMode: "plan" as const }]) {
      const p = new FakePlatform({ actions: ACTIONS, script: [[text("Hi."), done()]] });
      await runTurn(p, { text: "hi", options: opts(o) }).catch(() => undefined);
      expect(p.requests[0]?.tools?.map((t) => t.name)).not.toContain("change_together");
    }
  });
});

describe("or not at all", () => {
  const no: InvokeResponse = { status: "denied", invocation: "", error: { code: "invalid_input", message: "That day is over" } } as InvokeResponse;
  it("puts back what was made before the one that failed, newest first, as Mini's own call", async () => {
    const { p, kept } = setup([TRIP, BOOKING, BILL], { "bills.add.v1": no });
    const r = await runTurn(p, { text: "plan Lisbon", options: opts({ mode: "ask" }) });
    expect(did(p)).toEqual(["trips.add.v1", "trips.booking.add.v1", "bills.add.v1", "trips.booking.remove.v1", "trips.remove.v1"]);
    expect(p.invocations.slice(3).map((i) => i.task)).toEqual([undefined, undefined]);
    expect(kept.size).toBe(0);
    const step = listOf(r.run);
    expect(step).toMatchObject({ status: "error", together: { status: "none" } });
    expect(states(step.together)).toEqual(["back", "back", "failed"]);
    expect(said(p.requests[1])).toMatchObject({ isError: true, content: expect.stringMatching(/That day is over[\s\S]*Mini put back[\s\S]*Nothing of this list stays/) });
    // Nothing of it is left to go back from, nor told as something that stays.
    expect(r.run.steps.filter((s) => s.takenBack)).toHaveLength(2);
    expect(staysDone({ [r.run.id]: r.run }, [r.run.id], () => new Set())).toEqual([]);
  });
  it("puts the rest back when the person says no to the one that asks by itself, and names each by what it holds", async () => {
    const { p } = setup([TRIP, ["creative__board__add__v1", { deck: "Portugal", cards: [] }]], { "creative.board.add.v1": { status: "denied", invocation: "", error: { code: "request_denied", message: "The person denied it." } } as InvokeResponse });
    const r = await runTurn(p, { text: "plan", options: opts() });
    expect(listOf(r.run).together).toMatchObject({ status: "none", changes: [{ state: "back" }, { state: "failed", title: expect.stringContaining("Portugal"), reason: "You said no." }] });
  });

  it("puts a new note back from the copy Mini kept, and leaves none of it on the run", async () => {
    const { p, kept } = setup([["notes__create__v1", { text: "Packing" }], BILL], { "bills.add.v1": no });
    const r = await runTurn(p, { text: "plan Lisbon", options: opts() });
    expect(did(p)).toContain("notes.delete.v1");
    expect(kept.size).toBe(0);
    expect(r.run.files ?? []).toEqual([]);
  });
  it("says what stayed when an app could put back only a part", async () => {
    const tidy = goesBack(action("files.tidy.move.v1", "local")), undo = action("files.tidy.undo.v1", "local");
    const { p } = setup([["files__tidy__move__v1", { moves: [] }], BILL], {
      "bills.add.v1": no, "files.tidy.move.v1": { status: "ok", output: { id: "t1", moved: ["a", "b"], undo: { action: undo.id, input: { id: "t1" } } } },
      "files.tidy.undo.v1": { status: "ok", output: { putBack: 1, leftCount: 1, text: "1 file is back. b stayed: its old name is taken." } },
    });
    p.actions.push(tidy, undo);
    const r = await runTurn(p, { text: "tidy up", options: opts() });
    expect(listOf(r.run).together).toMatchObject({ status: "partly", changes: [{ state: "made", reason: "1 file is back. b stayed: its old name is taken." }, { state: "failed" }] });
  });
  it("leaves an item an app made off the run too, once the app took it back", async () => {
    const event = goesBack(action("schedule.event.create.v1", "local")), undo = action("schedule.event.undo.v1", "local");
    const { p } = setup([["schedule__event__create__v1", { title: "Dentist" }], BILL], {
      "bills.add.v1": no, "schedule.event.create.v1": { status: "ok", output: { created: true, id: "e1", undo: { action: undo.id, input: { id: "e1", version: 1 } } } }, "schedule.event.undo.v1": { status: "ok", output: { removed: true } },
    });
    p.actions.push(event, undo);
    const r = await runTurn(p, { text: "plan Lisbon", options: opts() });
    expect(did(p)).toContain("schedule.event.undo.v1");
    expect(r.run.files ?? []).toEqual([]);
  });
  it("says what stays when an app can't put its change back, and keeps what that was built on", async () => {
    const { p, kept } = setup([TRIP, BOOKING, BILL], { "bills.add.v1": no, "trips.booking.remove.v1": no });
    const r = await runTurn(p, { text: "plan Lisbon", options: opts() });
    expect([...kept.keys()]).toEqual(["trips_1", "trips_2"]);
    expect(listOf(r.run).together).toMatchObject({ status: "partly", changes: [{ state: "made", reason: "Something that stays was built on it." }, { state: "made", reason: "That day is over" }, { state: "failed" }] });
    expect(said(p.requests[1])).toMatchObject({ content: expect.stringContaining("Tell the person what stays") });
  });
  it("leaves the rest in place once a message has gone out", async () => {
    const { p, kept } = setup([TRIP, MAIL, DRAW], { "creative.board.add.v1": no });
    const r = await runTurn(p, { text: "plan Lisbon", options: opts() });
    expect(kept.size).toBe(2);
    expect(listOf(r.run).together?.status).toBe("partly");
    expect(said(p.requests[1]).content).toContain("already gone out");
  });
  it("does not call a change undone when nobody knows whether it was made", async () => {
    const { p } = setup([TRIP, BILL], { "bills.add.v1": Object.assign(new Error("No answer"), { code: "timeout" }) });
    const r = await runTurn(p, { text: "plan Lisbon", options: opts() });
    expect(states(listOf(r.run).together)).toEqual(["back", "unknown"]);
    expect(said(p.requests[1]).content).toContain("It is not known whether this was done");
  });
  it("puts back what was made when the person stops it", async () => {
    const stop = new AbortController();
    const { p, kept, invoke } = setup([TRIP, BILL]);
    p.invokeImpl = (a, i) => { const r = invoke(a, i); if (a === "trips.add.v1") stop.abort(); return r; };
    const r = await runTurn(p, { text: "plan Lisbon", options: opts(), signal: stop.signal });
    expect(r.run.status).toBe("stopped");
    expect(kept.size).toBe(0);
  });
  it("can be sent again after it was put back", async () => {
    const { p, invoke } = setup([TRIP, BILL]);
    let bad = true;
    p.invokeImpl = (a, i) => { if (a === "bills.add.v1" && bad) { bad = false; return no; } return invoke(a, i); };
    p.script = [[group([TRIP, BILL]), next], [group([TRIP, BILL], "g2"), next], [text("Done."), done()]];
    const r = await runTurn(p, { text: "plan Lisbon", options: opts() });
    expect(r.run.steps.filter((s) => s.together).map((s) => s.together!.status)).toEqual(["none", "made"]);
    expect(r.run.unresolved ?? []).toEqual([]);
  });
});

it("takes what was put back off the run's list of things it wrote, and nothing else", () => {
  const note = (id: string) => ({ app: "dev.mini.notes", appName: "Notes", action: "notes.create.v1", id, title: id });
  const run = { files: [note("n_1"), note("n_2")] } as unknown as Pick<Run, "files">;
  leaveOff(run, { action: "notes.create.v1", app: "Notes", output: { id: "n_1", note: { id: "n_1", title: "Lamp" } }, files: [] });
  expect(run.files?.map((f) => f.id)).toEqual(["n_2"]);
});

it("puts half a group back, once, when Mini was closed in the middle of it", async () => {
  const { p, kept, invoke } = setup([TRIP, BILL]);
  let hang = true;
  p.invokeImpl = (a, i) => (a === "bills.add.v1" && hang ? new Promise<never>(() => {}) : invoke(a, i));
  void runTurn(p, { text: "plan Lisbon", options: opts({ durable: true } as never) }).catch(() => undefined);
  await vi.waitFor(() => expect(did(p)).toContain("bills.add.v1"));
  hang = false;
  const q = new FakePlatform({ actions: ACTIONS, script: [[text("Put back."), done()]], invoke });
  q.store = Object.create(p.store) as typeof p.store; // another Mini: the first one is gone, not at work here
  q.answerWith(() => { throw new Error("It asked what to do"); });
  const [found] = await findInterruptedRuns(new AgentStore(q.store), Date.now() + OWNER_TIMEOUT_MS + 1);
  expect(found).toBeDefined();
  const r = await resumeRun(q, found.id);
  expect(did(q)).toEqual(["trips.remove.v1"]);
  expect(kept.size).toBe(0);
  expect(states(listOf(r.run).together)).toEqual(["back", "unknown"]);
});

it.each(["by itself", "in a new list"])("asks before a change that may have been made when Mini closed is made again, %s", async (how) => {
  const { p, kept, invoke } = setup([TRIP, BILL]);
  p.invokeImpl = (a, i) => (a === "bills.add.v1" ? new Promise<never>(() => {}) : invoke(a, i));
  void runTurn(p, { text: "plan Lisbon", options: opts({ durable: true } as never) }).catch(() => undefined);
  await vi.waitFor(() => expect(did(p)).toContain("bills.add.v1"));
  const again = how === "by itself" ? [tool("b2", ...BILL), next] : [group([TRIP, BILL], "g2"), next];
  const q = new FakePlatform({ actions: ACTIONS, script: [again, ...(how === "by itself" ? [] : [[tool("b2", ...BILL), next]]), [text("Left as it is."), done()]], invoke });
  q.store = Object.create(p.store) as typeof p.store;
  q.answerWith(() => ({ status: "answered", choiceId: "done" }));
  const [found] = await findInterruptedRuns(new AgentStore(q.store), Date.now() + OWNER_TIMEOUT_MS + 1);
  await resumeRun(q, found!.id);
  expect(q.asked.map((a) => a.q.prompt)).toEqual([expect.stringContaining("may already have happened")]);
  if (how === "in a new list") expect(said(q.requests[1], "g2").content).toMatch(/Nothing was changed\. Change 2 .*may already have happened/);
  expect([...kept.values()]).not.toContainEqual(BILL[1]);
});

it.each([
  ["not made", { state: "not_started" }, ["back", "not-made"], "none"],
  ["made, though its answer is lost", { state: "done", outcome: "ok" }, ["back", "made"], "partly"],
  ["failed", { state: "done", outcome: "error" }, ["back", "failed"], "none"],
])("asks Mini what became of the change it was closed in: %s", async (_what, outcome, want, status) => {
  const { p, invoke } = setup([TRIP, BILL]);
  p.invokeImpl = (a, i) => (a === "bills.add.v1" ? new Promise<never>(() => {}) : invoke(a, i));
  void runTurn(p, { text: "plan Lisbon", options: opts({ durable: true } as never) }).catch(() => undefined);
  await vi.waitFor(() => expect(did(p)).toContain("bills.add.v1"));
  const q = new FakePlatform({ actions: ACTIONS, script: [[text("Put back."), done()]], invoke }), keys: string[] = [];
  q.store = Object.create(p.store) as typeof p.store;
  q.answerWith(() => { throw new Error("It asked what to do"); });
  (q as { callOutcome?: unknown }).callOutcome = async (_task: string, key: string) => { keys.push(key); return outcome; };
  const [found] = await findInterruptedRuns(new AgentStore(q.store), Date.now() + OWNER_TIMEOUT_MS + 1);
  const r = await resumeRun(q, found!.id), step = listOf(r.run);
  expect(keys).toEqual([(p.invocations.at(-1) as unknown as { extra?: { idempotencyKey?: string } }).extra?.idempotencyKey ?? `${found!.id}:0:${step.id}:2`]);
  expect([states(step.together), step.together!.status]).toEqual([want, status]);
});

it("knows that one which still waited for a yes was not made, when Mini was closed there", async () => {
  const { p, kept, invoke } = setup([TRIP, MAIL]);
  p.invokeImpl = (a, i) => (a === "mail.send.v1" ? ({ status: "pending", invocation: "", request: "req_mail", expiresAt: 9e12 } as InvokeResponse) : invoke(a, i));
  let waits = false;
  p.waitImpl = (id) => (id === "req_mail" ? new Promise<never>(() => { waits = true; }) : { status: "allowed", execution: "not_run" });
  void runTurn(p, { text: "plan Lisbon", options: opts({ durable: true } as never) }).catch(() => undefined);
  await vi.waitFor(() => expect(waits).toBe(true));
  const q = new FakePlatform({ actions: ACTIONS, script: [[text("Put back."), done()]], invoke }), cancelled: string[] = [];
  q.store = Object.create(p.store) as typeof p.store;
  q.answerWith(() => { throw new Error("It asked what to do"); });
  (q as { cancelRequest?: unknown }).cancelRequest = async (id: string) => { cancelled.push(id); return { status: "cancelled" }; };
  const [found] = await findInterruptedRuns(new AgentStore(q.store), Date.now() + OWNER_TIMEOUT_MS + 1);
  const r = await resumeRun(q, found!.id);
  expect([cancelled, kept.size]).toEqual([["req_mail"], 0]);
  expect(listOf(r.run).together).toMatchObject({ status: "none", changes: [{ state: "back" }, { state: "not-made", reason: "It still waited for a yes when Mini was closed." }] });
  expect(said(q.requests[0]).content).toContain("Nothing of this list stays");
});

describe("the person's rules and a list", () => {
  // biome-ignore lint/suspicious/noThenProperty: a rule's own field, never awaited
  const RULE = { id: "r_send", text: "Never send anything", on: true, at: 1, check: { kind: "send" as const, then: "stop" as const } };
  it("a rule that forbids one change is said before anybody is asked, and nothing is made", async () => {
    const { p, kept, lists } = setup([TRIP, MAIL]);
    const personStore = new MemoryKv();
    await changeRules({ store: p.store, personStore }, () => [RULE as never]);
    Object.assign(p, { personStore });
    await runTurn(p, { text: "Plan it", options: opts() });
    expect(lists).toEqual([]);
    expect(did(p)).toEqual([]);
    expect(kept.size).toBe(0);
    expect(said(p.requests.at(-1))).toMatchObject({ isError: true, content: expect.stringMatching(/Never send anything/) });
  });

  it("a rule that wants a yes for one change asks for that one, besides the list", async () => {
    const { p, lists } = setup([TRIP, MAIL]);
    const personStore = new MemoryKv();
    // biome-ignore lint/suspicious/noThenProperty: a rule's own field, never awaited
    await changeRules({ store: p.store, personStore }, () => [{ ...RULE, text: "Ask me before you send", check: { kind: "send", then: "ask" } } as never]);
    Object.assign(p, { personStore });
    p.answerWith(() => ({ status: "answered", choiceId: "allow" }));
    await runTurn(p, { text: "Plan it", options: opts() });
    expect(did(p)).toEqual(["trips.add.v1", "mail.send.v1"]);
    expect(p.extras.map((e) => !!(e as { mustAsk?: true } | undefined)?.mustAsk)).toEqual([false, true]);
    expect(lists).toHaveLength(1);
    // The first question says what it is about, not the name of a tool.
    expect(p.asked.map((a) => a.q.prompt)).toEqual(["Let the agent make these 2 changes together: “Plan Lisbon” (Trips add, Mail send)?"]);
  });
});
