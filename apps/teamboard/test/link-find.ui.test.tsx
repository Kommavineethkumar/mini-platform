// @vitest-environment happy-dom
// "Link something…" on the real board with real rooms: finding, pasting, the keyboard, a new note, and what a team never gets to see.
import { render } from "preact";
import { act } from "preact/test-utils";
import { answer } from "./waits";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "./freshAsks";
import type { Ctx, Task } from "../src/core";
import { privateKey, readPrivate } from "../src/privateWork";
import { device, teamNet, teamScope } from "./team";

const h = vi.hoisted(() => ({
  request: vi.fn(), collab: undefined as unknown, kv: new Map<string, unknown>(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn(), invoke: vi.fn(), cap: vi.fn(),
}));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main", params: undefined }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  get collab() { return h.collab; },
  kv: { get: async (k: string) => h.kv.get(k), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { h.kv.delete(k); } },
  call: async () => ({}), cap: h.cap, invoke: h.invoke, invokeOrWait: (await import("./waits")).overInvoke(h.invoke), ui: { toast: h.toast, toastError: h.toastError, openView: h.openView, setTitle() {} },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request },
  request: async () => [{ id: "dev.mini.notes", name: "Notes", enabled: true }, { id: "dev.mini.files", name: "Files", enabled: true }],
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const ANA = { id: "ana", name: "Ana" };
const TASK: Task = {
  id: "t1", title: "Ship the launch", order: 0, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 10, commentCount: 0,
};
const CTX: Ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const ok = (output: unknown) => ({ status: "ok", output });
let write = true, net = teamNet(), answers: Record<string, unknown> = {};
const root = document.body.appendChild(document.createElement("div"));

beforeEach(() => {
  write = true; net = teamNet(); h.kv.clear(); h.collab = device(net, teamScope(ANA));
  answers = {
    "notes.create.v1": ok({ id: "n_new" }),
    "notes.list.v1": ok({ notes: [{ id: "n_1", title: "My own thoughts", updatedAt: Date.now() - 60_000 }] }),
    "notes.search.v1": ok({ notes: [1, 2, 3, 4, 5, 6].map((n) => ({ id: `n_${n}`, title: `Plan ${n}`, updatedAt: n })) }),
    "files.search.v1": ok({ results: [{ path: "docs/plan.md", kind: "file" }] }),
    "browser.kept.list.v1": ok({ sources: [{ id: "bookmarks", label: "Bookmarks" }], items: [{ id: "b", source: "bookmarks", title: "The spec", open: { view: "main", params: { url: "https://example.com/spec" } } }] }),
    // One that never answers, one that fails and one that answers nonsense.
    "agent.conversations.search.v1": () => new Promise(() => {}), "agent.conversations.list.v1": () => new Promise(() => {}),
    "builder.apps.list.v1": () => { throw new Error("broken"); },
    "canvas.widget.boards.v1": ok({ items: [{ id: "project-0", title: "<img src=x>", open: { params: { board: "../../x" } } }, "x", null] }),
  };
  h.cap.mockImplementation(async (cap: string, op: string) => (cap === "actions.invoke" && op === "list" ? { actions: Object.keys(answers).map((id) => ({ id })) } : {}));
  h.invoke.mockImplementation(async (id: string) => { const a = answers[id]; return typeof a === "function" ? a() : a; });
  h.request.mockImplementation(async (_a: string, method: string, path: string) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true, fields: [], columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] },
      tasks: [TASK], people: [{ ...ANA, email: "ana@x.test", role: "member" }], can: { write, delete: write, columns: false },
    };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: ANA };
    if (method === "GET" && /tasks\/t1$/.test(path)) return { task: TASK, comments: [] };
    if (path.endsWith("/comments")) return { comments: [] };
    return path.includes("/milestones") ? { milestones: [] } : {};
  });
});
afterEach(async () => { await act(() => render(null, root)); for (const f of [h.request, h.toast, h.toastError, h.openView, h.invoke, h.cap]) f.mockReset(); });

const settle = async (n = 10) => { for (let i = 0; i < n; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const until = (check: () => void) => vi.waitFor(async () => { await settle(1); check(); }, { timeout: 5000 });
const button = (name: string, within: ParentNode = document) => {
  const b = [...within.querySelectorAll<HTMLButtonElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent?.trim()) === name);
  if (!b) throw new Error(`no button ${name}`);
  return b;
};
const press = async (b: HTMLElement) => { await act(async () => { b.focus(); b.click(); }); await settle(); };
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await settle(3); };
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((d) => d.querySelector(".work-found"));
const section = () => document.querySelector<HTMLElement>('section[aria-label="Linked work"]');
const field = () => dialog()?.querySelector("input") as HTMLInputElement;
const rows = () => [...(dialog()?.querySelectorAll<HTMLElement>(".dep-opt") ?? [])];
const row = (text: string) => { const r = rows().find((x) => x.textContent?.includes(text)); if (!r) throw new Error(`no row ${text}: ${dialog()?.textContent}`); return r; };
const type = async (text: string) => { await act(async () => { field().value = text; field().dispatchEvent(new InputEvent("input", { bubbles: true })); }); };
const status = () => dialog()?.querySelector('[role="status"]')?.textContent;
const room = () => Object.values(net.stored("board.work")) as { title: string }[];
const mine = () => readPrivate(h.kv.get(privateKey(CTX)));
const open = async () => {
  await act(async () => render(<Board ctx={CTX} />, root));
  await until(() => expect(root.querySelector("[data-task]")).toBeTruthy());
  await press(root.querySelector('[data-task="t1"]') as HTMLElement);
  await until(() => expect(button("Link something…")).toBeTruthy());
  await press(button("Link something…"));
  await until(() => expect(dialog()).toBeTruthy());
};

it("shows one quiet button on a task with nothing linked, and what is recent before anything is typed", async () => {
  await open();
  expect(section()).toBeFalsy();
  await until(() => expect(rows().length).toBe(2));
  expect(dialog()?.querySelector("h3")?.textContent).toBe("Recent");
  expect(row("My own thoughts").textContent).toContain("Notes · 1 min ago");
  expect(row("The spec").textContent).toContain("Browser · example.com");
  expect(dialog()?.innerHTML).not.toContain("<img src=x");
});

it("keeps a personal note out of the team's room and says so, and shares a page", async () => {
  await open();
  await until(() => expect(rows().length).toBe(2));
  expect(row("My own thoughts").textContent).toContain("Only you");
  expect(row("The spec").textContent).not.toContain("Only you");
  await press(row("My own thoughts"));
  await until(() => expect(status()).toBe("Added “My own thoughts”"));
  expect(section()?.textContent).toContain("My own thoughts");
  expect(room()).toEqual([]);
  expect(mine()).toMatchObject([{ app: "dev.mini.notes", title: "My own thoughts", back: { params: { noteId: "n_1" } } }]);
  expect(JSON.stringify(h.request.mock.calls)).not.toContain("My own thoughts");
  // The dialog stays for one more, and what is on the task says so.
  expect(row("My own thoughts").textContent).toContain("Already on this task");
  await press(row("The spec"));
  await until(() => expect(room()).toMatchObject([{ title: "The spec" }]));
  expect(mine()).toHaveLength(1);
});

it("finds by words in the apps that answer, four of each with the rest behind More, walked with the arrow keys", async () => {
  await open();
  await type("plan");
  await until(() => expect(row("docs")).toBeTruthy());
  expect([...(dialog()?.querySelectorAll("h3") ?? [])].map((x) => x.textContent)).toEqual(["Notes", "Browser", "Files"]);
  const notes = () => rows().filter((r) => /^Plan \d/.test(r.textContent ?? ""));
  expect(notes()).toHaveLength(4);
  field().focus();
  await key("ArrowDown");
  expect(document.activeElement).toBe(rows()[0]);
  await key("ArrowUp");
  expect(document.activeElement).toBe(field());
  // Enter with words goes into the list and adds nothing by itself.
  await key("Enter");
  expect(document.activeElement).toBe(rows()[0]);
  expect(mine()).toEqual([]);
  await press(button("More from Notes"));
  expect(notes()).toHaveLength(6);
  expect(document.activeElement?.textContent).toContain("Plan 5");
  await key("Escape");
  await until(() => expect(dialog()).toBeFalsy());
  expect(root.querySelector(".sheet-title")).toBeTruthy();
  expect(document.activeElement).toBe(button("Link something…"));
});

it("adds a pasted address with Enter, cleaned, called as Browser knows it", async () => {
  await open();
  await type("https://user:pw@www.example.com/spec?utm_source=mail&token=abc");
  await until(() => expect(row("The spec").textContent).toContain("Add this page · example.com"));
  expect(rows()).toHaveLength(1);
  field().focus();
  await key("Enter");
  await until(() => expect(room()).toMatchObject([{ title: "The spec", back: { url: "https://www.example.com/spec" } }]));
  await type("https://new.test/a");
  await until(() => expect(row("new.test/a")).toBeTruthy());
  await type("file:///etc/passwd");
  await until(() => expect(status()).toContain("Only a web address"));
  expect(rows()).toHaveLength(0);
});

it("says when nothing was found once the slow one is given up on", async () => {
  answers = { "notes.search.v1": ok({ notes: [] }), "notes.list.v1": { status: "pending" } };
  await open();
  await until(() => expect(status()).toContain("Nothing recent yet"));
  expect(dialog()?.textContent).not.toContain("New note");
  await type("zebra");
  await until(() => expect(status()).toContain("Nothing found"));
  // Notes asked the person once, so it is not asked again here.
  expect(h.invoke.mock.calls.map((c) => c[0])).toEqual(["notes.list.v1"]);
});

it("makes a new note named after the task, links it for this person alone and opens it beside", async () => {
  await open();
  await until(() => expect(button("New note")).toBeTruthy());
  await press(button("New note"));
  await until(() => expect(dialog()).toBeFalsy());
  expect(h.invoke).toHaveBeenCalledWith("notes.create.v1", { text: "Ship the launch", kind: "note", expectedWorkspace: "acct/ws_1" });
  expect(mine()).toMatchObject([{ app: "dev.mini.notes", title: "Ship the launch", back: { params: { noteId: "n_new" } } }]);
  expect(room()).toEqual([]);
  await until(() => expect(h.openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n_new" }, arrive: "glow" }));
});

it("says why a note was not made, and leaves the task as it was", async () => {
  answers["notes.create.v1"] = { status: "denied", error: { code: "forbidden" } };
  await open();
  await until(() => expect(button("New note")).toBeTruthy());
  await press(button("New note"));
  await until(() => expect(dialog()?.textContent).toContain("The note was not made. Try again."));
  expect(mine()).toEqual([]);
  expect(h.openView).not.toHaveBeenCalled();
});

it("says that it waits when Mini asks first, and links the note made after Allow", async () => {
  const made = answers["notes.create.v1"];
  answers["notes.create.v1"] = { status: "pending", request: "r" };
  await open();
  await until(() => expect(button("New note")).toBeTruthy());
  await press(button("New note"));
  await until(() => expect(dialog()?.textContent).toContain("It waits for your approval in Mini."));
  answers["notes.create.v1"] = made;
  answer("allowed");
  await until(() => expect(mine()).toMatchObject([{ app: "dev.mini.notes", title: "Ship the launch" }]));
  expect(h.invoke.mock.calls.filter(([id]) => id === "notes.create.v1")).toHaveLength(2);
});

it("lets someone who can only view the board keep links of their own, a page too", async () => {
  write = false;
  await open();
  await until(() => expect(row("The spec").textContent).toContain("Only you"));
  await press(row("The spec"));
  await until(() => expect(section()?.textContent).toContain("The spec Browser · example.com"));
  expect(room()).toEqual([]);
  expect(mine()).toHaveLength(1);
});

it("names what is linked in the person's own unsent prompt for the Agent, and in nothing the team gets", async () => {
  await open();
  await until(() => expect(rows().length).toBe(2));
  await press(row("My own thoughts"));
  await until(() => expect(mine()).toHaveLength(1));
  await press(row("The spec"));
  await until(() => expect(room()).toHaveLength(1));
  await press(button("Run with Agent"));
  await until(() => expect(h.openView).toHaveBeenCalledTimes(1));
  expect(h.openView.mock.calls[0]?.[0]).toMatchObject({ app: "dev.mini.agent", params: { send: false } });
  const prompt = String(h.openView.mock.calls[0]?.[0]?.params?.prompt);
  expect(prompt).toContain('- "My own thoughts" (Notes, only I see this link): read it with notes.get.v1 {"id":"n_1"}');
  expect(prompt).toContain('- "The spec" (Browser): address "https://example.com/spec"');
  expect(JSON.stringify([h.request.mock.calls, net.stored("board.work")])).not.toContain("My own thoughts");
});

it("sends no link along when the task is assigned and the Agent reads it from the Portal", async () => {
  const assigned = { ...TASK, assignee: "user:ana", assigneeLabel: "Ana" }, portal = h.request.getMockImplementation() as (...a: unknown[]) => Promise<Record<string, unknown>>;
  h.request.mockImplementation(async (a: string, method: string, path: string) => {
    const r = await portal(a, method, path);
    return r.tasks ? { ...r, tasks: [assigned] } : r.task ? { ...r, task: assigned, reviewedRevision: "a".repeat(64) } : r;
  });
  await open();
  await until(() => expect(rows().length).toBe(2));
  await press(row("My own thoughts"));
  await until(() => expect(mine()).toHaveLength(1));
  await press(button("Plan with Agent"));
  await until(() => expect(h.openView).toHaveBeenCalledTimes(1));
  expect(h.openView.mock.calls[0]?.[0]).toMatchObject({ view: "assigned-task-plan" });
  expect(JSON.stringify(h.openView.mock.calls)).not.toMatch(/My own thoughts|n_1|prompt/);
});
