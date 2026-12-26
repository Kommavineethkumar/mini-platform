// @vitest-environment happy-dom
// Home's "Waiting for others", over a pretend portal: whose look is waited for, how few comments are read, and reminding them.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { looksGoodBody, readyBody, remindBody } from "@mini/briefs/handover";
import { forgetAnswers } from "@mini/briefs/answer-store";
import { MiniApiError } from "@mini/sdk";
import type { OrgTask } from "./types";

const fx = vi.hoisted(() => ({ task: {} as Record<string, unknown>, comments: {} as Record<string, unknown[]>, request: vi.fn(), openView: vi.fn(), wsRole: "member", names: { ben: "Ben" } as Record<string, string> }));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), mini: { portal: { request: fx.request }, ui: { openView: fx.openView } } }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", role: "member", isOperator: false, me: { user: { id: "me", name: "Asha" } }, nameOf: (id: string) => fx.names[id] ?? "Someone",
  org: { id: "org_1", name: "Acme", workspaces: [{ id: "ws_1", name: "Eng", role: fx.wsRole, projects: [{ id: "p1", name: "Launch", role: "" }] }] },
}) }));
const { WaitingForOthers } = await import("./sections/WaitingForOthers");
const { forgetSaid } = await import("./useSaid");
const { setAccount } = await import("./portal");

let sight: (() => void)[] = [];
vi.stubGlobal("IntersectionObserver", class {
  constructor(private cb: (all: { isIntersecting: boolean }[]) => void) {}
  observe() { sight.push(() => this.cb([{ isIntersecting: true }])); }
  disconnect() {}
});
const DAY = 86_400_000, root = document.body.appendChild(document.createElement("div"));
const task = (id: string, o: Partial<OrgTask> = {}) => ({ id, title: id, workspaceId: "ws_1", projectId: "p1", column: "review", columnName: "Review", updatedAt: Date.now() - 5 * DAY, commentCount: 1, assignee: "user:me", assigneeLabel: "Asha",
  scope: { workspace: { id: "ws_1", name: "Eng" }, project: { id: "p1", name: "Launch" } }, ...o }) as OrgTask;
const comment = (who: string, body: string, days = 9) => ({ id: `${who}${days}${body.length}`, author: { id: who, name: who }, body, createdAt: Date.now() - days * DAY });
const reads = () => fx.request.mock.calls.filter((c) => c[1] === "GET" && String(c[2]).endsWith("/comments")).map((c) => String(c[2]).split("/")[2]);
const posts = () => fx.request.mock.calls.filter((c) => c[1] === "POST");
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const row = (id: string) => root.querySelector<HTMLElement>(`li[data-wait="${id}"]`);
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const scrollTo = async () => { await act(async () => { for (const f of sight.splice(0)) f(); }); await settle(); };
const draw = async (tasks: OrgTask[]) => { fx.task = Object.fromEntries(tasks.map((t) => [t.id, t])); await act(async () => { render(h(WaitingForOthers, { tasks }), root); }); await settle(); };
const show = async (tasks: OrgTask[]) => { await draw(tasks); await scrollTo(); };
const REMIND = "Remind Ben: t1";

beforeEach(() => {
  setAccount("acct"); forgetSaid(); forgetAnswers(); sight = []; fx.wsRole = "member"; fx.names = { ben: "Ben" }; fx.comments = {};
  fx.request.mockImplementation(async (_a: string, method: string, path: string, body?: { body: string }) => {
    const id = path.split("/")[2] ?? "";
    if (method === "GET" && path === `/tasks/${id}`) return { task: fx.task[id], comments: fx.comments[id] ?? [] };
    if (method === "GET") return { comments: fx.comments[id] ?? [] };
    const c = { id: `new${posts().length}`, author: { id: "me", name: "Asha" }, body: body?.body, createdAt: Date.now() };
    fx.comments[id] = [...(fx.comments[id] ?? []), c];
    return { comment: c };
  });
});
afterEach(() => { render(null, root); vi.clearAllMocks(); });

it("says whose look is waited for, the longest first, and nothing at all when nobody is waited for", async () => {
  fx.comments = { t1: [comment("me", readyBody("ben"), 0)], t2: [comment("me", readyBody("ben"), 9)], good: [comment("me", readyBody("ben")), comment("ben", looksGoodBody("me"), 1)], theirs: [comment("cy", readyBody("ben"))] };
  await show([task("good"), task("theirs")]);
  expect(root.textContent).toBe("");
  await show([task("good"), task("theirs"), task("t1"), task("t2")]);
  expect(root.querySelector("h3")?.textContent).toBe("Waiting for others");
  expect([...root.querySelectorAll("li")].map((l) => l.dataset.wait)).toEqual(["t2", "t1"]);
  expect(row("t2")?.textContent).toContain("Ben has not looked yet. Asked on ");
  // Asked today: too early to remind anybody.
  expect(row("t1")?.textContent).toContain("Ben has not looked yet. Asked today");
  expect(button(REMIND)).toBeUndefined();
  await act(async () => { root.querySelector<HTMLButtonElement>('li[data-wait="t2"] button')?.click(); });
  expect(fx.openView.mock.calls[0]?.[0]).toMatchObject({ params: { task: "t2" } });
});

it("reads the comments of a few likely tasks only, once, and none before it is in view", async () => {
  const many = [...Array.from({ length: 10 }, (_, i) => task(`w${i}`, { updatedAt: Date.now() - (30 - i) * DAY })), task("doing", { columnName: "Doing" }), task("done", { done: true }), task("bens", { assignee: "user:ben" as never }), task("quiet", { commentCount: 0 })];
  await draw(many);
  expect(reads()).toEqual([]);
  await scrollTo();
  expect(reads().sort()).toEqual(["w0", "w1", "w2", "w3", "w4", "w5", "w6", "w7"]);
  await draw(many.map((t) => ({ ...t })));
  expect(reads()).toHaveLength(8);
});

it("reminds with one press, once however often it is pressed, and says so also when it is opened again", async () => {
  const ask = comment("me", readyBody("ben"));
  fx.comments = { t1: [ask] };
  await show([task("t1")]);
  const b = button(REMIND);
  await act(async () => { b?.click(); b?.click(); });
  await settle();
  expect(posts()).toEqual([["acct", "POST", "/tasks/t1/comments", { body: remindBody("ben", "look"), parentId: ask.id }]]);
  expect(row("t1")?.textContent).toContain("Reminded today");
  expect(button(REMIND)).toBeUndefined();
  render(null, root); forgetSaid(); forgetAnswers();
  await show([task("t1", { commentCount: 2 })]);
  expect(row("t1")?.textContent).toContain("Reminded today");
  expect(button(REMIND)).toBeUndefined();
});

it("sends nothing when they looked meanwhile or the task was moved, and claims nothing that was refused", async () => {
  fx.comments = { t1: [comment("me", readyBody("ben"))] };
  await show([task("t1")]);
  fx.task.t1 = task("t1", { column: "doing" });
  await act(async () => { button(REMIND)?.click(); }); await settle();
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("This task was moved, so Ben was not reminded.");
  fx.task.t1 = task("t1");
  const answer = fx.request.getMockImplementation();
  fx.request.mockImplementation(async (...a: unknown[]) => { if (a[1] === "POST") throw new MiniApiError("forbidden", "You can no longer comment on this task.", 403); return answer?.(...a); });
  await act(async () => { button(REMIND)?.click(); }); await settle();
  expect(row("t1")?.textContent).toContain("Not sent. You can no longer comment on this task.");
  expect(row("t1")?.textContent).not.toContain("Reminded");
  fx.request.mockClear();
  fx.comments.t1 = [comment("me", readyBody("ben")), comment("ben", looksGoodBody("me"), 0)];
  await act(async () => { button(REMIND)?.click(); }); await settle();
  expect(posts()).toEqual([]);
  expect(root.textContent).toBe("");
});

it("offers no press to somebody who may only look, nor while it is not known who was asked", async () => {
  fx.comments = { t1: [comment("me", readyBody("ben"))] };
  fx.wsRole = "viewer";
  await show([task("t1")]);
  expect(row("t1")?.textContent).toContain("Ben has not looked yet");
  expect(button(REMIND)).toBeUndefined();
  render(null, root); fx.wsRole = "member"; fx.names = {};
  await show([task("t1")]);
  expect(row("t1")?.textContent).toContain("Someone has not looked yet");
  expect(row("t1")?.querySelectorAll("button")).toHaveLength(1);
});
