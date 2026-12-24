// @vitest-environment happy-dom
// See a review through (Labs: `labsReviewWork`) in the whole Reader: two people over one fake shared room, one fake Portal and one
// fake Board. What the comments, the panel's head and More say, exactly what leaves the Reader, and when nothing does.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Marker } from "../src/reviewMarks/Marker";
import type { FakeScope } from "./live-kit";
import { AT_REVIEW, makePortal, reviewMini } from "./looks-kit";
import { KEY, makeSpace, openReader, type Page, PDF, personScope, viewer } from "./team-kit";

vi.setConfig({ testTimeout: 30_000 });
const ON = { labsReviewWork: true, labsReviewMarks: true };
const BOARD = "teamboard.tasks.list.v1", TIMES = "schedule.time.open.v1";
const COLUMNS = [{ id: "todo", name: "To do" }, { id: "doing", name: "In progress" }, { id: "done", name: "Finished" }];
let space: ReturnType<typeof makeSpace>, portal: ReturnType<typeof makePortal>;
/** What Board knows of each task beside what the Portal kept: where it is, and who has it. */
let at: Record<string, { columnId: string; assignee?: string; due?: string }>;
let here: string[], calls: { id: string; input: unknown }[], lists: number, sent: { intent: string; data: unknown }[], answer: (id: string) => unknown;
const pages: Page[] = [];
const list = (more: object = {}) => ({
  board: { workspace: "Studio", project: "Launch", columns: COLUMNS, ...more },
  tasks: portal.tasks.filter((t) => at[t.id] !== undefined || !Object.keys(at).length).map((t) => { const x = at[t.id] ?? { columnId: "todo" }; return { id: t.id, title: t.title, column: COLUMNS.find((c) => c.id === x.columnId)?.name, columnId: x.columnId, assignee: x.assignee ?? null, due: x.due ?? null }; }),
});
beforeEach(() => {
  space = makeSpace(); portal = makePortal(); at = {}; here = [BOARD, TIMES]; calls = []; lists = 0; sent = [];
  answer = (id) => (id === BOARD ? list() : { times: [{ start: "2099-01-06T10:00", end: "2099-01-06T10:15" }], now: "x" });
  for (const [id, page] of [["figures", 2], ["dates", 1], ["names", 1]] as const) portal.comment(id, "Ben", page);
});
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); document.body.innerHTML = ""; });

type Mini = ReturnType<typeof person>;
function person(name: string, settings: Record<string, unknown> = ON, over: Partial<FakeScope> = {}) {
  return Object.assign(reviewMini(space, portal, name, over, settings), {
    cap: async (cap: string, op: string) => { if (cap !== "actions.invoke" || op !== "list") throw new Error("unknown"); lists++; return { actions: here.map((id) => ({ id })) }; },
    call: async (id: string, input: unknown) => { calls.push({ id, input }); return answer(id); },
    intents: { initial: () => null, send: async (i: { intent: string; data: unknown }) => { sent.push(i); return { ok: true, status: "opened" }; } },
  });
}
const open = async (mini: Mini) => { const p = await openReader(mini, "", PDF, AT_REVIEW); pages.push(p); await p.says("figures says"); return p; };
const settle = (ms = 60) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const put = (task: string, id: string, by = "ben") => space.write(KEY, by, [{ op: "set", id: `task:review:${id}`, value: { v: 1, state: "made", task, name: "Ben" } }]);
/** A task that is on the board already, made from this comment. */
const made = (id: string, where: { columnId: string; assignee?: string; due?: string }) => { const task = `t${portal.tasks.length + 1}`; portal.tasks.push({ id: task, title: `Fix ${id}`, notes: "", by: "ben" }); at[task] = where; put(task, id); return task; };
const under = (p: Page, id = "figures") => p.root.querySelector(`li[data-note="${id}"] .note-task`)?.textContent ?? "";
const head = (p: Page) => p.root.querySelector(".rw-head")?.textContent ?? "";
const bar = (p: Page) => p.all(".rw-bar i").map((x) => (x.hasAttribute("data-done") ? 1 : 0)).join("");
const back = async (m: Mini) => { await settle(1100); await act(async () => { m.emit("visibility", true); }); };
const menu = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const meet = async (p: Page) => { await p.press("More for this review"); await vi.waitFor(() => expect(menu()).toHaveLength(1)); await act(async () => { menu()[0]?.click(); }); };

describe("a task's life beside its comment", () => {
  it("shows both people where it stands, and how much is settled, once it was made and again on coming back", async () => {
    const a = person("Asha"), b = person("Ben"), asha = await open(a), ben = await open(b);
    await settle();
    expect(calls).toEqual([]); // no comment has a task: Board is not asked
    expect([head(asha), under(asha)]).toEqual(["", "Make a task…"]);
    await act(async () => { asha.root.querySelector<HTMLElement>('li[data-note="figures"] .note-task button')?.click(); });
    await asha.says("No one yet");
    await asha.press("Make task");
    for (const p of [asha, ben]) { await vi.waitFor(() => expect(under(p)).toBe("Task · To doOpen")); expect([head(p), bar(p)]).toEqual(["0 of 3 settled", "000"]); }
    expect(calls).toEqual([{ id: BOARD, input: { limit: 500 } }, { id: BOARD, input: { limit: 500 } }]);

    at.t1 = { columnId: "doing", assignee: "Priya", due: "2099-01-09" };
    await settle(200);
    expect(under(ben)).toBe("Task · To doOpen"); // nothing looks by itself
    await back(b);
    await vi.waitFor(() => expect(under(ben)).toBe("Task · In progressPriyadue Jan 9, 2099Open"));
    at.t1 = { columnId: "done", assignee: "Priya", due: "2099-01-09" };
    await back(b);
    await vi.waitFor(() => expect(under(ben)).toBe("Task · DonePriyaOpen"));
    // Page 1 has two comments, and the settled one is on page 2.
    expect([head(ben), bar(ben)]).toEqual(["1 of 3 settled", "001"]);
    expect(under(asha)).toBe("Task · To doOpen");
    await ben.press("Open the task made from Ben’s comment");
    await vi.waitFor(() => expect(b.views).toEqual([{ app: "dev.mini.teamboard", view: "main", params: { task: "t1" } }]));
  });

  it("ticks the comment's number when it is settled", async () => {
    made("figures", { columnId: "done" });
    made("dates", { columnId: "done" });
    const p = await open(person("Asha")), number = (id: string) => p.root.querySelector(`li[data-note="${id}"] .note-marker`);
    await vi.waitFor(() => expect(number("figures")?.hasAttribute("data-done")).toBe(true));
    expect(number("figures")?.querySelector("svg")).not.toBeNull();
    expect(number("dates")?.hasAttribute("data-done")).toBe(false); // the other comment on page 1 is still open
  });

  it("ticks the marker on the page beside its number, and says so", () => {
    const root = document.createElement("div"), mark = { key: "k", n: 3, page: 1, quote: "the total", notes: [{ id: "a", author: "Ben" }] };
    render(<Marker mark={mark} current={false} onPick={() => {}} />, root);
    expect([root.querySelector("svg"), root.textContent]).toEqual([null, "3"]);
    render(<Marker mark={{ ...mark, done: true }} current={false} onPick={() => {}} />, root);
    expect([!!root.querySelector("[data-done] svg"), root.textContent, root.querySelector("button")?.title]).toEqual([true, "3", "Mark 3, settled, comment from Ben: “the total”"]);
  });

  it("says once that all of it is settled, and then the count", async () => {
    for (const id of ["figures", "dates", "names"]) made(id, { columnId: "done" });
    const m = person("Asha");
    let p = await open(m);
    await vi.waitFor(() => expect(head(p)).toBe("Everything in this review is settled."));
    expect(p.root.querySelector('.rw-head [role="status"]')?.textContent).toBe("Everything in this review is settled.");
    expect([...m.disk].filter(([k]) => k.includes("reviewwork"))).toEqual([["acct_fixture/ws_fixture|mini.reader.reviewwork.v1:acct_fixture%2Fws_fixture:review", { v: 1, told: 3 }]]);
    await pages.pop()?.leave();
    p = await open(m);
    await vi.waitFor(() => expect(head(p)).toBe("3 of 3 settled"));
    await settle();
    expect(head(p)).toBe("3 of 3 settled");
  });

  it("goes on without a task that is gone, and without a comment that was deleted", async () => {
    made("figures", { columnId: "done" });
    const gone = made("dates", { columnId: "todo" }), m = person("Asha"), p = await open(m);
    await vi.waitFor(() => expect(head(p)).toBe("1 of 3 settled"));
    delete at[gone];
    await back(m);
    await vi.waitFor(() => expect(under(p, "dates")).toBe("Task · no longer on the boardOpen"));
    expect(head(p)).toBe("1 of 3 settled");
    portal.comments.splice(portal.comments.findIndex((n) => n.id === "figures"), 1);
    await p.press("Refresh comments");
    await vi.waitFor(() => expect(p.root.querySelector('li[data-note="figures"]')).toBeNull());
    expect(head(p)).toBe(""); // what is left has no task that is there
  });
});

describe("going over it together", () => {
  it("leaves out what somebody resolved", async () => {
    space.write(KEY, "ben", [{ op: "set", id: "done:review:dates", value: { v: 1, state: "resolved", name: "Ben", replies: 0 } }]);
    const p = await open(person("Asha"));
    await p.says("2 open");
    await p.press("More for this review");
    await vi.waitFor(() => expect(menu().map((x) => x.textContent)).toEqual([expect.stringMatching(/2 open comments/)]));
    await act(async () => { space.write(KEY, "ben", [{ op: "set", id: "done:review:names", value: { v: 1, state: "resolved", name: "Ben", replies: 0 } }]); });
    await vi.waitFor(() => expect(p.button("More for this review")).toBeUndefined());
  });
  it("opens Schedule's form with the open comments, and makes nothing", async () => {
    made("figures", { columnId: "done" });
    const p = await open(person("Asha"));
    await vi.waitFor(() => expect(head(p)).toBe("1 of 3 settled"));
    calls.length = 0;
    await p.press("More for this review");
    await vi.waitFor(() => expect(menu().map((x) => x.textContent)).toEqual([expect.stringMatching(/^Go over it together….*15 minutes.*2 open comments/)]));
    expect([calls, sent]).toEqual([[], []]);
    await act(async () => { menu()[0]?.click(); });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(calls).toEqual([{ id: TIMES, input: { minutes: 15, limit: 1 } }]);
    expect(sent).toEqual([{ intent: "create.event", data: {
      title: "Go over “Plan”", notes: "From the review of “Plan”. 2 comments to settle:\n1. Page 1, Ben: dates says\n2. Page 1, Ben: names says", start: "2099-01-06T10:00", end: "2099-01-06T10:15",
      back: { view: "main", params: { review: { reviewId: "review", revision: 1, page: 1 } } },
    } }]);
  });
  it("is not there with one open comment, or without Schedule", async () => {
    here = [BOARD];
    const p = await open(person("Asha"));
    await settle();
    expect(p.button("More for this review")).toBeUndefined();
    await p.leave(); pages.pop();
    here = [BOARD, TIMES];
    portal.comments.splice(0, 2);
    const one = await openReader(person("Asha"), "", PDF, AT_REVIEW); pages.push(one);
    await one.says("names says");
    await settle();
    expect(one.button("More for this review")).toBeUndefined();
  });
  it("sends nothing when the project changed while Schedule was looking for a time", async () => {
    let give = (_: unknown) => {};
    answer = () => new Promise((r) => { give = r; });
    const m = person("Asha"), p = await open(m);
    await vi.waitFor(() => expect(p.button("More for this review")).toBeTruthy());
    await meet(p);
    m.context.project = "prj_other";
    await act(async () => { m.emit("context", m.context); m.collab.moveTo(personScope("Asha", { key: "p2", projectId: "prj_other" })); });
    await act(async () => { give({ times: [] }); });
    await settle();
    expect(sent).toEqual([]);
    expect([head(p), p.button("More for this review")]).toEqual(["", undefined]);
  });
});

describe("when Board says nothing", () => {
  it.each<[string, () => unknown]>([
    ["refuses", () => { throw Object.assign(new Error("no"), { code: "denied" }); }],
    ["answers for a workspace's own board", () => list({ project: null })],
    ["answers something odd", () => "hello"],
  ])("leaves “Task made” when it %s", async (_n, say) => {
    made("figures", { columnId: "done" });
    answer = say;
    const p = await open(person("Asha"));
    await vi.waitFor(() => expect(calls.length).toBe(1));
    await settle();
    expect([under(p), head(p)]).toEqual(["Task madeOpen", ""]);
  });
  it("leaves it when Board is not here, without asking", async () => {
    here = [];
    made("figures", { columnId: "done" });
    const p = await open(person("Asha"));
    await settle(150);
    expect([under(p), head(p), calls, p.button("More for this review")]).toEqual(["Task madeOpen", "", [], undefined]);
  });
  it("passes over an answer that comes after the person went to another project", async () => {
    let give = (_: unknown) => {};
    answer = () => new Promise((r) => { give = r; });
    made("figures", { columnId: "done" });
    const m = person("Asha"), p = await open(m);
    await vi.waitFor(() => expect(calls.length).toBe(1));
    m.context.project = "prj_other";
    await act(async () => { m.emit("context", m.context); m.collab.moveTo(personScope("Asha", { key: "p2", projectId: "prj_other" })); });
    await act(async () => { give(list()); });
    await settle();
    expect([head(p), p.root.querySelector(".note-task"), p.root.querySelector(".rw-life")]).toEqual(["", null, null]);
  });
  it("drops the old word when the next answer does not come", async () => {
    made("figures", { columnId: "doing" });
    const m = person("Asha"), p = await open(m);
    await vi.waitFor(() => expect(under(p)).toBe("Task · In progressOpen"));
    answer = () => { throw new Error("away"); };
    await back(m);
    await vi.waitFor(() => expect([under(p), head(p)]).toEqual(["Task madeOpen", ""]));
  });
});

describe("who has it", () => {
  it("lets a person who may only look see how it stands, with nothing to make", async () => {
    made("figures", { columnId: "doing" });
    const vera = await open(person("Vera", ON, viewer));
    await vi.waitFor(() => expect(under(vera)).toBe("Task · In progressOpen"));
    expect([head(vera), under(vera, "dates")]).toEqual(["0 of 3 settled", ""]);
  });
  it("brings Make a task along without review notes on the page, and gives an agent nothing", async () => {
    made("figures", { columnId: "doing" });
    const m = person("Asha", { labsReviewWork: true }), p = await open(m);
    await vi.waitFor(() => expect([under(p), under(p, "dates")]).toEqual(["Task · In progressOpen", "Make a task…"]));
    expect([p.root.querySelector(".note-marker"), p.root.querySelector(".looks")]).toEqual([null, null]);
    expect([p.root.querySelector(".open-bar"), p.button("Resolve Ben’s comment")]).toEqual([null, undefined]);
    expect(await m.ask("reader.review.comments.v1")).toMatchObject({ review: null, comments: [] });
  });
  it.each<[string, Record<string, unknown>, Partial<FakeScope>]>([
    ["with the switch off", { labsReviewMarks: true }, {}],
    ["with anything but true", { labsReviewMarks: true, labsReviewWork: "true" }, {}],
    ["for a review of another project", ON, { key: "p2", projectId: "prj_other" }],
  ])("asks and draws nothing %s", async (_n, settings, over) => {
    made("figures", { columnId: "done" });
    const m = person("Asha", settings, over);
    if (over.projectId) m.context.project = over.projectId;
    const p = await open(m);
    await settle(200);
    expect([lists, calls, head(p), p.root.querySelector(".rw-life"), p.button("More for this review")]).toEqual([0, [], "", null, undefined]);
    expect([...m.disk.keys()].filter((k) => k.includes("reviewwork"))).toEqual([]);
  });
  it("takes everything back when it is switched off, or the Portal hides the comments", async () => {
    made("figures", { columnId: "done" });
    const m = person("Asha"), p = await open(m);
    await vi.waitFor(() => expect(head(p)).toBe("1 of 3 settled"));
    await act(async () => { m.emit("settings", { labsReviewMarks: true }); });
    expect([head(p), under(p), p.button("More for this review")]).toEqual(["", "Task madeOpen", undefined]);
    await act(async () => { m.emit("settings", ON); });
    await vi.waitFor(() => expect(head(p)).toBe("1 of 3 settled"));
    m.request = async () => { throw Object.assign(new Error("no"), { status: 403 }); };
    await p.press("Refresh comments");
    await p.says("Review comments are no longer available.");
    expect([head(p), p.button("More for this review")]).toEqual(["", undefined]);
  });
});
