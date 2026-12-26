// A command taken apart to be edited and put together again; steps that point at each other keep doing so as they move.
import { describe, expect, it } from "vitest";
import type { ActionInfo } from "@mini/types";
import { launcherOwnProblem, readOwnCommand, type LauncherOwnCommand } from "@mini/types/launcherSettings";
import { STARTERS, addAction, askFor, askKey, commandOf, copyStep, draftFrom, draftOf, earlier, emptyDraft, moveStep, problemOf, removeAsk, removeStep, startersNow, stepFields, tokenName, unusedAsks, type Draft } from "./model";

const act = (id: string, title: string, required: string[], props: object, output?: object) => ({ id, title, appId: "dev.t.a", appName: "Books", sideEffect: "local", handler: "worker", input: { type: "object", properties: props, required }, output }) as unknown as ActionInfo;
const ADD = act("book.add.v1", "Add a book", ["title", "day"], { title: { type: "string" }, day: { type: "string", description: "The day, YYYY-MM-DD" }, pages: { type: "integer" }, note: { type: "string", maxLength: 900 }, expectedWorkspace: { type: "string", description: "Leave out unless you were given it" } }, { type: "object", properties: { id: { type: "string" }, title: { type: "string" }, undo: { type: "object" } } });
const LEND = act("book.lend.v1", "Lend a book", ["id", "who"], { id: { type: "string" }, who: { type: "string" } });
const actions = new Map([ADD, LEND].map((a) => [a.id, a]));
const steps = (d: Draft) => d.steps.map((s) => s.step);

describe("a command on the page", () => {
  it("comes back as it was", () => {
    const all: LauncherOwnCommand[] = [
      { id: "a", title: "A", icon: "zap", do: "ask", prompt: "Plan" },
      { id: "b", title: "B", subtitle: "More", icon: "star", keywords: ["k"], asks: [{ key: "what", title: "What" }], do: "steps", steps: [{ do: "run", action: "x", input: { a: "{what}" } }, { do: "open", app: "dev.a", view: "v", params: { p: 1 } }] },
    ];
    for (const c of all) expect(commandOf(draftOf(c), c.id)).toEqual(c);
  });
  it("asks by name for what an older one took as typed", () => {
    expect(draftOf({ id: "a", title: "A", do: "link", url: "https://a.example/?q={input}" }).asks).toEqual([{ key: "input", title: "What for" }]);
  });
  it("saves an address without its https, and leaves out empty details", () => {
    const d: Draft = { ...emptyDraft(), title: "Go", steps: [{ uid: 1, step: { do: "link", url: "example.com" } }] };
    expect(commandOf(d, "go")).toEqual({ id: "go", title: "Go", icon: "zap", do: "link", url: "https://example.com" });
  });
});

describe("adding steps", () => {
  const one = addAction(emptyDraft(), ADD);
  it("asks for what the action needs, a day as a day, and takes its name", () => {
    expect(one.title).toBe("Add a book");
    expect(one.asks).toEqual([{ key: "title", title: "Title" }, { key: "day", title: "Day", kind: "day" }]);
    expect(steps(one)).toEqual([{ do: "run", action: "book.add.v1", input: { title: "{title}", day: "{day}" } }]);
  });
  const two = addAction(one, LEND, actions);
  it("gives a later step the thing an earlier one made", () => {
    expect(steps(two)[1]).toMatchObject({ input: { id: "{step1.id}", who: "{who}" } });
    expect(steps(addAction(emptyDraft(), LEND, actions))[0]).toEqual({ do: "run", action: LEND.id, input: { who: "{who}" } });
    expect(two.asks.map((a) => a.title)).toEqual(["Title", "Day", "Who"]);
    expect(earlier(two, 1, actions).map((g) => [g.token, g.label])).toEqual([["step1.title", "Its name"], ["step1.id", "The thing itself"]]);
    expect(tokenName("step1.title", two, actions)).toBe("Step 1: name");
    expect(tokenName("day.words", two, actions)).toBe("Day");
    expect(tokenName("gone", two, actions)).toBeNull();
  });
  const linked: Draft = { ...two, steps: two.steps.map((s, i) => (i === 1 ? { ...s, step: { do: "run", action: LEND.id, input: { id: "{step1.id}", who: "{who}" } } } : s)) };
  it("keeps pointing at the right step when steps move, and says when one comes too early", () => {
    const first = { uid: 99, step: { do: "open" as const, app: "dev.t.a" } };
    const three = moveStep({ ...linked, steps: [...linked.steps, first] }, 2, 0);
    expect(steps(three)[2]).toMatchObject({ input: { id: "{step2.id}" } });
    expect(problemOf(three, actions)).toBeNull();
    const wrong = moveStep(linked, 1, 0);
    expect(steps(wrong)[0]).toMatchObject({ input: { id: "{step2.id}" } });
    expect(problemOf(wrong, actions)).toEqual({ where: 0, text: "Step 1 uses what step 2 gives, so it has to come after it." });
  });
  it("empties what pointed at a step or a question that is gone", () => {
    expect(steps(removeStep(linked, linked.steps[0]!.uid))).toEqual([{ do: "run", action: LEND.id, input: { id: "", who: "{who}" } }]);
    const less = removeAsk(linked, "who");
    expect([less.asks.length, steps(less)[1]]).toEqual([2, { do: "run", action: LEND.id, input: { id: "{step1.id}", who: "" } }]);
    expect(copyStep(linked, linked.steps[1]!.uid).steps).toHaveLength(3);
  });
  it("names an answer nobody uses", () => {
    expect(unusedAsks({ ...one, asks: [...one.asks, { key: "more", title: "More" }] }).map((a) => a.key)).toEqual(["more"]);
    expect(unusedAsks({ ...one, steps: [{ uid: 1, step: { do: "ask", prompt: "{day.words} {title}" } }] })).toEqual([]);
  });
});

it("says what keeps it from being saved", () => {
  const d = emptyDraft(), named = { ...d, title: "A" };
  expect(problemOf(d, actions)?.where).toBe("title");
  expect(problemOf(named, actions)?.where).toBe("steps");
  expect(problemOf({ ...named, steps: [{ uid: 1, step: { do: "ask", prompt: "x" } }, { uid: 2, step: { do: "open", app: "dev.a" } }] }, actions)?.text).toContain("last step");
  expect(problemOf({ ...named, steps: [{ uid: 1, step: { do: "run", action: "gone.v1" } }] }, actions)?.text).toContain("no app in Mini offers");
  expect(problemOf({ ...named, steps: [{ uid: 1, step: { do: "link", url: "java script" } }] }, actions)?.where).toBe("steps");
});

it("shows what an action needs first, and hides what is for machines", () => {
  const { shown, more } = stepFields(ADD, {});
  expect([shown.map((f) => f.key), more.map((f) => f.key)]).toEqual([["title", "day"], ["pages", "note"]]);
  expect(askFor(more[0]!, emptyDraft())).toEqual({ key: "pages", title: "Pages", kind: "number", optional: true });
  expect([askKey("Today", []), askKey("What", ["what"]), askKey("日本", [])]).toEqual(["today2", "what2", "answer"]);
});

it("starts from commands the host would keep, and only those this Mini can do", () => {
  for (const s of STARTERS) { const c = commandOf(draftFrom(s), "x"); expect([s.id, launcherOwnProblem(c)]).toEqual([s.id, null]); expect(readOwnCommand(c)).toEqual(c); expect(unusedAsks(draftFrom(s))).toEqual([]); }
  expect(startersNow(new Map()).map((s) => s.id)).toEqual(["search"]);
});
