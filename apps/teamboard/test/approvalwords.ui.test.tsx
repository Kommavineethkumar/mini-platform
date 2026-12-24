// @vitest-environment happy-dom
// Words with an approval in the task sheet: why a task is sent back, told to whoever asked, and what to check when it is asked
// for. The decision is recorded first and once; the words are never said to be there before they are.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Comment, Task } from "../src/core";

const h = vi.hoisted(() => ({ request: vi.fn(), toastError: vi.fn() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  kv: { get: async () => undefined, set: async () => {} }, ui: { toast() {}, toastError: h.toastError, openView() {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: h.request, call: async () => ({}),
} }));

import { TaskSheet } from "../src/TaskSheet";
import { forgetApprovalWords } from "../src/ApprovalWords";
import type { BoardApi } from "../src/portal";
import { boardApi } from "../src/portal";
import type { PortalClient } from "../src/portal";

const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v == null) throw new Error(`not on the page: ${what}\n${root.textContent}`); return v; };
const root = document.createElement("div");
document.body.append(root);
const people = [["u-me", "Me"], ["u-asha", "Asha"], ["u-ben", "Ben"]].map(([id, name]) => ({ id: id ?? "", name: name ?? "", email: "", role: "member" }));
type Answer = "lost" | "never" | { code: string; message: string } | undefined;
let task: Task, posted: Comment[], calls: string[], bodies: Record<string, unknown>[], inbox: unknown[] | Error, onDecide: Answer, onPost: Answer, onRead: Answer, clock: number, said: number;
const fail = (a: Answer) => { if (a && typeof a === "object") throw Object.assign(new Error(a.message), { code: a.code }); };
const lost = () => { throw Object.assign(new Error("no answer"), { code: "timeout" }); };
const client = { request: vi.fn(async (method: string, path: string, body: Record<string, unknown> = {}) => {
  const verb = path.split("/").at(-1) ?? "";
  if (method === "POST") { calls.push(verb); bodies.push(body); }
  if (verb === "reject" || verb === "request-approval") {
    fail(onDecide);
    if (onDecide === "never") lost();
    if (verb === "reject" && body.expectedUpdatedAt !== task.updatedAt) throw Object.assign(new Error("This request changed after you opened it."), { code: "conflict" });
    task = { ...task, approvalStatus: verb === "reject" ? "rejected" : "pending", approvedBy: verb === "reject" ? "u-me" : null, updatedAt: ++clock };
    if (onDecide === "lost") lost();
    return { task: { ...task } };
  }
  if (verb === "comments" && method === "POST") {
    fail(onPost);
    if (onPost === "never") lost();
    const c: Comment = { id: `c${posted.length + 1}`, taskId: "t1", author: { id: "u-me", name: "Me" }, via: null, body: String(body.body), createdAt: Date.now() };
    posted.push(c);
    if (onPost === "lost") lost();
    return { comment: c };
  }
  if (verb === "comments") { if (onRead) lost(); return { comments: structuredClone(posted) }; }
  if (path === "/tasks/t1") { if (onRead) lost(); return { task: { ...task }, comments: [] }; }
  return { decisions: [], bots: [], members: [], versions: [] };
}) };
const api = boardApi(client as unknown as PortalClient, { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }) as BoardApi;

beforeEach(() => {
  clock = 40; said = 0; posted = []; calls = []; bodies = []; inbox = [{ id: "n1", kind: "review_requested", taskId: "t1", sender: "Asha" }]; onDecide = onPost = onRead = undefined;
  task = { id: "t1", title: "Rotate keys", order: 0, boardId: "b1", workspaceId: "ws_1", projectId: null, column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
    createdBy: { id: "u-ben", name: "Ben" }, via: null, createdAt: 1, updatedAt: 40, commentCount: 0, risk: "high", approvalStatus: "pending" };
  h.request.mockImplementation(async (_a: string, _m: string, path: string) => {
    if (path.endsWith("/notifications")) { if (inbox instanceof Error) throw inbox; return { notifications: inbox }; }
    return {};
  });
});
afterEach(async () => { await act(() => render(null, root)); forgetApprovalWords(); vi.clearAllMocks(); });

const pause = (ms = 25) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function open({ approver = true, write = true } = {}) {
  const seen = { ...task };
  const show = (t: Task) => render(<TaskSheet task={t} data={{ board: { id: "b1", workspaceId: "ws_1", projectId: null, columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }], fields: [] } as never, tasks: [t], people, can: { write, delete: false, columns: false } }}
    api={api} today="2026-12-12" meId="u-me" agents={[]} canApprove={approver} onClose={() => {}} onSaved={(next) => { queueMicrotask(() => { if (root.firstChild) void act(() => show(next)); }); }} onCommented={() => { said++; }} onDeleted={() => {}} />, root);
  await act(async () => show(seen));
  await pause();
}
const button = (label: string) => [...root.querySelectorAll("button")].filter((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label).at(0);
const press = async (label: string) => { await act(async () => must(button(label), label).click()); await pause(); };
const field = () => must(root.querySelector<HTMLInputElement>(".ap input"), "the box");
const type = async (value: string) => { await act(async () => { field().value = value; field().dispatchEvent(new Event("input", { bubbles: true })); }); };
const text = () => root.textContent ?? "";

it("asks why, says who is told, records the decision first and then posts the reason, once", async () => {
  await open();
  await press("Send back");
  expect(calls).toEqual([]);
  expect(document.activeElement).toBe(field());
  expect(field().getAttribute("aria-required")).toBe("true");
  expect(text()).toContain("Asha is told, and everyone on the board can read your reason.");
  expect(must(button("Send back")).disabled).toBe(true);
  await type(" No budget yet ");
  await act(async () => { const b = must(button("Send back")); b.click(); b.click(); });
  await pause();
  expect(calls).toEqual(["reject", "comments"]);
  expect(bodies[0]).toEqual({ expectedUpdatedAt: 40, note: "No budget yet" });
  expect(posted.map((c) => c.body)).toEqual(["Sent back. @{u-asha}\nNo budget yet"]);
  expect(said).toBe(1);
  expect(text()).toContain("Sent back. An agent will not run this task.");
  await vi.waitFor(() => expect(text()).toContain("Why it came back: No budget yet · Me"));
  expect(root.querySelector(".ap input")).toBeNull();
  expect(document.activeElement?.classList.contains("approval")).toBe(true);
});

it("tells the maker when nobody asked, and nobody when the one who asked cannot be told apart or is the reader", async () => {
  inbox = [];
  await open();
  await press("Send back");
  expect(text()).toContain("Ben is told");
  await press("Back");
  inbox = [{ kind: "review_requested", taskId: "t1", sender: "Somebody who left" }];
  await press("Send back");
  expect(text()).toContain("Nobody is told, but everyone on the board can read your reason.");
  await press("Back");
  inbox = [{ kind: "review_requested", taskId: "t1", sender: "Me" }];
  await press("Send back");
  expect(text()).toContain("Nobody is told");
});

it("records nothing on a task that changed after it was opened, and keeps the reason", async () => {
  await open();
  await press("Send back");
  await type("Too risky");
  task = { ...task, notes: "Other work", updatedAt: ++clock };
  await press("Send back");
  expect(text()).toContain("This task changed after you opened it, so nothing was recorded.");
  expect(posted).toEqual([]);
  expect(field().value).toBe("Too risky");
  await act(() => render(null, root));
  await open();
  await press("Back"); await press("Send back"); // still there when it is opened again
  expect(field().value).toBe("Too risky");
  await press("Send back");
  expect(posted).toHaveLength(1);
});

it("says that the task went back but the reason did not, and posts it once when asked again", async () => {
  await open();
  await press("Send back");
  await type("No budget");
  onPost = { code: "forbidden", message: "You can only read this board now." };
  await press("Send back");
  expect(text()).toContain("The task was sent back. Your reason is not on it yet.");
  expect(text()).toContain("You can only read this board now.");
  expect(root.querySelector(".ap-words")?.textContent).toBe("No budget");
  onPost = "lost"; onRead = "lost";
  await press("Post the reason");
  expect(text()).toContain("Your reason may not be on it yet.");
  onPost = onRead = undefined;
  await press("Try again");
  expect(posted).toHaveLength(1);
  expect(calls.filter((c) => c === "reject")).toHaveLength(1);
  expect(root.querySelector(".ap-card")).toBeNull();
});

it("after a lost answer reads the task before it says anything", async () => {
  await open();
  await press("Send back");
  await type("No budget");
  onDecide = "never";
  await press("Send back");
  expect(text()).toContain("Your decision was not recorded. You can decide again.");
  onDecide = "lost"; onRead = "lost";
  await press("Send back");
  expect(text()).toContain("Mini could not confirm your decision. Check before you decide again.");
  expect(must(button("Approve for Agent")).disabled).toBe(true);
  expect(posted).toEqual([]);
  // Opened again, the request is gone with its decision, and Asha is still the one who is told.
  await act(() => render(null, root));
  onRead = onDecide = undefined; inbox = [];
  await open();
  expect(text()).toContain("Asha is told");
  await press("Check again");
  expect(calls.filter((c) => c === "reject")).toHaveLength(2);
  expect(posted.map((c) => c.body)).toEqual(["Sent back. @{u-asha}\nNo budget"]);
});

it("says who was faster instead of deciding twice", async () => {
  await open();
  await press("Send back");
  task = { ...task, approvalStatus: "approved", approvedBy: { id: "u-asha" }, updatedAt: ++clock };
  await open();
  expect(text()).toContain("Asha already approved this.");
  expect(root.querySelector(".ap input")).toBeNull();
});

it("an approver who only reads here is told that the reason reaches nobody, and nothing is posted", async () => {
  await open({ write: false });
  await press("Send back");
  expect(text()).toContain("You can only read here, so your reason stays in the activity log and nobody is told.");
  await type("No");
  await press("Send back");
  expect(calls).toEqual(["reject"]);
});

it("carries what to check with a request, and asks without one in a single press", async () => {
  task = { ...task, approvalStatus: "none" };
  await open({ approver: false });
  await type("The price in step 2");
  await press("Request approval");
  expect(calls).toEqual(["request-approval", "comments"]);
  expect(bodies[0]).toEqual({ note: "The price in step 2" });
  expect(posted.map((c) => c.body)).toEqual(["Asked for approval.\nThe price in step 2"]);
  await vi.waitFor(() => expect(text()).toContain("What to check: The price in step 2 · Me"));
  await act(() => render(null, root));
  task = { ...task, approvalStatus: "rejected" }; calls = []; bodies = [];
  await open({ approver: false });
  expect(field().value).toBe("");
  await press("Request approval");
  expect([calls, bodies]).toEqual([["request-approval"], [{}]]);
});

it("does not lose what to check when only that failed, and shows no box to a viewer", async () => {
  task = { ...task, approvalStatus: "none" };
  await open({ approver: false });
  await type("The price");
  onPost = "never";
  await press("Request approval");
  expect(text()).toContain("Approval was asked for. What to check may not be on it yet.");
  onPost = undefined;
  await press("Try again");
  expect(posted.map((c) => c.body)).toEqual(["Asked for approval.\nThe price"]);
  await act(() => render(null, root));
  task = { ...task, approvalStatus: "none" };
  await open({ approver: false, write: false });
  expect(root.querySelector(".ap")).toBeNull();
  expect(button("Request approval")).toBeUndefined();
});
