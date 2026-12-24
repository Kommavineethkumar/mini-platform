import { describe, expect, it } from "vitest";
import type { CrossHit } from "../../state/crossSearch";
import { must } from "../../testSupport";
import { OPEN_FREELY, asLines, asList, askText, counted, eachOf, groupVerbs, namesOf, noteText, planOpen, taskInputs, wentWords, type GroupContext } from "./groupActions";

const NOW = new Date(2026, 8, 14, 9).getTime();
const ACTIONS = ["teamboard.task.update.v1", "teamboard.task.create.v1", "notes.update.v1", "notes.get.v1", "notes.create.v1", "browser.bookmark.add.v1", "browser.open.v1", "editor.open.v1"].map((id) => ({ id }));
const c = (o: Partial<GroupContext> = {}): GroupContext => ({ actions: ACTIONS, installed: () => true, now: NOW, panes: 3, agent: true, ...o });
let n = 0;
const hit = (kind: CrossHit["kind"], title: string, o: Partial<CrossHit> = {}): CrossHit => ({ id: `${kind}:${++n}`, kind, title, appId: `app.${kind}`, ref: `r${n}`, ...o });
const tab = (title: string) => hit("tab", title, { url: `https://${title}.dev/` });
const page = (title: string, o: Partial<CrossHit> = {}) => hit("history", title, { url: `https://${title}.dev/`, ...o });
const COLUMNS = [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }];
const task = (title: string, column = "todo", due: string | null = null) => hit("task", title, { facts: { column, due, columns: COLUMNS } });
const note = (title: string, pinned = false) => hit("note", title, { facts: { pinned } });
const titles = (hits: CrossHit[], o?: Partial<GroupContext>) => groupVerbs(hits, c(o)).map((v) => v.title);

describe("what can be done with several", () => {
  it("tasks: marked done and given a day; Return opens them", () => {
    expect(titles([task("a"), task("b")])).toEqual(["Open all 2", "Mark as done", "Due today", "Due tomorrow", "Copy as a Markdown list", "Copy as plain lines", "Put them in one note…", "Ask the agent about these…"]);
  });
  it("tabs: nothing to open; closing them is last and set apart", () => {
    const v = groupVerbs([tab("a"), tab("b"), tab("c")], c());
    expect(v.map((x) => x.title)).toEqual(["Copy addresses", "Copy as a Markdown list", "Copy as plain lines", "Bookmark them", "Put them in one note…", "Add as board tasks", "Ask the agent about these…", "Close 3 tabs"]);
    expect(v.filter((x) => x.danger).map((x) => x.id)).toEqual(["close"]);
  });
  it("a mix has only what fits every one of them", () => {
    expect(titles([task("a"), note("b"), page("c")])).toEqual(["Open all 3", "Copy as a Markdown list", "Copy as plain lines", "Put them in one note…", "Ask the agent about these…"]);
  });
  it("a thing its app keeps private is never offered to another app", () => {
    const v = groupVerbs([page("a"), hit("bookmark", "b", { url: "https://b.dev/", facts: { private: true } })], c()).map((x) => x.id);
    expect(v).toContain("copy");
    for (const id of ["note", "tasks", "ask"]) expect(v).not.toContain(id);
  });
  it("goes with the apps that are there", () => {
    expect(titles([page("a"), page("b")], { actions: [{ id: "browser.open.v1" }], agent: false })).toEqual(["Open all 2", "Copy addresses", "Copy as a Markdown list", "Copy as plain lines"]);
  });
  it("never gives one key to two rows", () => {
    for (const hits of [[tab("a"), tab("b")], [task("a"), task("b")], [note("a"), note("b", true)], [page("a"), hit("bookmark", "b", { url: "https://b.dev" })]]) {
      const keys = groupVerbs(hits, c()).flatMap((v) => (v.key ? [v.key] : []));
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});

describe("each thing's own action", () => {
  it("leaves out those that are so already, and counts them", () => {
    const e = must(eachOf("done", [task("a"), task("b", "done"), task("c")], c()), "done");
    expect(e.todo.map((t) => t.hit.title)).toEqual(["a", "c"]);
    expect(e.already).toBe(1);
    expect(must(eachOf("today", [task("a", "todo", "2026-09-14"), task("b")], c()), "today")).toMatchObject({ already: 1, todo: [{ does: { input: { due: "2026-09-14" } } }] });
  });
  it("is offered the other way round once all of them are so", () => {
    expect(titles([task("a", "done"), task("b", "done")])).toContain("Mark as not done");
    expect(titles([note("a", true), note("b", true)])).toContain("Unpin them");
    expect(titles([note("a", true), note("b")])).toContain("Pin them");
  });
  it("does not fit when one of them cannot have it: a day on a done task, a note whose pin is not known", () => {
    expect(eachOf("today", [task("a"), task("b", "done")], c())).toBeNull();
    expect(eachOf("pin", [note("a"), hit("note", "b")], c())).toBeNull();
    expect(eachOf("unpin", [note("a", true), hit("note", "b")], c())).toBeNull();
  });
});

describe("opening several", () => {
  const plan = (hits: CrossHit[], panes = 3) => planOpen(hits, c({ panes }));
  it("pages share the Browser and files the Editor; anything else takes a view of its own, as many as fit", () => {
    expect(plan([page("a"), page("b"), page("c"), page("d")]).left).toEqual([]);
    const p = plan([note("a"), page("b"), task("c"), note("d"), page("e")]);
    expect(p.open.map((o) => o.hit.title)).toEqual(["a", "b", "c", "e"]);
    expect(p.left.map((h) => h.title)).toEqual(["d"]);
  });
  it("says how many of them, and is not offered where only one would show", () => {
    const five = ["a", "b", "c", "d", "e"].map((t) => note(t));
    expect(titles(five)[0]).toBe("Open 3 of 5");
    // Return then copies: it never changes anything by itself.
    expect(titles(five, { panes: 1 })[0]).toBe("Copy as a Markdown list");
    expect(titles(five, { panes: 1 }).join()).not.toContain("Open");
  });
  it("asks first past eight, with the number", () => {
    const many = Array.from({ length: OPEN_FREELY + 1 }, (_, i) => page(`p${i}`));
    expect(groupVerbs(many, c())[0]).toMatchObject({ id: "open", asks: true, question: "Open 9 pages?" });
    expect(groupVerbs(many.slice(1), c())[0]?.asks).toBeUndefined();
  });
});

describe("as text", () => {
  const things = [page("a", { title: "Plan [v2]", url: "https://a.dev/x(1)" }), hit("file", "budget.md", { ref: "plans/budget.md" }), note("Roadmap"), task("Call Sam")];
  it("is a list with each page as a link, each file with its place and each address once", () => {
    expect(asList([...things, tab("z"), page("z")])).toBe("- [Plan \\[v2\\]](https://a.dev/x%281%29)\n- budget.md (`plans/budget.md`)\n- Roadmap\n- Call Sam\n- [z](https://z.dev/)");
  });
  it("as plain lines says where each one is, and nothing in Markdown", () => {
    expect(asLines(things)).toBe("Plan [v2]: https://a.dev/x(1)\nbudget.md: plans/budget.md\nRoadmap\nCall Sam");
  });
  it("in a note links the other notes by name, under the note's own", () => {
    expect(noteText("Trip\n to Rome", things)).toMatch(/^Trip to Rome\n\n- \[Plan/);
    expect(noteText("T", things)).toContain("- [[Roadmap]]");
    expect(noteText("T", [note("A long name that was cut…")])).toContain("- A long name that was cut…");
  });
  it("for the agent has the question first; for the board each thing is a task with where it came from", () => {
    expect(askText(" Which is best? ", [page("a")])).toBe("Which is best?\n\nAbout this:\n- [a](https://a.dev/)");
    expect(taskInputs(things).map((t) => t.input)).toEqual([{ title: "Plan [v2]", notes: "https://a.dev/x(1)" }, { title: "budget.md", notes: "plans/budget.md" }, { title: "Roadmap" }, { title: "Call Sam" }]);
  });
  it("counts them by what they are, and names a few", () => {
    expect([counted([task("a")]), counted([tab("a"), page("b")]), counted([tab("a"), note("b")])]).toEqual(["1 task", "2 pages", "2 things"]);
    expect(namesOf(Array.from({ length: 9 }, (_, i) => note(`n${i}`))).split("\n").at(-1)).toBe("and 4 more");
  });
});

describe("how it went", () => {
  const x = (title: string, why: string) => ({ hit: note(title), why });
  it("says how many worked and why the others did not, once for one reason", () => {
    expect(wentWords({ said: "Marked 2 tasks as done.", out: [] })).toBe("Marked 2 tasks as done.");
    expect(wentWords({ said: "Marked 2 tasks as done.", already: { n: 1, was: "done" }, out: [x("a", "No task with that id")] })).toBe("Marked 2 tasks as done. 1 was done already. “a” was left out: No task with that id.");
    expect(wentWords({ said: null, out: [x("a", "Gone."), x("b", "Gone.")] })).toBe("Nothing was done. 2 were left out: Gone.");
    expect(wentWords({ said: null, waiting: 1, out: [x("a", "Gone."), x("b", "Busy.")] })).toBe("1 waits for your approval. 2 were left out. “a”: Gone.");
  });
});
