// Which titles mean nearly the same: the same words in any order, one word more, one slip; never short titles that only look alike.
import { describe, expect, it } from "vitest";
import type { Task } from "../src/core";
import { HERE_DONE_MS, HERE_MAX, alike, hereAlready, hereIndex, hereWords, stem, wordsOf } from "../src/hereAlready";

const like = (a: string, b: string) => { const n = alike(wordsOf(a), wordsOf(b)); expect(alike(wordsOf(b), wordsOf(a))).toBe(n); return n > 0; };
const task = (id: string, title: string, o: Partial<Task> = {}): Task => ({
  id, title, order: 0, boardId: "b1", workspaceId: "w1", projectId: null, column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "ana", name: "Ana" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o,
});
const NOW = 1_800_000_000_000;

describe("titles that mean nearly the same", () => {
  it.each([
    ["Fix login", "fix  LOGIN!"], ["Fix login", "Fix the login button"], ["Fix log in", "Fix login"], ["Fix bug in login", "Login bug fix"], ["Send the reports", "Sending report"],
    ["Révision du café", "revision cafe"], ["Update the team's page", "Updating teams page"], ["Write release notes", "Draft the release note"], ["Recieve the March invoices", "Receive March invoice"], ["Check Anna's adress", "check annas address"],
    ["Q3 report", "Report for Q3"], ["E-mail Anna", "email anna"], ["Straße sperren", "strasse sperren"], ["Report", "Reports"], ["Ｆｉｘ login", "fix login"],
    ["修复登录问题", "修复登录"], ["整理会议记录", "会议记录整理"], ["แก้ไขหน้าเข้าสู่ระบบ", "แก้ไขหน้าเข้าสู่ระบบ!"], ["Disable old alerts", "Disabling old alerts"], ["ログイン画面を直す", "ログイン画面を直す。"], ["보고서 보내기", "보고서  보내기"],
  ])("%s, %s", (a, b) => expect(like(a, b)).toBe(true));
  it.each([
    ["Fix login", "Fix logo"], ["Fix", "Fix login"], ["Week 12 report", "Week 13 report"], ["Release 1.2", "Release 1.3"], ["Turn off alerts", "Turn on alerts"], ["Log in page", "Log out page"],
    ["Add banner", "Remove banner"], ["Email Anna about budget", "Email Ben about budget"], ["Pay invoice", "Pay invoice 4432"], ["Send report", "Send the monthly report to finance"], ["Learn C++", "Learn C#"],
    ["News page", "New page"], ["Plan the launch event", "Plan the lunch event"], ["Send contract to Anna", "Send contact to Anna"], ["To do", "Done"], ["", "Fix"], ["!!", "??"],
    ["修复登录", "修复登出"], ["三月销售报告发送给财务部", "四月销售报告发送给财务部"], ["修复", "修改"], ["修复 API", "修复 UI"],
    ["Option A rollout", "Option B rollout"], ["Order vitamin C", "Order vitamin D"], ["Alerts for the team", "Stopped alerts for the team"], ["App loads slides", "App never loads slides"],
  ])("not %s, %s", (a, b) => expect(like(a, b)).toBe(false));
  it("takes endings off plain words, and never down to nothing", () => {
    expect(["planning", "plans", "plan", "stories", "fixes", "status", "need", "string", "news"].map(stem)).toEqual(["plan", "plan", "plan", "story", "fix", "status", "need", "string", "news"]);
    expect(stem("releases")).toBe(stem("release"));
    expect(stem("filling")).not.toBe(stem("filing"));
  });
});

describe("what is shown", () => {
  it("shows open tasks first, the nearest next, three at most", () => {
    const tasks = [task("done", "Fix login", { column: "done", updatedAt: NOW }), task("more", "Fix login page"), task("old", "Fix login", { updatedAt: 1 }), task("new", "Fix login", { updatedAt: 9 }), task("other", "Fix logo")];
    expect(hereAlready(hereIndex(tasks, "done", NOW), "fix login").map((f) => f.task.id)).toEqual(["new", "old", "more"]);
    expect(hereAlready(hereIndex(tasks.slice(0, 2), "done", NOW), "fix login").map((f) => [f.task.id, f.done])).toEqual([["more", false], ["done", true]]);
    expect(HERE_MAX).toBe(3);
  });
  it("leaves out what was finished more than 14 days ago, and takes a board with no Done column as open", () => {
    const old = task("x", "Fix login", { column: "done", updatedAt: NOW - HERE_DONE_MS - 1 });
    expect(hereAlready(hereIndex([old], "done", NOW), "Fix login")).toEqual([]);
    expect(hereAlready(hereIndex([old], undefined, NOW), "Fix login")).toHaveLength(1);
  });
  it("looks through 2,000 tasks fast, and does not work a title out twice", () => {
    const tasks = Array.from({ length: 2000 }, (_, i) => task(`t${i}`, `Prepare the number ${i} report for customer ${i % 7} and send it to the finance team`));
    const first = hereIndex(tasks, "done", NOW), again = hereIndex(tasks.map((t) => ({ ...t })), "done", NOW, first);
    expect(again.rows[5]?.words).toBe(first.rows[5]?.words);
    const start = performance.now();
    expect(hereAlready(again, "Send the number 42 report for customer 0 to the finance team, prepare it").map((f) => f.task.id)).toEqual(["t42"]);
    expect(performance.now() - start).toBeLessThan(250);
  });
  it("says what it found in one sentence", () => {
    expect(hereWords([], "")).toBe("");
    expect(hereWords([{ task: task("a", "Fix login"), done: false }], "In Doing, with Ana")).toBe("A task here may be the same: Fix login. In Doing, with Ana.");
  });
});
