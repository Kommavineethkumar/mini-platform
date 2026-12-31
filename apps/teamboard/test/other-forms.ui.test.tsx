// @vitest-environment happy-dom
// "Ask another team" on the real board: Ana is on Launch and asks Website, whose board and rooms are the portal's.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BoardData, Ctx, Task } from "../src/core";
import { entriesOf, type FormEntry } from "../src/forms";
import { placeKey } from "../src/everywhere";
import { fitsStill, nearestFirst } from "../src/otherForms";
import type { Target } from "../src/copyTo";
import { linkOf, stored } from "../src/linkedWork";
import { followNet } from "./followNet";
import { device, teamNet, teamScope } from "./team";

const h = vi.hoisted(() => ({ request: vi.fn(), collab: undefined as unknown, messages: undefined as unknown, who: vi.fn(), openView: vi.fn(), toast: vi.fn(), toastError: vi.fn() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  get collab() { return h.collab && Object.assign(h.collab, { who: h.who }); }, get messages() { return h.messages; },
  kv: { get: async () => undefined, set: async () => {}, delete: async () => {} }, call: async () => ({}), ui: { toast: h.toast, toastError: h.toastError, openView: h.openView },
  on: () => () => {}, onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({}),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const ANA = { id: "ana", name: "Ana" }, PRIYA = { id: "priya", name: "Priya" }, SHARED: Ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const FORM: FormEntry = { v: 1, name: "New page", about: "For a page on the site", asks: [{ id: "q1", kind: "line", label: "What is the page?", need: true }, { id: "q2", kind: "text", label: "Who is it for?" }], give: PRIYA, by: PRIYA, at: 5 };
const root = document.body.appendChild(document.createElement("div"));
const ROOM = /^orgs\/org_1\/collab\/(?:project|workspace)\/([^/]+)\/dev\.mini\.teamboard\/([^/]+)(\/ops)?$/;
type Rooms = Record<string, Record<string, { value: unknown; by: string; seq: number }>>;
let rooms: Rooms = {}, there: Task[] = [], fail: { me?: unknown; rooms?: string; board?: unknown; post?: unknown; lost?: unknown; ops?: unknown } = {}, required = false;
const posted: unknown[] = [];
const err = (code: string, message = code) => Object.assign(new Error(message), { code });
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 1, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 10, commentCount: 0, ...o,
});
const project = (id: string, name: string, role = "member") => ({ id, name, role });

beforeEach(() => {
  rooms = { "prj_2/board.forms": { "form.page-1": { value: FORM, by: "priya", seq: 1 }, "form.shut-1": { value: { ...FORM, name: "Old one", shut: true }, by: "priya", seq: 2 } }, "prj_4/board.forms": { "form.sale-1": { value: { ...FORM, name: "Quote" }, by: "priya", seq: 1 } }, "prj_3/board.forms": { "form.hid-1": { value: { ...FORM, name: "Not for Ana" }, by: "priya", seq: 1 } } };
  there = [task("w1", { projectId: "prj_2" })]; fail = {}; required = false; posted.length = 0;
  h.collab = device(teamNet(), teamScope(ANA)); h.messages = followNet().api("ana");
  h.request.mockImplementation(async (_a: string, method: string, route: string, body?: Record<string, unknown>) => {
    const path = route.replace(/^\//, "");
    if (path === "me") {
      if (fail.me) throw fail.me;
      return { user: ANA, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [
        { id: "ws_1", name: "Team", role: "member", projects: [project("prj_1", "Launch"), project("prj_2", "Website"), project("prj_3", "Secret plans", "viewer")] },
        { id: "ws_2", name: "Sales", role: "member", projects: [project("prj_4", "Quotes")] }] }] };
    }
    const room = ROOM.exec(path);
    if (room) {
      const [, place = "", name = "", ops] = room, key = `${place}/${name}`;
      if (fail.rooms === place) throw err("unavailable");
      if (!ops) return { head: 1, entries: rooms[key] ?? {}, capabilities: { canWrite: true } };
      if (fail.ops) throw fail.ops;
      const op = (body?.ops as { id: string; value: unknown }[] | undefined)?.[0];
      if (op) rooms = { ...rooms, [key]: { ...rooms[key], [op.id]: { value: op.value, by: "ana", seq: 9 } } };
      return { applied: [{ i: 0, seq: 9 }], rejected: [] };
    }
    const board = /^projects\/([^/]+)\/(board|tasks)$/.exec(path), id = board?.[1], own = id === "prj_1";
    if (board?.[2] === "board") {
      if (!own && fail.board) throw fail.board;
      return { board: { id: `b_${id}`, orgId: "org_1", workspaceId: id === "prj_4" ? "ws_2" : "ws_1", projectId: id, workspace: { id: "ws_1", name: "Team" }, project: { id, name: own ? "Launch" : "Website" }, onboarded: true, doneColumn: "done",
        fields: !own && required ? [{ id: "area", name: "Area", type: "text", required: true }] : [], columns: [{ id: "todo", name: own ? "To do" : "New" }, { id: "done", name: own ? "Done" : "Live" }] },
        tasks: own ? [task("a")] : there, people: [ANA, PRIYA].map((p) => ({ ...p, email: "", role: "member" })), can: { write: true, columns: false } };
    }
    if (board && method === "POST") {
      if (fail.post) throw fail.post;
      const made = task("new1", { ...(body as Partial<Task>), projectId: id, createdBy: ANA });
      there = [...there, made];
      if (fail.lost) throw fail.lost;
      return { task: made };
    }
    const talk = /^tasks\/([^/]+)(\/comments)?$/.exec(path);
    if (talk && method === "GET") return { task: there.find((t) => t.id === talk[1]), comments: [] };
    if (talk?.[2]) { posted.push([talk[1], String(body?.body)]); return { comment: { id: `c${posted.length}`, taskId: talk[1], author: ANA, via: null, body: body?.body, createdAt: Date.now() } }; }
    return path.includes("milestones") ? { milestones: [] } : {};
  });
});
afterEach(async () => { await act(() => render(null, root)); document.getElementById("mini-overlay-root")?.remove(); for (const f of [h.request, h.toast, h.toastError, h.openView, h.who]) f.mockReset(); });

const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("not there"); await act(async () => { (el as HTMLElement).focus(); (el as HTMLElement).click(); }); await settle(); };
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(text));
const said = () => document.querySelector<HTMLElement>('[role="dialog"]')?.textContent ?? "";
const type = async (label: string, value: string) => { const l = [...document.querySelectorAll("label")].find((x) => x.textContent?.startsWith(label)), el = l && document.getElementById(l.htmlFor) as HTMLInputElement; if (!el) throw new Error(`no field ${label}`); await act(async () => { el.value = value; el.dispatchEvent(new InputEvent("input", { bubbles: true })); }); await settle(); };
const others = async () => {
  await act(async () => render(<Board ctx={SHARED} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle();
  await press(document.querySelector('[aria-label="More"]'));
  const row = (words: string) => [...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent?.startsWith(words));
  if (!row("Request forms")) await press(row("Set up this board"));
  await press(row("Request forms"));
  await vi.waitFor(() => expect(button("Ask another team")).toBeTruthy()); await press(button("Ask another team"));
};
const posts = () => h.request.mock.calls.filter((c) => c[1] === "POST" && String(c[2]).endsWith("/tasks"));

it("asks another team, whose board gets the task, and follows it there", async () => {
  await others();
  await vi.waitFor(() => expect(said()).toContain("New page"));
  expect(said()).toMatch(/Website.*New page.*Quotes in Sales.*Quote/);
  expect(said()).not.toMatch(/Old one|Not for Ana|Your requests to other teams/);
  await press(button("New page"));
  expect(said()).toContain("For Website. For a page on the site");
  expect(said()).toContain("It goes to New and Priya gets it. Everyone who can open the Website board will see your answers, guests and view-only people included.");
  expect(button("See who that is")).toBeUndefined();
  await type("What is the page?", "Prices"); await press(button("Send request"));
  expect(posts().map((c) => [String(c[2]).replace(/^\//, ""), c[3]])).toEqual([["projects/prj_2/tasks", { clientId: expect.any(String), title: "Prices", notes: "Asked with the form “New page”.", column: "todo", assignee: "user:priya" }]]);
  expect(rooms["prj_2/board.requests"]?.["r:new1"]?.value).toMatchObject({ t: "request", task: "new1", person: "ana", form: { id: "form.page-1", name: "New page" } });
  expect(rooms["prj_2/board.follows"]?.["f:new1:ana"]?.value).toMatchObject({ t: "follow", task: "new1", person: "ana" });
  expect(said()).toContain("Your request is on the Website board");
  expect(said()).toContain("You follow this task now.");
  await press(button("Ask for something else"));
  await vi.waitFor(() => expect(said()).toMatch(/Your requests to other teams.*Prices.*Website · New page.*New/));
  await press(button("Prices"));
  expect(h.openView).toHaveBeenCalledWith(expect.objectContaining({ params: { task: "new1" }, context: { account: "acct", org: "org_1", workspace: "acct/ws_1", project: "prj_2" } }));
});

it("says who has it on the other board, shows what was made for it, and takes the answer once it is done", async () => {
  const put = (room: string, id: string, value: unknown, by: string) => { rooms[`prj_2/${room}`] = { ...rooms[`prj_2/${room}`], [id]: { value, by, seq: 3 } }; };
  put("board.requests", "r:w9", { t: "request", v: 1, task: "w9", person: "ana", form: { id: "form.page-1", name: "New page" }, at: 5 }, "ana");
  const link = linkOf("w9", { from: "notes", title: "Prices draft", back: { noteId: "prices" } }, 5);
  if (link) put("board.work", link.key, stored(link), "priya");
  there = [task("w9", { title: "Prices", projectId: "prj_2", createdBy: ANA, assignee: "user:priya", assigneeLabel: "Priya", updatedAt: Date.now() })];
  await others();
  await vi.waitFor(() => expect(said()).toMatch(/Prices.*Website · New page.*Priya has it.*New.*Prices draft/));
  // What is linked is on that team's board: here it is only named.
  expect(button("Prices draft")).toBeUndefined();
  expect(said()).not.toContain("Is this what you needed?");
  await act(() => render(null, root));
  there = there.map((t) => ({ ...t, column: "done", updatedAt: Date.now() + 1 }));
  await others();
  await vi.waitFor(() => expect(button("This is it")).toBeTruthy());
  await press(button("This is it"));
  expect(posted).toEqual([["w9", "Looks good. @{priya}"]]);
  await vi.waitFor(() => expect(said()).toContain("You said that this is it"));
});

it("shows what another team did not take on, with the reason", async () => {
  const put = (id: string, value: unknown, by: string) => { rooms["prj_2/board.requests"] = { ...rooms["prj_2/board.requests"], [id]: { value, by, seq: 3 } }; };
  put("r:w9", { t: "request", v: 1, task: "w9", person: "ana", form: { id: "form.page-1", name: "New page" }, at: 5 }, "ana");
  put("no:w9", { t: "no", v: 1, task: "w9", title: "Old prices", why: "The page exists already.", by: PRIYA, at: Date.now() }, "priya");
  await others();
  await vi.waitFor(() => expect(said()).toMatch(/Your requests to other teams.*Old prices.*Website · New page.*Priya: “The page exists already.”.*Not taken on/));
});

it("says so when the task is there but could not be followed", async () => {
  fail.ops = err("unavailable");
  await others(); await vi.waitFor(() => expect(button("New page")).toBeTruthy()); await press(button("New page"));
  await type("What is the page?", "Prices"); await press(button("Send request"));
  expect(said()).toContain("You do not follow this task yet.");
});

it("looks for a request whose answer was lost before it says anything, and keeps the answers when it did not go", async () => {
  await others(); await vi.waitFor(() => expect(button("New page")).toBeTruthy()); await press(button("New page"));
  await type("What is the page?", "Prices");
  fail.post = err("forbidden"); await press(button("Send request"));
  expect(said()).toContain("You cannot add tasks to Website.");
  fail = { lost: err("network", "The connection was lost.") }; await press(button("Send request"));
  expect(said()).toContain("Your request is on the Website board");
  expect(there.filter((t) => t.title === "Prices")).toHaveLength(1);
});

it("asks for the fields that board needs on every task", async () => {
  required = true;
  await others(); await vi.waitFor(() => expect(button("New page")).toBeTruthy()); await press(button("New page"));
  await type("What is the page?", "Prices"); await press(button("Send request"));
  expect(posts()).toEqual([]);
  await type("Area", "Shop"); await press(button("Send request"));
  expect(posts()[0]?.[3]).toMatchObject({ fields: { area: "Shop" } });
});

it("shows what it could read, and says what it could not", async () => {
  fail.rooms = "prj_4";
  await others(); await vi.waitFor(() => expect(said()).toContain("One board could not be read."));
  expect(said()).toContain("New page");
  fail = { board: err("not_found") }; await press(button("New page"));
  expect(said()).toContain("Website is gone, or you can no longer open it.");
  await press(button("Back"));
  fail = { me: err("network", "The connection was lost.") }; await press(button("Ask another team"));
  await vi.waitFor(() => expect(button("Try again")).toBeTruthy());
  fail = {}; await press(button("Try again"));
  await vi.waitFor(() => expect(said()).toContain("Quote"));
});

it("says when no other team has a form", async () => {
  rooms = {};
  await others(); await vi.waitFor(() => expect(said()).toContain("No other team has a form you can use"));
});

it("reads a room without what was removed, and puts this workspace first", () => {
  expect(entriesOf({ entries: { a: { value: 1, by: "x" }, b: { tomb: true, by: "x" }, c: 3 } })).toEqual([{ id: "a", value: 1, by: "x" }]);
  expect(entriesOf(null)).toEqual([]);
  const t = (name: string, ws: string): Target => ({ key: name, name, project: { id: name, name }, place: { key: placeKey("acct", "org_1", ws), kind: "org", id: ws, name: ws, account: "acct", org: { id: "org_1", name: "Acme" }, projects: [] } });
  expect(nearestFirst([t("Alpha", "ws_2"), t("Zeta", "ws_1"), t("Beta", "ws_1")], SHARED).map((x) => x.name)).toEqual(["Beta", "Zeta", "Alpha"]);
});

it("sends nothing to a column or a person that board does not have any more", () => {
  const board = { board: { columns: [{ id: "todo", name: "New" }] }, people: [PRIYA] } as unknown as BoardData;
  expect(fitsStill({ title: "Prices" }, board)).toBe(true);
  expect(fitsStill({ title: "Prices", column: "todo", assignee: "user:priya" }, board)).toBe(true);
  expect(fitsStill({ title: "Prices", column: "gone" }, board)).toBe(false);
  expect(fitsStill({ title: "Prices", column: "todo", assignee: "user:ben" }, board)).toBe(false);
});

it("keeps what waits for an answer there, however many newer ones are done, and lists only what this person made", async () => {
  const ids = ["w1", "w2", "w3", "w4", "w5", "w6", "w7"], MONTH = 31 * 86_400_000;
  rooms["prj_2/board.requests"] = Object.fromEntries([...ids, "x1"].map((id, i) => [`r:${id}`, { value: { t: "request", v: 1, task: id, person: "ana", form: { id: "form.page-1", name: "New page" }, at: i + 1 }, by: "ana", seq: 3 }]));
  // The oldest was finished today; nothing was said of the others for a month.
  there = [...ids.map((id, i) => task(id, { title: `Page ${id}`, projectId: "prj_2", column: "done", createdBy: ANA, updatedAt: i ? Date.now() - MONTH : Date.now() })), task("x1", { title: "Not hers", projectId: "prj_2" })];
  await others();
  await vi.waitFor(() => expect(button("This is it")).toBeTruthy());
  expect([...ids.map((id) => `Page ${id}`), "Not hers"].filter((t) => said().includes(t))).toEqual(["Page w1", "Page w4", "Page w5", "Page w6", "Page w7"]);
});
