// What can be done with a found thing from the launcher: which rows each kind gets, and exactly what each one sends.
import { describe, expect, it } from "vitest";
import type { CrossHit, HitFacts } from "../../state/crossSearch";
import { dayAt, hitVerbs, lastAnswer, markdownLink, named, openTitle, verbById, withLine, type HitDo } from "./hitActions";

const NOW = new Date(2026, 11, 31, 23, 30).getTime();
const EVERY = ["teamboard.task.update.v1", "notes.get.v1", "notes.update.v1", "notes.create.v1", "browser.bookmark.add.v1", "focus.session.start.v1", "agent.conversations.read.v1", "recipes.run.v1", "agent.bot.trigger.v1"];
const ctx = (ids = EVERY, installed: string[] = ["dev.mini.files", "dev.mini.editor"]) => ({ actions: ids.map((id) => ({ id })), installed: (id: string) => installed.includes(id), now: NOW });
const hit = (kind: CrossHit["kind"], over: Partial<CrossHit> = {}): CrossHit => ({ id: `${kind}:1`, kind, title: "Write the roadmap", appId: "a", ref: "T-1", workspace: "w1", ...over });
const COLUMNS = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
const task = (facts: HitFacts = {}) => hit("task", { facts: { column: "doing", due: null, columns: COLUMNS, ...facts } });
const titles = (h: CrossHit, c = ctx()) => hitVerbs(h, c).map((v) => v.title);
const does = <T extends HitDo["do"]>(h: CrossHit, id: string, kind: T, c = ctx()): Extract<HitDo, { do: T }> => {
  const d = verbById(hitVerbs(h, c), id)?.does;
  if (d?.do !== kind) throw new Error(`${id} is not offered as ${kind}`);
  return d as Extract<HitDo, { do: T }>;
};

describe("a board task", () => {
  it("can be done, moved, given a day and worked on", () => {
    expect(titles(task())).toEqual(["Mark as done", "Move to…", "Due today", "Due tomorrow", "Start a focus block on it"]);
    expect(does(task(), "done", "run")).toMatchObject({ action: "teamboard.task.update.v1", input: { id: "T-1", column: "done" }, back: { input: { id: "T-1", column: "doing" } }, said: "Marked “Write the roadmap” as done." });
    expect(does(task(), "move", "pick").from.map((v) => v.title)).toEqual(["To do", "Done"]);
    expect(does(task(), "move:todo", "run")).toMatchObject({ input: { id: "T-1", column: "todo" }, said: "Moved “Write the roadmap” to To do.", back: { input: { id: "T-1", column: "doing" } } });
  });
  it("counts days on this device's calendar, over the end of a year", () => {
    expect(does(task(), "today", "run").input).toEqual({ id: "T-1", due: "2026-12-31" });
    expect(does(task(), "tomorrow", "run").input).toEqual({ id: "T-1", due: "2027-01-01" });
    expect(dayAt(new Date(2026, 1, 28).getTime(), 1)).toBe("2026-03-01");
  });
  it("is not offered the day it has already, and can lose it and get it back", () => {
    const due = task({ due: "2026-12-31" });
    expect(titles(due)).not.toContain("Due today");
    expect(does(due, "undated", "run")).toMatchObject({ input: { id: "T-1", due: null }, back: { input: { id: "T-1", due: "2026-12-31" } } });
    expect(titles(task())).not.toContain("Clear due date");
  });
  it("that is done can be opened again, and has no day or focus block to set", () => {
    expect(titles(task({ column: "done" }))).toEqual(["Mark as not done", "Move to…"]);
    expect(does(task({ column: "done" }), "undone", "run").input).toEqual({ id: "T-1", column: "todo" });
  });
  it("on a board with a review is not marked done, nor moved there, past its review", () => {
    const h = task({ reviewed: "done" });
    expect(titles(h)).not.toContain("Mark as done");
    expect(does(h, "move", "pick").from.map((v) => v.id)).toEqual(["move:todo"]);
  });
  it("on a board the person may not change only starts a focus block; with what its app did not say, too", () => {
    expect(titles(task({ readOnly: true }))).toEqual(["Start a focus block on it"]);
    expect(titles(hit("task"))).toEqual(["Start a focus block on it"]);
    expect(titles(task({ column: "gone" }))).toEqual(["Start a focus block on it"]);
  });
  it("starts a block named after it, tied to it, and only with Focus there", () => {
    const d = does(task(), "focus", "run");
    expect(d.input).toEqual({ title: "Write the roadmap", linkedTaskId: "T-1", expectedWorkspace: "w1" });
    expect(typeof d.said === "function" && d.said({ session: { durationMin: 25 } })).toBe("Started a focus block on “Write the roadmap”, 25 minutes.");
    expect(titles(task(), ctx(["teamboard.task.update.v1"]))).not.toContain("Start a focus block on it");
  });
  it("does not list a move that only repeats Mark as done", () => {
    expect(titles(task({ columns: COLUMNS.slice(1) }))).not.toContain("Move to…");
  });
});

describe("a note", () => {
  const pinned = (p: boolean) => hit("note", { facts: { pinned: p } });
  it("keeps every word it had when a line is added, and is left alone when it changed meanwhile", () => {
    const run = does(hit("note"), "line", "form").next("Milk") as Extract<HitDo, { do: "run" }>;
    expect(run.input).toEqual({ id: "T-1", expectedWorkspace: "w1" });
    expect(run.first?.add({ note: { text: "# List\n  eggs  ", updatedAt: 7 } })).toEqual({ text: "# List\n  eggs  \nMilk", expectedUpdatedAt: 7 });
    expect(withLine("a\n", "b")).toBe("a\nb");
    expect(withLine("", "b")).toBe("b");
    expect(() => run.first?.add({})).toThrow(/nothing was added/);
  });
  it("is pinned or unpinned, whichever it is not, and only when its app says which", () => {
    expect(titles(pinned(false))).toEqual(["Copy its text", "Add a line to it…", "Pin it"]);
    expect(does(pinned(true), "pin", "run")).toMatchObject({ input: { id: "T-1", pinned: false }, back: { input: { id: "T-1", pinned: true } } });
    expect(titles(hit("note"))).not.toContain("Pin it");
  });
});

describe("a web page", () => {
  const page = (kind: "tab" | "bookmark" | "teampage" | "history", over: Partial<CrossHit> = {}) => hit(kind, { url: "https://a.dev/x_(y)?q=1", title: "A [draft] page", ...over });
  it("open in a tab: copied, bookmarked, and closed last", () => {
    const rows = hitVerbs(page("tab"), ctx());
    expect(rows.map((v) => v.title)).toEqual(["Copy its address", "Bookmark it", "Copy as a Markdown link", "Close it"]);
    expect(rows.map((v) => !!v.danger)).toEqual([false, false, false, true]);
    expect(does(page("tab"), "markdown", "copy").text).toBe("[A \\[draft\\] page](https://a.dev/x_%28y%29?q=1)");
    expect(markdownLink("", "https://a.dev/")).toBe("[https://a.dev/](https://a.dev/)");
  });
  it("that is not on the web is not bookmarked or saved", () => {
    expect(titles(page("tab", { url: "file:///a" }))).toEqual(["Copy its address", "Close it"]);
    expect(titles(page("history", { url: "file:///a" }))).toEqual(["Copy its address"]);
  });
  it("says so when it was bookmarked already", () => {
    const { said } = does(page("tab"), "bookmark", "run");
    expect(typeof said === "function" && said({ created: false })).toBe("“A [draft] page” was in your bookmarks already.");
  });
  it("kept or visited is saved as a note with where it is from; one kept in a private tab is not", () => {
    expect(does(page("history"), "note", "run").input).toEqual({ text: "A [draft] page", url: "https://a.dev/x_(y)?q=1", sourceTitle: "A [draft] page", expectedWorkspace: "w1" });
    expect(titles(page("bookmark", { ref: undefined }))).toEqual(["Copy its address", "Save it as a note"]);
    expect(titles(page("bookmark", { facts: { private: true } }))).toEqual(["Copy its address"]);
    expect(titles(page("teampage", { ref: undefined }))).toEqual(["Copy its address", "Save it as a note", "Bookmark it"]);
  });
});

describe("a file, a chat, a recipe and a bot", () => {
  it("a file is copied by path and shown in the place Return does not open", () => {
    expect(titles(hit("file"))).toEqual(["Copy its path", "Show in Files"]);
    expect(titles(hit("file"), ctx(EVERY, ["dev.mini.files"]))).toEqual(["Copy its path"]);
    expect(titles(hit("recent"), ctx(EVERY, ["dev.mini.editor"]))).toEqual(["Copy its path"]);
    expect(openTitle({ kind: "file" }, () => true)).toBe("Open in the Editor");
    expect(openTitle({ kind: "file" }, () => false)).toBe("Show in Files");
    // A picture has nothing to show in the Editor.
    expect([openTitle({ kind: "file", ref: "a.png" }, () => true), titles(hit("file", { ref: "a.png" }))]).toEqual(["Show in Files", ["Copy its path"]]);
    expect(openTitle({ kind: "note" }, () => true)).toBeNull();
    const on = { kind: "live" as const, facts: { on: { from: 10, until: 20 } } };
    expect([openTitle(on, () => true, 15), openTitle(on, () => true, 20), openTitle({ kind: "live" }, () => true, 15)]).toEqual(["Join the session", null, null]);
  });
  it("a chat gives its newest answer, and says when it is only the start of it", () => {
    expect(titles(hit("chat"))).toEqual(["Copy the last answer"]);
    expect(lastAnswer({ turns: [{ who: "mini", text: "one" }, { who: "you", text: "and?" }, { who: "mini", text: "two" }, { who: "you", text: "ok" }] })).toEqual({ text: "two" });
    expect(lastAnswer({ cut: true, turns: [{ who: "mini", text: "long…" }] })).toEqual({ text: "long…", said: expect.stringContaining("the start") });
    expect(lastAnswer({ turns: [{ who: "you", text: "hi" }] })).toBeNull();
    expect(lastAnswer(null)).toBeNull();
  });
  it("a recipe runs only when it can as it is, a bot only when it may", () => {
    expect(titles(hit("recipe"))).toEqual([]);
    expect(titles(hit("recipe", { facts: { runs: true } }))).toEqual(["Run it"]);
    expect(titles(hit("bot"))).toEqual(["Run it now"]);
    expect(titles(hit("bot", { blocked: true }))).toEqual([]);
  });
});

describe("an event", () => {
  it("can be joined from ten minutes before it starts until it ends, and only when it has a call", () => {
    const MIN = 60_000, at = (from: number, until: number) => hit("event", { ref: "e1", facts: { call: { from: NOW + from * MIN, until: NOW + until * MIN } } }), c = ctx(["schedule.event.join.v1"]);
    expect([titles(at(-1, 40), c), titles(at(1, 40), c), titles(at(-60, 0), c), titles(hit("event"), c), titles(at(-1, 40))]).toEqual([["Join it"], [], [], [], []]);
    const join = does(at(-1, 40), "join", "run", c);
    expect(join).toMatchObject({ action: "schedule.event.join.v1", input: { id: "e1" } });
    // Schedule says why it did not join.
    expect((join.said as (o: unknown) => string)({ joined: false, message: "This event is over." })).toBe("This event is over.");
  });
});

describe("every kind", () => {
  it("offers nothing its apps do not list, so nothing it offers is missing", () => {
    for (const h of [task(), hit("note", { facts: { pinned: false } }), hit("chat"), hit("recipe", { facts: { runs: true } }), hit("bot")]) expect(titles(h, ctx([]))).toEqual([]);
  });
  it("has a key at most once in a menu, and stays within what a menu holds", () => {
    for (const h of [task({ due: "2026-01-01" }), hit("note", { facts: { pinned: false } }), hit("tab", { url: "https://a.dev" }), hit("history", { url: "https://a.dev" }), hit("file")]) {
      const keys = hitVerbs(h, ctx()).flatMap((v) => v.key ?? []);
      expect(new Set(keys).size).toBe(keys.length);
      expect(hitVerbs(h, ctx()).length).toBeLessThanOrEqual(7);
    }
  });
  it("names a thing on one short line, with nothing in it that cannot be seen", () => {
    expect(named(" a\n\u202Eb ")).toBe("“a b”");
    expect([...named("x".repeat(90))]).toHaveLength(62);
    expect(named("")).toBe("“Untitled”");
  });
});
