// @vitest-environment happy-dom
// Request forms on the real shared board with real rooms: the window is Ana's, then Asha's or a view-only person's.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parseItemLink } from "@mini/types/itemLink";
import type { Ctx, Task } from "../src/core";
import type { FormEntry } from "../src/forms";
import { followNet } from "./followNet";
import { device, teamNet, teamScope } from "./team";

const h = vi.hoisted(() => ({ request: vi.fn(), collab: undefined as unknown, messages: undefined as unknown, who: vi.fn(), toast: vi.fn(), toastError: vi.fn(), command: new Set<(c: unknown) => void>(), shared: new Set<(key: string) => void>(), params: undefined as unknown }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main", get params() { return h.params; } }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  get collab() { return h.collab && Object.assign(h.collab, { who: h.who }); }, get messages() { return h.messages; },
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {} }, call: async () => ({}), ui: { toast: h.toast, toastError: h.toastError, openView() {} },
  on: (name: string, cb: (c: unknown) => void) => { if (name === "command") h.command.add(cb); return () => { h.command.delete(cb); }; },
  shared: { onOpen: (cb: (key: string) => void) => { h.shared.add(cb); return () => { h.shared.delete(cb); }; } },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({}),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const ANA = { id: "ana", name: "Ana" }, ASHA = { id: "asha", name: "Asha" }, PRIYA = { id: "priya", name: "Priya" };
const FORMS = "board.forms", REQUESTS = "board.requests", ID = "form.design-1", SHARED: Ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const DESIGN: FormEntry = { v: 1, name: "Design request", about: "For anything that needs a designer", asks: [{ id: "q1", kind: "line", label: "What do you need?", need: true }, { id: "q2", kind: "choice", label: "How big?", need: true, choices: ["Small", "Large"] }, { id: "q3", kind: "text", label: "What is it for?" }], give: PRIYA, by: ASHA, at: 5 };
const root = document.body.appendChild(document.createElement("div"));
let net = teamNet(), portal = followNet(), me = ANA, canWrite = true, mayDelete = false, gone: Task[] = [], tasks: Task[] = [], fields: unknown[] = [], failing: Error | null = null, left: typeof ANA | null = null;
const open: { close(): void }[] = [];
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 1, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 10, commentCount: 0, ...o,
});

beforeEach(() => {
  net = teamNet(); portal = followNet(); me = ANA; canWrite = true; mayDelete = false; gone = []; failing = null; left = null; fields = []; h.command.clear(); h.shared.clear(); h.params = undefined;
  tasks = [task("a")];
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
const menu = async () => { await press(labelled("More")); await press(row("Request forms")); await vi.waitFor(() => expect(dialog()).toBeTruthy()); await settle(); };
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
  await press(labelled("Move question 3 up"));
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
  expect(made()).toEqual([{ title: "A logo for the launch", notes: "How big?\nSmall\n\nAsked with the form “Design request”.", column: "todo", assignee: "user:priya" }]);
  expect(dialog()?.textContent).toContain("Your request is on the board");
  expect(Object.values(net.stored(REQUESTS))).toMatchObject([{ task: "n1", person: "ana", form: { id: ID, name: "Design request" } }]);
  expect(Object.keys(net.stored("board.follows"))).toEqual(["f:n1:ana"]);
  await press(button("Done"));
  await press(button("Make a request"));
  expect(dialog()?.textContent).toMatch(/Your requests.*A logo for the launch.*Design request.*To do/);
  expect(dialog()?.textContent).toContain("1 open");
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
