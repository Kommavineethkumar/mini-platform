// @vitest-environment happy-dom
// Tasks from a list (Labs) on an organisation board: off it leaves no trace; on, More opens it, the lines are checked as
// tasks, and they are added one after another through the board's own create. It stops at a failure, trying again never adds
// a task twice, and it can be stopped, left and turned off on the way.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FieldDef, Task } from "../src/core";

const h = vi.hoisted(() => ({ request: vi.fn(), toast: vi.fn(), toastError: vi.fn(), settings: {} as Record<string, unknown>, on: new Map<string, Set<(v: unknown) => void>>() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, get settings() { return h.settings; },
  kv: { get: async () => undefined, set: async (k: string) => { if (k.startsWith("teamboard.offline.")) throw new Error("no room"); } }, ui: { toast: h.toast, toastError: h.toastError, openView() {} },
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({ comments: [] }),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "ana", name: "Ana" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o,
});
let tasks: Task[] = [], fields: FieldDef[] = [], write = true, workflow = false, offline = false;
/** What the portal does with the next new tasks: "ok" (when empty), "refused", "lost" (made, but the answer never came) or "late" (the same, and it is made later). */
let answers: ("ok" | "refused" | "lost" | "late")[] = [];
/** A task whose answer was lost and that gets there only after the board was read. */
let onItsWay: Task | null = null;
let gate: Promise<void> | null = null;
const sent: Record<string, unknown>[] = [];
const root = document.createElement("div");
document.body.append(root);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 2, 11, 10) }); // a Wednesday
  h.settings = { labsTasksFromList: true };
  tasks = [task("one")]; fields = []; write = true; workflow = false; offline = false; answers = []; onItsWay = null; gate = null; sent.length = 0;
  h.request.mockImplementation(async (_a: string, method: string, path: string, body: Record<string, unknown>) => {
    if (method === "POST" && path.endsWith("/tasks")) {
      sent.push(body);
      await gate;
      const answer = answers.shift() ?? "ok";
      if (answer === "refused") throw Object.assign(new Error("That title is not allowed."), { code: "invalid_input" });
      const made = task(`new${sent.length}`, { title: String(body.title), column: String(body.column), due: (body.due as string | undefined) ?? null, notes: String(body.notes ?? ""), assignee: (body.assignee as Task["assignee"]) ?? null });
      if (answer === "late") { onItsWay = made; throw Object.assign(new Error("x"), { code: "upstream_error" }); }
      tasks = [...tasks, made];
      if (answer === "lost") throw Object.assign(new Error("timeout"), { code: "timeout" });
      return { task: structuredClone(made) };
    }
    if (method === "GET" && path.endsWith("/board")) {
      if (offline) throw new Error("offline");
      return { board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true,
        columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }], fields, ...(workflow ? { reviewWorkflow: { reviewColumn: "doing", doneColumn: "done", reviewerId: "zoe", revision: "r1" } } : {}) },
        tasks: structuredClone(tasks), people: [{ id: "ana", name: "Ana", email: "a@x.test", role: "member" }, { id: "zoe", name: "Zoe", email: "z@x.test", role: "member" }], can: { write, columns: false } };
    }
    if (method === "GET" && path.includes("/milestones")) return { milestones: [] };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: { id: "ana", name: "Ana" } };
    return {};
  });
});
afterEach(async () => { await act(() => render(null, root)); h.request.mockReset(); h.toast.mockReset(); h.toastError.mockReset(); h.on.clear(); vi.useRealTimers(); });

const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { await act(async () => render(<Board ctx={{ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task], .tb-empty")).toBeTruthy()); await settle(); };
const byText = (text: string, inside: ParentNode = document) => [...inside.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === text);
const press = async (el: HTMLElement | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await settle(); };
const more = () => press(root.querySelector<HTMLElement>('button[aria-label="More"]'));
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Add from a list"]');
const box = () => document.querySelector<HTMLTextAreaElement>("#lst-text");
const type = async (el: HTMLInputElement | HTMLTextAreaElement | null | undefined, value: string) => { if (!el) throw new Error("no field"); await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const open = async () => { await more(); await press(byText("Add from a list")); await vi.waitFor(() => expect(dialog()).toBeTruthy()); await settle(); };
const check = async (text: string) => { await type(box(), text); await press(byText("Check the list")); };
const rows = () => [...document.querySelectorAll<HTMLElement>(".lst-row")];
const titles = () => rows().map((r) => r.querySelector<HTMLInputElement>("input.inp")?.value ?? `+${r.querySelector(".lst-t")?.firstChild?.textContent}`);
const primary = () => dialog()?.querySelector<HTMLButtonElement>(".df .btn.primary");
const names = () => sent.map((s) => s.title);
const onBoard = (id: string) => root.querySelector(`[data-task="${id}"]`);
const setSettings = async (s: Record<string, unknown>) => { h.settings = s; await act(async () => { for (const fn of h.on.get("settings") ?? []) fn(s); }); await settle(); };

it("leaves no trace when it is off, and is not offered on a board that is view only", async () => {
  h.settings = {};
  await mount(); await more();
  expect(byText("Add from a list")).toBeUndefined();
  await act(() => render(null, root));
  h.settings = { labsTasksFromList: true }; write = false;
  await mount(); await more();
  expect([byText("Milestones") !== undefined, byText("Add from a list")]).toEqual([true, undefined]);
});

it("reads the lines as tasks, and adds the ones that are kept, one after another", async () => {
  await mount(); await open();
  expect(document.activeElement).toBe(box());
  expect(primary()?.disabled).toBe(true);
  await check("- Send the slides @Zoe due Fri\n[x] Old thing\n2) Call @bob\n\nBook a room");
  expect(titles()).toEqual(["Send the slides", "Old thing", "Call @bob", "Book a room"]);
  expect(rows()[0]?.textContent).toContain("Zoe");
  expect(rows()[0]?.textContent).toContain("Due Fri, Mar 13");
  expect(rows()[1]?.textContent).toContain("Ticked off in your list, so it is left out.");
  expect(rows()[2]?.textContent).toContain("Nobody on this board is called “bob”");
  expect(dialog()?.textContent).toContain("You can take the whole list back right after");
  await type(rows()[3]?.querySelector<HTMLInputElement>("input.inp"), "Book the big room");
  await press(rows()[2]?.querySelector<HTMLElement>('input[type="checkbox"]'));
  expect(primary()?.textContent).toBe("Add 2 tasks");
  await press(primary());
  expect(sent).toEqual([{ title: "Send the slides", column: "todo", assignee: "user:zoe", due: "2026-03-13" }, { title: "Book the big room", column: "todo" }].map((x) => expect.objectContaining(x)));
  expect(dialog()).toBeNull();
  expect(onBoard("new1") && onBoard("new2")).toBeTruthy();
  expect(document.querySelector(".tb-undo-msg")?.textContent).toBe("2 tasks added to To do");
});

it("puts a name or a date back into the title, and going back to the text keeps what was edited", async () => {
  await mount(); await open(); await check("Send it @Zoe, due Fri\nTwo");
  await press(document.querySelector<HTMLElement>('button[aria-label="No due date"]'));
  await press(document.querySelector<HTMLElement>('button[aria-label="Do not give it to Zoe"]'));
  expect(titles()[0]).toBe("Send it, due Fri @Zoe");
  await type(rows()[1]?.querySelector<HTMLInputElement>("input.inp"), "Second");
  await press(byText("Back to the text"));
  expect(box()?.value).toBe("Send it, due Fri @Zoe\nSecond");
  await press(byText("Cancel")); await open();
  expect(box()?.value).toBe("Send it, due Fri @Zoe\nSecond"); // kept while the board is open
  expect(sent).toEqual([]);
});

it("stops at a failure, says how many were added, and trying again sends only the rest", async () => {
  answers = ["ok", "refused"];
  await mount(); await open(); await check("One\nTwo\nThree"); await press(primary());
  expect(names()).toEqual(["One", "Two"]);
  expect(document.querySelector('.lst [role="alert"]')?.textContent).toBe("“Two” was not added. That title is not allowed.");
  expect(document.querySelector(".lst-note")?.textContent).toContain("1 of 3 added.");
  expect(titles()).toEqual(["+One", "Two", "Three"]);
  await type(rows()[1]?.querySelector<HTMLInputElement>("input.inp"), "Two again");
  expect(primary()?.textContent).toBe("Try again, 2 tasks");
  await press(primary());
  expect(names()).toEqual(["One", "Two", "Two again", "Three"]);
  expect(dialog()).toBeNull();
});

it("does not add a task twice when it was made and only the answer was lost", async () => {
  answers = ["lost", "ok"];
  await mount(); await open(); await check("One\nTwo"); await press(primary());
  expect(names()).toEqual(["One", "Two"]);
  expect(tasks.filter((t) => t.title === "One")).toHaveLength(1);
  expect(onBoard("new1")).toBeTruthy();
});

it("sends nothing again while the board cannot be read to check, and finds the task later", async () => {
  answers = ["lost"];
  await mount(); await open(); await check("One\nTwo"); offline = true; await press(primary());
  expect(document.querySelector('.lst [role="alert"]')?.textContent).toContain("so it was not sent again");
  await press(primary());
  expect(names()).toEqual(["One"]);
  offline = false; await press(primary());
  expect(names()).toEqual(["One", "Two"]);
  expect(tasks.filter((t) => t.title === "One")).toHaveLength(1);
});

it("looks again when trying again was lost too, instead of saying it was not added", async () => {
  answers = ["refused", "lost"];
  await mount(); await open(); await check("One\nTwo"); await press(primary());
  await press(primary());
  expect(names()).toEqual(["One", "One", "Two"]);
  expect([dialog(), tasks.filter((t) => t.title === "One").length]).toEqual([null, 1]);
});

it("still looks for a task that may be there after going back to the text", async () => {
  answers = ["lost"];
  await mount(); await open(); await check("One\nTwo"); offline = true; await press(primary());
  await press(byText("Back to the text")); await press(byText("Check the list"));
  offline = false; await press(primary());
  expect(names()).toEqual(["One", "Two"]);
});

it("still looks for it after the box was closed and opened again", async () => {
  answers = ["lost"];
  await mount(); await open(); await check("One\nTwo"); offline = true; await press(primary());
  await press(document.querySelector<HTMLElement>('[role="dialog"] button[aria-label="Close"]')); await open();
  expect(box()?.value).toBe("One\nTwo");
  await press(byText("Check the list"));
  expect(rows()[0]?.textContent).toContain("This one may be on the board already.");
  expect([rows()[0]?.querySelector<HTMLInputElement>("input.inp")?.readOnly, rows()[1]?.querySelector<HTMLInputElement>("input.inp")?.readOnly, dialog()?.querySelector("select")?.disabled]).toEqual([true, false, true]);
  offline = false; await press(primary());
  expect([names(), tasks.filter((t) => t.title === "One").length, dialog()]).toEqual([["One", "Two"], 1, null]);
  // the next list is a new one, also when it has the same words
  await open(); await check("One"); await press(primary());
  expect(names()).toEqual(["One", "Two", "One"]);
});

it("does not say a task was not added when it may still be on its way", async () => {
  answers = ["late"];
  await mount(); await open(); await check("One\nTwo"); await press(primary());
  expect(document.querySelector('.lst [role="alert"]')?.textContent).toBe("“One” may not have been added. The portal could not be reached. Check your connection and try again. Mini looks for it on the board first.");
  if (onItsWay) tasks = [...tasks, onItsWay];
  await press(primary());
  expect([names(), tasks.filter((t) => t.title === "One").length]).toEqual([["One", "Two"], 1]);
});

it("adds the same line twice when the list has it twice, and says when the board already has one", async () => {
  await mount(); await open(); await check("Same\nSame\ntask ONE");
  expect(rows()[2]?.textContent).toContain("already on the board");
  await press(primary());
  expect(names()).toEqual(["Same", "Same", "task ONE"]);
});

it("can be stopped: the one under way is finished, and Escape does not lose the rest", async () => {
  let go = () => {};
  gate = new Promise((r) => { go = r; });
  await mount(); await open(); await check("One\nTwo\nThree"); await press(primary());
  expect(document.querySelector(".lst-prog")?.textContent).toBe("Adding 1 of 3");
  await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(dialog()).toBeTruthy();
  await act(async () => go()); await settle();
  expect(names()).toEqual(["One"]);
  expect(document.querySelector(".lst-note")?.textContent).toContain("Stopped. 1 task added, the rest are still here.");
  await press(document.querySelector<HTMLElement>('[role="dialog"] button[aria-label="Close"]')); await open();
  expect(box()?.value).toBe("Two\nThree");
});

it("takes fifty, then offers the lines that are left", async () => {
  await mount(); await open(); await type(box(), Array.from({ length: 52 }, (_, i) => `T${i + 1}`).join("\n"));
  expect(dialog()?.textContent).toContain("52 lines. The first 50 go first");
  await press(byText("Check the list"));
  expect(rows()).toHaveLength(50);
  await press(primary());
  await vi.waitFor(() => expect(box()?.value).toBe("T51\nT52"), 5000);
  expect(names()).toHaveLength(50);
  expect(document.querySelector(".lst-note")?.textContent).toContain("50 tasks added to To do. These 2 lines are left");
});

it("asks once for the fields every task needs, and leaves a reviewed Done out of the columns", async () => {
  fields = [{ id: "team", name: "Team", type: "text", required: true }]; workflow = true;
  await mount(); await open(); await check("One\nTwo");
  expect(dialog()?.textContent).toContain("This board asks for this on each new task.");
  expect([...(dialog()?.querySelectorAll("select option") ?? [])].map((o) => o.textContent)).toEqual(["To do", "Doing"]);
  expect(primary()?.disabled).toBe(true);
  await type(document.querySelector<HTMLInputElement>("#lst-team"), "Web");
  await press(primary());
  expect(sent.map((s) => s.fields)).toEqual([{ team: "Web" }, { team: "Web" }]);
});

it("goes at once when it is turned off mid-way, and adds nothing more", async () => {
  let go = () => {};
  gate = new Promise((r) => { go = r; });
  await mount(); await open(); await check("One\nTwo"); await press(primary());
  await setSettings({});
  expect(dialog()).toBeNull();
  await act(async () => go()); await settle();
  expect(names()).toEqual(["One"]);
  expect(onBoard("new1")).toBeTruthy();
  await setSettings({ labsTasksFromList: true });
  expect(dialog()).toBeNull();
  await open();
  expect(box()?.value).toBe("Two"); // what was added does not come back
});

it("closes when the board turns view only, and gives the board its keys back", async () => {
  await mount(); await open(); write = false;
  await act(async () => { vi.setSystemTime(Date.now() + 60_000); for (const fn of h.on.get("visibility") ?? []) fn(true); }); await settle();
  expect(dialog()).toBeNull();
  await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true, cancelable: true })); }); await settle();
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Search tasks");
});

it("says so when no line has words in it", async () => {
  await mount(); await open(); await check("---\n- ");
  expect(document.querySelector(".lst-note")?.textContent).toBe("There is no line with words in it yet.");
});

it("adds each line once when the button is pressed twice", async () => {
  let go = () => {};
  gate = new Promise((r) => { go = r; });
  await mount(); await open(); await check("One\nTwo");
  const add = primary();
  await act(async () => { add?.click(); add?.click(); }); await settle();
  await act(async () => { go(); }); await settle();
  expect(names()).toEqual(["One", "Two"]);
});

it("finds a task that a teammate moved on before it was looked for", async () => {
  answers = ["lost"];
  await mount(); await open(); await check("One\nTwo"); offline = true; await press(primary());
  tasks = tasks.map((t) => (t.title === "One" ? { ...t, column: "doing" } : t));
  offline = false; await press(primary());
  expect([names(), tasks.filter((t) => t.title === "One").length]).toEqual([["One", "Two"], 1]);
});

it("keeps the box shut while one is still being added, so its line is never there to add again", async () => {
  let go = () => {};
  gate = new Promise((r) => { go = r; });
  await mount(); await open(); await check("One\nTwo"); await press(primary());
  await setSettings({}); await setSettings({ labsTasksFromList: true });
  await more(); await press(byText("Add from a list"));
  expect(dialog()).toBeNull();
  gate = null; await act(async () => { go(); }); await settle();
  await open(); await press(byText("Check the list")); await press(primary());
  expect([names(), tasks.filter((t) => t.title === "One").length]).toEqual([["One", "Two"], 1]);
});
