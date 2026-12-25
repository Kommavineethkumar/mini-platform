// @vitest-environment happy-dom
// Answering in the rows of Needs you and of a project's reviews: what is sent, to whom, once, and what stays when it fails.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OrgNotification } from "@mini/types";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { askHowBody, handoverBody, looksGoodBody, movedBody, readyBody, remindBody, stuckBody, takeBody, trackBody } from "@mini/briefs/handover";
import { CollaborationInbox } from "./sections/CollaborationInbox";
import { ProjectHome } from "./sections/ProjectHome";
import { SessionProvider, type Session } from "./session";
import { clearPortalGetCache, setAccount } from "./portal";
import { forgetAnswers } from "@mini/briefs/answer-store";
import { publishLive } from "./live";
import { rollupProjects } from "./projects";
import type { OrgTask } from "./types";

type Row = { id: string; author: { id: string; name: string }; body: string; createdAt: number; from: string | null; thread: { parentId: string | null } };
const world = vi.hoisted(() => ({ request: vi.fn(), messages: undefined as unknown }));
vi.mock("./host", async original => ({ ...await original<typeof import("./host")>(), mini: { portal: { request: world.request }, get messages() { return world.messages; } } }));
vi.mock("@mini/sdk", async original => ({ ...await original<typeof import("@mini/sdk")>(), mini: { on: () => () => {} } }));
const openBoard = vi.hoisted(() => vi.fn());
vi.mock("./sections/Projects", () => ({ openBoard }));
vi.mock("./sections/BlockedEscalation", () => ({ BlockedEscalation: () => null }));
vi.mock("./sections/DocumentReviews", () => ({ DocumentReviews: () => null }));

/** A Portal of one task, as far as these rows ask it. `on` answers a request in its place. */
let notices: OrgNotification[], task: Record<string, unknown>, comments: Row[], clock: number, calls: string[];
let on: (method: string, path: string, body: Record<string, unknown>) => unknown;
const down = { code: "timeout", status: 0, message: "timed out" };
const ANA = { id: "ana", name: "Ana Ruiz" };
const say = (author: { id: string; name: string }, body: string, parentId: string | null = null): Row => {
  const c = { id: `c${++clock}`, author, body, createdAt: clock, from: null, thread: { parentId } };
  comments.push(c);
  return c;
};
const portal = async (_account: string, method: string, path: string, body: Record<string, unknown>) => {
  if (method !== "GET") calls.push(`${method} ${path}`);
  const said = await on(method, path, body);
  if (said !== undefined) return said;
  if (path === "/orgs/one/notifications") return { notifications: structuredClone(notices) };
  if (path.startsWith("/orgs/one/people")) return { people: [{ userId: "ana", name: "Ana Ruiz" }, { userId: "ben", name: "Ben Oduya" }] };
  const read = /notifications\/([^/]+)\/read$/.exec(path)?.[1];
  if (read) { const n = notices.find(x => x.id === read); if (n) n.readAt = ++clock; return { ok: true }; }
  if (path === "/tasks/t1" && method === "PATCH") {
    const base = body.base as { due: string | null };
    if (base.due !== (task.due ?? null) && body.due !== task.due) throw { code: "conflict", status: 409, message: "A teammate changed due." };
    task = { ...task, due: body.due, updatedAt: ++clock };
    return { task };
  }
  if (path === "/tasks/t1" && method === "GET") return structuredClone({ task, comments });
  if (path === "/tasks/t1/comments") return method === "GET" ? structuredClone({ comments }) : { comment: say({ id: "ben", name: "Ben Oduya" }, String(body.body), (body.parentId as string) ?? null) };
  const verdict = /^\/tasks\/t1\/(approve|reject)$/.exec(path)?.[1];
  if (verdict) {
    if (body.expectedUpdatedAt !== task.updatedAt) throw { code: "conflict", status: 409, message: "changed" };
    task = { ...task, approvalStatus: verdict === "approve" ? "approved" : "rejected", approvedBy: "ben", updatedAt: ++clock };
    notices = notices.filter(n => n.kind !== "review_requested");
    return { task };
  }
  if (/\/board\?assignee=me$/.test(path)) return { board: { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] } };
  if (path.endsWith("/portfolios")) return { portfolios: [] };
  if (path.includes("/snapshots")) return { snapshots: [] };
  throw new Error(`Unexpected ${method} ${path}`);
};

let root: HTMLElement;
const session = (role = "member", ws = "member", project = "member"): Session => {
  const org = { id: "one", name: "Acme", role, workspaces: [{ id: "alpha/w", name: "Studio", role: ws, projects: [{ id: "alpha/p", name: "Launch", role: project }] }] };
  const noop = async () => {};
  return { account: "alpha", org, me: { user: { id: "ben", email: "b@e.test", name: "Ben Oduya" }, orgs: [org] }, role, isAdmin: role === "admin", seesAdmin: false, isOperator: false,
    portalHost: "h", people: [], nameOf: () => "Someone", badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 }, nav: { section: "home", params: {} },
    go: vi.fn(), switchOrg: () => {}, reloadMe: noop, reloadOrg: noop, reloadPeople: noop, refreshBadges: noop, liveOn: true, liveAt: 0 };
};
// Effects run when an `act` ends, so what one draw starts is followed through a few of them.
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise(r => setTimeout(r, 4)); }); };
const wait = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const mount = async (s = session()) => { await act(async () => { setAccount("alpha"); render(<SessionProvider session={s}><CollaborationInbox /></SessionProvider>, root); }); await settle(); };
const names = () => [...root.querySelectorAll("button")].map(b => b.getAttribute("aria-label") ?? b.textContent ?? "");
const button = (text: string) => { const b = [...root.querySelectorAll("button")].find(x => x.textContent === text); if (!b) throw new Error(`No “${text}” in: ${names().join(" | ")}`); return b; };
const has = (text: string) => [...root.querySelectorAll("button")].some(x => x.textContent === text);
const press = async (text: string, times = 1) => { const b = button(text); await act(async () => { for (let i = 0; i < times; i++) b.click(); }); await settle(); };
const field = () => { const i = root.querySelector<HTMLInputElement>(".pt-answer input"); if (!i) throw new Error("no box"); return i; };
const type = async (text: string) => { const i = field(); await act(async () => { i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const text = () => root.textContent ?? "";
const posts = () => calls.filter(c => c.endsWith("/comments"));

const notice = (o: Partial<OrgNotification> & { kind: string }): OrgNotification =>
  ({ id: "n1", title: "Launch page", body: "Launch page", sender: "Ana Ruiz", workspaceId: "w", projectId: "p", createdAt: 100, readAt: null, taskId: "t1", ...o }) as OrgNotification;
beforeEach(() => {
  clock = 200; comments = []; calls = []; on = () => undefined; world.messages = undefined;
  task = { id: "t1", title: "Launch page", notes: "Ship it with the new prices", workspaceId: "w", projectId: "p", column: "doing", assignee: "user:ben", assigneeLabel: "Ben Oduya", assignedBy: "user:ana", createdBy: ANA, updatedAt: 150, approvalStatus: "none", labels: [] };
  world.request.mockReset().mockImplementation(portal);
  openBoard.mockReset(); clearPortalGetCache(); forgetAnswers();
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(() => { render(null, root); root.remove(); });
const mentioned = (body = "@{ben} is this ready?") => { const c = say(ANA, body); notices = [notice({ kind: "task", commentId: c.id, body, createdAt: c.createdAt })]; return c; };

// ---------------------------------------------------------------- a mention

it("replies to a mention where it is listed: under that comment, telling its author, once for two presses, then read", async () => {
  const c = mentioned();
  await mount();
  expect(text()).toContain("@Ben Oduya is this ready?");
  expect(names()).toEqual(["Reply to Ana Ruiz in Launch page", "Open thread"]);
  await press("Reply");
  expect(text()).toContain("Ana Ruiz is told. Everyone on the board can read it.");
  expect(document.activeElement).toBe(field());
  expect(button("Send reply").disabled).toBe(true);
  await type("Yes, today");
  await press("Send reply", 2);
  expect(comments.slice(1)).toMatchObject([{ body: "@{ana} Yes, today", thread: { parentId: c.id } }]);
  expect(posts()).toHaveLength(1);
  expect(text()).toContain("Replied");
  expect(document.activeElement?.textContent).toBe("Replied");
  expect(calls).toContain("POST /orgs/one/notifications/n1/read");
  await vi.waitFor(() => expect(text()).not.toContain("Replied"), { timeout: 4000 });
  expect(names()).toEqual(["Open thread"]);
});

it("words an offer of help as one, and replies to it", async () => {
  const c = mentioned("I can help. @{ben}");
  await mount();
  expect(text()).toContain("Ana Ruiz can help with Launch page");
  expect(text()).not.toContain("mentioned you");
  await press("Reply");
  await type("Yes please");
  await press("Send reply", 2);
  expect(comments.at(-1)).toMatchObject({ body: "@{ana} Yes please", thread: { parentId: c.id } });
  expect(posts()).toHaveLength(1);
});

it("offers no reply to a viewer or a guest", async () => {
  mentioned();
  for (const s of [session("member", "viewer", "member"), session("member", "member", "viewer"), session("guest")]) {
    await mount(s);
    expect(names()).toEqual(["Open thread"]);
    await act(() => render(null, root));
  }
});

it("reads the task again when the answer is lost: a reply that arrived is not offered again", async () => {
  mentioned();
  on = (method, path, body) => { if (method === "POST" && path.endsWith("/comments")) { say({ id: "ben", name: "Ben Oduya" }, String(body.body), String(body.parentId)); throw down; } return undefined; };
  await mount();
  await press("Reply"); await type("Yes"); await press("Send reply");
  expect(text()).toContain("Replied");
  expect(comments).toHaveLength(2);
});

it("keeps the words when a send fails, and asks to check before it may go again", async () => {
  mentioned();
  let cut = true;
  on = (method, path) => { if (cut && path.endsWith("/comments") && (method === "POST" || calls.length)) throw down; return undefined; };
  await mount();
  await press("Reply"); await type("Yes, today"); await press("Send reply");
  expect(text()).toContain("could not confirm that this arrived");
  expect(has("Send reply")).toBe(false);
  await press("Check again");
  expect(has("Send reply")).toBe(false);
  cut = false;
  await press("Check again");
  expect(text()).toContain("did not arrive. You can send it again.");
  expect(field().value).toBe("Yes, today");
  expect(calls.some(c => c.endsWith("/read"))).toBe(false);
  await press("Send reply");
  expect(comments.filter(c => c.author.id === "ben")).toHaveLength(1);
  expect(text()).toContain("Replied");
});

it("says why a refused reply was not sent and leaves it in the box, also after it was closed", async () => {
  mentioned();
  on = (method, path) => { if (method === "POST" && path.endsWith("/comments")) throw { code: "forbidden", status: 403, message: "You can only read this project now." }; return undefined; };
  await mount();
  await press("Reply"); await type("Yes"); await press("Send reply");
  expect(root.querySelector("[role=alert]")?.textContent).toBe("Not sent. You can only read this project now.");
  await press("Close");
  expect(root.querySelector(".pt-answer")).toBeNull();
  expect(document.activeElement).toBe(button("Reply"));
  await press("Reply");
  expect(field().value).toBe("Yes");
});

it("says that a comment is gone, and keeps the row's own Open", async () => {
  mentioned();
  comments = [];
  await mount();
  await press("Reply"); await type("Yes");
  expect(text()).toContain("This comment is no longer on the task");
  expect(button("Send reply").disabled).toBe(true);
  await press("Open thread");
  expect(openBoard).toHaveBeenCalledWith(expect.anything(), { workspaceId: "w", projectId: "p", task: "t1" });
});

it("keeps the row and its words in place while other notices arrive above it", async () => {
  mentioned();
  await mount();
  await press("Reply"); await type("Half a thou");
  notices = [notice({ id: "n2", kind: "task", commentId: "other", body: "Newer", createdAt: 900 }), ...notices];
  await act(async () => { publishLive(new Set(["tasks"])); });
  await settle();
  const rows = [...root.querySelectorAll(".pt-need")];
  expect(rows).toHaveLength(2);
  expect(rows[0]?.querySelector("input")).toBe(field());
  expect(field().value).toBe("Half a thou");
});

// ---------------------------------------------------------------- a mention in a message

const chat = (o: { members?: string[]; send?: () => Promise<unknown> } = {}) => {
  const heard = new Map<string, (x: unknown) => void>(), send = vi.fn(o.send ?? (async () => ({ pending: true })));
  const handle = { history: async () => [{ id: "m1", from: "user:ana", body: "Ready?", seq: 4, at: 100 }], subscribe: (k: string, f: (x: unknown) => void) => { heard.set(k, f); return () => {}; }, send, close: vi.fn() };
  world.messages = { at: () => ({ get: async () => ({ id: "conv", kind: "channel", title: "launch", members: o.members ?? ["user:ana", "user:ben"], mine: [] }), open: () => handle }) };
  notices = [notice({ kind: "message", conversationId: "conv", messageId: "m1", title: "launch", body: "Ready?" })];
  return { send, heard, handle };
};

it("replies to a message with an id of its own, and waits for the connection without claiming it was sent", async () => {
  const { send, heard } = chat();
  await mount();
  await press("Reply");
  expect(text()).toContain("Everyone in launch can read it.");
  await type("Yes"); await press("Send reply", 2);
  expect(send).toHaveBeenCalledOnce();
  const sent = (send.mock.calls[0] as unknown[])[0] as { attemptId: string };
  expect(sent).toEqual({ body: "Yes", replyTo: "m1", from: "user:ben", attemptId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
  expect(text()).toContain("Waiting for the connection");
  expect(text()).not.toContain("Replied");
  expect(calls).toEqual([]);
  await act(async () => { heard.get("message")?.({ clientId: sent.attemptId, at: 300 }); });
  await settle();
  expect(text()).toContain("Replied");
  expect(calls).toEqual(["POST /orgs/one/notifications/n1/read"]);
});

it("does not send into a conversation the person only reads, and keeps the words of a refused message", async () => {
  chat({ members: ["user:ana", "bot:ben/scout"] });
  await mount();
  await press("Reply"); await type("Yes");
  expect(text()).toContain("You can read this conversation but not write in it.");
  expect(button("Send reply").disabled).toBe(true);
  await act(() => render(null, root)); forgetAnswers();
  chat({ send: async () => { throw { code: "forbidden", status: 403, message: "You left this channel." }; } });
  await mount();
  await press("Reply"); await type("Yes"); await press("Send reply");
  expect(text()).toContain("Not sent. You left this channel.");
  expect(field().value).toBe("Yes");
});

// ---------------------------------------------------------------- a task handed to me

const given = (words: { stands?: string; next?: string; know?: string } = { stands: "Draft is written", next: "Check the prices", know: "I am away until 5 January" }) => {
  notices = [notice({ kind: "task_assigned", assignee: "user:ben" as never })];
  return say(ANA, handoverBody("ben", words));
};

it("shows where a handed-over task stands, and “I have this” tells its giver once", async () => {
  const note = given();
  await mount();
  expect(text()).toContain("Where it standsDraft is written");
  expect(text()).toContain("Good to knowI am away until 5 January");
  expect(text()).toContain("What is nextCheck the prices");
  expect(text()).toContain("“I have this” tells Ana Ruiz.");
  expect(names()).toEqual(["I have this", "Ask Ana Ruiz", "Open in Board"]);
  await press("I have this", 2);
  expect(comments.slice(1)).toMatchObject([{ body: takeBody("ana"), thread: { parentId: note.id } }]);
  expect(posts()).toHaveLength(1);
  expect(text()).toContain("You have this");
  expect(notices[0]?.readAt).not.toBeNull();
});

it("tells nobody when the task moved on between the look and the press", async () => {
  given();
  await mount();
  task = { ...task, assignee: "user:cy", assigneeLabel: "Cy Park" };
  await press("I have this");
  expect(posts()).toEqual([]);
  expect(text()).toContain("Cy Park has this task now.");
  await press("Mark as read");
  expect(calls).toEqual(["POST /orgs/one/notifications/n1/read"]);
});

it("asks the giver, and the task still waits for its answer", async () => {
  const note = given();
  await mount();
  await press("Ask"); await type("Which prices?"); await press("Send question");
  expect(comments.at(-1)).toMatchObject({ body: "@{ana} Which prices?", thread: { parentId: note.id } });
  expect(text()).toContain("Asked Ana Ruiz");
  expect(notices[0]?.readAt).toBeNull();
  expect(has("I have this")).toBe(true);
});

it("keeps an open question to the giver while the task is taken, or moves to somebody else", async () => {
  given();
  await mount();
  await press("Ask"); await type("Which prices?");
  await press("I have this");
  expect(field().value).toBe("Which prices?");
  task = { ...task, assignee: "user:cy", assigneeLabel: "Cy Park" };
  await act(async () => { publishLive(new Set(["tasks"])); window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks"] } })); });
  await settle();
  expect(field().value).toBe("Which prices?");
  await press("Send question");
  expect(comments.slice(1).map(c => c.body)).toEqual([takeBody("ana"), "@{ana} Which prices?"]);
  expect(text()).toContain("Asked Ana Ruiz");
  await vi.waitFor(() => expect(names()).toEqual(["Open in Board"]), { timeout: 4000 });
});

it("only marks read when a bot gave the task, and asks a viewer for nothing", async () => {
  notices = [notice({ kind: "task_assigned", assignee: "user:ben" as never })];
  task = { ...task, assignedBy: "bot:ana/scout" };
  await mount();
  expect(names()).toEqual(["Mark as read", "Open in Board"]);
  await press("Mark as read");
  expect(posts()).toEqual([]);
  await act(() => render(null, root));
  notices = [notice({ kind: "task_assigned", assignee: "user:ben" as never })];
  await mount(session("member", "viewer", ""));
  expect(names()).toEqual(["Open in Board"]);
});

// ---------------------------------------------------------------- a task to approve

const asked = () => { task = { ...task, risk: "high", approvalStatus: "pending" }; notices = [notice({ kind: "review_requested" })]; };

it("shows what would be approved first, then approves that version once", async () => {
  asked();
  await mount(session("approver"));
  await press("Review");
  expect(text()).toContain("Ship it with the new prices");
  expect(text()).toContain("Asked by Ana Ruiz");
  expect(button("Approve").disabled).toBe(true);
  await wait(550);
  await press("Approve", 2);
  expect(calls).toEqual(["POST /tasks/t1/approve"]);
  expect(text()).toContain("Approved");
  expect(comments).toEqual([]);
  await vi.waitFor(() => expect(root.querySelector(".pt-need")).toBeNull(), { timeout: 4000 });
});

it("shows what to check, as it was written with the request in Board", async () => {
  asked();
  say(ANA, "Asked for approval.\nThe price in step 2");
  await mount(session("approver"));
  await press("Review");
  expect(text()).toContain("What to check: The price in step 2");
});

it("does not decide a task that changed: it says so and shows it as it is now", async () => {
  asked();
  await mount(session("approver"));
  await press("Review");
  await wait(550);
  task = { ...task, notes: "Ship it for free", updatedAt: 160 };
  await press("Approve");
  expect(task.approvalStatus).toBe("pending");
  expect(text()).toContain("This task changed after you opened it, so nothing was recorded.");
  expect(text()).toContain("Ship it for free");
  expect(button("Approve").disabled).toBe(true);
  await wait(550);
  await press("Approve");
  expect(task.approvalStatus).toBe("approved");
});

it("says who decided first", async () => {
  asked();
  await mount(session("approver"));
  await press("Review");
  await wait(550);
  task = { ...task, approvalStatus: "rejected", approvedBy: "ana", updatedAt: 170 };
  await press("Approve");
  expect(text()).toContain("Ana Ruiz already sent this back.");
  expect(has("Approve")).toBe(false);
});

it("sends back only with a reason, and tells it to whoever asked", async () => {
  asked();
  await mount(session("member", "admin"));
  await press("Review"); await press("Send back");
  expect(text()).toContain("Ana Ruiz is told");
  expect(button("Send back").disabled).toBe(true);
  await type("No budget yet"); await press("Send back", 2);
  expect(calls.filter(c => !c.endsWith("/read"))).toEqual(["POST /tasks/t1/reject", "POST /tasks/t1/comments"]);
  expect(comments).toMatchObject([{ body: "Sent back. @{ana}\nNo budget yet" }]);
  expect(text()).toContain("Sent back");
});

it("keeps the reason and its row when the decision is recorded and the reason is not", async () => {
  asked();
  let refuse = true;
  on = (method, path) => { if (refuse && method === "POST" && path.endsWith("/comments")) throw { code: "rate_limited", status: 429, message: "Too many at once." }; return undefined; };
  await mount(session("approver"));
  await press("Review"); await press("Send back"); await type("No budget yet"); await press("Send back");
  expect(task.approvalStatus).toBe("rejected");
  await act(async () => { publishLive(new Set(["tasks"])); });
  await settle();
  expect(text()).toContain("The task was sent back. Your reason is not on it yet.");
  expect(field().value).toBe("No budget yet");
  refuse = false;
  await press("Post the reason");
  expect(calls.filter(c => c.endsWith("/reject"))).toHaveLength(1);
  expect(comments).toHaveLength(1);
});

it("checks an unanswered approval before it may be decided again", async () => {
  asked();
  let cut = true;
  on = (method, path) => { if (cut && (path.endsWith("/approve") || (method === "GET" && path === "/tasks/t1" && calls.length))) throw down; return undefined; };
  await mount(session("approver"));
  await press("Review"); await wait(550); await press("Approve");
  expect(text()).toContain("Mini could not confirm your decision.");
  expect(has("Approve")).toBe(false);
  cut = false;
  await press("Check again");
  expect(text()).toContain("Your decision was not recorded. You can decide again.");
  await press("Approve");
  expect(task.approvalStatus).toBe("approved");
});

it("decides in a project's reviews too, for a manager and not for a member", async () => {
  asked();
  const row = { ...task, scope: undefined } as unknown as OrgTask;
  const draw = async (s: Session, tasks: OrgTask[]) => {
    const [project] = rollupProjects({ workspaces: s.org.workspaces, tasks: [], meId: "ben", today: "2026-12-24", orgRole: s.role });
    if (!project) throw new Error("no project");
    await act(async () => { setAccount("alpha"); render(<SessionProvider session={s}><ProjectHome row={project} tasks={tasks} today="2026-12-24" onTab={() => {}} /></SessionProvider>, root); });
    await settle();
  };
  await draw(session(), [row]);
  expect(has("Review")).toBe(false);
  const manager = session("member", "member", "manager");
  await draw(manager, [row]);
  await press("Review");
  expect(text()).toContain("Asked by Ana Ruiz");
  await wait(550);
  await press("Approve");
  expect(task.approvalStatus).toBe("approved");
  // The list has already dropped it: the row stays long enough to say what happened.
  await draw(manager, []);
  expect(text()).toContain("Approved");
  await vi.waitFor(() => expect(text()).toContain("Nothing is waiting for review"), { timeout: 4000 });
});

// ---------------------------------------------------------------- how it is going

const howIsIt = () => mentioned(askHowBody("ben"));
const day = async (value: string) => { const i = root.querySelector<HTMLInputElement>('.pt-answer input[type="date"]'); if (!i) throw new Error("no date"); await act(async () => { i.value = value; i.dispatchEvent(new Event("input", { bubbles: true })); }); };

it("answers how a task is going with one press, as a reply that tells whoever asked, once, then read", async () => {
  const q = howIsIt();
  await mount();
  expect(names()).toEqual(["Open thread", "On track", "Stuck…", "Need more time…"]);
  expect(text()).toContain("Ana Ruiz is told. Everyone on the board can read it.");
  await press("On track", 2);
  expect(comments.slice(1)).toMatchObject([{ body: trackBody("ana", "Doing"), thread: { parentId: q.id } }]);
  expect(posts()).toHaveLength(1);
  expect(text()).toContain("Told Ana Ruiz");
  expect(calls).toContain("POST /orgs/one/notifications/n1/read");
});

it("says what is in the way, and keeps the words when that was refused", async () => {
  howIsIt();
  on = (method, path) => { if (method === "POST" && path.endsWith("/comments")) throw { code: "forbidden", status: 403, message: "You can no longer comment here." }; return undefined; };
  await mount();
  await press("Stuck…");
  expect(document.activeElement).toBe(field());
  expect(button("Tell Ana Ruiz").disabled).toBe(true);
  await type("waiting for the printer"); await press("Tell Ana Ruiz");
  expect(text()).toContain("Not sent. You can no longer comment here.");
  expect(field().value).toBe("waiting for the printer");
  on = () => undefined;
  await press("Tell Ana Ruiz");
  expect(comments.at(-1)?.body).toBe(stuckBody("ana", "waiting for the printer", "Doing"));
});

it("moves the due date and tells both days, but not over a date somebody changed meanwhile", async () => {
  task.due = "2099-01-05";
  howIsIt();
  await mount();
  await press("Need more time…");
  expect(text()).toContain("It is Monday 5 January now.");
  await day("2000-01-01");
  expect(text()).toContain("Choose today or a later day.");
  await day("2099-01-09");
  task = { ...task, due: "2099-01-07" };
  await press("Move it and tell Ana Ruiz");
  expect(text()).toContain("Somebody changed the due date while you were choosing. It is Wednesday 7 January now, and Ana Ruiz was not told. Choose again.");
  expect([task.due, posts().length]).toEqual(["2099-01-07", 0]);
  await press("Move it and tell Ana Ruiz");
  expect(task.due).toBe("2099-01-09");
  expect(comments.at(-1)?.body).toBe(movedBody("ana", "2099-01-07", "2099-01-09", "Doing"));
});

it("says that the date moved and nobody was told yet, and then only tells", async () => {
  task.due = "2099-01-05";
  howIsIt();
  on = (method, path) => { if (method === "POST" && path.endsWith("/comments")) throw { code: "forbidden", status: 403, message: "Not now." }; return undefined; };
  await mount();
  await press("Need more time…"); await day("2099-01-09"); await press("Move it and tell Ana Ruiz");
  expect(text()).toContain("The due date is changed, but Ana Ruiz was not told yet.");
  on = () => undefined;
  await press("Tell Ana Ruiz");
  expect(calls.filter(c => c.startsWith("PATCH"))).toHaveLength(1);
  expect(comments.at(-1)?.body).toContain("moved to Friday 9 January, was Monday 5");
  expect(text()).toContain("Told Ana Ruiz");
});

it("offers no answer once it was answered elsewhere, the task moved on, or to a viewer", async () => {
  howIsIt();
  say({ id: "ben", name: "Ben Oduya" }, trackBody("ana"));
  await mount();
  expect(text()).toContain("You already answered: On track");
  expect(names()).toEqual(["Mark as read", "Open thread"]);
  await act(() => render(null, root)); clearPortalGetCache();
  comments = comments.slice(0, 1); task = { ...task, assignee: "user:cy", assigneeLabel: "Cy" };
  await mount();
  expect(text()).toContain("Cy has this task now.");
  await act(() => render(null, root)); clearPortalGetCache();
  task = { ...task, assignee: "user:ben" };
  await mount(session("member", "viewer", "member"));
  expect(names()).toEqual(["Open thread"]);
});

// ---------------------------------------------------------------- an ask with a reminder

it("lists an ask and its reminder once, and one answer reads both", async () => {
  const ask = mentioned(readyBody("ben", "The new prices")), again = say(ANA, remindBody("ben", "look"), ask.id);
  notices.push(notice({ id: "n2", kind: "task", commentId: again.id, body: again.body, createdAt: again.createdAt }));
  await mount();
  expect(root.querySelectorAll("[data-need]")).toHaveLength(1);
  expect(text()).toContain("The new prices");
  expect(text()).toContain("Reminded ");
  expect(text()).not.toContain("Still waiting");
  await press("Reply");
  await type("The second one is wrong");
  await press("Send reply");
  expect(comments.at(-1)).toMatchObject({ body: "@{ana} The second one is wrong", thread: { parentId: ask.id } });
  expect(notices.map(n => !!n.readAt)).toEqual([true, true]);
});

it("says that a teammate asks for a look and at what, and “Looks good” tells them once for two presses, then read", async () => {
  const ask = mentioned(readyBody("ben", "Only the prices on the second page"));
  await mount();
  expect(text()).toContain("Ana Ruiz asks you to look at Launch page");
  expect(text()).toContain("Only the prices on the second page");
  expect(text()).not.toContain("Ready for review");
  expect(text()).toContain("Your answer tells Ana Ruiz.");
  expect(names()).toEqual(["Looks good, tell Ana Ruiz about Launch page", "Reply to Ana Ruiz in Launch page", "Open thread"]);
  await press("Looks good", 2);
  expect(comments.slice(1)).toMatchObject([{ body: looksGoodBody("ana"), thread: { parentId: ask.id } }]);
  expect(posts()).toHaveLength(1);
  expect(text()).toContain("Told Ana Ruiz");
  expect(document.activeElement?.textContent).toBe("Told Ana Ruiz");
  expect(calls).toContain("POST /orgs/one/notifications/n1/read");
  await vi.waitFor(() => expect(text()).not.toContain("Told Ana Ruiz"), { timeout: 4000 });
  expect(names()).toEqual(["Open thread"]);
});

it("asks what should change when a look is answered with a reply, and steps back while it is written", async () => {
  mentioned(readyBody("ben"));
  await mount();
  await press("Reply");
  expect(root.querySelector(".pt-answer")?.textContent).toContain("What should change?");
  expect(has("Looks good")).toBe(false);
  await press("Close");
  expect(has("Looks good")).toBe(true);
  await press("Reply"); await type("The date"); await press("Send reply");
  expect(comments.at(-1)?.body).toBe("@{ana} The date");
  expect(text()).toContain("Replied");
  expect(has("Looks good")).toBe(false);
});

it("does not say “Looks good” again when it was said before the row was drawn, or between the look and the press", async () => {
  const ask = mentioned(readyBody("ben", "The prices"));
  await mount();
  say({ id: "ben", name: "Ben Oduya" }, looksGoodBody("ana"), ask.id);
  await press("Looks good");
  expect(posts()).toEqual([]);
  expect(text()).toContain("You already said that it looks good.");
  await act(() => render(null, root));
  forgetAnswers();
  await mount();
  expect(text()).toContain("You already said that it looks good.");
  expect(has("Looks good")).toBe(false);
  await press("Mark as read");
  expect(notices[0]?.readAt).toBeTruthy();
});

it("says that a newer request took the place of this one instead of answering it", async () => {
  mentioned(readyBody("ben", "The prices"));
  await mount();
  say(ANA, readyBody("cleo", "The whole page"));
  await press("Looks good");
  expect(posts()).toEqual([]);
  expect(text()).toContain("There is a newer request for a look at this task.");
  expect(has("Looks good")).toBe(false);
});

it("keeps the row and says why when “Looks good” is refused, and checks a lost one before it may go again", async () => {
  mentioned(readyBody("ben", "The prices"));
  let fault: unknown = { code: "forbidden", status: 403, message: "You can only read this project now." }, cut = false;
  on = (method, path) => { if (path.endsWith("/comments") && ((fault && method === "POST") || cut)) { cut = fault === down; throw fault; } return undefined; };
  await mount();
  await press("Looks good");
  expect(root.querySelector("[role=alert]")?.textContent).toBe("Not sent. You can only read this project now.");
  expect(notices[0]?.readAt).toBeNull();
  fault = down;
  await press("Looks good");
  expect(text()).toContain("could not confirm that this arrived");
  expect(has("Looks good")).toBe(false);
  cut = false; fault = undefined;
  await press("Check again");
  expect(text()).toContain("did not arrive. You can send it again.");
  await press("Looks good");
  expect(comments.filter(c => c.author.id === "ben")).toHaveLength(1);
  expect(text()).toContain("Told Ana Ruiz");
});

it("tells a viewer what they are asked and offers only to open it", async () => {
  mentioned(readyBody("ben", "The prices"));
  await mount(session("member", "member", "viewer"));
  expect(text()).toContain("Ana Ruiz asks you to look at Launch page");
  expect(names()).toEqual(["Open thread"]);
});

it("keeps the reminder on a request for a look, and “Looks good” reads both", async () => {
  const ask = mentioned(readyBody("ben", "The prices")), again = say(ANA, remindBody("ben", "look"), ask.id);
  notices.push(notice({ id: "n2", kind: "task", commentId: again.id, body: again.body, createdAt: again.createdAt }));
  await mount();
  expect(root.querySelectorAll("[data-need]")).toHaveLength(1);
  expect(text()).toContain("Reminded ");
  await press("Looks good");
  expect(comments.at(-1)).toMatchObject({ body: looksGoodBody("ana"), thread: { parentId: ask.id } });
  expect(notices.map(n => !!n.readAt)).toEqual([true, true]);
});

it("says what was answered when a reminder comes after “Looks good”, and lets it be read", async () => {
  const ask = mentioned(readyBody("ben", "The prices"));
  await mount();
  await press("Looks good");
  const again = say(ANA, remindBody("ben", "look"), ask.id);
  notices.push(notice({ id: "n2", kind: "task", commentId: again.id, body: again.body, createdAt: again.createdAt }));
  await act(async () => { publishLive(new Set(["tasks"])); });
  await settle();
  expect(text()).toContain("You already said that it looks good.");
  await press("Mark as read");
  expect(notices.map(n => !!n.readAt)).toEqual([true, true]);
  expect(posts()).toHaveLength(1);
});

it("shows a message from another app without its link, and offers to open what it is about", async () => {
  notices = [notice({ kind: "message", title: "the session “Launch names”", conversationId: "c1", messageId: "m1", body: "@{user:ben} Please look at a card: Is the blue right?\nmini://open?app=dev.mini.creative&item=boxes&ws=w&prj=p" })];
  await mount();
  expect(text()).toContain("Please look at a card: Is the blue right?");
  expect(text()).not.toContain("mini://");
  expect(names().some(n => n.startsWith("Open in Creative"))).toBe(true);
});

it("calls an item's discussion what the item is called, and says it in words until that is known", async () => {
  chat();
  const title = "comments:dev.mini.notes:budget", id = discussionEntryId("dev.mini.notes", "budget");
  notices = [notice({ kind: "message", conversationId: "conv", messageId: "m1", title, body: "Ready?" })];
  const conversations = async () => [{ id: "conv", kind: "channel", open: true, title, scope: { kind: "workspace", id: "w" }, members: ["user:ana", "user:ben"], mine: [], head: 4 }];
  world.messages = { at: () => ({ conversations }) };
  let names: unknown = null;
  on = (_m, path) => (path === "/orgs/one/collab/workspace/w/core/items" ? { entries: names ? { [id]: { value: names, seq: 1 } } : {} } : undefined);
  await mount();
  expect(text()).toContain("Ana Ruiz mentioned you in a discussion in Notes");
  await act(async () => { render(null, root); });
  names = { v: 1, app: "dev.mini.notes", key: "budget", title: "Budget for the quarter" };
  await mount();
  await vi.waitFor(() => expect(text()).toContain("Ana Ruiz mentioned you in Budget for the quarter"));
  expect([...root.querySelectorAll("button")].map(b => b.getAttribute("aria-label"))).toContain("Reply to Ana Ruiz in Budget for the quarter");
});
