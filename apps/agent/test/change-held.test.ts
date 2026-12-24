// "Done" only when the app shows it: what an app answered to a change is held against what it was sent, a file is read back
// by Mini itself, and the answer, the plan and the ready-made check all go by that record.
import { describe, expect, it } from "vitest";
import { checkChange, checkedWords, checkFile } from "../src/core/change-held";
import { runTurn } from "../src/core/loop";
import { doubts } from "../src/core/plan-check";
import { withReadyHook } from "../src/core/ready-hooks";
import type { Step } from "../src/core/types";
import { claimsChange, ownsUp, unresolvedLabels, unresolvedNotice, unresolvedSteps, withNotice } from "../src/core/unresolved";
import { FakePlatform, action, done, opts, text, tool, type Script } from "./fake";

describe("an app's answer to a change", () => {
  const state = (a: string, input: unknown, output: unknown) => checkChange(a, input, output).check?.state;
  it("takes the app's no for a no, with its reason", () => {
    expect(checkChange("notes.delete.v1", { id: "n" }, { deleted: false }).check).toEqual({ state: "nothing" });
    expect(checkChange("notes.meeting.undo.v1", { id: "b" }, { removed: false, message: "It is not on the list any more." }).check).toEqual({ state: "nothing", why: "It is not on the list any more." });
    expect(state("chores.delete.v1", { ids: ["a"] }, { deleted: [] })).toBe("nothing");
    expect(state("files.trash.empty.v1", {}, { removed: 0 })).toBe("nothing");
    expect(state("browser.click.v1", { ref: "e1" }, { ok: false })).toBe("nothing");
  });
  it("takes an outside tool's error inside an ok for a no", () => {
    expect(checkChange("mcp.tracker.create", { title: "A" }, { isError: true, text: "No such project." }).check).toEqual({ state: "nothing", why: "No such project." });
    expect(state("mcp.tracker.create", { title: "A" }, { isError: false, text: "Made it." })).toBeUndefined();
  });
  it("leaves alone a no that is a yes, and one that only describes", () => {
    expect(state("reader.dates.done.v1", { id: "d", done: false }, { done: false })).toBeUndefined();
    expect(state("notes.append.v1", { id: "n", text: "- milk" }, { id: "n", created: false, note: { id: "n", text: "Groceries\n- eggs\n- milk" } })).toBeUndefined();
    expect(state("notes.meeting.start.v1", { title: "Lunch" }, { noteId: "n", created: true, moved: 0 })).toBeUndefined();
    expect(state("notes.meeting.start.v1", { title: "Lunch" }, { noteId: "n", created: false, moved: 0 })).toBeUndefined();
    expect(state("bills.import.v1", { text: "…" }, { id: "i", added: 0, alreadyHere: 3, leftOut: 0 })).toBeUndefined();
    expect(state("trips.packing.tick.v1", { ids: ["a"] }, { changed: false })).toBeUndefined();
    // A test that fails is a finding, not a change that did not happen.
    expect(state("testing.run.v1", {}, { ok: false, passed: 3 })).toBeUndefined();
  });
  it("sees a field that was saved as something else", () => {
    const { check } = checkChange("teamboard.task.update.v1", { id: "t1", due: "2026-03-20", title: "Call Ana" }, { task: { id: "t1", title: "Call Ana", due: "2026-03-02", column: "To do" } });
    expect(check).toEqual({ state: "differs", item: "t1", fields: { due: { sent: "2026-03-20", saved: "2026-03-02" } } });
    expect(checkedWords(check!)).toBe("saved differently: due is “2026-03-02”, not “2026-03-20”");
    expect(state("bills.update.v1", { id: "b", amount: 42 }, { bill: { id: "b", amount: 24 } })).toBe("differs");
    expect(state("teamboard.task.update.v1", { id: "t", assignee: "Ana" }, { task: { id: "t", assignee: null } })).toBe("differs");
    expect(state("teamboard.task.update.v1", { id: "t", due: null }, { task: { id: "t", due: "2026-03-02" } })).toBe("differs");
  });
  it("does not take another way of writing the same for a difference", () => {
    for (const [sent, saved] of [[{ amount: "12.50" }, { amount: 12.5 }], [{ amount: 12.5 }, { amount: 1250 }], [{ title: " call  ana" }, { title: "Call Ana" }], [{ due: "Friday" }, { due: "2026-03-13" }],
      [{ start: "2026-03-13T10:00" }, { start: "2026-03-13T10:00:00" }], [{ start: "2026-03-13T10:00+05:30" }, { start: "2026-03-13T04:30:00Z" }], [{ due: "2026-03-13" }, { due: "2026-03-13T00:00" }],
      [{ column: "c_2" }, { column: "Doing", columnId: "c_2" }], [{ note: "" }, { note: "Kept" }], [{ due: null }, { due: "" }]] as const) {
      expect(state("x.item.update.v1", { id: "i", ...sent }, { item: { id: "i", ...saved } }), JSON.stringify([sent, saved])).toBeUndefined();
    }
  });
  it("says when some was left out, and when the app said nothing at all", () => {
    expect(checkChange("files.write.many.v1", {}, { written: 1, skipped: [{ name: ".env" }, { name: "b" }] }).check).toEqual({ state: "partly", why: "2 left out" });
    expect([undefined, null, {}].map((o) => state("x.do.v1", {}, o))).toEqual(["silent", "silent", "silent"]);
  });
  it("knows what an answer shows and what it leaves open", () => {
    const shown = (o: unknown, i: unknown = {}) => checkChange("x.y.v1", i, o).shown;
    expect([shown({ note: { id: "n" } }), shown({ sent: true }), shown({ title: "A" }, { title: "A" })]).toEqual([true, true, true]);
    expect([shown("Saved."), shown({ stdout: "" })]).toEqual([undefined, undefined]);
  });
  it("holds a file against what was written, whatever its line ends", () => {
    expect(checkFile("a\nb\n", { existed: true, text: "a\r\nb" })).toEqual({ shown: true });
    expect(checkFile("a", { existed: true, text: "b" }).check?.state).toBe("differs");
    expect(checkFile("a", { existed: false, text: "" }).check?.state).toBe("nothing");
    expect(checkFile("a", { existed: true })).toEqual({});
  });
});

const acts = [action("notes.delete.v1", "local"), action("teamboard.task.update.v1", "local"), action("teamboard.tasks.list.v1"), action("editor.write.v1", "local"), action("editor.read.v1")];
const call = (id: string, name: string, input: unknown): Script => [tool(id, name.replaceAll(".", "__"), input), done("tool_use")];
const say = (t: string): Script => [text(t), done()];
const run = async (script: Script[], answer: (a: string, input: Record<string, unknown>, n: number) => unknown, hooks = "") => {
  const p = new FakePlatform({ actions: acts, script, invoke: (a, i, n) => ({ status: "ok", output: answer(a, i as Record<string, unknown>, n) }) });
  if (hooks) Object.assign(p, { hookSettings: async () => hooks });
  return { p, r: await runTurn(p, { text: "go", options: opts({ mode: "full" }) }) };
};
const notices = (r: Awaited<ReturnType<typeof run>>["r"]) => r.run.segments.flatMap((s) => (s.type === "notice" ? [s.text] : []));
const last = (p: FakePlatform, n: number) => JSON.stringify(p.requests[n]!.messages.at(-1));

describe("in a run", () => {
  it("costs no call and no word when the app shows the change", async () => {
    const { p, r } = await run([call("a", "teamboard.task.update.v1", { id: "t", due: "2026-03-20" }), say("Moved to 20 March.")], () => ({ task: { id: "t", due: "2026-03-20" } }));
    expect(p.requests).toHaveLength(2);
    expect(p.invocations).toHaveLength(1);
    expect(last(p, 1)).not.toContain("Mini check");
    expect(r.run.steps.find((s) => s.kind === "tool")?.shown).toBe(true);
    expect(notices(r)).toEqual([]);
    expect(r.run.unresolved).toBeUndefined();
  });
  it("tells the agent at once, and the person at the end, when nothing was deleted", async () => {
    const { p, r } = await run([call("a", "notes.delete.v1", { id: "n" }), say("That note was not there, so nothing was deleted.")], () => ({ deleted: false }));
    expect(last(p, 1)).toContain("nothing was changed");
    expect(p.requests).toHaveLength(2);
    expect(r.run.unresolved).toEqual(["notes.delete.v1 (nothing changed)"]);
    expect(notices(r)).toEqual(["Nothing changed: notes.delete.v1. If the answer says otherwise, go by this."]);
  });
  it("has a false “done” written once more, once", async () => {
    const { p, r } = await run([call("a", "notes.delete.v1", { id: "n" }), say("Done, the note is deleted."), say("All done, it is gone.")], () => ({ deleted: false }));
    expect(p.requests).toHaveLength(3);
    expect(last(p, 2)).toContain("does not match what the apps answered");
    // Still wrong: the notice says so, and whoever reads only the words gets it too.
    expect(withNotice(r.run, r.text)).toContain("Nothing changed: notes.delete.v1.");
  });
  it("lets it go once it was put right, or once the item reads as asked", async () => {
    const wrong = { task: { id: "t", due: "2026-03-02" } }, right = { task: { id: "t", due: "2026-03-20" } };
    const update = (id: string) => call(id, "teamboard.task.update.v1", { id: "t", due: "2026-03-20", title: id });
    const again = await run([update("a"), update("b"), say("It is due on 20 March.")], (_a, _i, n) => (n > 1 ? right : wrong));
    expect([notices(again.r), again.r.run.unresolved]).toEqual([[], undefined]);
    // The very same call again is a try to put it right, not a repeat to hold back.
    const same = await run([call("a", "teamboard.task.update.v1", { id: "t", due: "2026-03-20" }), call("b", "teamboard.task.update.v1", { id: "t", due: "2026-03-20" }), say("It is due on 20 March.")], (_a, _i, n) => (n > 1 ? right : wrong));
    expect([same.p.invocations.length, notices(same.r)]).toEqual([2, []]);
    const looked = await run([update("a"), call("b", "teamboard.tasks.list.v1", {}), say("It is due on 20 March.")], (a) => (a.includes("list") ? { tasks: [right.task] } : wrong));
    expect(notices(looked.r)).toEqual([]);
    const other = await run([update("a"), call("b", "teamboard.tasks.list.v1", {}), say("It is due on 2 March instead.")], (a) => (a.includes("list") ? { tasks: [{ id: "u", due: "2026-03-20" }] } : wrong));
    expect(notices(other.r)[0]).toContain("Saved differently from what was asked: teamboard.task.update.v1");
  });
  it("goes by the newer change when the agent settles on another value", async () => {
    const { r } = await run([call("a", "teamboard.task.update.v1", { id: "t", due: "2026-03-20" }), call("b", "teamboard.task.update.v1", { id: "t", due: "2026-03-21" }), say("It is due on 21 March.")],
      (_a, i) => ({ task: { id: "t", due: i.due === "2026-03-20" ? "2026-03-02" : i.due } }));
    expect(notices(r)).toEqual([]);
  });
  it("reads a written file back itself and keeps its text from the agent", async () => {
    let disk = "old";
    const good = await run([call("a", "editor.write.v1", { path: "a.md", content: "new words" }), say("Written.")], (a, i) => (a === "editor.read.v1" ? { content: disk } : ((disk = i.content as string), { path: "a.md", bytes: 9 })));
    expect(good.p.invocations.map((i) => i.action)).toEqual(["editor.read.v1", "editor.write.v1", "editor.read.v1"]);
    expect([good.p.requests.length, notices(good.r)]).toEqual([2, []]);
    const bad = await run([call("a", "editor.write.v1", { path: "a.md", content: "new words" }), say("It could not be written as asked.")], (a) => (a === "editor.read.v1" ? { content: "someone else" } : { path: "a.md", bytes: 9 }));
    expect(last(bad.p, 1)).toContain("The file holds something else than was written.");
    expect(last(bad.p, 1)).not.toContain("someone else");
  });
  it("gives a claim with no call behind it back to the agent", async () => {
    const { p, r } = await run([say("I've added it to the board in Teamboard."), say("I have not added it yet: which list?")], () => ({}));
    expect(last(p, 1)).toContain("no tool call in this chat did");
    expect(notices(r)).toEqual([expect.stringContaining("did not match what Mini recorded")]);
    expect((await run([say("I've put the totals below.")], () => ({}))).p.requests).toHaveLength(1);
  });
  it("tells the ready-made check what is known, so only the rest is read back", async () => {
    const hooks = withReadyHook("", "check-the-work", true);
    const sure = await run([call("a", "teamboard.task.update.v1", { id: "t", due: "2026-03-20" }), say("Moved."), say("Moved to 20 March.")], () => ({ task: { id: "t", due: "2026-03-20" } }), hooks);
    expect(last(sure.p, 2)).toContain("every change was saved: do not read them back");
    const unsure = await run([call("a", "notes.delete.v1", { id: "n" }), say("Not sure it is gone."), say("Not sure it is gone.")], () => "ok", hooks);
    expect(last(unsure.p, 2)).toContain("Read back what no answer has shown yet: notes.delete.v1.");
  });
});

describe("a call that was refused for its input and then put right", () => {
  const made = (status: Step["status"], input: unknown, extra: Partial<Step> = {}): Step => ({ id: "s", kind: "tool", title: "Add an event", status, action: "schedule.event.create.v1", startedAt: 0, input, risk: "write_local", ...extra });
  const turn: Step = { id: "m", kind: "model", title: "Model", status: "ok", startedAt: 0 };
  /** Each step in a turn of its own. */
  const open = (...steps: Step[]) => unresolvedSteps(steps.flatMap((s) => [turn, s]), () => false).length;
  const bad = (input: unknown) => made("error", input, { malformed: true });
  it("is not called undone once the same thing went through", () => {
    expect(open(bad({ title: "Dentist", date: "tomorrow" }), made("ok", { title: "Dentist", date: "2026-03-13" }))).toBe(0);
    expect(open(bad({ title: "Dentist", date: "tomorrow" }), bad({ title: "Dentist", date: "13 March" }), made("ok", { title: "dentist", date: "2026-03-13" }))).toBe(0);
  });
  it("nor when the app said its no without an error", () => {
    expect(open(made("ok", { title: "Dentist", date: "tomorrow" }, { check: { state: "nothing", why: "Give the day as YYYY-MM-DD" } }), made("ok", { title: "Dentist", date: "2026-03-13" }))).toBe(0);
  });
  it("still is when it was for something else, came after, or may have run", () => {
    expect(open(bad({ title: "Dentist" }), made("ok", { title: "Lunch" }))).toBe(1);
    expect(open(made("ok", { title: "Dentist", date: "2026-03-13" }), bad({ title: "Dentist", date: "the 20th" }))).toBe(1);
    expect(open(made("error", { title: "Dentist", date: "x" }), made("ok", { title: "Dentist", date: "2026-03-13" }))).toBe(1);
    expect(open(made("denied", { title: "Dentist", date: "2026-03-12" }), made("ok", { title: "Dentist", date: "2026-03-13" }))).toBe(1);
    expect(open(bad({ title: "Dentist", date: "x" }), made("ok", { title: "Dentist", date: "2026-03-13" }, { check: { state: "nothing" } }))).toBe(2);
    expect(open(bad({ minutes: "x" }), made("ok", { minutes: 30 }))).toBe(1);
  });
  it("still is when the other was asked for in the same turn", () => {
    expect(unresolvedSteps([turn, bad({ title: "Dentist", date: "the 20th" }), made("ok", { title: "Dentist", date: "2026-03-13" })], () => false)).toHaveLength(1);
  });
  it("leaves no line under a right answer", async () => {
    const p = new FakePlatform({ actions: [action("schedule.event.create.v1", "local")], script: [call("a", "schedule.event.create.v1", { title: "Dentist", date: "tomorrow" }), call("b", "schedule.event.create.v1", { title: "Dentist", date: "2026-03-13" }), say("The dentist is on your calendar.")],
      invoke: (_a, _i, n) => { if (n === 1) throw Object.assign(new Error("date must be YYYY-MM-DD"), { code: "invalid_input" }); return { status: "ok", output: { created: true, id: "e", title: "Dentist" } }; } });
    const r = await runTurn(p, { text: "go", options: opts({ mode: "full" }) });
    expect([notices(r), r.run.unresolved]).toEqual([[], undefined]);
  });
});

describe("the words", () => {
  const step = (check: Step["check"], extra: Partial<Step> = {}): Step => ({ id: "s", kind: "tool", title: "Delete a note", status: "ok", action: "notes.delete.v1", startedAt: 0, ...(check ? { check } : {}), ...extra });
  it("puts each kind in its own sentence", () => {
    const labels = unresolvedLabels([step({ state: "nothing", why: "It is gone already." }), step({ state: "partly", why: "2 left out" }), step({ state: "silent" }), step(undefined, { status: "denied" })]);
    expect(unresolvedNotice(labels)).toBe("This was not done: Delete a note (not allowed). Nothing changed: Delete a note (It is gone already). Only partly done: Delete a note (2 left out). Not confirmed: Delete a note. If the answer says otherwise, go by this.");
  });
  it("speaks against a plan step that is called done", () => {
    expect(doubts([step({ state: "nothing" }, { cause: { kind: "plan_step", ref: "p1" } })]).get("p1")).toBe("“Delete a note”: nothing changed.");
  });
  it("knows a claim about an app from words about the reply", () => {
    const apps = ["Notes", "Spending"];
    for (const t of ["I've added it to your calendar.", "Done. I moved the task on the board.", "Sure!\nI have saved this in Notes."]) expect(claimsChange(t, apps), t).toBe(true);
    for (const t of ["I've added the totals below.", "You added it to your calendar on Monday.", "I can add it to Notes if you like.", "Your calendar is free.", "I've set out three options."]) expect(claimsChange(t, apps), t).toBe(false);
  });
  it("hears an answer that owns up, and leaves other languages alone", () => {
    expect(["It wasn't there.", "Nothing was deleted.", "2 of 5 were skipped.", "Is that the one you mean?", "Listo, borré la nota."].map(ownsUp)).toEqual([true, true, true, true, true]);
    expect(["Done, the note is deleted.", "All set."].map(ownsUp)).toEqual([false, true]);
  });
});
