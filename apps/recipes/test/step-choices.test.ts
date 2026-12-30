// Choosing a recipe's steps by what they do (src/stepChoices.ts): found by other words, what usually comes next, and what a step
// starts with so that it can be saved and run as it is.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BUILTIN, OWN_ACTIONS, TEXT_LIST } from "../src/core";
import { type ListedChoice, type NewStep, canBeStep, choicesOf, grouped, itemFields, nextAfter, searchChoices, startInput } from "../src/stepChoices";
import { fieldProblem, fieldsOf, offersFor } from "../src/stepFields";
import { listsBefore } from "../src/stepEach";

const APPS = join(__dirname, "../..");
const LISTED: ListedChoice[] = readdirSync(APPS).flatMap((dir) => {
  let m: { id: string; name: string; actions?: ListedChoice[] };
  try { m = JSON.parse(readFileSync(join(APPS, dir, "manifest.json"), "utf8")); } catch { return []; }
  return (m.actions ?? []).map((a) => ({ ...a, appId: m.id, appName: m.name }));
});
const ACTIONS = LISTED.filter((a) => canBeStep(a, OWN_ACTIONS));
const of = (id: string) => { const a = LISTED.find((x) => x.id === id); if (!a) throw new Error(id); return a; };
const output = (id: string) => LISTED.find((a) => a.id === id)?.output;
const ALL = choicesOf(ACTIONS);
const says = (q: string) => searchChoices(ALL, q).map((c) => c.say);

describe("the list of steps", () => {
  it.each([
    ["finished tasks", "Find the to-dos I finished"], ["done to-dos", "Find the to-dos I finished"], ["tick todo list", "Find the to-dos I finished"],
    ["notify", "Tell me with a message"], ["let me know", "Tell me with a message"], ["tell me", "Tell me with a message"],
    ["calendar", "Look at my schedule"], ["save as a note", "Write a new note"], ["log", "Add to a note I have"], ["pomodoro", "Start a focus block"], ["google", "Search the web"],
  ])("finds “%s”", (q, say) => { expect(says(q).slice(0, 3)).toContain(say); });
  it("has nothing for words no step holds, and every plain step is an action that is there", () => {
    expect(says("zebra crossing")).toEqual([]);
    for (const c of ALL.filter((x) => x.front)) expect(`${c.say} ${c.does}`).not.toMatch(/\.v\d|\{\{|undefined/);
  });
  it("shows the plain ones by app and keeps all the others within reach", () => {
    const some = grouped(ALL, false), all = grouped(ALL, true);
    expect(some.find((g) => g.app === "Notes")?.choices.map((c) => c.say)).toContain("Find the to-dos I finished");
    expect(all.flatMap((g) => g.choices)).toHaveLength(ACTIONS.length);
    for (const a of ACTIONS) expect(searchChoices(ALL, a.title).some((c) => c.id === a.id), a.id).toBe(true);
  });
});

describe("what comes next", () => {
  const build = (first: string, ...keys: string[]) => {
    const steps: NewStep[] = [{ action: first, label: "", input: startInput(of(first), [], output) }];
    for (const k of keys) steps.push(...(nextAfter(steps, LISTED).find((n) => n.key === k)?.steps ?? []));
    return steps;
  };
  it("makes the to-dos finished this week into a note, and tells about it, only when there are any", () => {
    const steps = build("notes.todos.ticked.v1", "note", "done"), when = { value: "{{steps.0.output.todos}}", is: "some" };
    expect(steps).toEqual([
      { action: "notes.todos.ticked.v1", label: "", input: { since: "{{weekAgoMs}}" } },
      { action: TEXT_LIST, label: "Write them as a list", input: { items: "{{steps.0.output.todos}}", line: "- {{item.text}} (in {{item.note}})" } },
      { action: "notes.create.v1", label: "Write them in a new note", input: { text: "To-dos, {{today}}\n\n{{steps.1.output.text}}" }, when },
      { action: "platform.notify.v1", label: "Tell me it is done", input: { text: "Your note is ready." }, when },
    ]);
    expect(nextAfter(steps, LISTED)).toEqual([]);
  });
  it("uses the text a step gives by itself", () => {
    expect(build("notes.todos.open.v1", "note").map((s) => s.action)).toEqual(["notes.todos.open.v1", "notes.create.v1"]);
  });
  it("offers nothing an app that isn't here would do, and no more than three things", () => {
    expect(nextAfter([{ action: "notes.todos.open.v1" }], [of("notes.todos.open.v1")]).map((n) => n.key)).toEqual(["each"]);
    for (const a of ACTIONS) expect(nextAfter([{ action: a.id }], LISTED).length, a.id).toBeLessThanOrEqual(3);
  });
  it("gives steps that their actions take as they are", () => {
    for (const a of ACTIONS.filter((x) => x.sideEffect === "none")) {
      for (const n of nextAfter([{ action: a.id }], LISTED)) for (const s of n.steps ?? []) {
        expect(fieldProblem(fieldsOf(of(s.action).input) ?? [], s.input), `${a.id} ${n.say}`).toBeNull();
      }
    }
  });
  it("fills in what a step for each thing needs from that thing", () => {
    expect(startInput(of("notes.todo.add.v1"), [{ action: "notes.todos.ticked.v1" }], output, "{{steps.0.output.todos}}")).toEqual({ text: "{{item.text}}" });
    expect(itemFields("{{steps.0.output.todos}}", [{ action: "notes.todos.ticked.v1" }], output).slice(0, 2)).toEqual(["text", "note"]);
  });
});

describe("fields nobody could fill in", () => {
  it("a moment is chosen in words and a list by the step that finds it; a template in either can be saved", () => {
    const since = fieldsOf(of("notes.todos.ticked.v1").input)?.[0];
    expect(since).toMatchObject({ kind: "moment", hint: "The to-dos ticked from this moment until now" });
    expect(fieldProblem(since ? [since] : [], { since: "{{weekAgoMs}}" })).toBeNull();
    expect(fieldProblem(since ? [since] : [], {})?.text).toBe("choose something for “Finished since”.");
    const items = fieldsOf(of(TEXT_LIST).input)?.find((f) => f.key === "items");
    expect(items).toMatchObject({ kind: "found", label: "What to list" });
    expect(items?.hint).toBeUndefined();
  });
  it("nothing in a ready-made recipe is said to need a look, so a copy of it opens clean", () => {
    const wrong = BUILTIN.flatMap((r) => (r.steps ?? []).flatMap((s) => {
      const a = LISTED.find((x) => x.id === s.action), why = a && fieldProblem(fieldsOf(a.input) ?? [], s.input ?? {});
      return why ? [`${r.id}, ${s.action}: ${why.text}`] : [];
    }));
    expect(wrong).toEqual([]);
    const parts = fieldsOf(of("recipes.text.join.v1").input) ?? [], labels = fieldsOf(of("teamboard.task.create.v1").input)?.filter((f) => f.key === "labels") ?? [];
    expect(fieldProblem(parts, { parts: [] })?.text).toBe("choose something for “Parts”.");
    expect(fieldProblem(labels, { labels: "{{steps.0.output.labels}}" })).toBeNull();
    expect(fieldProblem(labels, { labels: "{{name}}" })?.text).toBe("“Labels” needs a list. Change or add one of its texts.");
  });
  it("Insert offers a list as text and never as code, and a thing's own details where there is one", () => {
    const steps = [{ action: "notes.todos.ticked.v1" }], w = { inputs: [], steps: ["Find the to-dos I finished"] };
    const o = offersFor("text", 1, w, [output("notes.todos.ticked.v1")], listsBefore(steps, 1, output), { fields: ["text"] });
    expect(o.results).toEqual([{ path: "steps.0.output", list: "{{steps.0.output.todos}}", label: "The to-dos from step 1, as a list" }]);
    expect(o.item.map((x) => x.label)).toEqual(["Each one in the list", "Text of each one"]);
  });
});
