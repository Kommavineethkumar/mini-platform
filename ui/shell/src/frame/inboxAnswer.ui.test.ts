// @vitest-environment happy-dom
// Answering in the bell: what a row shows once it is open, what is sent, to whom, once, what stays when it fails, and where the
// keyboard goes. The Portal here is one task and one channel, as far as the panel asks for them.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { OrgNotification } from "@mini/types";
import { forgetAnswers, MOMENT_MS } from "@mini/briefs/answer-store";
import { handoverBody, takeBody } from "@mini/briefs/handover";
import { HostError } from "../api/client";
import { inboxItems, inboxOpen, inboxUnread, refreshInbox } from "../state/inbox";
import { answering, closeAnswer, saidRows } from "../state/inboxAnswer";
import { contexts, toasts } from "../state/store";
import { must } from "../testSupport";
import { FrameInbox } from "./Inbox";

type Row = { id: string; author: { id: string; name: string }; body: string; createdAt: number; from: string | null; thread: { parentId: string | null } };
const portal = vi.hoisted(() => vi.fn());
vi.mock("../api/client", async (orig) => { const m = await orig<typeof import("../api/client")>(); return { ...m, api: { ...m.api, portal } }; });
const openView = vi.hoisted(() => vi.fn(() => "x"));
vi.mock("../state/store", async (orig) => ({ ...(await orig<typeof import("../state/store")>()), openView }));

const ASHA = { id: "asha", name: "Asha Rao" }, BEN = { id: "ben", name: "Ben Oduya" };
let notices: OrgNotification[], task: Record<string, unknown>, comments: Row[], messages: Record<string, unknown>[], members: string[], clock: number, calls: { path: string; body: Record<string, unknown> }[];
let on: (method: string, path: string, body: Record<string, unknown>) => unknown;
const say = (author: Row["author"], body: string, parentId: string | null = null): Row => { const c = { id: `c${++clock}`, author, body, createdAt: clock, from: null, thread: { parentId } }; comments.push(c); return c; };
const write = (from: string, body: string, more: Record<string, unknown> = {}) => { const m = { id: `m${++clock}`, conversation: "ch", seq: clock, from: `user:${from}`, body, mentions: [], hops: 0, at: clock, ...more }; messages.push(m); return m; };
const answer = async (_account: string, method: string, path: string, body: Record<string, unknown> = {}) => {
  if (method !== "GET" && !path.endsWith("/read")) calls.push({ path, body });
  const own = await on(method, path, body);
  if (own !== undefined) return own;
  if (path.includes("/notifications?")) return { notifications: structuredClone(notices) };
  const read = /notifications\/([^/]+)\/read$/.exec(path)?.[1];
  if (read) { const n = notices.find((x) => x.id === read); if (n) n.readAt = ++clock; return {}; }
  if (path === "/tasks/t1") return structuredClone({ task, comments });
  if (path === "/tasks/t1/comments") return method === "GET" ? structuredClone({ comments }) : { comment: say(BEN, String(body.body), (body.parentId as string) ?? null) };
  if (path === "orgs/one/conversations/ch") return { conversation: { id: "ch", org: "one", kind: "channel", title: "launch", scope: { kind: "org", id: "one" }, members, createdBy: "asha", createdAt: 1, head: 1, lastAt: 1, mine: [], names: { "user:asha": "Asha Rao" } } };
  if (path.startsWith("orgs/one/conversations/ch/messages")) {
    if (method === "GET") return { messages: structuredClone(messages) };
    return { message: messages.find((m) => m.clientId === body.clientId) ?? write("ben", String(body.body), { clientId: body.clientId, replyTo: body.replyTo }) };
  }
  throw new Error(`Unexpected ${method} ${path}`);
};
const lost = () => new HostError(504, { code: "timeout", message: "slow" });

let root: HTMLElement;
const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
const connect = (role = "member") => {
  contexts.value = { local: [], accounts: [{ id: "acct", portalUrl: "", user: { id: "ben", email: "", name: "Ben Oduya" }, orgs: [{ id: "one", name: "Acme", role: "member", workspaces: [{ id: "acct/w", name: "Studio", role, projects: [{ id: "acct/p", name: "Launch", role }] }] }] }], active: { account: "acct", org: "one", workspace: "acct/w", project: "acct/p" } } as never;
};
const open = async () => { await act(async () => { await refreshInbox(); render(h(FrameInbox, {}), root); }); await act(async () => { inboxOpen.value = true; }); await settle(); };
const panel = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Inbox"]');
const text = () => panel()?.textContent ?? "";
const rows = () => [...document.querySelectorAll<HTMLElement>("[data-inbox-row]")].filter((el) => !el.closest("[data-exit]"));
const row = (id: string) => must(rows().find((r) => r.dataset.inboxRow?.endsWith(id)), `row ${id}`);
const words = (el: Element | null = panel()) => [...(el?.querySelectorAll("button:not([role=tab])") ?? [])].map((b) => b.textContent || b.getAttribute("aria-label"));
const button = (word: string) => must([...(panel()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === word), `“${word}” in ${words().join(" | ")}`);
const press = async (word: string, times = 1) => { const b = button(word); await act(async () => { for (let i = 0; i < times; i++) b.click(); }); await settle(); };
const field = () => must(panel()?.querySelector<HTMLInputElement>(".inbox-answer input"), "the box");
const type = async (value: string) => { const f = field(); await act(async () => { f.value = value; f.dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (k: string, target: Element = must(document.activeElement)) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); await act(async () => { target.dispatchEvent(e); }); await settle(); return e; };
const notice = (o: Record<string, unknown>): OrgNotification => ({ title: "Launch page", body: "", sender: "Asha Rao", workspaceId: "w", projectId: "p", readAt: null, taskId: "t1", ...o }) as unknown as OrgNotification;

/** Asha mentions Ben on a task, and Cy on another one below it. */
const mention = () => {
  const c = say(ASHA, "@{ben} which day do we launch?");
  notices = [notice({ id: "n1", kind: "task", commentId: c.id, body: c.body, createdAt: 200 }), notice({ id: "n2", kind: "task", taskId: "t2", commentId: "z", body: "hi", sender: "Cy", title: "Other", createdAt: 150 })];
  return c;
};
/** Asha hands Ben the task with a note: two notifications, one row. */
const handOver = () => {
  const note = say(ASHA, handoverBody("ben", { stands: "Draft is written", next: "Check the prices" }));
  notices = [notice({ id: "n1", kind: "task_assigned", assignee: "user:ben", body: "Launch page", createdAt: 100 }), notice({ id: "n3", kind: "task", commentId: note.id, body: note.body, createdAt: note.createdAt })];
  return note;
};
const channel = () => {
  const m = write("asha", "@{user:ben} which day?");
  notices = [notice({ id: "n1", kind: "message", conversationId: "ch", messageId: m.id, body: m.body, title: "launch", taskId: undefined, projectId: null, workspaceId: null, createdAt: m.at })];
  return m;
};

beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  clock = 100; comments = []; messages = []; members = ["user:asha", "user:ben"]; calls = []; on = () => undefined; notices = [];
  task = { id: "t1", title: "Launch page", assignee: "user:ben", assigneeLabel: "Ben Oduya", assignedBy: "user:asha" };
  portal.mockReset().mockImplementation(answer);
  openView.mockClear(); forgetAnswers(); closeAnswer(); saidRows.value = []; inboxItems.value = []; toasts.value = []; connect();
});
afterEach(async () => { await act(async () => { inboxOpen.value = false; render(null, root); }); root.remove(); contexts.value = null; });

it("a closed row has one answer and Open, reads nothing by itself, and opens in place", async () => {
  mention(); await open();
  expect(words(row("n1"))).toEqual(["Reply", "Open"]);
  expect(portal.mock.calls.filter(([, , path]) => String(path).startsWith("/tasks"))).toHaveLength(0);
  await press("Reply");
  expect(text()).toContain("@Ben Oduya which day do we launch?");
  expect(text()).toContain("Asha Rao is told. Everyone on the board can read it.");
  expect(words(row("n1"))).toEqual(["Open", "Mark read", "Close", "Send reply"]);
  expect(document.activeElement).toBe(field());
  expect(openView).not.toHaveBeenCalled();
});

it("sends a reply once under that comment, says so, marks it read, and moves on to the next unread row", async () => {
  const c = mention(); await open();
  await press("Reply");
  await type("Thursday");
  await press("Send reply", 2);
  expect(calls).toEqual([{ path: "/tasks/t1/comments", body: { body: "@{asha} Thursday", parentId: c.id } }]);
  expect(row("n1").textContent).toContain("Replied");
  expect(row("n1").classList.contains("unread")).toBe(false);
  expect(rows()[0]).toBe(row("n1")); // where it was, for a moment
  expect(document.activeElement).toBe(row("n2"));
  expect(inboxUnread.value).toBe(1);
  await act(async () => { await new Promise((r) => setTimeout(r, MOMENT_MS)); });
  await settle();
  expect(rows()[0]).toBe(row("n2"));
  expect(document.activeElement).toBe(row("n2"));
  expect(words(row("n1"))).toEqual(["Open"]);
  // Another answer to the same comment starts empty, and says what was already said.
  await act(async () => { row("n1").focus(); });
  await key("r");
  expect(field().value).toBe("");
  expect(text()).toContain("You already replied: “@Asha Rao Thursday”");
});

it("keys: R opens and focuses the box, letters are typed, Escape closes the box and then the panel", async () => {
  mention(); await open();
  expect(document.activeElement).toBe(row("n1"));
  await key("r");
  expect(document.activeElement).toBe(field());
  for (const k of ["j", "k", "m", "r", "ArrowDown", "Home"]) expect((await key(k)).defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(field());
  expect(inboxUnread.value).toBe(2);
  await type("Thurs");
  await key("Escape");
  expect(panel()?.querySelector(".inbox-answer")).toBeNull();
  expect(document.activeElement).toBe(row("n1"));
  await key("r");
  expect(field().value).toBe("Thurs");
  // Read with a reply half written: its button stays, so the words can be found again.
  await press("Mark read");
  expect(words(row("n1"))).toEqual(["Reply", "Open"]);
  await key("Escape");
  expect(panel()).toBeNull();
});

it("one row is open at a time, and what was typed in the other waits", async () => {
  mention(); await open();
  await key("r"); await type("Thurs"); await key("Escape");
  await key("j"); await key("r");
  expect(panel()?.querySelectorAll(".inbox-answer")).toHaveLength(1);
  expect(row("n2").querySelector(".inbox-answer")).toBeTruthy();
  await key("Escape"); await key("k"); await key("r");
  expect(field().value).toBe("Thurs");
});

it("a refused reply keeps the words and says why; the next press sends it", async () => {
  mention(); await open();
  await key("r"); await type("Thursday");
  on = (method, path) => { if (method === "POST" && path.endsWith("/comments")) throw new HostError(403, { code: "forbidden", message: "" }); };
  await press("Send reply");
  expect(text()).toContain("Not sent. You do not have permission to do that.");
  expect(field().value).toBe("Thursday");
  expect(document.activeElement).toBe(field());
  expect(row("n1").classList.contains("unread")).toBe(true);
  on = () => undefined;
  await press("Send reply");
  expect(row("n1").textContent).toContain("Replied");
});

it("an answer that got lost is looked for, never sent twice", async () => {
  mention(); await open();
  await key("r"); await type("Thursday");
  let off = true;
  on = (method, path, body) => { if (!path.endsWith("/comments") || !off) return undefined; if (method === "POST") say(BEN, String(body.body), String(body.parentId)); throw lost(); };
  await press("Send reply");
  expect(text()).toContain("Mini could not confirm that this arrived.");
  expect(field().disabled).toBe(true);
  off = false;
  await press("Check again");
  expect(row("n1").textContent).toContain("Replied");
  expect(calls).toHaveLength(1);
});

it("closing the panel keeps an unsent reply, and a send that fails afterwards says so", async () => {
  mention(); await open();
  await key("r"); await type("Thursday");
  let fail = (_: unknown) => {};
  on = (method, path) => (method === "POST" && path.endsWith("/comments") ? new Promise((_, no) => { fail = no; }) : undefined);
  await press("Send reply");
  await act(async () => { inboxOpen.value = false; });
  await act(async () => { fail(new HostError(403, { code: "forbidden", message: "" })); });
  await settle();
  expect(toasts.value.map((t) => t.text)).toEqual(["Your answer to Asha Rao was not sent. Your words are kept."]);
  await act(async () => { must(toasts.value[0]).onAction?.(); });
  await settle();
  expect(field().value).toBe("Thursday");
  // An open row with nothing written in it does not come back.
  await type(""); await act(async () => { closeAnswer(); }); await act(async () => { row("n2").focus(); }); await key("r");
  await act(async () => { inboxOpen.value = false; }); await act(async () => { inboxOpen.value = true; }); await settle();
  expect(panel()?.querySelector(".inbox-answer")).toBeNull();
});

it("a hand-over is one row: where it stands and what is next, then “I have this” tells the giver once", async () => {
  const note = handOver(); await open();
  expect(rows()).toHaveLength(1);
  expect(text()).toContain("Asha Rao assigned you");
  expect(words(row("n1"))).toEqual(["Answer", "Open"]);
  await press("Answer");
  expect(row("n1").querySelector("dl")?.textContent).toBe("Where it standsDraft is writtenWhat is nextCheck the prices");
  expect(text()).toContain("“I have this” tells Asha Rao.");
  expect(document.activeElement).toBe(button("I have this"));
  await press("I have this", 2);
  expect(calls).toEqual([{ path: "/tasks/t1/comments", body: { body: takeBody("asha"), parentId: note.id } }]);
  expect(row("n1").textContent).toContain("Asha Rao knows you have this");
  expect(inboxUnread.value).toBe(0);
});

it("a task that moved on between opening and pressing tells nobody and says who has it", async () => {
  handOver(); await open(); await press("Answer");
  task = { ...task, assignee: "user:cy", assigneeLabel: "Cy" };
  await press("I have this");
  expect(calls).toEqual([]);
  expect(text()).toContain("Cy has this task now.");
  expect(words(row("n1"))).toEqual(["Open", "Mark read", "Close"]);
  await press("Mark read");
  expect(inboxUnread.value).toBe(0);
  expect(panel()?.querySelector(".inbox-answer")).toBeNull();
});

it("news that arrives while somebody writes neither moves the row nor is marked read with it", async () => {
  mention(); await open();
  await key("r"); await type("Thurs");
  const late = say(ASHA, "@{ben} or Friday?");
  notices = [notice({ id: "n9", kind: "task", commentId: late.id, body: late.body, createdAt: 900 }), ...notices];
  await act(async () => { await refreshInbox(); }); await settle();
  expect(rows()[0]).toBe(row("n1"));
  expect(field().value).toBe("Thurs");
  expect(document.activeElement).toBe(field());
  await press("Send reply");
  await act(async () => { await new Promise((r) => setTimeout(r, MOMENT_MS)); }); await settle();
  expect(row("n9").classList.contains("unread")).toBe(true);
  expect(answering.value).toBeNull();
});

it("a message is answered in its conversation, under one id however often it is tried", async () => {
  const m = channel(); await open(); await press("Reply");
  expect(text()).toContain("@Ben Oduya which day?");
  expect(text()).toContain("Everyone in launch can read it.");
  await type("Thursday");
  on = (method, path) => { if (method === "POST" && path.endsWith("/messages")) throw lost(); };
  await press("Send reply");
  expect(text()).toContain("This did not arrive. You can send it again.");
  on = () => undefined;
  await press("Send reply");
  expect(messages).toHaveLength(2);
  expect(messages[1]).toMatchObject({ body: "Thursday", replyTo: m.id });
  const ids = calls.map((c) => c.body.clientId);
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(1);
  expect(row("n1").textContent).toContain("Replied");
});

it("somebody who only reads there can read what was said, and gets nothing to send", async () => {
  connect("viewer"); mention(); await open();
  expect(words(row("n1"))).toEqual(["Read", "Open"]);
  await press("Read");
  expect(text()).toContain("You can only read here, so you cannot answer.");
  expect(words(row("n1"))).toEqual(["Open", "Mark read", "Close"]);
  expect(panel()?.querySelector(".inbox-answer input")).toBeNull();
});
it("somebody who left the conversation is told so", async () => {
  members = ["user:asha"]; channel(); await open(); await press("Reply");
  expect(text()).toContain("You can read this conversation but not write in it.");
  expect(words(row("n1"))).toEqual(["Open", "Mark read", "Close"]);
});
it("a comment that is gone, and one that cannot be read, say so", async () => {
  mention(); comments = []; await open(); await press("Reply");
  expect(text()).toContain("This comment is no longer on the task.");
  await key("Escape");
  on = (_, path) => { if (path.startsWith("/tasks")) throw lost(); };
  await press("Reply");
  expect(text()).toContain("Mini could not read what was said.");
  on = () => undefined; say(ASHA, "x"); comments[0] = { ...must(comments[0]), id: "c101" };
  await press("Try again");
  expect(text()).toContain("Asha Rao is told.");
});

it("rows with nothing to answer stay as they were", async () => {
  notices = [notice({ id: "n1", kind: "review_requested", createdAt: 100 }), notice({ id: "n2", kind: "task_assigned", taskId: "t2", assignee: "bot:ben/scout", createdAt: 90 })];
  await open();
  for (const id of ["n1", "n2"]) expect(words(row(id))).toEqual(["Mark read", "Open"]);
  await key("r");
  expect(panel()?.querySelector(".inbox-answer")).toBeNull();
});
