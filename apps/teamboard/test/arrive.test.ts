// What leaves Board on "Send to…" and "Start a focus block", and what Board reads of a text another app sent it.
import { describe, expect, it } from "vitest";
import { originWords, readArrival, undated } from "../src/arrive";
import type { Task } from "../src/core";
import { CARRY_TASKS, carryBoard, taskFocus, taskShare } from "../src/sendTo";

const TODAY = "2026-03-11"; // a Wednesday
const task: Task = {
  id: "t1", boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", title: "Send the slides", notes: "To Ana first.\n- [ ] Page 3", column: "doing", order: 3,
  assignee: "user:zoe", assigneeLabel: "Zoe Secret", due: "2026-03-13", labels: ["layoffs"], fields: { salary: "90k" }, risk: "high", createdBy: { id: "usr_ana", name: "Ana Author" }, via: "claude", createdAt: 1, updatedAt: 2, commentCount: 4,
};
const board = { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }], project: { id: "prj_1", name: "Launch" } };

describe("a task sent from Board", () => {
  it("is its title, where it stands, its notes and its id, and nothing else the card keeps", () => {
    const sent = taskShare(task, board, TODAY);
    expect(sent).toEqual({ title: "Send the slides", text: "Task in Doing · Due Fri, Mar 13 · Launch\n\nTo Ana first.\n- [ ] Page 3", back: { view: "main", params: { task: "t1" } } });
    expect(JSON.stringify([sent, taskFocus(task)])).not.toMatch(/zoe|secret|layoffs|salary|90k|author|usr_|claude|high|ws_1|b1/i);
  });
  it("always has words, also with no notes, no date and no project", () => {
    expect(taskShare({ ...task, notes: " ", due: null }, { columns: board.columns, project: null }, TODAY).text).toBe("Task in Doing");
    expect(taskShare({ ...task, notes: "", due: null, column: "gone" }, { columns: [], project: null }, TODAY).text).toBe("Send the slides");
    expect(taskFocus(task)).toEqual({ title: "Send the slides", back: { view: "main", params: { task: "t1" } } });
  });
});

const read = (data: unknown, from: unknown = "dev.mini.notes") => readArrival({ intent: "share.text", data, from }, TODAY);
const parts = (data: unknown) => { const a = read(data); return a && [a.title, a.notes, a.due?.day ?? null, a.list]; };

describe("text another app sent to Board", () => {
  it("goes under the name it was sent with, without saying that name twice", () => {
    expect(parts({ title: "Launch plan", text: "# Launch plan\n\nBook the room.\nCall Ana." })).toEqual(["Launch plan", "Book the room.\nCall Ana.", null, null]);
    expect(parts({ title: "Launch plan", text: "Book the room.\nCall Ana." })).toEqual(["Launch plan", "Book the room.\nCall Ana.", null, null]);
  });
  it("takes the first line when it has no name, and one line is the task itself", () => {
    expect(parts({ text: "\n## Book the room\nIt needs a screen." })).toEqual(["Book the room", "It needs a screen.", null, null]);
    const one = read({ title: "Launch plan", text: "- [ ] Call Ana" });
    expect([one?.title, one?.notes, one && originWords(one.from)]).toEqual(["Call Ana", "", "From Notes: Launch plan"]);
  });
  it("reads a date only at the end of a line of the text, and can put its words back", () => {
    const dated = read({ title: "Launch plan", text: "Send the slides, due Fri" });
    expect([dated?.title, dated?.due?.day, dated && undated(dated)]).toEqual(["Send the slides", "2026-03-13", "Send the slides, due Fri"]);
    expect(parts({ title: "Weekly sync, 5 Mar", text: "One.\nTwo." })).toEqual(["Weekly sync, 5 Mar", "One.\nTwo.", null, null]);
    expect(parts({ text: "Maybe on Friday we call Ana" })?.[2]).toBeNull();
  });
  it("finds the lines that are things to do: checkboxes before plain bullets, and never a single one", () => {
    expect(read({ title: "M", text: "Notes\n- a thought\n- [ ] Call Ana\n- [x] Book it" })?.list).toBe("- [ ] Call Ana\n- [x] Book it");
    expect(read({ title: "M", text: "1. Call Ana\n2) Book it\nThe end" })?.list).toBe("1. Call Ana\n2) Book it");
    expect(read({ title: "M", text: "- Call Ana\n---\n- \nThe end" })?.list).toBeNull();
  });
  it("cuts what is too long and says so, and keeps all of a long line in the notes", () => {
    const long = read({ title: "x".repeat(900), text: "word ".repeat(40_000) });
    expect([long?.cut, long?.notes.length, (long?.title.length ?? 999) <= 200, long?.from.title.length]).toEqual([true, 10_000, true, 160]);
    const line = `Call ${"Ana ".repeat(80)}today`;
    expect([read({ text: line })?.title.endsWith("…"), read({ text: line })?.notes]).toEqual([true, line]);
  });
  it.each([
    [null], [[]], ["text"], [{}], [{ text: 7 }], [{ text: " \n--- " }], [{ text: ["a"] }], [{ title: "Only a name" }],
  ])("makes nothing of %j", (data) => { expect(read(data)).toBeNull(); });
  it("knows a text that is a list from one that has a list in it", () => {
    const first = (text: string) => read({ title: "M", text })?.listFirst;
    expect([first("Before we go\n- Call Ana\n## Later\n- Book it"), first("Long story.\n- [ ] Call Ana\nMore of it.\n- [ ] Book it")]).toEqual([true, true]);
    expect([first("- Call Ana\n- Book it\nThe end"), first("- [ ] Call Ana"), first("One.\nTwo.")]).toEqual([false, false, false]);
  });
  it("takes no other intent", () => { expect(readArrival({ intent: "open.url", data: { text: "a" } }, TODAY)).toBeNull(); expect(readArrival(undefined, TODAY)).toBeNull(); });
  it("believes Mini and not the data about who sent it, and drops a way back it cannot use", () => {
    const back = { view: "main", params: { noteId: "n1" } };
    const of = (data: Record<string, unknown>, from?: unknown) => read({ text: "Call Ana", ...data }, from)?.from;
    expect(of({ title: "Plan", back, from: "dev.mini.vault", app: "Vault" }, "dev.mini.notes")).toEqual({ app: "dev.mini.notes", title: "Plan", back });
    expect(of({ back: { ...back, app: "dev.mini.vault", extra: 1 } })?.back).toEqual(back);
    for (const bad of ["main", [], { view: "main" }, { params: {} }, { view: " ", params: {} }, { view: "main", params: [] }, { view: "x".repeat(65), params: {} }, { view: "main", params: { big: "x".repeat(5000) } }]) expect(of({ back: bad })?.back).toBeUndefined();
    // Nobody is named: nothing can be opened, and nothing is made up.
    const nobody = read({ text: "Call Ana", back }, { id: "dev.mini.notes" });
    expect([nobody?.from.back, nobody && originWords(nobody.from), originWords({ app: "constructor", title: "" })]).toEqual([undefined, "", "From another app"]);
  });
  it("keeps words as words: control characters go, markup is only text, and its key holds none of it", () => {
    const a = read({ title: "A\u0000B\nC", text: "<img src=x onerror=alert(1)>\u0007 call\nmore" });
    expect([a?.title, a?.notes, a?.from.title]).toEqual(["AB C", "<img src=x onerror=alert(1)> call\nmore", "AB C"]);
    expect(a?.key).toMatch(/^[a-z0-9]+\.[a-z0-9]+$/);
    expect(read({ text: "one" })?.key).not.toBe(read({ text: "two" })?.key);
  });
});

describe("a page another app sent to Board", () => {
  const page = (data: unknown) => { const a = readArrival({ intent: "share.url", data, from: "dev.mini.browser" }, TODAY); return a && [a.title, a.notes, a.list, originWords(a.from)]; };
  it("is a task with the page's title, and its address and excerpt as notes", () => {
    expect(page({ url: "https://example.org/venues", title: " Venues in\nLisbon ", excerpt: "Ten rooms.\n- one\n- two" })).toEqual(["Venues in Lisbon", "https://example.org/venues\n\nTen rooms.\n- one\n- two", null, "From Browser"]);
  });
  it("goes by the site's name when the page has no title of its own", () => {
    for (const title of [undefined, "", " ", 7, "https://www.example.org/a"]) expect(page({ url: "https://www.example.org/a", title })?.[0]).toBe("example.org");
  });
  it("takes web pages only, and no name or password with them", () => {
    for (const url of [undefined, 7, "", "javascript:alert(1)", "file:///etc/passwd", "mailto:a@example.org", "example.org", `https://example.org/${"x".repeat(5000)}`]) expect(page({ url, title: "T" })).toBeNull();
    expect(page({ url: "https://ana:secret@example.org/a", title: "T" })?.[1]).toBe("https://example.org/a");
  });
});

describe("taking the board along on the phone", () => {
  const cols = { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], project: null } as never;
  const t = (id: string, column: string, over: Partial<Task> = {}) => ({ id, title: `Task ${id}`, column, notes: "private words", due: null, assignee: null, ...over }) as Task;
  const all = [t("a", "todo"), t("b", "doing", { due: "2026-12-28" }), t("c", "done"), t("d", "todo", { assignee: "user:me" })];
  const ask = (o: Partial<Parameters<typeof carryBoard>[0]> = {}) => carryBoard({ open: null, tasks: all, mine: (x) => x.assignee === "user:me", board: cols, done: "done", personal: true, today: "2026-12-24", ...o }) as { data: { title: string; text: string; back?: unknown } } | null;
  it("is the open task when there is one, with the way back to it", () => {
    expect(ask({ open: all[1]! })?.data).toMatchObject({ title: "Task b", back: { view: "main", params: { task: "b" } } });
  });
  it("is else a list to tick: under way first, nothing done, titles and days only", () => {
    const text = ask()!.data.text.split("\n");
    expect(text).toHaveLength(3);
    expect(text[0]).toMatch(/^- \[ \] Task b \(due .+\)$/);
    expect(text.join()).not.toMatch(/Task c|private words/);
  });
  it("is the person's own on a team's board, or the board's when they have none", () => {
    expect(ask({ personal: false })?.data).toMatchObject({ title: "My tasks", text: "- [ ] Task d" });
    expect(ask({ personal: false, mine: () => false })?.data.title).toBe("Tasks on the board");
  });
  it("says how many more there are, and is nothing for an empty board", () => {
    expect(ask({ tasks: Array.from({ length: CARRY_TASKS + 5 }, (_, i) => t(`x${i}`, "todo")) })?.data.text).toMatch(/And 5 more on the board\.$/);
    expect(ask({ tasks: [all[2]!] })).toBeNull();
  });
});
