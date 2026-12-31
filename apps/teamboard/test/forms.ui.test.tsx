// @vitest-environment happy-dom
// Request forms on the real shared board with real rooms: the window is Ana's, then Asha's or a view-only person's.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetAnswers } from "@mini/briefs/answer-store";
import { parseItemLink } from "@mini/types/itemLink";
import type { Ctx, Task } from "../src/core";
import type { FormEntry } from "../src/forms";
import { linkOf, stored } from "../src/linkedWork";
import { followNet } from "./followNet";
import { device, teamNet, teamScope } from "./team";

const h = vi.hoisted(() => ({ request: vi.fn(), fresh: vi.fn(), schedule: null as object | null, collab: undefined as unknown, messages: undefined as unknown, who: vi.fn(), toast: vi.fn(), toastError: vi.fn(), command: new Set<(c: unknown) => void>(), shared: new Set<(key: string) => void>(), params: undefined as unknown }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main", get params() { return h.params; } }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  get collab() { return h.collab && Object.assign(h.collab, { who: h.who }); }, get messages() { return h.messages; },
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {} }, call: async () => h.schedule ?? {}, cap: async () => ({ actions: [{ id: "schedule.events.list.v1" }] }), ui: { toast: h.toast, toastError: h.toastError, openView() {} },
  on: (name: string, cb: (c: unknown) => void) => { if (name === "command") h.command.add(cb); return () => { h.command.delete(cb); }; },
  shared: { onOpen: (cb: (key: string) => void) => { h.shared.add(cb); return () => { h.shared.delete(cb); }; } },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: h.fresh,
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";
import { dayString } from "../src/core";
import { addDays } from "../src/plan";
import { forgetAway } from "../src/useAway";

const ANA = { id: "ana", name: "Ana" }, ASHA = { id: "asha", name: "Asha" }, PRIYA = { id: "priya", name: "Priya" };
const FORMS = "board.forms", REQUESTS = "board.requests", ID = "form.design-1", SHARED: Ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const DESIGN: FormEntry = { v: 1, name: "Design request", about: "For anything that needs a designer", asks: [{ id: "q1", kind: "line", label: "What do you need?", need: true }, { id: "q2", kind: "choice", label: "How big?", need: true, choices: ["Small", "Large"] }, { id: "q3", kind: "text", label: "What is it for?" }], give: PRIYA, by: ASHA, at: 5 };
const root = document.body.appendChild(document.createElement("div"));
let net = teamNet(), portal = followNet(), me = ANA, canWrite = true, mayDelete = false, gone: Task[] = [], tasks: Task[] = [], fields: unknown[] = [], failing: Error | null = null, /** The next comment is written, and its answer never comes. */ lost = false, left: typeof ANA | null = null, comments: { id: string; taskId: string; author: typeof ANA; via: null; body: string; createdAt: number }[] = [];
const open: { close(): void }[] = [];
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 1, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 10, commentCount: 0, ...o,
});

beforeEach(() => {
  h.schedule = null; forgetAway(); forgetAnswers(); net = teamNet(); portal = followNet(); me = ANA; canWrite = true; mayDelete = false; gone = []; failing = null; lost = false; left = null; comments = []; fields = []; h.command.clear(); h.shared.clear(); h.params = undefined;
  tasks = [task("a")];
  // The comments of a task are read past the cache.
  h.fresh.mockImplementation(async (_method: string, path: string) => { const id = /tasks\/([^/]+)\/comments/.exec(path)?.[1]; return id ? { comments: comments.filter((c) => c.taskId === id) } : {}; });
  h.collab = device(net, teamScope(ANA)); h.messages = portal.api("ana");
  h.request.mockImplementation(async (_a: string, method: string, path: string, body?: Record<string, unknown>) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true, fields,
        columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], doneColumn: "done" },
      tasks, people: [ANA, ASHA, PRIYA].filter((p) => p !== left).map((p) => ({ ...p, email: `${p.id}@x.test`, role: "member" })), can: { write: canWrite, delete: mayDelete, restore: true, columns: false },
    };
    const review = /tasks\/([^/]+)\/deletion-review$/.exec(path)?.[1], back = /tasks\/([^/]+)\/restore$/.exec(path)?.[1];
    if (review && method === "GET") return { taskId: review, title: tasks.find((t) => t.id === review)?.title, commentCount: 0, reviewedDeletion: "a".repeat(64) };
    if (review) { gone = [...gone, ...tasks.filter((t) => t.id === review)]; tasks = tasks.filter((t) => t.id !== review); return { ok: true }; }
    if (back) { const t = gone.find((x) => x.id === back); if (t) tasks = [...tasks, t]; return { task: t }; }
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: me };
    const moved = method === "POST" ? /tasks\/([^/]+)\/move$/.exec(path)?.[1] : undefined;
    if (moved) { tasks = tasks.map((t) => (t.id === moved ? { ...t, column: String((body as { column: string }).column), updatedAt: t.updatedAt + 1 } : t)); return { task: tasks.find((t) => t.id === moved) }; }
    const patched = method === "PATCH" ? /(?:^|\/)tasks\/([^/]+)$/.exec(path)?.[1] : undefined;
    if (patched) {
      if (failing) throw failing;
      const { base: _base, ...rest } = body as { assignee?: string | null; base?: unknown }, { assignee } = rest;
      if (assignee === undefined || "column" in rest) { tasks = tasks.map((t) => (t.id === patched ? { ...t, ...(rest as Partial<Task>), updatedAt: Date.now() } : t)); return { task: tasks.find((t) => t.id === patched) }; }
      const who = [ANA, ASHA, PRIYA].find((p) => `user:${p.id}` === assignee);
      tasks = tasks.map((t) => (t.id === patched ? { ...t, assignee: assignee as Task["assignee"], assigneeLabel: who?.name ?? null, updatedAt: t.updatedAt + 1 } : t));
      return { task: tasks.find((t) => t.id === patched) };
    }
    const talk = /tasks\/([^/]+)\/comments$/.exec(path)?.[1], one = method === "GET" ? /(?:^|\/)tasks\/([^/]+)$/.exec(path)?.[1] : undefined;
    if (talk && method === "POST") { const c = { id: `c${comments.length + 1}`, taskId: talk, author: me, via: null, body: String((body as { body: string }).body), createdAt: Date.now() }; comments = [...comments, c]; tasks = tasks.map((t) => (t.id === talk ? { ...t, commentCount: t.commentCount + 1 } : t)); if (lost) { lost = false; throw Object.assign(new Error("Timed out"), { status: 408 }); } return { comment: c }; }
    if (talk) return { comments: comments.filter((c) => c.taskId === talk) };
    if (one) return { task: tasks.find((t) => t.id === one), comments: comments.filter((c) => c.taskId === one) };
    if (method === "POST" && path.endsWith("/tasks")) {
      if (failing) throw failing;
      const made = task(`n${tasks.length}`, { ...(body as Partial<Task>), createdBy: me, order: 9 });
      tasks = [...tasks, made];
      return { task: made };
    }
    return path.includes("/milestones") ? { milestones: [] } : {};
  });
});
afterEach(async () => { for (const r of open.splice(0)) r.close(); await act(() => render(null, root)); h.request.mockReset(); h.toast.mockReset(); h.toastError.mockReset(); h.who.mockReset(); });

const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { await act(async () => render(<Board ctx={SHARED} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); };
const as = async (who: typeof ANA, role: "member" | "viewer" = "member") => { await act(() => render(null, root)); me = who; canWrite = role === "member"; h.collab = device(net, teamScope(who, role)); h.messages = portal.api(who.id); await mount(); };
const keep = async (o: Partial<FormEntry> = {}, id = ID) => { const r = await device(net, teamScope(ASHA)).room<FormEntry>(FORMS); open.push(r); await act(async () => { await r.update(id, { ...DESIGN, ...o }); }); await settle(); return r; };
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("not there"); await act(async () => { (el as HTMLElement).focus(); (el as HTMLElement).click(); }); await settle(); };
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const labelled = (label: string) => document.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const row = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.startsWith(text));
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const field = (label: string) => { const l = [...document.querySelectorAll("label")].find((x) => x.textContent?.startsWith(label)); const el = l?.htmlFor ? document.getElementById(l.htmlFor) : l?.querySelector("input"); if (!el) throw new Error(`no field ${label}`); return el as HTMLInputElement; };
const type = async (label: string, value: string) => { const el = field(label); await act(async () => { el.value = value; el.dispatchEvent(new InputEvent("input", { bubbles: true })); }); await settle(); };
const choose = async (el: HTMLElement | null, value: string) => { if (!el) throw new Error("no list"); await act(async () => { (el as HTMLSelectElement).value = value; el.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };
const pick = async (text: string) => { const el = [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((x) => x.value === text); await press(el); };
const menu = async () => { await press(labelled("More")); if (!row("Request forms")) await press(row("Set up this board")); await press(row("Request forms")); await vi.waitFor(() => expect(dialog()).toBeTruthy()); await settle(); };
const undo = async () => { await act(async () => { for (const cb of [...h.command]) cb({ name: "toast.action", args: { action: "Undo" } }); }); await settle(); };
const made = () => h.request.mock.calls.filter((c) => c[1] === "POST" && String(c[2]).endsWith("/tasks")).map((c) => c[3] as Record<string, unknown>);

it("makes a form with a few questions, for everyone on the board", async () => {
  await mount();
  expect(button("Make a request")).toBeUndefined();
  await menu();
  expect(dialog()?.textContent).toContain("No request forms yet");
  await press(button("Make a form"));
  await press(button("Save form"));
  expect(dialog()?.textContent).toContain("Give the form a name.");
  await type("Name", "Design request");
  await press(button("Add a question"));
  expect(document.activeElement).toBe(field("Question 2"));
  await type("Question 2", "How big?");
  await choose(labelled("Kind of answer for question 2"), "choice");
  await press(button("Save form"));
  expect(dialog()?.textContent).toContain("Give at least two choices");
  expect(document.activeElement).toBe(field("Choices"));
  await type("Choices", "Small\nLarge");
  await press(field("Needs an answer")); await press(field("Show the answer on the card"));
  await press(button("Where requests go") ?? [...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Where requests go")));
  await choose(field("Give them to"), "priya");
  await press(button("Save form"));
  expect(Object.values(net.stored(FORMS))).toMatchObject([{ name: "Design request", by: ANA, give: PRIYA, asks: [{ label: "What do you need?", need: true }, { label: "How big?", kind: "choice", need: true, tag: true, choices: ["Small", "Large"] }] }]);
  expect(dialog()?.textContent).toContain("Design request");
  await press(button("Close"));
  expect(button("Make a request")).toBeTruthy();
});

it("starts a form from a ready-made one, until something of your own is in it", async () => {
  await mount(); await menu(); await press(button("Make a form"));
  expect(document.activeElement).toBe(field("Name"));
  await press(button("Design request")); await press(button("Something is broken"));
  expect([field("Name").value, field("Question 1").value, field("Choices").value.split("\n").length]).toEqual(["Something is broken", "What is broken?", 3]);
  await type("Name", "Report a problem");
  expect(labelled("Start from a ready-made form")).toBeNull();
  await press(button("Save form"));
  expect(Object.values(net.stored(FORMS))).toMatchObject([{ name: "Report a problem", asks: [{ kind: "line", need: true }, { kind: "text", need: true }, { kind: "choice", need: true }, { kind: "line" }] }]);
});

it("marks what was asked for with a form, says who asked, and shows only those", async () => {
  await mount(); await keep(); await press(button("Make a request"));
  await press([...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Design request")));
  await type("What do you need?", "A logo"); await pick("Small"); await press(button("Send request")); await press(button("Done"));
  const cards = () => [...root.querySelectorAll<HTMLElement>("[data-task]")].map((c) => c.dataset.task);
  expect(root.querySelector('[data-task="n1"]')?.textContent).toContain("Asked by Ana with “Design request”");
  expect(root.querySelector('[data-task="a"]')?.textContent).not.toContain("Asked by");
  if (!button("Requests1")) await press(button("Filters"));
  await press(button("Requests1"));
  expect(cards()).toEqual(["n1"]);
  await press(button("Clear filters"));
  expect(cards()).toEqual(["a", "n1"]);
  await press(root.querySelector('[data-task="n1"]'));
  await vi.waitFor(() => expect(labelled("About this task")?.textContent).toContain("Asked by Ana with “Design request”"));
  expect(labelled("About this task")?.textContent).not.toContain("Created by");
});

it("moves and removes questions without losing the keyboard, and leaves the first where it is", async () => {
  await mount(); await keep(); await menu();
  await press(labelled("More for Design request")); await press(row("Change this form"));
  expect(labelled("Move question 2 up")?.hasAttribute("disabled")).toBe(true);
  const placed = document.querySelector('.rf > .sr-only[role="status"]');
  expect(placed?.textContent).toBe("");
  await press(labelled("Move question 3 up"));
  expect(placed?.textContent).toMatch(/^“What is it for\?” is 2 of \d now\.$/);
  expect(field("Question 2").value).toBe("What is it for?");
  await press(labelled("Remove question 2"));
  expect([field("Question 2").value, document.activeElement === field("Question 2")]).toEqual(["How big?", true]);
  await press(button("Save changes"));
  expect(Object.values(net.stored(FORMS))).toMatchObject([{ asks: [{ id: "q1" }, { id: "q2" }], by: ANA }]);
});

it("makes a task of the answers, that whoever asked follows until it is done", async () => {
  await mount(); await keep();
  await press(button("Make a request"));
  await vi.waitFor(() => expect(dialog()?.textContent).toContain("Design request"));
  await press([...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Design request")));
  expect(dialog()?.textContent).toContain("It goes to To do and Priya gets it. Everyone who can open the Launch board will see your answers, guests and view-only people included.");
  expect(document.activeElement).toBe(field("What do you need?"));
  await press(button("See who that is"));
  expect(h.who).toHaveBeenCalledWith({ item: "Design request" });
  await press(button("Send request"));
  expect(made()).toEqual([]);
  expect(dialog()?.textContent).toContain("This one needs an answer.");
  await vi.waitFor(() => expect(document.activeElement).toBe(field("What do you need?")));
  await type("What do you need?", "A logo for the launch");
  await pick("Small");
  await press(button("Send request"));
  expect(made()).toEqual([{ clientId: expect.any(String), title: "A logo for the launch", notes: "How big?\nSmall\n\nAsked with the form “Design request”.", column: "todo", assignee: "user:priya" }]);
  expect(dialog()?.textContent).toContain("Your request is on the board");
  expect(Object.values(net.stored(REQUESTS))).toMatchObject([{ task: "n1", person: "ana", form: { id: ID, name: "Design request" } }]);
  expect(Object.keys(net.stored("board.follows"))).toEqual(["f:n1:ana"]);
  await press(button("Done"));
  await press(button("Make a request"));
  expect(dialog()?.textContent).toMatch(/Your requests.*A logo for the launch.*Design request.*To do/);
  expect(dialog()?.textContent).toContain("1 open");
});

it("says that whoever gets it is away before it is sent, and gives it to the one who covers only when the person chooses so", async () => {
  const today = dayString(new Date());
  h.schedule = { events: [], away: [{ person: "Priya", id: "priya", from: today, to: addDays(today, 3), cover: "Asha", coverId: "asha" }], truncated: false };
  await mount(); await keep(); await press(button("Make a request"));
  const fill = async () => { await press([...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Design request"))); await type("What do you need?", "A logo"); await pick("Small"); };
  await fill();
  expect(dialog()?.querySelector(".rf-away")?.textContent).toMatch(/^Priya is away through .+\. Asha covers\.Choose Asha instead$/);
  await press(labelled("Choose Asha, who covers for Priya"));
  expect(dialog()?.textContent).toContain("Asha covers for Priya, who is away.");
  expect(dialog()?.textContent).toContain("It goes to To do and Asha gets it.");
  expect(document.activeElement?.textContent).toBe("Asha covers for Priya, who is away.");
  await press(button("Choose Priya again"));
  expect(dialog()?.textContent).toContain("Priya gets it");
  expect(made()).toEqual([]);
  await press(button("Send request"));
  await press(button("Ask for something else")); await fill();
  await press(labelled("Choose Asha, who covers for Priya")); await press(button("Send request"));
  expect(made().map((t) => t.assignee)).toEqual(["user:priya", "user:asha"]);
});

it("gives it back to whom the form names when the one who covers does not cover on the day it is due, and says so", async () => {
  const today = dayString(new Date()), back = addDays(today, 10);
  h.schedule = { events: [], away: [{ person: "Priya", id: "priya", from: today, to: addDays(today, 3), cover: "Asha", coverId: "asha" }], truncated: false };
  await mount(); await keep({ asks: [...DESIGN.asks, { id: "q4", kind: "due", label: "When do you need it?" }] }); await press(button("Make a request"));
  await press([...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Design request"))); await type("What do you need?", "A logo"); await pick("Small");
  await press(labelled("Choose Asha, who covers for Priya"));
  expect(dialog()?.textContent).toContain("Asha gets it");
  await type("When do you need it?", back);
  expect(dialog()?.textContent).toContain("It goes to To do and Priya gets it.");
  expect(dialog()?.querySelector(".rf-away")?.textContent).toBe("Priya gets it, not Asha. Priya is not away then.");
  // A day on which Priya is away again: the choice still stands.
  await type("When do you need it?", addDays(today, 1));
  expect(dialog()?.textContent).toContain("Asha covers for Priya, who is away.");
  await type("When do you need it?", back); await press(button("Send request"));
  expect(made()).toMatchObject([{ assignee: "user:priya", due: back }]);
});

it("keeps the answers when the task could not be made, and says why", async () => {
  await mount(); await keep(); await menu();
  failing = Object.assign(new Error("Too many tasks."), { status: 422 });
  await press([...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Design request")));
  await type("What do you need?", "A logo"); await pick("Large"); await press(button("Send request"));
  expect(dialog()?.textContent).toContain("Too many tasks.");
  expect(field("What do you need?").value).toBe("A logo");
  failing = null;
  await press(button("Send request"));
  expect(dialog()?.textContent).toContain("Your request is on the board");
});

/** A task Ana asked for, that Priya has, with a note linked to it. */
const asked = async (o: Partial<Task> = {}) => {
  tasks = [task("a"), task("r1", { title: "A logo", createdBy: ANA, assignee: "user:priya" as Task["assignee"], assigneeLabel: "Priya", assignedBy: "user:asha", notes: "Asked with the form “Design request”.", updatedAt: Date.now(), ...o } as Partial<Task>)];
  const mine = await device(net, teamScope(ANA)).room<unknown>(REQUESTS), work = await device(net, teamScope(PRIYA)).room<unknown>("board.work"); open.push(mine, work);
  await mine.update("r:r1", { t: "request", v: 1, task: "r1", person: "ana", form: { id: ID, name: "Design request" }, at: Date.now() });
  const link = linkOf("r1", { from: "notes", title: "Logo sketches", back: { noteId: "sketches" } }, 5);
  if (link) await work.update(link.key, stored(link));
};
const asks = async () => { await press(button("Make a request")); await vi.waitFor(() => expect(dialog()?.textContent).toContain("Your requests")); await settle(); };

it("says under “Your requests” who has it, when it is due and what was made for it", async () => {
  await asked({ due: "2030-01-05" }); await mount(); await keep(); await asks();
  expect(dialog()?.textContent).toMatch(/A logo.*Design request.*Priya has it · due .*5 Jan|A logo.*Design request.*Priya has it · due .*Jan 5/);
  expect(dialog()?.textContent).not.toContain("Is this what you needed?");
  expect(document.querySelector('[aria-label="Made for “A logo”"]')?.textContent).toContain("Logo sketches");
});

it("asks whoever asked for it whether it is what they needed, in the list, and says what came of it", async () => {
  await asked({ column: "done" }); await mount(); await keep(); await asks();
  await vi.waitFor(() => expect(dialog()?.textContent).toContain("Is this what you needed?"));
  await press(button("Not quite…"));
  expect(document.activeElement).toBe(field("What is missing?"));
  expect(dialog()?.textContent).toContain("The task is opened again and Priya is told. Everyone on that board can read it.");
  await type("What is missing?", "It needs a dark version");
  // Escape closes the box and keeps the words; the list stays.
  await act(async () => { field("What is missing?").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle();
  expect(dialog()?.textContent).toContain("Your requests");
  await press(button("Not quite…"));
  expect(field("What is missing?").value).toBe("It needs a dark version");
  await press(button("Send it back"));
  expect(comments.map((c) => c.body)).toEqual(["Not finished yet. @{priya}\nIt needs a dark version"]);
  expect(tasks.find((t) => t.id === "r1")).toMatchObject({ column: "doing", assignee: "user:priya" });
  await vi.waitFor(() => expect(dialog()?.textContent).toContain("You said what is missing: It needs a dark version"));
  // Finished again: it is asked again, and one press settles it.
  tasks = tasks.map((t) => (t.id === "r1" ? { ...t, column: "done", updatedAt: Date.now() + 5 } : t));
  comments = [...comments, { id: "c9", taskId: "r1", author: PRIYA, via: null, body: "Finished. @{ana}\nWith a dark one.\nLinked: Logo sketches", createdAt: Date.now() + 5 }];
  await as(ANA); await asks();
  await vi.waitFor(() => expect(dialog()?.textContent).toContain("With a dark one."));
  expect(dialog()?.textContent).not.toContain("Linked: Logo sketches");
  await press(button("This is it"));
  expect(comments.at(-1)?.body).toBe("Looks good. @{priya}");
  await vi.waitFor(() => expect(dialog()?.textContent).toContain("You said that this is it"));
  expect(button("This is it")).toBeUndefined();
});

it("shows an answer that arrived though nobody heard so, in place of buttons that do nothing", async () => {
  await asked({ column: "done" }); await mount(); await keep(); await asks();
  await vi.waitFor(() => expect(button("This is it")).toBeTruthy());
  lost = true;
  await press(button("This is it"));
  if (button("Check again")) await press(button("Check again"));
  await vi.waitFor(() => expect(dialog()?.textContent).toContain("You said that this is it"));
  expect([button("This is it"), button("Check again")]).toEqual([undefined, undefined]);
  expect(comments).toHaveLength(1);
});

it("keeps what waits for an answer in the list, however many newer ones are done", async () => {
  await asked({ column: "done" });
  const r = open.at(-2) as unknown as { update(id: string, v: unknown): Promise<unknown> }, newer = ["r2", "r3", "r4", "r5", "r6", "r7"];
  for (const [i, id] of newer.entries()) {
    tasks = [...tasks, task(id, { title: `Icon ${id}`, column: "done", createdBy: ANA, updatedAt: Date.now(), commentCount: 1 })];
    comments = [...comments, { id: `old${i}`, taskId: id, author: ANA, via: null, body: "Looks good.", createdAt: Date.now() }];
    await r.update(`r:${id}`, { t: "request", v: 1, task: id, person: "ana", form: { id: ID, name: "Design request" }, at: Date.now() + 1000 * (i + 1) });
  }
  await mount(); await keep(); await asks();
  await vi.waitFor(() => expect(dialog()?.textContent).toContain("Is this what you needed?"));
  const shown = () => ["A logo", ...newer.map((id) => `Icon ${id}`)].filter((t) => dialog()?.textContent?.includes(t));
  expect(shown()).toEqual(["A logo", "Icon r4", "Icon r5", "Icon r6", "Icon r7"]);
  // Answered, it stays where it is until the list is opened again.
  await press(button("This is it"));
  await vi.waitFor(() => expect(button("This is it")).toBeUndefined());
  expect(shown()).toContain("A logo");
});

it("believes nobody that they asked for what a teammate added", async () => {
  await asked({ column: "doing", createdBy: ASHA, notes: "", assignee: null, assigneeLabel: null }); await as(PRIYA); await keep();
  const card = root.querySelector('[data-task="r1"]');
  await act(async () => { card?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })); }); await settle();
  await press(row("Move to Done"));
  await vi.waitFor(() => expect(tasks.find((t) => t.id === "r1")?.column).toBe("done"));
  await settle();
  expect(portal.bodies).toEqual([]);
  await as(ANA); await press(button("Make a request"));
  expect(dialog()?.textContent).not.toContain("Your requests");
});

it("asks nothing of whoever copied a request: the board knows who asked", async () => {
  // A copy from before copies left that line out.
  await asked({ column: "done" }); tasks = [...tasks, task("c1", { title: "A logo again", column: "done", createdBy: ANA, assignee: "user:priya" as Task["assignee"], assigneeLabel: "Priya", notes: "Asked with the form “Design request”.", updatedAt: Date.now() })];
  await mount(); await press(root.querySelector('[data-task="r1"]'));
  await vi.waitFor(() => expect(button("This is it")).toBeTruthy());
  await act(() => render(null, root)); await mount(); await press(root.querySelector('[data-task="c1"]')); await settle();
  expect(document.body.textContent).toContain("A logo again");
  expect(button("This is it")).toBeUndefined();
});

it("offers no answer to somebody who can only view the board", async () => {
  await asked({ column: "done" }); await mount(); await keep(); await as(ANA, "viewer"); await press(button("Make a request") ?? labelled("More"));
  if (!dialog()) await press(row("Request forms"));
  await vi.waitFor(() => expect(dialog()?.textContent).toContain("A logo"));
  expect(dialog()?.textContent).toContain("Logo sketches");
  expect([button("This is it"), button("Not quite…")]).toEqual([undefined, undefined]);
});

it("offers what is linked with the word that it is finished, and leaves it out on request", async () => {
  await asked({ column: "doing" }); await mount(); await as(PRIYA);
  const card = () => root.querySelector<HTMLElement>('[data-task="r1"]');
  card()?.focus();
  await act(async () => { card()?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true })); }); await settle();
  await vi.waitFor(() => expect(root.querySelector(".done-tell")?.textContent).toContain("Logo sketches"));
  await press(button("Tell them"));
  expect(comments.map((c) => c.body)).toEqual(["Finished. @{asha} @{ana}\nLinked: Logo sketches"]);
});

it("asks for a day and a yes, and for the fields this board needs on every task", async () => {
  fields = [{ id: "area", name: "Area", type: "text", required: true }];
  await mount(); await keep({ asks: [...DESIGN.asks, { id: "q4", kind: "due", label: "When do you need it?" }, { id: "q5", kind: "yes", label: "Customers will see it" }] }); await menu();
  await press([...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Design request")));
  await type("What do you need?", "A logo"); await pick("Large"); await type("When do you need it?", "2100-01-02"); await press(field("Customers will see it")); await press(button("Send request"));
  expect(dialog()?.textContent).toContain("This board asks for this on every task.");
  await type("Area", "Web"); await press(button("Send request"));
  expect(made()[0]).toMatchObject({ fields: { area: "Web" }, due: "2100-01-02", notes: expect.stringContaining("Customers will see it\nYes") });
});

it("lets a view-only person read a form and ask for access, and send nothing", async () => {
  await keep(); await as(ASHA, "viewer");
  expect(button("Make a request")).toBeUndefined();
  await menu();
  await vi.waitFor(() => expect(dialog()).toBeTruthy());
  expect(button("New form")).toBeUndefined();
  expect(labelled("More for Design request")).toBeNull();
  await press([...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Design request")));
  expect([button("Send request"), field("What do you need?").disabled]).toEqual([undefined, true]);
  expect(dialog()?.textContent).toContain("You can view this board but not add to it");
  await press([...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Ask for access…"));
  expect(h.who).toHaveBeenCalledWith({ item: "the Launch board", ask: true });
});

it("keeps what was typed when a teammate stops or removes the form meanwhile", async () => {
  await mount(); const theirs = await keep(); await menu();
  await press([...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Design request")));
  await type("What do you need?", "A logo");
  await act(async () => { await theirs.update(ID, { ...DESIGN, shut: true, at: 6 }); }); await settle();
  expect(dialog()?.textContent).toContain("takes no requests for now");
  await act(async () => { await theirs.remove(ID); }); await settle();
  expect(dialog()?.textContent).toContain("Somebody removed this form");
  expect([field("What do you need?").value, button("Send request")?.disabled]).toEqual(["A logo", true]);
});

it("stops, takes up and removes a form, each with an Undo, and writes over no teammate's change", async () => {
  await mount(); const theirs = await keep(); await menu();
  await press(labelled("More for Design request")); await press(row("Stop taking requests"));
  expect(Object.values(net.stored(FORMS))).toMatchObject([{ shut: true }]);
  await undo();
  expect(Object.values(net.stored(FORMS))[0]).not.toHaveProperty("shut");
  await press(labelled("More for Design request")); await press(row("Remove for everyone"));
  expect(Object.values(net.stored(FORMS))).toEqual([]);
  await undo();
  expect(Object.values(net.stored(FORMS))).toHaveLength(1);
  await press(labelled("More for Design request")); await press(row("Change this form"));
  await act(async () => { const now = theirs.get(ID); if (now) await theirs.update(ID, { ...now.value, name: "Ask design", at: now.value.at + 9 }); }); await settle();
  await press(button("Save changes"));
  expect(h.toastError).toHaveBeenCalledWith(expect.stringContaining("Somebody changed this form"));
  expect(Object.values(net.stored(FORMS))).toMatchObject([{ name: "Ask design" }]);
});

const link = async (key: string) => { await act(async () => { for (const cb of [...h.shared]) cb(key); }); await settle(); };
it("opens a form from a link, and leaves one that is being filled in alone", async () => {
  await mount(); await keep(); await keep({ name: "Bug report" }, "form.bug-22");
  await link(ID);
  expect(dialog()?.textContent).toContain("For anything that needs a designer");
  expect(document.activeElement).toBe(field("What do you need?"));
  await type("What do you need?", "A logo");
  await link("form.bug-22");
  expect(field("What do you need?").value).toBe("A logo");
  expect(h.toast).toHaveBeenLastCalledWith("Close this form first, then open the link again.");
  await pick("Small"); await press(button("Send request"));
  expect(dialog()?.textContent).toContain("Your request is on the board");
  await link("form.bug-22");
  expect(dialog()?.textContent).toContain("Bug report");
  expect(field("What do you need?").value).toBe("");
});

it("says so when a linked form is gone, and takes no other key for a form", async () => {
  await mount(); await keep();
  await link("form.gone-11");
  await vi.waitFor(() => expect(dialog()?.textContent).toMatch(/gone|removed/));
  await as(ANA);
  await link("form.x");
  expect(dialog()).toBeNull();
  expect(h.toastError).toHaveBeenCalledWith(expect.stringContaining("That task was not found"));
});

it("copies a link that names no form or person, only ids", async () => {
  const copied: string[] = [], had = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
  try {
    await mount(); await keep(); await menu();
    await press(document.querySelector('[role="dialog"] [aria-label*="Design request"][aria-haspopup]'));
    await press(row("Copy link"));
    expect(parseItemLink(copied[0] ?? "")).toMatchObject({ app: "dev.mini.teamboard", key: ID, project: expect.stringContaining("prj_1") });
    expect(copied[0]).not.toMatch(/Design|Ana|acct/);
    expect(h.toast).toHaveBeenCalledWith("Link to “Design request” copied. It opens for people who can open this board.");
  } finally { if (had) Object.defineProperty(navigator, "clipboard", had); else Reflect.deleteProperty(navigator, "clipboard"); }
});

it("opens the form that Mini's launcher names, in a new window and in one that is open", async () => {
  h.params = { requestForm: ID };
  await mount(); await keep();
  await vi.waitFor(() => expect(field("What do you need?")).toBeTruthy());
  h.params = undefined; await as(ANA);
  expect(dialog()).toBeNull();
  await act(async () => { for (const cb of [...h.command]) cb({ name: "open", args: { requestForm: ID } }); }); await settle();
  expect(document.activeElement).toBe(field("What do you need?"));
});

it("shows how urgent a request is on its card, and opens the part of the form that a label is wrong in", async () => {
  await mount(); await menu(); await press(button("Make a form")); await press(button("Something is broken"));
  await press([...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Where requests go"))); await type("Label", "a, b");
  await press([...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Where requests go")));
  await press(button("Save form"));
  expect(field("Label").getAttribute("aria-invalid")).toBe("true");
  await type("Label", ""); await press(button("Save form"));
  await press([...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Something is broken")));
  await type("What is broken?", "The printer"); await type("What happened", "No paper comes out"); await pick("I cannot work"); await press(button("Send request"));
  expect(made()).toMatchObject([{ title: "The printer", labels: ["I cannot work"] }]);
  await press(button("Done"));
  expect(root.querySelector('[data-task="n1"]')?.textContent).toContain("I cannot work");
});

/** Ana asks for a logo, and Priya, who may delete tasks, has that task open. */
const asksPriya = async () => {
  await mount(); await keep(); await press(button("Make a request"));
  await press([...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Design request")));
  await type("What do you need?", "A logo"); await pick("Small"); await press(button("Send request")); await press(button("Done"));
  mayDelete = true; await as(PRIYA); await press(root.querySelector('[data-task="n1"]')); await vi.waitFor(() => expect(button("Turn down")).toBeTruthy());
};
const mineNow = async () => { await as(ANA); await press(button("Make a request")); return dialog()?.textContent ?? ""; };

it("turns a request down with a reason, which the person who asked is told and still reads", async () => {
  await asksPriya();
  await press(button("Turn down"));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Turn down this request?"));
  await type("Why?", "No budget this month.");
  await press([...document.querySelectorAll("button")].filter((b) => b.textContent === "Turn down").pop());
  expect(root.querySelector('[data-task="n1"]')).toBeNull();
  await vi.waitFor(() => expect(portal.bodies).toEqual(["@{user:ana}: Not taken on: “No budget this month.”"]));
  expect(portal.inbox).toEqual([{ to: "ana", title: "the task “A logo”" }]);
  expect(net.stored(REQUESTS)["no:n1"]).toMatchObject({ title: "A logo", why: "No budget this month.", by: { id: "priya" } });
  const said = await mineNow();
  expect(said).toMatch(/Your requests.*A logo.*Design request.*Priya: “No budget this month.”.*Not taken on/);
  expect(document.querySelector(".rf-no button")).toBeNull();
});

it("takes that back when the task comes back, and says so to whoever asked", async () => {
  await asksPriya(); await press(button("Turn down"));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Turn down this request?"));
  await press([...document.querySelectorAll("button")].filter((b) => b.textContent === "Turn down").pop());
  await vi.waitFor(() => expect(portal.bodies).toEqual(["@{user:ana}: Not taken on, with no reason given"]));
  await press([...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Undo")));
  await vi.waitFor(() => expect(root.querySelector('[data-task="n1"]')).toBeTruthy());
  await vi.waitFor(() => expect(portal.bodies[1]).toMatch(/^@\{user:ana\}: It is back on the board\.\nmini:/));
  expect(net.stored(REQUESTS)["no:n1"]).toBeUndefined();
  expect(await mineNow()).toMatch(/A logo.*To do/);
});

it("does not say that somebody is told who is not on the board any more", async () => {
  await asksPriya();
  left = ANA; await as(PRIYA); await press(root.querySelector('[data-task="n1"]')); await vi.waitFor(() => expect(button("Turn down")).toBeTruthy());
  await press(button("Turn down"));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Turn down this request?"));
  expect(document.body.textContent).not.toContain("Ana is told");
  await press([...document.querySelectorAll("button")].filter((b) => b.textContent === "Turn down").pop());
  expect(root.querySelector('[data-task="n1"]')).toBeNull();
  expect(document.body.textContent).toContain("Turned down");
  expect(document.body.textContent).not.toContain("Ana is told");
  expect(portal.bodies).toEqual([]);
});

it("deletes a request of one's own, and a task nobody asked for with a form, as before", async () => {
  await asksPriya();
  await as(ANA); await press(root.querySelector('[data-task="n1"]')); await vi.waitFor(() => expect(button("Delete")).toBeTruthy());
  expect(button("Turn down")).toBeUndefined();
  await as(PRIYA); await press(root.querySelector('[data-task="a"]')); await vi.waitFor(() => expect(button("Delete")).toBeTruthy());
});

// ---------------------------------------------------------------- what came in

const DAY = 86_400_000;
/** What Ana asked for with a form, days ago, on the board that `who` opens. */
const cameIn = async (asked: Record<string, number>, who = PRIYA, role: "member" | "viewer" = "member") => {
  tasks = [...tasks, ...Object.keys(asked).map((id, i) => task(id, { title: `Logo ${id}`, order: i + 2, createdBy: ANA }))];
  const r = await device(net, teamScope(ANA)).room(REQUESTS); open.push(r);
  for (const [id, days] of Object.entries(asked)) await r.update(`r:${id}`, { t: "request", v: 1, task: id, person: "ana", form: { id: ID, name: "Design request" }, at: Date.now() - days * DAY });
  await as(who, role); await settle();
};
const came = () => [...root.querySelectorAll<HTMLButtonElement>("button.tb-came")][0];
const rows = (part: string) => [...(document.querySelector(`[aria-labelledby="${part}"]`)?.querySelectorAll("li .mini-lr") ?? [])].map((li) => li.textContent);

it("says on the board how many requests nobody has picked up, and on each card how long it has waited", async () => {
  await cameIn({ x: 3, y: 0 });
  expect(came()?.textContent).toBe("What came in · 2");
  expect(came()?.title).toBe("2 requests nobody has picked up. The longest wait is 3 days.");
  expect(root.querySelector('[data-task="x"] .follow-mark')?.textContent).toContain("3 daysAsked by Ana with “Design request”, 3 days ago. Nobody has picked it up");
  expect(root.querySelector('[data-task="y"] .follow-mark')?.textContent).toBe("Asked by Ana with “Design request”");
  await as(ANA, "viewer");
  expect(came()).toBeUndefined();
});

it("takes the one that waited longest, goes on to the next, tells whoever asked, and takes it back with Undo", async () => {
  // Ana follows what she asked for, as she does after sending it.
  const f = await device(net, teamScope(ANA)).room("board.follows"); open.push(f);
  await f.update("f:x:ana", { t: "follow", v: 1, task: "x", person: "ana", at: 1 } as never);
  await cameIn({ y: 1, x: 3 }); await press(came());
  await vi.waitFor(() => expect(dialog()?.textContent).toContain("Waiting for somebody"));
  expect(rows("rf-came-t")).toEqual([expect.stringMatching(/^Logo x.*Design request, asked by Ana.*3 days$/), expect.stringMatching(/^Logo y.*1 day$/)]);
  await press(labelled("Take it: “Logo x”"));
  expect(tasks.find((t) => t.id === "x")?.assignee).toBe("user:priya");
  expect(rows("rf-came-t")).toEqual([expect.stringMatching(/^Logo y/)]);
  expect(rows("rf-had-t")).toEqual([expect.stringMatching(/^Logo x.*With you/)]);
  expect(document.activeElement).toBe(labelled("Take it: “Logo y”"));
  expect(h.toast).toHaveBeenLastCalledWith("“Logo x” is with you now", "Undo");
  await vi.waitFor(() => expect(portal.bodies.join()).toContain("@{user:ana}"));
  await undo();
  expect(tasks.find((t) => t.id === "x")?.assignee).toBeNull();
  expect(rows("rf-came-t")).toHaveLength(2);
});

it("does not take back a request that has changed hands since, and says why one was not saved", async () => {
  await cameIn({ x: 3 }); await press(came());
  await press(labelled("Take it: “Logo x”"));
  // Nothing waits any more, so the keyboard is on the words that say so.
  expect(document.activeElement?.id).toBe("rf-came-t");
  expect(dialog()?.textContent).toContain("Somebody has every request.");
  tasks = tasks.map((t) => (t.id === "x" ? { ...t, assignee: "user:asha" as Task["assignee"], assigneeLabel: "Asha", updatedAt: 99 } : t));
  await press(button("Close")); await press(labelled("More")); await press(row("Refresh board"));
  h.toastError.mockClear(); await undo();
  expect(tasks.find((t) => t.id === "x")?.assignee).toBe("user:asha");
  expect(h.toastError).toHaveBeenCalledWith("This request has changed hands since, so it was not taken back.");
});

it("keeps a request where it is when it could not be saved", async () => {
  await cameIn({ x: 3 }); await press(came());
  failing = Object.assign(new Error("The team server did not answer."), { code: "unavailable" });
  await press(labelled("Take it: “Logo x”"));
  expect(h.toastError).toHaveBeenCalled();
  expect(h.toast).not.toHaveBeenCalledWith("“Logo x” is with you now", "Undo");
  expect(rows("rf-came-t")).toHaveLength(1);
});

it("gives a request to somebody else, and opens the task from its row", async () => {
  await cameIn({ x: 3 }); await press(came());
  await press(labelled("Give “Logo x” to: Give to…"));
  const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  expect(options.map((o) => o.textContent)).toEqual(["Ana", "Asha"]);
  await press(options[1]);
  expect(tasks.find((t) => t.id === "x")?.assignee).toBe("user:asha");
  expect(rows("rf-had-t")).toEqual([expect.stringMatching(/^Logo x.*With Asha/)]);
  await press([...document.querySelectorAll('[aria-labelledby="rf-had-t"] button')][0]);
  await vi.waitFor(() => expect(labelled("About this task")).toBeTruthy());
});

it("shows view-only people what came in, with nothing to press but the task", async () => {
  await cameIn({ x: 3 }, ASHA, "viewer"); await keep(); await menu();
  await press([...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("What came in")));
  await vi.waitFor(() => expect(rows("rf-came-t")).toEqual([expect.stringMatching(/^Logo x/)]));
  expect(document.querySelector(".rf-give")).toBeNull();
  await press(button("Back"));
  expect(dialog()?.textContent).toContain("Request forms");
});
