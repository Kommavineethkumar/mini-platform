// @vitest-environment happy-dom
// A "Finished" note in Needs you, for whoever gave the task: looks good, or what is missing, over a pretend portal of one task.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { OrgNotification } from "@mini/types";
import { finishedBody, looksGoodBody, notYetBody } from "@mini/briefs/handover";
import { CollaborationInbox } from "./sections/CollaborationInbox";
import { SessionProvider, type Session } from "./session";
import { clearPortalGetCache, setAccount } from "./portal";
import { forgetAnswers } from "@mini/briefs/answer-store";

const world = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("./host", async original => ({ ...await original<typeof import("./host")>(), mini: { portal: { request: world.request } } }));
vi.mock("@mini/sdk", async original => ({ ...await original<typeof import("@mini/sdk")>(), mini: { on: () => () => {} } }));
vi.mock("./sections/Projects", () => ({ openBoard: vi.fn() }));
vi.mock("./sections/BlockedEscalation", () => ({ BlockedEscalation: () => null }));
vi.mock("./sections/DocumentReviews", () => ({ DocumentReviews: () => null }));

const ASHA = { id: "asha", name: "Asha" }, BEN = { id: "ben", name: "Ben Oduya" };
type Row = { id: string; author: typeof ASHA; body: string; createdAt: number; from: null; thread: null };
let notices: OrgNotification[], task: Record<string, unknown>, comments: Row[], clock: number, writes: [string, unknown][];
/** Refuses or loses a request in its place. */
let on: (method: string, path: string) => void;
const say = (author: typeof ASHA, body: string) => { const c: Row = { id: `c${++clock}`, author, body, createdAt: clock, from: null, thread: null }; comments.push(c); return c; };
const portal = async (_account: string, method: string, path: string, body: Record<string, unknown>) => {
  if (method !== "GET" && path.startsWith("/tasks/")) writes.push([method, body.column ?? body.body]);
  on(method, path);
  if (path === "/orgs/one/notifications") return { notifications: structuredClone(notices) };
  const read = /notifications\/([^/]+)\/read$/.exec(path)?.[1];
  if (read) { const n = notices.find(x => x.id === read); if (n) n.readAt = ++clock; return { ok: true }; }
  if (path === "/projects/p/board?assignee=me") return { board: { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] }, tasks: [] };
  if (path === "/tasks/t1" && method === "GET") return structuredClone({ task, comments });
  if (path === "/tasks/t1" && method === "PATCH") {
    const base = body.base as typeof task;
    if (base.column !== task.column || base.assignee !== task.assignee) throw { code: "conflict", status: 409, message: "changed", detail: { reason: "field_conflict" } };
    task = { ...task, column: body.column, updatedAt: ++clock };
    return structuredClone({ task });
  }
  if (path === "/tasks/t1/comments") return method === "GET" ? structuredClone({ comments }) : { comment: say(ASHA, String(body.body)) };
  if (path.startsWith("/orgs/one/people")) return { people: [] };
  throw new Error(`Unexpected ${method} ${path}`);
};
const session = (project = "member"): Session => {
  const org = { id: "one", name: "Acme", role: "member", workspaces: [{ id: "alpha/w", name: "Studio", role: "member", projects: [{ id: "alpha/p", name: "Launch", role: project }] }] }, noop = async () => {};
  return { account: "alpha", org, me: { user: { id: "asha", email: "a@e.test", name: "Asha" }, orgs: [org] }, role: "member", isAdmin: false, seesAdmin: false, isOperator: false,
    portalHost: "h", people: [], nameOf: () => "Someone", badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 }, nav: { section: "home", params: {} },
    go: vi.fn(), switchOrg: () => {}, reloadMe: noop, reloadOrg: noop, reloadPeople: noop, refreshBadges: noop, liveOn: true, liveAt: 0 };
};
let root: HTMLElement;
const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise(r => setTimeout(r, 4)); }); };
const mount = async (s = session()) => { await act(async () => { setAccount("alpha"); render(<SessionProvider session={s}><CollaborationInbox /></SessionProvider>, root); }); await settle(); };
const names = () => [...root.querySelectorAll("button")].map(b => b.textContent);
const press = async (text: string, times = 1) => { const b = [...root.querySelectorAll("button")].find(x => x.textContent === text); if (!b) throw new Error(`No “${text}” in: ${names().join(" | ")}`); await act(async () => { for (let i = 0; i < times; i++) b.click(); }); await settle(); };
const field = () => root.querySelector<HTMLInputElement>(".pt-answer input");
const type = async (text: string) => { const i = field(); if (!i) throw new Error("no box"); await act(async () => { i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const text = () => root.textContent ?? "";
const told = (id: string, c: Row): OrgNotification => ({ id, kind: "task", title: "Launch page", body: c.body, sender: c.author.name, workspaceId: "w", projectId: "p", createdAt: c.createdAt, readAt: null, taskId: "t1", commentId: c.id }) as OrgNotification;
beforeEach(() => {
  clock = 200; comments = []; writes = []; on = () => {};
  task = { id: "t1", title: "Launch page", workspaceId: "w", projectId: "p", column: "done", assignee: "user:ben", assigneeLabel: "Ben Oduya", assignedBy: "user:asha", updatedAt: 150, labels: [] };
  notices = [told("n1", say(BEN, finishedBody(["asha", "cy"], "Two images are in")))];
  world.request.mockReset().mockImplementation(portal);
  clearPortalGetCache(); forgetAnswers();
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(() => { render(null, root); root.remove(); });

it("offers both answers in place of Reply, names who is told before the press, and sends one for two presses", async () => {
  await mount();
  expect(names()).toEqual(["Looks good", "Not finished yet…", "Open thread"]);
  expect(text()).toContain("Two images are in");
  expect(text()).toContain("Your answer tells Ben Oduya.");
  await press("Looks good", 2);
  expect(writes).toEqual([["POST", looksGoodBody("ben")]]);
  expect(text()).toContain("Told Ben Oduya that it looks good");
  expect(document.activeElement?.textContent).toBe("Told Ben Oduya that it looks good");
  expect(notices[0]?.readAt).toBeTruthy();
});

it("asks what is missing, puts the task back first and then tells the one who finished it", async () => {
  await mount();
  await press("Not finished yet…");
  expect(document.activeElement).toBe(field());
  expect(text()).toContain("The task goes back to Ben Oduya, who is told what is missing. Everyone on the board can read it.");
  await type("The caption");
  await press("Not finished yet", 2);
  expect(writes).toEqual([["PATCH", "doing"], ["POST", notYetBody("ben", "The caption")]]);
  expect(task).toMatchObject({ column: "doing", assignee: "user:ben" });
  expect(text()).toContain("Told Ben Oduya what is missing");
});

it("says that Ben was not told when only the move went through, and sends the words alone after", async () => {
  on = (method, path) => { if (method === "POST" && path.endsWith("/comments")) throw { code: "invalid_input", status: 400, message: "Not now." }; };
  await mount();
  await press("Not finished yet…"); await type("The caption"); await press("Not finished yet");
  expect(text()).toContain("The task is open again and still with Ben Oduya, but Ben Oduya was not told yet.");
  expect(field()?.value).toBe("The caption");
  expect(notices[0]?.readAt).toBeNull();
  on = () => {};
  await press("Tell Ben Oduya again");
  expect(writes.map(([m]) => m)).toEqual(["PATCH", "POST", "POST"]);
  expect(text()).toContain("Told Ben Oduya what is missing");
});

it("does nothing when the task was opened again or given to somebody else meanwhile, and says so", async () => {
  await mount();
  await press("Not finished yet…"); await type("The caption");
  task = { ...task, assignee: "user:cy", assigneeLabel: "Cy" };
  await press("Not finished yet");
  expect(writes).toEqual([]);
  expect(text()).toContain("Cy has this task now, so nothing was sent.");
  expect(text()).toContain("What you wrote: “The caption”");
  await press("Close");
  expect(names()).toEqual(["Reply", "Open thread"]);
  await act(async () => render(null, root));
  task = { ...task, assignee: "user:ben", assigneeLabel: "Ben Oduya" };
  await mount();
  task = { ...task, column: "todo" };
  await press("Looks good");
  expect(writes).toEqual([]);
  expect(text()).toContain("This task was opened again since, so nothing was sent.");
});

it("keeps the plain Reply for somebody else who was told, for work that moved on, and when the task cannot be read", async () => {
  task = { ...task, assignedBy: "user:cy" };
  await mount();
  expect(names()).toEqual(["Reply", "Open thread"]);
  await act(async () => render(null, root));
  task = { ...task, assignedBy: "user:asha", column: "doing" };
  await mount();
  expect(names()).toEqual(["Reply", "Open thread"]);
  await act(async () => render(null, root));
  task = { ...task, column: "done" };
  on = (_, path) => { if (path.includes("/board")) throw { code: "timeout", status: 0, message: "timed out" }; };
  await mount();
  expect(names()).toEqual(["Reply", "Open thread"]);
});

it("asks whoever asked for it with a form whether it is what they needed", async () => {
  task = { ...task, assignedBy: "user:cy", createdBy: ASHA, notes: "Asked with the form “Design request”." };
  await mount();
  expect(names()).toEqual(["This is it", "Not quite…", "Open thread"]);
  expect(text()).toContain("Is this what you needed? Your answer tells Ben Oduya.");
  await press("Not quite…");
  await type("The date");
  await press("Send it back");
  expect(writes).toEqual([["PATCH", "doing"], ["POST", notYetBody("ben", "The date")]]);
  await act(async () => render(null, root));
  task = { ...task, column: "done" };
  notices.push(told("n2", say(BEN, finishedBody(["asha"], "With the date"))));
  await mount();
  await press("This is it", 2);
  expect(writes.slice(2)).toEqual([["POST", looksGoodBody("ben")]]);
});

it("offers nothing to somebody who may only read there", async () => {
  await mount(session("viewer"));
  expect(names()).toEqual(["Open thread"]);
});

it("answers the newest note only, and says what was already answered on the board", async () => {
  say(ASHA, notYetBody("ben", "The caption"));
  notices.push(told("n2", say(BEN, finishedBody(["asha"], "With a caption"))));
  await mount();
  expect(names().filter(n => n === "Looks good")).toHaveLength(1);
  await act(async () => render(null, root));
  say(ASHA, looksGoodBody("ben"));
  await mount();
  expect(names()).not.toContain("Looks good");
  expect(text()).toContain("You said that it looks good.");
});

/** Board's message to whoever asked for the task, in the channel about it. */
const asksFit = (id: string): OrgNotification => ({ id, kind: "message", title: "the task “Launch page”", sender: "Ben Oduya", workspaceId: "w", projectId: "p", createdAt: ++clock, readAt: null, conversationId: "ch", messageId: `x${id}`,
  body: "@{user:asha}: Finished: moved from Doing to Done. Is this what you needed?\nmini://open?app=dev.mini.teamboard&item=task%3At1&ws=w&prj=p" }) as OrgNotification;

it("puts the answer to Board's message on the task, not in the channel it came from", async () => {
  comments = []; notices = [asksFit("m1")]; task = { ...task, assignedBy: "user:cy", createdBy: ASHA, notes: "" };
  await mount();
  expect(names()).toEqual(["This is it", "Not quite…", "Open in Teamboard"]);
  expect(text().split("Is this what you needed?")).toHaveLength(2);
  await press("Not quite…"); await type("The date"); await press("Send it back");
  expect(writes).toEqual([["PATCH", "doing"], ["POST", notYetBody("ben", "The date")]]);
  expect(world.request.mock.calls.some(([, method, path]) => method === "POST" && String(path).includes("/messages"))).toBe(false);
  expect(notices[0]?.readAt).toBeTruthy();
});

it("makes one row of that message and the note on the task, and one answer reads both", async () => {
  notices.push(asksFit("m1")); task = { ...task, assignedBy: "user:cy", createdBy: ASHA, notes: "Asked with the form “Design request”." };
  await mount();
  expect(names()).toEqual(["This is it", "Not quite…", "Open in Teamboard"]);
  expect(text()).toContain("Two images are in");
  await press("This is it");
  expect(writes).toEqual([["POST", looksGoodBody("ben")]]);
  expect(notices.map(n => !!n.readAt)).toEqual([true, true]);
});

it("leaves no blank for a name when nobody has the task", async () => {
  comments = []; notices = [asksFit("m1")]; task = { ...task, assignee: null, assigneeLabel: null, assignedBy: null, createdBy: ASHA, notes: "" };
  on = (method, path) => { if (method === "POST" && path.endsWith("/comments")) throw { code: "invalid_input", status: 400, message: "Not now." }; };
  await mount();
  expect(text()).toContain("Your answer goes on the task.");
  await press("Not quite…");
  expect(root.querySelector('[aria-label="Say what is missing"]')).toBeTruthy();
  expect(text()).toContain("The task is opened again. Everyone on the board can read it.");
  await type("The date"); await press("Send it back");
  expect(text()).toContain("The task is open again, but your words are not on it yet.");
  on = () => {};
  await press("Send again");
  expect(writes.at(-1)).toEqual(["POST", "Not finished yet.\nThe date"]);
  expect(text()).not.toMatch(/Tell {2}|with ,|to ,|Told {2}|Told what/);
});
