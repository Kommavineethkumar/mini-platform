// @vitest-environment happy-dom
// Answering in the inbox: what was said is in the row, a reply is written under it, and "I have this" takes what was handed over.
// The Portal is a table of answers here; the rules are tested in state/inboxAnswerLogic.test.ts.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { OrgNotification } from "@mini/types";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { HostError, api } from "../api/client";
import { inboxItems, inboxOpen } from "../state/inbox";
import { answerAt, resetAnswersForTests, typeAnswer } from "../state/inboxAnswer";
import { toItems } from "../state/inboxLogic";
import { resetDiscussionsForTests } from "../state/itemDiscussions";
import { entryValue, type DiscussionEntry } from "../state/itemDiscussionsLogic";
import { contexts } from "../state/store";
import { must } from "../testSupport";
import { FrameInbox } from "./Inbox";

vi.mock("../state/inbox", async (orig) => ({ ...(await orig<typeof import("../state/inbox")>()), wireInbox: vi.fn(), refreshInbox: vi.fn(async () => {}) }));

const room = vi.hoisted(() => ({ entries: [] as unknown[] }));
vi.mock("../state/coreRooms", async (orig) => ({ ...(await orig<typeof import("../state/coreRooms")>()), readCoreRoom: vi.fn(async () => ({ head: 1, entries: room.entries, gone: [], whole: true })) }));

const base = { sender: "Ana", workspaceId: "ws_1", projectId: null, readAt: null };
const said = (id: string, body: string, createdAt: number): OrgNotification => ({ ...base, id, kind: "message", conversationId: "cv_1", messageId: "ms_1", title: "general", body, createdAt });
const given = (id: string, createdAt: number) => ({ ...base, id, kind: "task_assigned", taskId: "t_1", assignee: "user:u", title: "Ship it", body: "", createdAt }) as unknown as OrgNotification;
const conversation = { id: "cv_1", org: "org_1", kind: "channel", scope: { kind: "org", id: "org_1" }, title: "general", members: ["user:u", "user:ana"], names: { "user:ana": "Ana Diaz" }, createdBy: "user:ana", createdAt: 0, lastAt: 0, head: 1, mine: [], unread: 0 };
const wrote = { id: "ms_1", conversation: "cv_1", seq: 1, from: "user:ana", body: "hi", mentions: [], hops: 0, at: 1 };

let root: HTMLElement;
let calls: { method: string; path: string; body?: Record<string, unknown> }[];
let portal: (method: string, path: string, body?: Record<string, unknown>) => unknown;
const posted = (end: string) => calls.filter((c) => c.method === "POST" && c.path.endsWith(end));
const panel = () => must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Inbox"]'));
const row = (id: string) => must(panel().querySelector<HTMLElement>(`[data-inbox-row$="${id}"]`));
const button = (where: HTMLElement, words: string) => [...where.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === words);
/** Not in `act`, which holds drawing back to its end: a change is drawn before the next frame, as in a browser. */
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 4)); };
const press = async (el: Element, key: string, o: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o }); act(() => { el.dispatchEvent(e); }); await settle(); return e; };
const show = async (...notes: OrgNotification[]) => {
  inboxItems.value = toItems("acct_1", "org_1", "Acme", notes);
  act(() => render(h(FrameInbox, {}), root));
  act(() => { inboxOpen.value = true; });
  await settle();
};
const write = async (id: string, words: string) => { act(() => typeAnswer(inboxItems.value.find((i) => i.note.id === id)?.key ?? "", words)); await settle(); };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); calls = [];
  portal = (method, path) => {
    if (path.includes("/messages")) return method === "POST" ? { message: { ...wrote, id: "ms_2", seq: 2, from: "user:u" } } : { messages: [wrote] };
    if (path.includes("/conversations/")) return { conversation };
    if (path === "tasks/t_1") return { task: { assignee: "user:u", assignedBy: "user:ana" }, comments: [] };
    return {};
  };
  vi.spyOn(api, "portal").mockImplementation((async (_a: string, method: string, path: string, body?: Record<string, unknown>) => { calls.push({ method, path, ...(body ? { body } : {}) }); return portal(method, path, body); }) as typeof api.portal);
  contexts.value = { local: [], accounts: [{ id: "acct_1", portalUrl: "https://p.example", user: { id: "u", email: "", name: "U" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "acct_1/ws_1", name: "Design", role: "member", projects: [] }] }] }], active: { account: "acct_1", org: "org_1", workspace: "acct_1/ws_1" } } as never;
});
afterEach(() => { act(() => { inboxOpen.value = false; render(null, root); }); root.remove(); contexts.value = null; inboxItems.value = []; resetAnswersForTests(); vi.restoreAllMocks(); });

it("shows what was said, and sends a reply that names whoever said it", async () => {
  await show(said("n1", "@{user:u} is 3 PM fine?", 10));
  expect(row("n1").querySelector(".inbox-said")?.textContent).toBe("Is 3 PM fine?");
  act(() => must(button(row("n1"), "Reply")).click());
  await settle();
  const field = must(row("n1").querySelector("textarea"));
  expect(document.activeElement).toBe(field);
  expect(row("n1").querySelector(".inbox-reads")?.textContent).toBe("Ana Diaz is told. Everyone in general can read it.");
  await write("n1", "Yes");
  await press(field, "Enter");
  expect(posted("/messages")).toHaveLength(1);
  expect(posted("/messages")[0].body).toMatchObject({ body: "@{user:ana} Yes", replyTo: "ms_1" });
  expect(row("n1").classList.contains("unread")).toBe(false);
  expect(row("n1").textContent).toContain("Replied");
  expect(row("n1").querySelector(".inbox-done")?.classList.contains("came")).toBe(true);
  expect(document.activeElement).toBe(row("n1"));
  // Only an answer that just went pops: an inbox opened again shows it as it is.
  act(() => { inboxOpen.value = false; });
  act(() => { inboxOpen.value = true; });
  await settle();
  expect(row("n1").querySelector(".inbox-done")?.classList.contains("came")).toBe(false);
});

/** The Board's word to somebody who follows a task, or who asked for it; and the task as the Portal has it. */
const followed = (id: string, words: string): OrgNotification => ({ ...base, id, kind: "message", conversationId: "cv_1", messageId: "ms_1", title: "the task “Logo”", body: `@{user:u}: ${words}\nmini://open?app=dev.mini.teamboard&item=task%3At_9&ws=ws_1`, createdAt: 10 });
const ASK = "Finished: moved from Doing to Done. Is this what you needed?";
const asked = (o: { column?: string; by?: string; holder?: string } = {}) => {
  const was = portal, t = { task: { id: "t_9", assignee: `user:${o.holder ?? "ana"}`, assigneeLabel: "Ana Diaz", assignedBy: "user:zed", column: o.column ?? "done", createdBy: { id: o.by ?? "u", name: "U" }, notes: "", updatedAt: 1 }, comments: [] as unknown[] };
  portal = (method, path, body) => {
    if (path.endsWith("/board")) return { board: { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] } };
    if (path === "tasks/t_9" && method === "PATCH") { t.task = { ...t.task, column: String(body?.column) }; return { task: t.task }; }
    if (path === "tasks/t_9") return t;
    if (path === "tasks/t_9/comments" && method === "GET") return { comments: t.comments };
    if (path === "tasks/t_9/comments") { const comment = { id: `c${t.comments.length}`, author: { id: "u", name: "U" }, body: body?.body, createdAt: 99 }; t.comments = [...t.comments, comment]; return { comment }; }
    return was(method, path, body);
  };
  return t;
};

it("answers a message about a task on the task, not in the channel it came by", async () => {
  asked();
  await show(followed("n1", "Moved from To do to Doing."));
  act(() => must(button(row("n1"), "Reply")).click());
  await settle();
  expect(row("n1").querySelector(".inbox-reads")?.textContent).toBe("Ana is told. Everyone on the board can read it.");
  await write("n1", "Nice");
  await press(must(row("n1").querySelector("textarea")), "Enter");
  expect(posted("/messages")).toEqual([]);
  expect(posted("tasks/t_9/comments").map((c) => c.body)).toEqual([{ body: "@{ana} Nice" }]);
  expect(row("n1").textContent).toContain("Replied");
});

it("takes “This is it” from whoever asked for the work, once", async () => {
  asked();
  await show(followed("n1", ASK));
  expect(row("n1").textContent).toContain("Ana finishedThe task “Logo”");
  act(() => must(button(row("n1"), "This is it")).click());
  await settle();
  expect(posted("tasks/t_9/comments").map((c) => c.body)).toEqual([{ body: "Looks good. @{ana}" }]);
  expect(row("n1").textContent).toContain("Said this is it");
  expect(row("n1").classList.contains("unread")).toBe(false);
});

it("sends the work back with what is missing, and keeps the words when it did not go", async () => {
  const t = asked(), was = portal;
  let down = true;
  portal = (method, path, body) => { if (down && method === "PATCH") throw new HostError(403, { code: "forbidden", message: "No." } as never); return was(method, path, body); };
  await show(followed("n1", ASK));
  act(() => must(button(row("n1"), "Not quite…")).click());
  await settle();
  const field = () => must(row("n1").querySelector("textarea"));
  expect(field().getAttribute("aria-label")).toBe("What is missing?");
  expect(row("n1").querySelector(".inbox-reads")?.textContent).toBe("The task is opened again and whoever has it is told. Everyone on the board can read it.");
  await write("n1", "A dark one");
  await press(field(), "Enter");
  expect([t.comments.length, field().value]).toEqual([0, "A dark one"]);
  expect(row("n1").textContent).toContain("The task was not moved");
  down = false;
  await press(field(), "Enter");
  expect(t.task.column).toBe("doing");
  expect(t.comments).toMatchObject([{ body: "Not finished yet. @{ana}\nA dark one" }]);
  expect(row("n1").textContent).toContain("Said what is missing");
});

it("has nobody to answer when whoever asked has the task themselves, and keeps the words they wrote", async () => {
  asked({ holder: "u" });
  await show(followed("n1", ASK));
  act(() => must(button(row("n1"), "Not quite…")).click());
  await settle();
  await write("n1", "A dark one");
  await press(must(row("n1").querySelector("textarea")), "Enter");
  expect(row("n1").textContent).toContain("You have this task yourself, so there is nobody to tell.");
  expect(must(row("n1").querySelector("textarea")).value).toBe("A dark one");
  await press(must(row("n1").querySelector("textarea")), "Escape");
  act(() => must(button(row("n1"), "This is it")).click());
  await settle();
  expect(row("n1").textContent).toContain("You have this");
  expect(row("n1").classList.contains("unread")).toBe(false);
  expect(calls.filter((c) => c.method !== "GET" && c.path.startsWith("tasks/"))).toEqual([]);
});

it("sends no answer for work that was opened again, or that somebody else asked for", async () => {
  asked({ column: "doing" });
  await show(followed("n1", ASK));
  act(() => must(button(row("n1"), "This is it")).click());
  await settle();
  expect(row("n1").textContent).toContain("This task was opened again since, so nothing was sent.");
  asked({ by: "zed" });
  act(() => must(button(row("n1"), "This is it")).click());
  await settle();
  expect(row("n1").textContent).toContain("This task was not asked for by you.");
  expect(posted("tasks/t_9/comments")).toEqual([]);
});

it("long words that are answered take the keyboard while they scroll, and only then", async () => {
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(100);
  const was = portal;
  portal = (method, path, body) => { if (path.includes("/messages")) throw new Error("offline"); return was(method, path, body); };
  await show(said("n1", "@{user:u} is 3 PM fine?", 10));
  const words = () => must(row("n1").querySelector<HTMLElement>(".inbox-said"));
  expect(words().hasAttribute("tabindex")).toBe(false);
  act(() => must(button(row("n1"), "Reply")).click());
  await settle();
  expect([words().getAttribute("tabindex"), words().getAttribute("aria-label")]).toEqual(["0", "What was said"]);
});

it("offers a guest of the organisation no answer, whose words the Portal would refuse", async () => {
  await show(said("n1", "@{user:u} is 3 PM fine?", 10), given("n2", 5));
  expect(button(row("n1"), "Reply")).toBeDefined();
  expect(button(row("n2"), "I have this")).toBeDefined();
  act(() => { contexts.value = JSON.parse(JSON.stringify(contexts.value).replace('"role":"member"', '"role":"guest"')); });
  for (const id of ["n1", "n2"]) for (const name of ["Reply", "I have this", "Got it"]) expect(button(row(id), name)).toBeUndefined();
  expect(row("n1").querySelector(".inbox-said")?.textContent).toBe("Is 3 PM fine?");
});

it("tells a viewer of the workspace that its channel is only read, before anything is typed", async () => {
  contexts.value = JSON.parse(JSON.stringify(contexts.value).replace('"name":"Design","role":"member"', '"name":"Design","role":"viewer"'));
  const was = portal;
  portal = (method, path, body) => (path.includes("/conversations/") && !path.includes("/messages") ? { conversation: { ...conversation, scope: { kind: "workspace", id: "ws_1" } } } : was(method, path, body));
  await show(said("n1", "@{user:u} is 3 PM fine?", 10));
  act(() => must(button(row("n1"), "Reply")).click());
  await settle();
  expect(row("n1").querySelector('[role="alert"]')?.textContent).toBe("You can read this conversation but not write in it.");
  expect(must(row("n1").querySelector("textarea")).disabled).toBe(true);
});

it("shows what was said around it once Reply is pressed, and only then", async () => {
  const line = (id: string, seq: number, from: string, body: string) => ({ ...wrote, id, seq, from, body });
  const all = [line("ms_1", 9, "user:ana", "@{user:u} is 3 PM fine?"), line("ms_0", 8, "user:u", "I can do any day"), line("ms_2", 10, "user:ana", "Or 4")];
  const was = portal;
  portal = (method, path, body) => (method === "GET" && path.includes("/messages") ? { messages: all } : was(method, path, body));
  await show(said("n1", "@{user:u} is 3 PM fine?", 10));
  expect(calls.filter((c) => !c.path.endsWith("/tasks/given") && !c.path.endsWith("/conversations/questions"))).toEqual([]);
  act(() => must(button(row("n1"), "Reply")).click());
  await settle();
  const talk = must(row("n1").querySelector(".inbox-talk"));
  expect([...talk.children].map((l) => l.textContent)).toEqual(["You I can do any day", "Ana Diaz @you is 3 PM fine?", "Ana Diaz Or 4"]);
  expect(talk.querySelector("[aria-current]")?.textContent).toContain("is 3 PM fine?");
  expect(row("n1").querySelector(".inbox-said")).toBeNull();
  await press(must(row("n1").querySelector("textarea")), "Escape");
  expect(row("n1").querySelector(".inbox-talk")).toBeNull();
  expect(row("n1").querySelector(".inbox-said")?.textContent).toBe("Is 3 PM fine?");
});

it("writing in a row is only writing: letters, arrows and presses in the box do nothing else, and Shift+Enter is a new line", async () => {
  await show(said("n1", "hi", 20), given("n2", 10));
  row("n1").focus(); // the row given to them leads
  await press(row("n1"), "r");
  const field = must(row("n1").querySelector("textarea"));
  for (const key of ["m", "j", "ArrowDown", "Home"]) await press(field, key);
  act(() => { field.click(); });
  expect(document.activeElement).toBe(field);
  expect(row("n1").classList.contains("unread")).toBe(true);
  await write("n1", "Yes");
  expect((await press(field, "Enter", { shiftKey: true })).defaultPrevented).toBe(false);
  await press(field, "Enter", { isComposing: true });
  expect(posted("/messages")).toHaveLength(0);
});

it("Escape closes the box, not the inbox, and the words are there next time", async () => {
  await show(said("n1", "hi", 10));
  await press(row("n1"), "r");
  await write("n1", "Half a thought");
  await press(must(row("n1").querySelector("textarea")), "Escape");
  expect(inboxOpen.value).toBe(true);
  expect(row("n1").querySelector("textarea")).toBeNull();
  expect(document.activeElement).toBe(row("n1"));
  await press(row("n1"), "R");
  expect(row("n1").querySelector("textarea")?.value).toBe("Half a thought");
});

it("a reply that may have gone keeps its words, and the next try is the same message", async () => {
  await show(said("n1", "hi", 10));
  await press(row("n1"), "r");
  await write("n1", "Yes");
  const works = portal;
  portal = (m, p) => { if (m === "POST" && p.endsWith("/messages")) throw new HostError(502, { code: "unreachable", message: "The Portal did not answer." } as never); return works(m, p); };
  await press(must(row("n1").querySelector("textarea")), "Enter");
  expect(row("n1").textContent).toContain("Mini could not confirm that this was sent.");
  expect(row("n1").querySelector("textarea")?.value).toBe("Yes");
  expect(row("n1").classList.contains("unread")).toBe(true);
  portal = works;
  await press(must(row("n1").querySelector("textarea")), "Enter");
  const ids = posted("/messages").map((c) => c.body?.clientId);
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(1);
});

it("I have this tells whoever gave the task, and the keyboard goes on to the next row", async () => {
  await show(given("n1", 20), said("n2", "hi", 10));
  row("n1").focus();
  act(() => must(button(row("n1"), "I have this")).click());
  await settle();
  expect(posted("tasks/t_1/comments")).toEqual([{ method: "POST", path: "tasks/t_1/comments", body: { body: "I have this. @{ana}" } }]);
  expect(row("n1").textContent).toContain("You have this");
  expect(document.activeElement).toBe(row("n2"));
});

it("while an answer is on its way, a row the person went to keeps the keyboard, and one that focus only fell onto does not", async () => {
  for (const went of [false, true]) {
    let sent = () => {};
    const was = portal;
    portal = (method, path, body) => (method === "POST" && path.endsWith("/comments") ? new Promise((r) => { sent = () => r({}); }) : was(method, path, body));
    await show(given("n1", 30), said("n2", "hi", 20), { ...said("n3", "yes", 10), conversationId: "cv_3" } as OrgNotification);
    row("n1").focus();
    act(() => must(button(row("n1"), "I have this")).click());
    await settle();
    if (went) { row("n2").focus(); await press(row("n2"), "ArrowDown"); } else must(button(row("n3"), "Open")).focus();
    sent();
    await settle();
    expect(document.activeElement).toBe(row(went ? "n3" : "n2"));
    expect(must(panel().querySelector(".inbox")).hasAttribute("data-keys")).toBe(went);
    act(() => { inboxOpen.value = false; }); resetAnswersForTests(); portal = was;
  }
});

it("a task that went to somebody else is not taken", async () => {
  await show(given("n1", 10));
  portal = () => ({ task: { assignee: "user:zed", assigneeLabel: "Zed" }, comments: [] });
  act(() => must(button(row("n1"), "I have this")).click());
  await settle();
  expect(posted("comments")).toHaveLength(0);
  expect(row("n1").textContent).toContain("Zed has this task now.");
  expect(row("n1").classList.contains("unread")).toBe(true);
});

it("what was handed over in a comment is taken only while the task is still theirs", async () => {
  await show({ ...base, id: "n1", kind: "task", taskId: "t_1", commentId: "c_1", title: "Ship it", body: "Handed over to @{u}", createdAt: 10 } as unknown as OrgNotification);
  const over = { id: "c_1", author: { id: "ana", name: "Ana" }, body: "Handed over to @{u}", createdAt: 10 }, was = portal;
  let task = { assignee: "user:zed", assigneeLabel: "Zed" };
  portal = (m, p, b) => (p === "tasks/t_1/comments" && m === "GET" ? { comments: [over] } : p === "tasks/t_1" ? { task, comments: [over] } : was(m, p, b));
  act(() => must(button(row("n1"), "I have this")).click());
  await settle();
  expect(posted("comments")).toHaveLength(0);
  expect(row("n1").textContent).toContain("Zed has this now.");
  task = { assignee: "user:u", assigneeLabel: "U" };
  act(() => must(button(row("n1"), "I have this")).click());
  await settle();
  expect(posted("tasks/t_1/comments")).toHaveLength(1);
});

it("an item handed over is taken only while it is still theirs, and can be answered either way", async () => {
  const CANVAS = "dev.mini.canvas", ana = { id: "ana", name: "Ana" };
  const withWhom = (to: { id: string; name: string } | null) => { room.entries = [{ id: discussionEntryId(CANVAS, "plan"), seq: 1, by: "ana", at: 1, value: entryValue({ id: "", seq: 0, app: CANVAS, key: "plan", title: "The plan", conversation: "cv_1", count: 2, lastSeq: 2, lastAt: 1, last: ana, ...(to ? { with: { to, by: ana, at: 1 } } : {}) } as DiscussionEntry) }]; };
  for (const [to, says] of [[{ id: "zed", name: "Zed" }, "Zed has this now."], [null, "This is no longer with you."], [{ id: "u", name: "U" }, "You have this"]] as const) {
    resetDiscussionsForTests(); resetAnswersForTests(); calls = [];
    withWhom(to);
    await show({ ...said("n1", "@{user:u} over to you: the last page", 10), title: `comments:${CANVAS}:plan` } as OrgNotification);
    act(() => must(button(row("n1"), "I have this")).click());
    await settle();
    expect(row("n1").textContent).toContain(says);
    expect(posted("/messages")).toHaveLength(to?.id === "u" ? 1 : 0);
    if (to?.id === "u") break;
    await press(row("n1"), "r");
    await write("n1", "Zed knows more");
    await press(must(row("n1").querySelector("textarea")), "Enter");
    expect(posted("/messages")).toHaveLength(1);
    act(() => { inboxOpen.value = false; });
  }
});

const WANTED = { ...base, id: "n1", kind: "task", taskId: "t_1", commentId: "c_1", title: "Ship it", body: "Can I have this back? @{u}", createdAt: 10 } as unknown as OrgNotification;
/** A task whose giver asked for it back; `t.holder` is who has it. */
const askedBack = (fails: (method: string) => number = () => 0) => {
  const t = { holder: "u" }, asked = { id: "c_1", author: { id: "ana", name: "Ana" }, body: "Can I have this back? @{u}", createdAt: 10 };
  portal = (m, p, b) => {
    const status = fails(m);
    if (m === "PATCH" && status !== 403) t.holder = String(b?.assignee).slice(5);
    if (status) throw new HostError(status, { code: "x", message: "It did not work." } as never);
    return p === "tasks/t_1/comments" ? { comments: [asked] } : { task: { id: "t_1", assignee: `user:${t.holder}`, assigneeLabel: t.holder === "ana" ? "Ana" : "Zed" }, comments: [asked] };
  };
  return t;
};
const patched = () => calls.filter((c) => c.method === "PATCH");

it("a task somebody wants back goes to them with its note, and the keyboard goes on to the next row", async () => {
  askedBack();
  await show(WANTED, said("n2", "hi", 5));
  row("n1").focus();
  act(() => must(button(row("n1"), "Give back")).click());
  await settle();
  expect(patched()).toEqual([{ method: "PATCH", path: "tasks/t_1", body: { assignee: "user:ana", base: expect.objectContaining({ assignee: "user:u" }) } }]);
  expect(posted("tasks/t_1/comments")).toEqual([{ method: "POST", path: "tasks/t_1/comments", body: { body: "Giving this back. @{ana}", parentId: "c_1" } }]);
  expect(row("n1").textContent).toContain("Given back");
  expect(document.activeElement).toBe(row("n2"));
});

it("a task that went to somebody else is not given back", async () => {
  askedBack().holder = "zed";
  await show(WANTED);
  act(() => must(button(row("n1"), "Give back")).click());
  await settle();
  expect([...patched(), ...posted("comments")]).toHaveLength(0);
  expect(row("n1").textContent).toContain("Zed has this now.");
});

it("giving back is not done twice after a lost answer, and says when it was refused", async () => {
  let status = 403;
  askedBack((m) => (m === "PATCH" ? status : 0));
  await show(WANTED);
  const give = async () => { act(() => must(button(row("n1"), "Give back")).click()); await settle(); };
  await give();
  expect(row("n1").textContent).toContain("Not given back.");
  status = 504;
  await give();
  expect(row("n1").textContent).toContain("could not confirm");
  await give();
  expect(patched()).toHaveLength(2);
  expect(posted("tasks/t_1/comments")).toHaveLength(1);
  expect(row("n1").textContent).toContain("Given back");
});

it("a task somebody wants back can be kept, and they are told", async () => {
  askedBack();
  await show(WANTED);
  act(() => must(button(row("n1"), "I still have this")).click());
  await settle();
  expect(patched()).toHaveLength(0);
  expect(posted("tasks/t_1/comments")[0].body).toEqual({ body: "I have this. @{ana}", parentId: "c_1" });
  expect(row("n1").textContent).toContain("You have this");
});

it("Looks good answers a look somebody asked for, once, and the task stays where it is", async () => {
  const asked = (id: string, commentId: string) => ({ ...base, id, kind: "task", taskId: `t_${id}`, commentId, title: `Poster ${id}`, body: "Ready for review. @{u}\nThe second page", createdAt: 10 }) as OrgNotification;
  const ask = (id: string) => ({ id, author: { id: "ana", name: "Ana Diaz" }, body: "Ready for review. @{u}\nThe second page", createdAt: 10 });
  portal = (_m, path) => (path === "tasks/t_n1/comments" ? { comments: [ask("c_1")] } : path === "tasks/t_n2/comments" ? { comments: [ask("c_2"), { id: "c_3", author: { id: "u", name: "U" }, body: "Looks good. @{ana}", createdAt: 11 }] } : {});
  await show(asked("n1", "c_1"), asked("n2", "c_2"));
  expect(row("n1").textContent).toContain("wants you to look at");
  act(() => must(button(row("n1"), "Looks good")).click());
  await settle();
  const wrote = () => calls.filter((c) => c.method !== "GET" && !c.path.endsWith("/read"));
  expect(wrote()).toEqual([{ method: "POST", path: "tasks/t_n1/comments", body: { body: "Looks good. @{ana}", parentId: "c_1" } }]);
  expect(row("n1").textContent).toContain("Said it looks good");
  // Said on the board already: the row settles, and nothing is said twice.
  act(() => must(button(row("n2"), "Looks good")).click());
  await settle();
  expect(wrote()).toHaveLength(1);
  expect(row("n2").textContent).toContain("Said it looks good");
});

it("a reminder is answered under what it reminds of, and not at all in one press once that is gone", async () => {
  const again = (id: string, about: string) => ({ ...base, id, kind: "task", taskId: `t_${id}`, commentId: "c_9", title: `Poster ${id}`, body: `Still waiting for your ${about}. @{u}`, createdAt: 20 }) as OrgNotification;
  const by = (id: string, body: string, createdAt: number) => ({ id, author: { id: "ana", name: "Ana Diaz" }, body, createdAt });
  const look = by("c_9", "Still waiting for your look. @{u}", 20);
  portal = (_m, path) => path === "tasks/t_n1/comments" ? { comments: [by("c_1", "Ready for review. @{u}", 10), look] }
    : path === "tasks/t_n2/comments" ? { comments: [by("c_2", "Handed over to @{u}.", 10), by("c_9", "Still waiting for your answer. @{u}", 20)] }
    : path === "tasks/t_n3/comments" ? { comments: [look] } : { task: { assignee: "user:u", assigneeLabel: "U" } };
  await show(again("n1", "look"), again("n2", "answer"), again("n3", "look"));
  expect(row("n1").textContent).toContain("is still waiting for your look at");
  expect(row("n1").textContent).not.toContain("Still waiting for your look.");
  for (const [id, words] of [["n1", "Looks good"], ["n2", "I have this"], ["n3", "Looks good"]]) { act(() => must(button(row(id), words)).click()); await settle(); }
  expect(calls.filter((c) => c.method !== "GET" && !c.path.endsWith("/read"))).toEqual([
    { method: "POST", path: "tasks/t_n1/comments", body: { body: "Looks good. @{ana}", parentId: "c_1" } },
    { method: "POST", path: "tasks/t_n2/comments", body: { body: "I have this. @{ana}", parentId: "c_2" } },
  ]);
  expect(row("n3").textContent).toContain("What was asked is no longer on the task.");
});

it("How is this going? is answered in one press, or with what is in the way, while the task is the reader's", async () => {
  const asked = (id: string) => ({ ...base, id, kind: "task", taskId: `t_${id}`, commentId: "c_1", title: `Poster ${id}`, body: "@{u} How is this going?", createdAt: 10 }) as OrgNotification;
  const ask = { id: "c_1", author: { id: "ana", name: "Ana Diaz" }, body: "@{u} How is this going?", createdAt: 10 };
  portal = (_m, path) => path.endsWith("/board") ? { board: { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }] } }
    : path === "tasks/t_n4/comments" ? { comments: [ask, { id: "c_2", author: { id: "u", name: "U" }, body: "Nearly there", createdAt: 11 }] }
    : path.endsWith("/comments") ? { comments: [ask] }
    : { task: { assignee: path === "tasks/t_n3" ? "user:ben" : "user:u", assigneeLabel: path === "tasks/t_n3" ? "Ben" : "U", column: "doing" } };
  await show(asked("n1"), asked("n2"), asked("n3"), asked("n4"));
  const wrote = () => calls.filter((c) => c.method !== "GET" && !c.path.endsWith("/read"));
  act(() => must(button(row("n1"), "On track")).click());
  await settle();
  expect(wrote()).toEqual([{ method: "POST", path: "tasks/t_n1/comments", body: { body: "@{ana} On track.\nStatus: Doing", parentId: "c_1" } }]);
  expect(row("n1").textContent).toContain("Said it is on track");
  act(() => must(button(row("n2"), "Stuck…")).click());
  await settle();
  const box = must(row("n2").querySelector("textarea"));
  expect([box.getAttribute("aria-label"), document.activeElement]).toEqual(["What is in the way?", box]);
  expect(row("n2").textContent).toContain("Sent as “I'm stuck: …”. Ana Diaz is told.");
  act(() => { box.value = "Waiting for\nthe printer"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await press(box, "Enter");
  await settle();
  expect(wrote()[1]).toEqual({ method: "POST", path: "tasks/t_n2/comments", body: { body: "@{ana} I'm stuck: Waiting for the printer\nStatus: Doing", parentId: "c_1" } });
  expect(row("n2").textContent).toContain("Said what is in the way");
  // Somebody else has it by now: nothing is said in the reader's name.
  act(() => must(button(row("n3"), "On track")).click());
  await settle();
  expect(row("n3").textContent).toContain("Ben has this now.");
  // Answered on the board already: the row settles, and nothing is said twice.
  act(() => must(button(row("n4"), "On track")).click());
  await settle();
  expect(row("n4").textContent).toContain("Said it is on track");
  expect(wrote()).toHaveLength(2);
});

it("Got it leaves one thumbs up on the comment and writes nothing", async () => {
  const n = { ...WANTED, body: "@{u} the room is booked" } as OrgNotification, reactions: { emoji: string; userId: string }[] = [{ emoji: "👍", userId: "zed" }];
  let lost = true;
  portal = (m, _p, b) => {
    if (m !== "POST") return { comments: [{ id: "c_1", author: { id: "ana", name: "Ana" }, body: "@{u} the room is booked", createdAt: 10, thread: { parentId: null, reactions } }] };
    reactions.push({ emoji: String(b?.emoji), userId: "u" });
    if (lost) { lost = false; throw new HostError(504, { code: "timeout", message: "It took too long." } as never); }
    return {};
  };
  await show(n);
  const got = async () => { act(() => must(button(row("n1"), "Got it")).click()); await settle(); };
  await got();
  expect(row("n1").textContent).toContain("could not confirm");
  await got();
  expect(calls.filter((c) => c.method === "POST" && !c.path.endsWith("/read"))).toEqual([{ method: "POST", path: "tasks/t_1/comments/c_1/reactions", body: { emoji: "👍" } }]);
  expect(answerAt(inboxItems.value[0].key).done).toBe("Got it");
  expect(row("n1").classList.contains("unread")).toBe(false);
});

it("Got it on a message is a mark on it, and says so where the Portal keeps none", async () => {
  const was = portal;
  portal = () => { throw new HostError(404, { code: "not_found", message: "No." } as never); };
  await show(said("n1", "@{user:u} we meet at 3", 10));
  const got = async () => { act(() => must(button(row("n1"), "Got it")).click()); await settle(); };
  await got();
  expect(row("n1").textContent).toContain("Reply instead.");
  portal = was; calls = [];
  await got();
  expect(calls.filter((c) => c.method === "POST" && !c.path.endsWith("/read"))).toEqual([{ method: "POST", path: "orgs/org_1/conversations/cv_1/messages/ms_1/reactions", body: { emoji: "👍", on: true } }]);
  expect(answerAt(inboxItems.value[0].key).done).toBe("Got it");
});

it("a comment whose answer was lost is looked for before it is written again", async () => {
  await show(given("n1", 10));
  const works = portal;
  portal = (m, p) => { if (m === "POST" && p.endsWith("/comments")) throw new HostError(504, { code: "timeout", message: "It took too long." } as never); return works(m, p); };
  act(() => must(button(row("n1"), "I have this")).click());
  await settle();
  expect(row("n1").textContent).toContain("Sending it again never posts it twice.");
  portal = (m, p) => (p === "tasks/t_1/comments" ? { comments: [{ id: "c_9", author: { id: "u", name: "U" }, body: "I have this. @{ana}", createdAt: 11 }] } : works(m, p));
  act(() => must(button(row("n1"), "I have this")).click());
  await settle();
  expect(posted("tasks/t_1/comments")).toHaveLength(1);
  expect(answerAt(inboxItems.value[0].key).done).toBe("You have this");
});

it("a newer message does not take the box away, and stays unread after the reply", async () => {
  await show(said("n1", "First", 10));
  await press(row("n1"), "r");
  await write("n1", "Yes");
  act(() => { inboxItems.value = [...toItems("acct_1", "org_1", "Acme", [said("n2", "Second", 20)]), ...inboxItems.value]; });
  await settle();
  expect(row("n1").querySelector("textarea")?.value).toBe("Yes");
  await press(must(row("n1").querySelector("textarea")), "Enter");
  expect(row("n2").classList.contains("unread")).toBe(true);
  expect(row("n2").querySelector(".inbox-said")?.textContent).toBe("Second");
});
