// The ready-made recipes for a Board task and a Schedule event, run against made-up answers, and the two kinds of input they
// are built on: checked, kept in a recipe note, left out of a recipe file, and filled in by what happened.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseRecipeNote, recipeNoteText } from "@mini/sdk/runs";
import { BUILTIN, OWN_ACTIONS, type Recipe, type RunRecord, resolveInputs, validateRecipe } from "../src/core";
import { answersFromEvent, suggestedFill } from "../src/events";
import { answersLine } from "../src/lastAnswers";
import { practise } from "../src/practice";
import { previewLine, whatFound, wouldWrite } from "../src/previewWords";
import { PLAN } from "../src/ready/plan";
import { makeRecipeFile, readRecipeFile } from "../src/recipeFile";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

interface Listed { id: string; appId: string; title: string; sideEffect: "none" | "local" | "external" | "destructive"; input?: unknown }
const LIST: Listed[] = ["teamboard", "schedule", "notes", "focus", "platform"].flatMap((dir) => {
  const m = JSON.parse(readFileSync(join(__dirname, "../..", dir, "manifest.json"), "utf8")) as { id: string; actions: Listed[] };
  return m.actions.map(({ id, title, sideEffect, input }) => ({ id, appId: m.id, title, sideEffect, input }));
});
const run = async (id: string, inputs: Record<string, string>, answers: Record<string, unknown>, more: Record<string, unknown> = {}) => {
  const f = fakeCtx({ actions: LIST, invoke: (a) => { if (!(a in answers)) throw new Error(`not expected: ${a}`); return answers[a]; } });
  const out = await worker["recipes.run.v1"]({ id, inputs, ...more } as never, f.ctx) as RunRecord;
  return { out, sent: Object.fromEntries(f.invoked.map((i) => [i.action, i.input as Record<string, unknown>])) };
};
const TASK = { id: "tsk_1", title: "Launch letter", notes: "New things.\n\n- [x] Draft", about: "New things.", checklist: "- [x] Draft", notesAgain: "New things.\n\n- [ ] Draft", due: "2026-12-23", nextWeek: "2026-12-30", person: "", labels: ["Launch", "Q1"], text: "In To do, due 2026-12-23.\n\nNew things.\n\n- [x] Draft", count: 1 };
const EVENT = { id: "e1@2026-12-24", title: "Design review", day: "2026-12-24", date: "Thu 24 Dec", when: "Thu 24 Dec, 10:00 to 10:45", people: ["Sam"], who: "Sam", notes: "", noteKey: "e1@2026-12-24", text: "When: Thu 24 Dec, 10:00 to 10:45\nWho: Sam", count: 1 };
const NOTE = { id: "n_1", note: { id: "n_1", title: "T", text: "T" } };

describe("for a Board task", () => {
  it("start a note: what it says, then its steps as a checklist", async () => {
    const { out, sent } = await run("task-note", { task: "tsk_1" }, { "teamboard.task.get.v1": TASK, "notes.create.v1": NOTE });
    expect(out.status).toBe("ok");
    expect(sent["teamboard.task.get.v1"]).toEqual({ id: "tsk_1" });
    expect(sent["notes.create.v1"]?.text).toMatch(/^Launch letter\n\n## What it is about\n\nNew things\.\n\n## To do\n\n- \[x\] Draft\n\n## Notes\n\nStarted on \d{1,2} [A-Z][a-z]+ \d{4}\.$/);
    // A task with no notes has no empty part.
    expect((await run("task-note", { task: "tsk_1" }, { "teamboard.task.get.v1": { ...TASK, about: "", checklist: "- [ ] Launch letter" }, "notes.create.v1": NOTE })).sent["notes.create.v1"]?.text).toMatch(/^Launch letter\n\n## To do\n\n- \[ \] Launch letter/);
  });
  it("focus on it: the timer knows the task, and the day's log says so", async () => {
    const { out, sent } = await run("task-focus", { task: "tsk_1", minutes: "50" }, { "teamboard.task.get.v1": TASK, "focus.session.start.v1": {}, "notes.append.v1": NOTE });
    expect(out.status).toBe("ok");
    expect(sent["focus.session.start.v1"]).toEqual({ title: "Launch letter", minutes: 50, linkedTaskId: "tsk_1" });
    expect(sent["notes.append.v1"]).toMatchObject({ title: "Daily log", text: expect.stringMatching(/^- \d\d:\d\d Focus, 50 minutes: Launch letter$/) });
  });
  it("again next week: adds nothing to the Board without a yes for this run, then a copy with its steps open", async () => {
    const answers = { "teamboard.task.get.v1": TASK, "teamboard.task.create.v1": { task: { id: "tsk_2", title: "Launch letter" } } };
    const no = await run("task-next-week", { task: "tsk_1" }, answers);
    expect(no.sent["teamboard.task.create.v1"]).toBeUndefined();
    expect(no.out.steps[1]).toMatchObject({ status: "skipped", error: "it asks you first, and was not confirmed for this run" });
    const step = PLAN.find((r) => r.id === "task-next-week")?.steps[1];
    expect(step).toMatchObject({ action: "teamboard.task.create.v1", ask: true });
    expect(LIST.find((a) => a.id === step?.action)?.sideEffect).toBe("external");
  });
});

describe("for a Schedule event", () => {
  const found = { "notes.search.v1": { notes: [{ id: "n_2", title: "Mocks" }, { id: "n_3", title: "Get ready: Design review" }] }, "notes.todos.open.v1": { todos: [{ text: "Print them", said: "Print them", noteTitle: "Mocks", noteId: "n_2" }], count: 1, text: "" } };
  it("get ready: one page with the notes that mention it and what is open, without itself", async () => {
    const { out, sent } = await run("meeting-ready", { event: "e1@2026-12-24" }, { "schedule.event.get.v1": EVENT, ...found, "notes.append.v1": NOTE });
    expect(out.status).toBe("ok");
    expect(sent["notes.append.v1"]).toEqual({ title: "Get ready: Design review", heading: "Thu 24 Dec", at: "top", replace: true, text: "When: Thu 24 Dec, 10:00 to 10:45\nWho: Sam\n\n### Notes that mention it\n\n- [[Mocks]]\n\n### Still open\n\n- Print them (in Mocks)" });
    const bare = await run("meeting-ready", { event: "e1" }, { "schedule.event.get.v1": EVENT, "notes.search.v1": { notes: [] }, "notes.todos.open.v1": { todos: [], count: 0, text: "" }, "notes.append.v1": NOTE });
    expect(bare.sent["notes.append.v1"]?.text).toBe(EVENT.text);
  });
  it("a message after it: with the to-dos of the meeting's own notes, or a line to fill in", async () => {
    const got = await run("meeting-follow-up", { event: "e1@2026-12-24" }, { "schedule.event.get.v1": EVENT, "notes.meeting.find.v1": { note: { noteId: "n_9", openTodos: 1 } }, "notes.todos.open.v1": found["notes.todos.open.v1"], "notes.create.v1": NOTE });
    expect(got.sent["notes.meeting.find.v1"]).toEqual({ key: "e1@2026-12-24" });
    expect(got.sent["notes.todos.open.v1"]).toEqual({ noteId: "n_9", limit: 50 });
    expect(got.sent["notes.create.v1"]?.text).toContain("Hello Sam,\n\nThank you for the meeting on Thu 24 Dec.");
    expect(got.sent["notes.create.v1"]?.text).toContain("What comes next:\n- Print them\n");
    const none = await run("meeting-follow-up", { event: "e1" }, { "schedule.event.get.v1": EVENT, "notes.meeting.find.v1": {}, "notes.create.v1": NOTE });
    expect(none.out.status).toBe("ok");
    expect(none.sent["notes.create.v1"]?.text).toContain("What comes next:\n- \n");
  });
  it("a reminder ahead of it, and none when that moment is over", async () => {
    const at = "2026-12-23T10:00+01:00";
    const { sent } = await run("meeting-reminder", { event: "e1", before: "1 day" }, { "schedule.event.get.v1": { ...EVENT, remindAt: at }, "platform.reminder.set.v1": { id: "r", text: "x" } });
    expect(sent["schedule.event.get.v1"]).toEqual({ id: "e1", before: "1 day" });
    expect(sent["platform.reminder.set.v1"]).toEqual({ text: "Design review: Thu 24 Dec, 10:00 to 10:45", at });
    const over = await run("meeting-reminder", { event: "e1" }, { "schedule.event.get.v1": EVENT });
    expect(over.out).toMatchObject({ status: "ok", summary: expect.stringContaining("Nothing to do") });
  });
});

describe("all of them", () => {
  it("need no AI, stay in Mini unless they ask, and their preview reads for real and says what it would do", async () => {
    const lines: Record<string, string> = {};
    for (const r of PLAN) {
      expect(r.prompt, r.id).toBe("");
      expect(BUILTIN, r.id).toContain(r);
      for (const s of r.steps) if (["external", "destructive"].includes(LIST.find((a) => a.id === s.action)?.sideEffect ?? "")) expect(s.ask, `${r.id} ${s.action}`).toBe(true);
      const answers: Record<string, unknown> = { "teamboard.task.get.v1": TASK, "schedule.event.get.v1": { ...EVENT, remindAt: "2026-12-23T10:00+01:00" }, "notes.search.v1": { notes: [] }, "notes.todos.open.v1": { todos: [], count: 0, text: "" }, "notes.meeting.find.v1": {} };
      const got = await practise(r, resolveInputs(r, { task: "tsk_1", event: "e1" }), { now: Date.UTC(2026, 11, 24, 9), tz: 0, signal: new AbortController().signal, explain: String, list: async () => [...LIST, ...OWN_ACTIONS], call: async (action, input) => (action === "recipes.text.join.v1" ? worker[action](input as never, fakeCtx({}).ctx) : answers[action]) });
      lines[r.id] = previewLine(got.steps, got.agent, got.stopped, [...LIST, ...OWN_ACTIONS] as never);
    }
    expect(lines).toEqual({
      "task-note": "Would write 1 note. Nothing has changed yet.",
      "task-focus": "Would start 1 focus block and add to 1 note. Nothing has changed yet.",
      "task-next-week": "Would add 1 task to the board, once you say yes. Nothing has changed yet.",
      "meeting-ready": "Would update 1 note. Nothing has changed yet.",
      "meeting-follow-up": "Would write 1 note. Nothing has changed yet.",
      "meeting-reminder": "Would set 1 reminder. Nothing has changed yet.",
    });
  });
  it("a preview names the task or event an id stands for, and says a thing once", () => {
    expect(wouldWrite({ title: "T", linkedTaskId: "tsk_1" }, { tsk_1: "Launch letter" }).facts).toEqual({ title: "T", Task: "Launch letter" });
    expect(wouldWrite({ eventId: "e1" }, { e1: "Design review" }).facts).toEqual({ Event: "Design review" });
    expect(wouldWrite({ noteId: "n_1" }, { n_1: "Plan" }).facts).toEqual({ Note: "Plan" });
    expect(whatFound(TASK).facts).toEqual({ title: "Launch letter" });
  });
});

describe("task and event inputs", () => {
  const r = validateRecipe({ title: "Mine", prompt: "Do {{task}} for {{event}}", inputs: [{ name: "task", label: "Task", type: "task", required: true, default: "tsk_9" }, { name: "event", label: "Event", type: "event", default: "me:e9@2026-12-24" }] });
  it("a run takes an id as its app gives it, and refuses anything else in words", () => {
    expect(resolveInputs(r, { task: "tsk_1", event: "e-1" })).toEqual({ task: "tsk_1", event: "e-1" });
    expect(resolveInputs(r)).toEqual({ task: "tsk_9", event: "me:e9@2026-12-24" });
    expect(() => resolveInputs(r, { task: "my task" })).toThrow("Task must be a task on your Board. Choose it from the list.");
    for (const event of ["my event", "e@soon", "@2026-12-24"]) expect(() => resolveInputs(r, { event }), event).toThrow("Event must be an event on your Schedule. Choose it from the list.");
  });
  it("keep their type in a recipe note; what was chosen in advance stays out of a file, and is never shown as an id", () => {
    const back = parseRecipeNote(recipeNoteText(r));
    expect(back.problems).toEqual([]);
    expect(back.recipe.inputs).toMatchObject([{ name: "task", type: "task", required: true, default: "tsk_9" }, { name: "event", type: "event", default: "me:e9@2026-12-24" }]);
    const file = makeRecipeFile(r, { defaults: true });
    expect(file.text).not.toMatch(/tsk_9|e9@/);
    expect(file.left).toEqual(["The task chosen for “Task”, which is yours alone. Whoever opens the file picks one of theirs.", "The event chosen for “Event”, which is yours alone. Whoever opens the file picks one of theirs."]);
    expect(readRecipeFile(file.text).recipe.inputs.map((i) => i.type)).toEqual(["task", "event"]);
    expect(answersLine(r as Recipe, { task: "tsk_1", event: "e1" })).toBe("the same task · the same event");
  });
  it("a routine that waits for a task or an event takes the one it happened to", () => {
    const [task, event] = r.inputs;
    if (!task || !event) throw new Error("no inputs");
    for (const e of ["teamboard.task.done", "teamboard.task.moved", "teamboard.task.assigned"]) expect(suggestedFill(e, [task], {})).toEqual({ task: "taskId" });
    expect(suggestedFill("schedule.event.starting", [event], {})).toEqual({ event: "eventId" });
    expect(answersFromEvent("teamboard.task.done", { taskId: "tsk_3", title: "T" }, [task], {}, { task: "taskId" })).toEqual({ task: "tsk_3" });
    // An Only me event is told without its id, so nothing is run on it.
    expect(() => answersFromEvent("schedule.event.starting", { title: "A private event" }, [event], {}, { event: "eventId" })).toThrow("Nothing was run.");
  });
});
