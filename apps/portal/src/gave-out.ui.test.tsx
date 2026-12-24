// @vitest-environment happy-dom
// Home's "Work you gave out", over a pretend portal: what each row says, how few comments are read, and asking the person who has it.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { finishedBody, looksGoodBody, notYetBody, takeBody } from "@mini/briefs/handover";
import { MiniApiError } from "@mini/sdk";
import type { OrgTask } from "./types";

const fx = vi.hoisted(() => ({ tasks: [] as unknown[], comments: {} as Record<string, unknown[]>, request: vi.fn(), openView: vi.fn(), wsRole: "member" }));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), mini: { portal: { request: fx.request }, ui: { openView: fx.openView } } }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", role: "member", isOperator: false, me: { user: { id: "me", name: "Asha" } }, nameOf: (id: string) => id,
  org: { id: "org_1", name: "Acme", workspaces: [{ id: "ws_1", name: "Eng", role: fx.wsRole, projects: [{ id: "p1", name: "Launch", role: "" }] }] },
}) }));
const { GaveOut, forgetSaid } = await import("./sections/GaveOut");
const { setAccount } = await import("./portal");

// The list comes into view when the test says so.
let sight: (() => void)[] = [];
vi.stubGlobal("IntersectionObserver", class {
  constructor(private cb: (all: { isIntersecting: boolean }[]) => void) {}
  observe() { sight.push(() => this.cb([{ isIntersecting: true }])); }
  disconnect() {}
});

const DAY = 86_400_000, root = document.body.appendChild(document.createElement("div"));
const task = (id: string, o: Partial<OrgTask> = {}) => ({
  id, title: id, workspaceId: "ws_1", projectId: "p1", columnName: "Doing", updatedAt: Date.now() - 5 * DAY, commentCount: 1,
  assignedBy: "user:me", assignee: "user:ben", assigneeLabel: "Ben", scope: { workspace: { id: "ws_1", name: "Eng" }, project: { id: "p1", name: "Launch" } }, ...o,
});
const comment = (who: string, body: string, days = 1) => ({ id: `${who}${days}`, author: { id: who, name: who }, body, createdAt: Date.now() - days * DAY });
const reads = () => fx.request.mock.calls.filter((c) => c[1] === "GET" && String(c[2]).endsWith("/comments")).map((c) => String(c[2]).split("/")[2]);
const posts = () => fx.request.mock.calls.filter((c) => c[1] === "POST");
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const row = (id: string) => root.querySelector<HTMLElement>(`li[data-gave="${id}"]`);
const button = (name: string | RegExp, scope: ParentNode = root) => [...scope.querySelectorAll("button")].find((b) => { const n = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? n === name : name.test(n); });
const press = async (b: HTMLButtonElement | undefined) => { if (!b) throw new Error(`missing button in ${root.textContent}`); await act(async () => { b.click(); }); await settle(); };
const box = () => { const i = root.querySelector("input"); if (!i) throw new Error("no box"); return i; };
const portal = () => { const f = fx.request.getMockImplementation(); if (!f) throw new Error("no portal"); return f; };
const type = async (text: string) => { const i = box(); await act(async () => { i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const scrollTo = async () => { await act(async () => { for (const f of sight.splice(0)) f(); }); await settle(); };
const show = async () => { await act(async () => { render(h(GaveOut, { today: "2026-12-24" }), root); }); await settle(); await scrollTo(); };
const change = async () => { await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks"] } })); }); await settle(); };

beforeEach(() => {
  setAccount("acct"); forgetSaid(); sight = []; fx.wsRole = "member"; fx.tasks = []; fx.comments = {};
  fx.request.mockImplementation(async (_a: string, method: string, path: string, body?: { body: string }) => {
    if (path.startsWith("/orgs/")) return { tasks: fx.tasks };
    const id = path.split("/")[2] ?? "";
    if (method === "GET") return { comments: fx.comments[id] ?? [] };
    return { comment: { id: "new", author: { id: "me", name: "Asha" }, body: body?.body, createdAt: Date.now() } };
  });
});
afterEach(() => { render(null, root); vi.clearAllMocks(); });

it("says nothing at all when nothing was given out, and when the list cannot be read", async () => {
  fx.tasks = [task("mine", { assignee: "user:me" as never })];
  await show();
  expect(root.textContent).toBe("");
  render(null, root);
  fx.request.mockRejectedValue(new Error("offline"));
  await change();
  await show();
  expect(root.textContent).toBe("");
});

it("shows five rows and the rest behind Show all, reads the comments of those five, and reads none again until a task changes", async () => {
  fx.tasks = [...Array.from({ length: 7 }, (_, i) => task(`t${i}`, { updatedAt: Date.now() - (10 - i) * DAY })), task("t7", { commentCount: 0, due: "2026-12-20" })];
  fx.comments = { t0: [comment("ben", takeBody("me"), 2)] };
  await show();
  expect(root.querySelector("h3")?.textContent).toBe("Work you gave out");
  expect(root.querySelectorAll("li[data-gave]")).toHaveLength(5);
  // The task without a comment is late, so it is first, and it costs no read.
  expect(reads().sort()).toEqual(["t0", "t1", "t2", "t3"]);
  expect(row("t0")?.textContent).toContain("Ben has this");
  expect(row("t7")?.textContent).toContain("4 days overdue");
  await press(button("Show all (8)"));
  expect(root.querySelectorAll("li[data-gave]")).toHaveLength(8);
  expect(reads()).toHaveLength(4);
  await change();
  expect(reads()).toHaveLength(4);
  // A comment alone does not touch the task's time; its count says there is something to read.
  fx.tasks = fx.tasks.map((t) => ((t as OrgTask).id === "t1" ? { ...(t as OrgTask), commentCount: 2 } : t));
  fx.comments.t1 = [comment("ben", takeBody("me"), 0)];
  await change();
  expect(reads()).toHaveLength(5);
  expect(row("t1")?.textContent).toContain("Ben has this");
  await press(button(/^t3\. Ben/));
  expect(fx.openView.mock.calls[0]?.[0]).toMatchObject({ params: { task: "t3", project: "p1" } });
});

it("reads no comments before the list is on screen", async () => {
  fx.tasks = [task("t1")];
  await act(async () => { render(h(GaveOut, { today: "2026-12-24" }), root); });
  await settle();
  expect(row("t1")).not.toBeNull();
  expect(reads()).toEqual([]);
  await scrollTo();
  expect(reads()).toEqual(["t1"]);
});

it("asks the person who has it once, however often Send is pressed, and then says so", async () => {
  fx.tasks = [task("t1")];
  await show();
  await press(button("Ask how it is going: t1"));
  expect(box().value).toBe("");
  expect(root.textContent).toContain("Ask Ben");
  expect(root.textContent).toContain("Ben is told");
  expect(button("Send to Ben")?.disabled).toBe(true);
  await type("  Need a hand? ");
  const send = button("Send to Ben");
  await act(async () => { send?.click(); send?.click(); });
  await settle();
  expect(posts()).toEqual([["acct", "POST", "/tasks/t1/comments", { body: "@{ben} Need a hand?" }]]);
  expect(root.querySelector("input")).toBeNull();
  expect(row("t1")?.textContent).toContain("You asked today. No answer yet");
  expect(button(/^Ask how/)).toBeUndefined();
});

it("keeps the words when the portal refuses or does not answer, and says which it was", async () => {
  fx.tasks = [task("t1")];
  await show();
  await press(button(/^Ask how/));
  await type("Any news?");
  const answer = portal();
  const failWith = (e: Error) => fx.request.mockImplementation(async (...a: unknown[]) => { if (a[1] === "POST") throw e; return answer(...a); });
  failWith(Object.assign(new MiniApiError("forbidden", "no"), { status: 403 }));
  await press(button("Send to Ben"));
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("Ben was not asked. You can no longer comment on this task.");
  expect(root.querySelector("input")?.value).toBe("Any news?");
  failWith(new Error("socket closed"));
  await press(button("Send to Ben"));
  expect(root.querySelector('[role="alert"]')?.textContent).toContain("could not confirm that this was sent");
  expect(root.querySelector("input")?.value).toBe("Any news?");
  expect(row("t1")?.textContent).not.toContain("You asked");
});

it("gives the keyboard back to the words when they were not sent", async () => {
  fx.tasks = [task("t1")];
  await show();
  await press(button(/^Ask how/));
  await type("Any news?");
  const answer = portal();
  let fail = () => {};
  fx.request.mockImplementation((...a: unknown[]) => (a[1] === "POST" ? new Promise((_, no) => { fail = () => no(new Error("socket closed")); }) : answer(...a)));
  await press(button("Send to Ben"));
  // As a browser does: a field that is turned off loses the keyboard (happy-dom leaves it there).
  expect(box().disabled).toBe(true);
  box().removeAttribute("disabled"); box().blur(); box().setAttribute("disabled", "");
  await act(async () => { fail(); });
  await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
  expect(root.querySelector('[role="alert"]')).not.toBeNull();
  expect(document.activeElement).toBe(box());
});

it("offers no question to someone who may only look", async () => {
  fx.tasks = [task("t1")];
  fx.wsRole = "viewer";
  await show();
  expect(row("t1")).not.toBeNull();
  expect(button(/^Ask how/)).toBeUndefined();
});

it("keeps what is being typed when the task moves on meanwhile, and does not show an older answer over a newer one", async () => {
  fx.tasks = [task("t1")];
  let late: (v: unknown) => void = () => {};
  const answer = portal();
  let first = true;
  fx.request.mockImplementation((...a: unknown[]) => {
    if (String(a[2]).endsWith("/comments") && first) { first = false; return new Promise((ok) => { late = ok; }); }
    return answer(...a);
  });
  await show();
  await press(button(/^Ask how/));
  await type("Half a sent");
  fx.tasks = [task("t1", { columnName: "Done", done: true, updatedAt: Date.now(), commentCount: 2 })];
  fx.comments.t1 = [comment("ben", "Finished. @{me}\nLive since noon", 0)];
  await change();
  await act(async () => { late({ comments: [comment("ben", "Finished. @{me}\nOld words", 0)] }); });
  await settle();
  expect(root.textContent).toContain("Finished lately");
  expect(row("t1")?.textContent).toContain("Ben: Live since noon");
  expect(root.querySelector("input")?.value).toBe("Half a sent");
});

it("says that finished work waits to be looked over, until it is answered, and opens the task for it", async () => {
  const done = { done: true, columnName: "Done", updatedAt: Date.now() - DAY };
  fx.tasks = [task("waits", done), task("bare", done), task("good", done), task("told", done), task("back")];
  const note = comment("ben", finishedBody(["me"], "Two images"), 2);
  fx.comments = { waits: [note], bare: [comment("ben", finishedBody(["me"]), 2)], good: [note, comment("me", looksGoodBody("ben"))], told: [comment("ben", "Here it is")], back: [note, comment("me", notYetBody("ben", "The caption"), 1)] };
  await show();
  expect(row("waits")?.textContent).toContain("Finished. Look it over");
  expect(row("waits")?.textContent).toContain("Ben: Two images");
  expect(row("bare")?.textContent).toContain("Finished. Look it over");
  expect(row("good")?.textContent).toContain("You said that it looks good");
  expect(row("good")?.textContent).not.toContain("Look it over");
  expect(row("told")?.textContent).not.toContain("Look it over");
  expect(row("back")?.textContent).toContain("You said what is missing yesterday");
  await press(button("Look it over: waits"));
  expect(fx.openView.mock.calls[0]?.[0]).toMatchObject({ params: { task: "waits" } });
  // Somebody who may only read there is not asked for a word they cannot give.
  render(null, root); fx.wsRole = "viewer";
  await show();
  expect(root.textContent).not.toContain("Look it over");
});
