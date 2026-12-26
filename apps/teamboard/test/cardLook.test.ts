import { expect, it } from "vitest";
import { cardColor, colorKey } from "../src/cardColor";
import { PLAIN_LOOK, isPlainLook, lookKey, lookWords, notesStart, parseLook, togglePart } from "../src/cardLook";
import type { Task } from "../src/core";
import { BY_DUE, BY_LABEL } from "../src/rows";
import { isPlain, readView, showingKey, takeView, viewProblem, viewWords, type BoardFacts, type Showing } from "../src/savedViews";
import { parsePrefs } from "../src/table";

const LOOK = { size: "compact", hide: ["steps"], color: "prio" } as const;

it("reads what was kept forgivingly", () => {
  expect(parseLook({ size: "huge", hide: ["steps", "nothing", 3], color: 4 })).toEqual({ size: "normal", hide: ["steps"], color: "" });
  for (const raw of [null, [], "x", {}, { size: "normal", hide: [], color: "" }]) expect(parseLook(raw)).toBeUndefined();
  expect(parsePrefs({ view: "board", look: LOOK, folded: ["mini:person/user:a", 4, ""], empties: true })).toMatchObject({ look: LOOK, folded: ["mini:person/user:a"], empties: true });
  expect(parsePrefs({ view: "board", look: 5, folded: "x", empties: "yes" })).toEqual({ view: "board", sort: null });
});

it("says a look in words and knows two that are the same", () => {
  expect(lookWords({ ...LOOK, hide: ["steps"] }, "Priority")).toBe("Compact cards · Coloured by Priority · Without steps");
  expect(lookKey(togglePart(togglePart(PLAIN_LOOK, "steps"), "person"))).toBe(lookKey(togglePart(togglePart(PLAIN_LOOK, "person"), "steps")));
  expect(isPlainLook(togglePart(togglePart(PLAIN_LOOK, "steps"), "steps"))).toBe(true);
});

it("is part of a saved view, and says when its colour is gone", () => {
  const b = (o: Partial<BoardFacts> = {}): BoardFacts => ({ filterDefs: [], groupDefs: [{ id: "prio", name: "Priority" }], milestones: [], milestonesRead: true, tasks: [], people: [], ...o });
  const now: Showing = { who: "everyone", kind: "all", quick: [], words: "", field: null, milestone: "", group: "", as: "board", look: LOOK };
  const shows = takeView(now, b());
  expect([isPlain(now), isPlain({ ...now, look: PLAIN_LOOK })]).toEqual([false, true]);
  expect(viewWords(shows, true, b())).toBe("Compact cards · Coloured by Priority · Without steps");
  expect(viewProblem("view.compact", { v: 1, name: "Small", by: { id: "a", name: "A" }, at: 1, shows })).toBeNull();
  expect(showingKey(readView(shows, b()).showing)).toBe(showingKey(now));
  const gone = readView(shows, b({ groupDefs: [] }));
  expect([gone.gone, gone.showing.look?.color]).toEqual([["colours by “Priority”"], ""]);
  // A view from before says nothing of the cards, so they stay as the person has them.
  expect(readView({ as: "board", who: "me" }, b()).showing.look).toBeUndefined();
});

it("colours by a label or a day, and lists what the colours mean", () => {
  const t = (o: Partial<Task>) => ({ labels: [], fields: {}, due: null, column: "todo", ...o }) as unknown as Task, f = { today: "2026-12-16", doneColumn: "done", people: [], milestones: [] };
  const label = { id: BY_LABEL, name: "Label" }, due = { id: BY_DUE, name: "Due date" };
  expect(cardColor(label, t({ labels: ["Bug"] }), f)).toEqual({ hue: "var(--danger)", words: "Bug" });
  expect(cardColor(label, t({}), f)).toBeNull();
  expect(cardColor(due, t({ due: "2026-12-01", column: "done" }), f)).toBeNull();
  expect(colorKey(due, [t({ due: "2026-12-17" }), t({ due: "2026-12-18" }), t({ due: "2026-12-01" })], f).map((c) => `${c.words} ${c.count}`)).toEqual(["Overdue 1", "Due within a week 2"]);
});

it("shows the start of the notes as plain words, without the steps", () => {
  expect(notesStart("# Plan\n- [ ] first\n- [x] second\n\n**Two** pages, see [the brief](https://x.test/a).\n```\ncode\n```\n> last")).toBe("Plan Two pages, see the brief. last");
  expect(notesStart("- [ ] only steps")).toBe("");
  expect(notesStart("word ".repeat(80)).length).toBeLessThan(182);
});
