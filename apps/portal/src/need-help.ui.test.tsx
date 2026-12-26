// @vitest-environment happy-dom
// "Where help is needed" on a project's Home, over a pretend portal: when it shows, how little it reads, and offering help.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { canHelpBody } from "@mini/briefs/handover";
import { forgetAnswers } from "@mini/briefs/answer-store";
import type { ProjectRow } from "./projects";
import type { OrgTask } from "./types";

const fx = vi.hoisted(() => ({ tasks: [] as unknown[], comments: {} as Record<string, unknown[]>, request: vi.fn(), toast: vi.fn(), role: "member" }));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), mini: { portal: { request: fx.request }, ui: {} } }));
vi.mock("./kitx", async (orig) => ({ ...(await orig<typeof import("./kitx")>()), toast: fx.toast }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", role: "member", isOperator: false, me: { user: { id: "me", name: "Asha" } }, nameOf: (id: string) => id, people: [],
  org: { id: "org_1", name: "Acme", workspaces: [{ id: "ws_1", name: "Eng", role: fx.role, projects: [{ id: "p1", name: "Launch", role: fx.role }] }] },
}) }));
const { NeedHelp } = await import("./sections/NeedHelp");
const { forgetSaid } = await import("./sections/GaveOut");
const { setAccount } = await import("./portal");

let sight: (() => void)[] = [];
vi.stubGlobal("IntersectionObserver", class {
  constructor(private cb: (all: { isIntersecting: boolean }[]) => void) {}
  observe() { sight.push(() => this.cb([{ isIntersecting: true }])); }
  disconnect() {}
});
const DAY = 86_400_000, root = document.body.appendChild(document.createElement("div")), open = vi.fn();
const project = { workspaceId: "ws_1", projectId: "p1", name: "Launch", status: "active" } as ProjectRow;
const task = (id: string, o: Partial<OrgTask> = {}) => ({ id, title: id, workspaceId: "ws_1", projectId: "p1", columnName: "Doing", updatedAt: Date.now() - DAY, commentCount: 1, assignee: "user:ben", assigneeLabel: "Ben", ...o }) as OrgTask;
let n = 0;
const said = (who: string, body: string, days = 1) => ({ id: `c${++n}`, author: { id: who.toLowerCase(), name: who }, body, createdAt: Date.now() - days * DAY });
const STUCK = "I'm stuck: no key, ask @{cy}\nStatus: Doing";
const reads = () => fx.request.mock.calls.filter((c) => c[1] === "GET" && String(c[2]).endsWith("/comments")).map((c) => String(c[2]).split("/")[2]);
const posts = () => fx.request.mock.calls.filter((c) => c[1] === "POST").map((c) => [c[2], c[3]]);
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const row = (id: string) => root.querySelector<HTMLElement>(`li[data-stuck="${id}"]`);
const offer = (id = "t1") => row(id)?.querySelector<HTMLButtonElement>(".pt-help-acts button");
const draw = async (p = project) => { await act(async () => { render(h(NeedHelp, { row: p, tasks: fx.tasks as OrgTask[], onOpen: open }), root); }); await settle(); };
const show = async (p = project) => { await draw(p); await act(async () => { for (const f of sight.splice(0)) f(); }); await settle(); };

beforeEach(() => {
  setAccount("acct"); forgetSaid(); forgetAnswers(); sight = []; fx.role = "member"; fx.tasks = [task("t1")]; fx.comments = { t1: [said("Ben", STUCK)] };
  fx.request.mockImplementation(async (_a: string, method: string, path: string, body?: { body: string }) => {
    const id = path.split("/")[2] ?? "";
    if (method === "GET" && path.endsWith("/comments")) return { comments: fx.comments[id] ?? [] };
    if (method === "GET") return { task: (fx.tasks as OrgTask[]).find((t) => t.id === id), comments: fx.comments[id] ?? [] };
    const c = said("Asha", body?.body ?? "", 0); c.author.id = "me";
    fx.comments[id] = [...(fx.comments[id] ?? []), c];
    return { comment: c };
  });
});
afterEach(() => { render(null, root); vi.clearAllMocks(); });

it("reads nothing before it is on screen, and shows nothing while nobody says that they are stuck", async () => {
  fx.comments = { t1: [said("Ben", "Nearly there")] };
  await draw();
  expect(reads()).toEqual([]);
  await show();
  expect(reads()).toEqual(["t1"]);
  expect(root.textContent).toBe("");
});

it("says nothing when the comments cannot be read, nor for a project that is over", async () => {
  fx.request.mockRejectedValue(new Error("offline"));
  await show();
  expect(root.textContent).toBe("");
  render(null, root); vi.clearAllMocks();
  await show({ ...project, status: "completed" });
  expect(reads()).toEqual([]);
});

it("shows the words, who and since when, and offers help once however often it is pressed", async () => {
  await show();
  expect(root.querySelector("h3")?.textContent).toBe("Where help is needed");
  expect(row("t1")?.textContent).toContain("Ben · stuck since yesterday");
  expect(row("t1")?.textContent).toContain("no key, ask ");
  expect(row("t1")?.textContent).not.toContain("@{");
  expect(root.textContent).toContain("“I can help” tells the person who has the task.");
  expect(offer()?.getAttribute("aria-label")).toBe("I can help with t1, tell Ben");
  const id = (fx.comments.t1 as { id: string }[])[0]?.id;
  await act(async () => { offer()?.focus(); offer()?.click(); offer()?.click(); });
  await settle();
  expect(posts()).toEqual([["/tasks/t1/comments", { body: canHelpBody("ben"), parentId: id }]]);
  expect(row("t1")?.textContent).toContain("You are helping");
  expect(document.activeElement?.textContent).toBe("You are helping");
  expect(offer()).toBeFalsy();
  // Read again because there is a new comment: once, and it still says so.
  fx.tasks = [task("t1", { commentCount: 2 })];
  await draw();
  expect(row("t1")?.textContent).toContain("You are helping");
  row("t1")?.querySelector("button")?.click();
  expect(open).toHaveBeenCalledWith(fx.tasks[0]);
});

it("lets a second person offer, and shows the holder who can help with nothing to press", async () => {
  fx.tasks = [task("t1"), task("t2", { assignee: "user:me", assigneeLabel: "Asha" })];
  const mine = said("Asha", STUCK); mine.author.id = "me";
  fx.comments = { t1: [said("Ben", STUCK, 2), said("Cy", canHelpBody("ben"))], t2: [mine, said("Cy", canHelpBody("me"), 0)] };
  await show();
  expect(row("t1")?.textContent).toContain("Cy is helping");
  expect(offer("t1")).toBeTruthy();
  expect(row("t2")?.textContent).toContain("You · stuck since yesterday");
  expect(row("t2")?.textContent).toContain("Cy can help");
  expect(offer("t2")).toBeFalsy();
});

it("lets a viewer read it and press nothing", async () => {
  fx.role = "viewer";
  await show();
  expect(row("t1")).not.toBeNull();
  expect(offer()).toBeFalsy();
  expect(root.textContent).not.toContain("I can help");
});

it("goes, and sends nothing, when the holder was on track again before the press", async () => {
  await show();
  fx.comments.t1 = [...(fx.comments.t1 ?? []), said("Ben", "On track.\nStatus: Doing", 0)];
  await act(async () => { offer()?.click(); });
  await settle();
  expect(posts()).toEqual([]);
  expect(root.textContent).toBe("");
  expect(fx.toast).toHaveBeenCalledWith("Ben is not stuck any more, so nothing was sent.");
});

it("says when it was refused and can be pressed again", async () => {
  await show();
  const before = fx.request.getMockImplementation();
  fx.request.mockImplementation(async (...a: unknown[]) => { if (a[1] === "POST") throw Object.assign(new Error("You can only read this board."), { status: 403, code: "forbidden" }); return before?.(...a); });
  await act(async () => { offer()?.click(); });
  await settle();
  expect(row("t1")?.querySelector('[role="alert"]')?.textContent).toMatch(/^Not sent\. /);
  expect(offer()).toBeTruthy();
});

it("shows five and the rest behind Show all", async () => {
  fx.tasks = Array.from({ length: 7 }, (_, i) => task(`t${i}`));
  fx.comments = Object.fromEntries((fx.tasks as OrgTask[]).map((t, i) => [t.id, [said("Ben", STUCK, i + 1)]]));
  await show();
  expect(root.querySelectorAll("li[data-stuck]")).toHaveLength(5);
  const all = [...root.querySelectorAll("button")].find((b) => b.textContent === "Show all (7)");
  await act(async () => { all?.click(); });
  expect(root.querySelectorAll("li[data-stuck]")).toHaveLength(7);
});
