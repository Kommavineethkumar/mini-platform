// @vitest-environment happy-dom
// Saved views on the real shared board with real rooms: the window is Ana's, then Asha's, and Asha is also on a device of her own.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Ctx, Task } from "../src/core";
import type { ViewEntry } from "../src/savedViews";
import { device, mineScope, teamNet, teamScope } from "./team";

const h = vi.hoisted(() => ({ request: vi.fn(), collab: undefined as unknown, toast: vi.fn(), toastError: vi.fn(), command: new Set<(c: unknown) => void>(), kv: new Map<string, unknown>() }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  view: { id: "main" }, context: { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }, settings: {},
  get collab() { return h.collab; },
  kv: { get: async (k: string) => h.kv.get(k), set: async (k: string, v: unknown) => { h.kv.set(k, v); }, delete: async (k: string) => { h.kv.delete(k); } }, call: async () => ({}), ui: { toast: h.toast, toastError: h.toastError, openView() {} },
  on: (name: string, cb: (c: unknown) => void) => { if (name === "command") h.command.add(cb); return () => { h.command.delete(cb); }; },
  onActive: () => () => {}, activeInterval: () => () => {}, portal: { request: h.request }, request: async () => ({}),
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: vi.fn(async () => {}), onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";

const ANA = { id: "ana", name: "Ana" }, ASHA = { id: "asha", name: "Asha" };
const ROOM = "board.views", ID = "view.standup", SHARED: Ctx = { account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" };
const root = document.body.appendChild(document.createElement("div"));
let net = teamNet(), me = ANA, milestones: { id: string; title: string; dueDate: null; status: "open" }[] = [], canWrite = true;
const open: { close(): void }[] = [];
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 1, boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", column: "todo", notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {},
  createdBy: { id: "u1", name: "Teammate" }, via: null, createdAt: 1, updatedAt: 10, commentCount: 0, ...o,
});
const of = (id: string, name: string) => ({ assignee: `user:${id}` as Task["assignee"], assigneeLabel: name });

beforeEach(() => {
  net = teamNet(); me = ANA; canWrite = true; h.kv.clear(); h.command.clear();
  milestones = [{ id: "m1", title: "Beta", dueDate: null, status: "open" }];
  h.collab = device(net, teamScope(ANA));
  const tasks = [task("a", { ...of("ana", "Ana"), labels: ["blocked"] }), task("b", { ...of("asha", "Asha"), labels: ["blocked"], milestoneId: "m1" }), task("c", { ...of("asha", "Asha"), fields: { area: "web" } }), task("d", { fields: { area: "app" } })];
  h.request.mockImplementation(async (_a: string, method: string, path: string) => {
    if (method === "GET" && path.endsWith("/board")) return {
      board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true,
        fields: [{ id: "area", name: "Area", type: "select", options: [{ id: "web", label: "Website" }, { id: "app", label: "App" }] }], columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] },
      tasks, people: [ANA, ASHA].map((p) => ({ ...p, email: `${p.id}@x.test`, role: "member" })), can: { write: canWrite, columns: false },
    };
    if (method === "GET" && path.replace(/^\//, "") === "me") return { user: me };
    return path.includes("/milestones") ? { milestones } : {};
  });
});
afterEach(async () => { for (const r of open.splice(0)) r.close(); await act(() => render(null, root)); h.request.mockReset(); h.toast.mockReset(); h.toastError.mockReset(); });

const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { await act(async () => render(<Board ctx={SHARED} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task]")).toBeTruthy()); await settle(); };
/** The same board in the window of somebody else. */
const as = async (who: typeof ANA, role: "member" | "viewer" = "member") => { await act(() => render(null, root)); me = who; canWrite = role === "member"; h.collab = device(net, teamScope(who, role)); await mount(); };
const teammate = async () => { const r = await device(net, teamScope(ASHA)).room<ViewEntry>(ROOM); open.push(r); return r; };
const keep = async (o: Partial<ViewEntry> = {}, id = ID) => { const r = await teammate(); await act(async () => { await r.update(id, { v: 1, name: "Stand-up", by: ASHA, at: 5, shows: { who: "me", quick: ["blocked"], as: "board" }, ...o }); }); await settle(); return r; };
const stored = () => Object.values(net.stored(ROOM)) as ViewEntry[];
const cards = () => [...root.querySelectorAll<HTMLElement>("[data-task]")].map((c) => c.dataset.task).sort().join(" ");
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("not there"); await act(async () => { (el as HTMLElement).focus(); (el as HTMLElement).click(); }); await settle(); };
const byText = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const chip = (text: string) => [...root.querySelectorAll('[aria-label="Quick filters"] button')].find((b) => b.textContent?.startsWith(text));
const views = () => root.querySelector<HTMLButtonElement>(".sv > .btn");
const row = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.startsWith(text));
const pick = async (text: string) => { await press(views()); await press(row(text)); };
const name = async (value: string) => { const el = document.querySelector<HTMLInputElement>('[role="dialog"] input'); if (!el) throw new Error("no name field"); await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const undo = async () => { await act(async () => { for (const cb of [...h.command]) cb({ name: "toast.action", args: { action: "Undo" } }); }); await settle(); };

it("offers nothing until something is filtered, then saves what is shown and names it beside the filters", async () => {
  await mount();
  await press(byText("Filters"));
  expect(views()).toBeNull();
  await press(chip("Blocked")); await press(byText("Me"));
  expect(views()?.textContent).toBe("Save this view…");
  await press(views());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("It shows: Each person’s own tasks · Blocked");
  await name("Stand-up"); await press(byText("Save view"));
  expect(stored()).toMatchObject([{ name: "Stand-up", by: ANA, shows: { who: "me", quick: ["blocked"], as: "board" } }]);
  expect(h.toast).toHaveBeenCalledWith("Saved “Stand-up” for everyone on this board");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(views()?.getAttribute("aria-label")).toBe("Saved view: Stand-up");
});

it("shows it to a teammate their way: Me is whoever opened it, and only their board changes", async () => {
  await mount();
  await keep();
  await press(byText("Filters"));
  await pick("Stand-up");
  expect(cards()).toBe("a");
  await as(ASHA);
  expect(cards()).toBe("a b c d");
  await press(byText("Filters"));
  await press(views());
  expect(row("Stand-up")?.textContent).toContain("Each person’s own tasks · Blocked");
  await press(row("Stand-up"));
  expect(cards()).toBe("b");
  await press(byText("Clear filters"));
  expect(cards()).toBe("a b c d");
  expect([views()?.textContent, root.querySelector("#tb-filters")?.hasAttribute("hidden")]).toEqual(["Saved views", false]);
});

it("opens grouping and the table, and leaves with the filters that were on before", async () => {
  await mount();
  await keep({ name: "Areas", shows: { group: { id: "area", name: "Area" }, as: "board" } });
  await keep({ name: "Website", shows: { field: { id: "area", name: "Area", value: "web", label: "Website" }, as: "table" } }, "view.website");
  await press(byText("Filters")); await press(chip("Blocked"));
  await pick("Areas");
  expect([cards(), [...root.querySelectorAll(".ln-name")].map((n) => n.textContent)]).toEqual(["a b c d", ["Website", "App", "No area"]]);
  await pick("Website");
  await vi.waitFor(() => expect(root.textContent).toContain("1 of 4 tasks")); await settle();
  expect(views()?.getAttribute("aria-label")).toBe("Saved view: Website");
  expect(root.querySelector('[aria-label="View"] [aria-selected="true"], [aria-label="View"] [aria-pressed="true"], [aria-label="View"] [aria-checked="true"]')?.textContent).toContain("Table");
});

it("says changed, saves the change for everyone, and takes it back", async () => {
  await mount();
  const asha = await keep();
  await press(byText("Filters")); await pick("Stand-up");
  await press(byText("Everyone"));
  expect(views()?.textContent).toBe("Stand-up· changed");
  await pick("Save changes");
  expect(asha.get(ID)?.value).toMatchObject({ name: "Stand-up", by: ANA, shows: { quick: ["blocked"] } });
  expect(asha.get(ID)?.value.shows.who).toBeUndefined();
  expect(views()?.textContent).toBe("Stand-up");
  await undo();
  expect(asha.get(ID)?.value).toMatchObject({ by: ASHA, at: 5, shows: { who: "me", quick: ["blocked"] } });
  // The board stays as this person has it, which is not the view again.
  expect([cards(), views()?.textContent]).toEqual(["a b", "Stand-up· changed"]);
});

it("does not save over what a teammate saved meanwhile", async () => {
  await mount();
  const asha = await keep();
  await press(byText("Filters")); await pick("Stand-up");
  await act(async () => { await asha.update(ID, { v: 1, name: "Stand-up", by: ASHA, at: 9, shows: { who: "agents", as: "board" } }); }); await settle();
  expect([cards(), views()?.textContent]).toEqual(["a", "Stand-up· updated"]);
  await press(byText("Everyone")); await pick("Save changes");
  expect(h.toastError).toHaveBeenCalledWith(expect.stringMatching(/^Somebody changed this view meanwhile/));
  expect(asha.get(ID)?.value).toMatchObject({ at: 9, shows: { who: "agents" } });
});

it("renames and removes for everyone, each with Undo, and does not give two views one name", async () => {
  await mount();
  await keep({ name: "Review", shows: { quick: ["overdue"], as: "board" } }, "view.review");
  await keep();
  await press(byText("Filters")); await pick("Stand-up");
  const listening = h.command.size;
  await pick("Rename…"); await name(" review ");
  expect([document.querySelector('[role="dialog"] [role="alert"]')?.textContent, byText("Rename")?.disabled]).toEqual(["There is a view with this name. Choose another.", true]);
  await name("Daily"); await press(byText("Rename"));
  expect(stored().map((v) => v.name).sort()).toEqual(["Daily", "Review"]);
  expect(views()?.textContent).toBe("Daily");
  await undo();
  expect(stored().map((v) => v.name).sort()).toEqual(["Review", "Stand-up"]);
  await pick("Remove for everyone");
  expect(stored().map((v) => v.name)).toEqual(["Review"]);
  expect([views()?.textContent, cards()]).toEqual(["Saved views", "a"]);
  await undo();
  expect(stored().map((v) => v.name).sort()).toEqual(["Review", "Stand-up"]);
  // An Undo that was used, or that a newer one took the place of, listens no more.
  expect(h.command.size).toBe(listening);
});

it("leaves the name a teammate gave since when a rename is undone", async () => {
  await mount();
  const asha = await keep();
  await press(byText("Filters")); await pick("Stand-up");
  await pick("Rename…"); await name("Daily"); await press(byText("Rename"));
  await act(async () => { const now = asha.get(ID); if (now) await asha.patch(ID, { name: "Morning" }, now.value); }); await settle();
  await undo();
  expect(stored().map((v) => v.name)).toEqual(["Morning"]);
  expect(h.toastError).toHaveBeenCalledWith(expect.stringMatching(/^Somebody changed this view meanwhile/));
});

it("lets someone who can only view open one, and nothing else", async () => {
  await as(ASHA, "viewer");
  await press(byText("Filters")); await press(chip("Blocked"));
  expect(views()).toBeNull();
  const r = await device(net, teamScope(ANA)).room<ViewEntry>(ROOM); open.push(r);
  await act(async () => { await r.update(ID, { v: 1, name: "Stand-up", by: ANA, at: 5, shows: { who: "me", as: "board" } }); }); await settle();
  await pick("Stand-up");
  expect(cards()).toBe("b c");
  await press(byText("Everyone")); await press(chip("Blocked")); await press(views());
  expect([...document.querySelectorAll('[role="menuitem"]')]).toHaveLength(1);
});

it("leaves out a milestone that is gone and says so, and lets the view be saved without it", async () => {
  milestones = [];
  await mount();
  await keep({ shows: { quick: ["blocked"], milestone: { id: "m1", name: "Beta" }, as: "board" } });
  await keep({ name: "Beta only", shows: { milestone: { id: "m1", name: "Beta" }, as: "board" } }, "view.betaonly");
  await press(byText("Filters")); await pick("Stand-up");
  expect(cards()).toBe("a b");
  expect(root.querySelector(".sv-gone")?.textContent).toBe("Left out, not on this board any more: the milestone “Beta”.");
  expect(views()?.textContent).toBe("Stand-up");
  await pick("Save changes");
  expect(stored().find((v) => v.name === "Stand-up")?.shows).toEqual({ quick: ["blocked"], as: "board" });
  expect(root.querySelector(".sv-gone")).toBeNull();
  // Nothing of it is left: it still says why, and can be removed.
  await pick("Beta only");
  expect([cards(), !!root.querySelector(".sv-gone")]).toEqual(["a b c d", true]);
  await pick("Remove for everyone");
  expect(stored().map((v) => v.name)).toEqual(["Stand-up"]);
});

it("opens views while offline and changes none, with the name kept in the box", async () => {
  await mount();
  await keep();
  await press(byText("Filters")); await pick("Stand-up");
  await press(chip("Blocked"));
  await act(async () => net.online(ROOM, false)); await settle();
  await pick("Save as a new view…"); await name("Mine"); await press(byText("Save view"));
  expect(stored().map((v) => v.name)).toEqual(["Stand-up"]);
  expect(h.toastError).toHaveBeenCalledWith("You are offline. Saved views can be changed when you are back online.");
  expect(document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value).toBe("Mine");
  await press(byText("Cancel"));
  await pick("Stand-up");
  expect(cards()).toBe("a");
  await act(async () => net.online(ROOM, true)); await settle();
  await press(chip("Blocked")); await pick("Save changes");
  expect(stored()).toMatchObject([{ name: "Stand-up", shows: { who: "me" } }]);
});

it("does not keep what is this person's alone, and says so", async () => {
  await mount();
  const mine = await device(net, teamScope(ANA)).room("board.follows"); open.push(mine);
  await act(async () => { await mine.update("f:a:ana", { t: "follow", v: 1, task: "a", person: "ana", at: 1 }); }); await settle();
  await press(byText("Filters")); await press(chip("Following"));
  expect(cards()).toBe("a");
  expect(views()).toBeNull();
  await press(chip("Blocked")); await press(views());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Not kept, because only you have it: Following.");
  await name("Held up"); await press(byText("Save view"));
  expect(stored()[0]?.shows).toEqual({ quick: ["blocked"], as: "board" });
});

it("keeps to twenty views", async () => {
  await mount();
  const r = await teammate();
  await act(async () => { for (let i = 10; i < 30; i++) await r.update(`view.number${i}`, { v: 1, name: `View ${i}`, by: ASHA, at: 5, shows: { who: "me", as: "board" } }); }); await settle();
  await press(byText("Filters")); await press(chip("Blocked")); await press(views());
  expect(document.querySelectorAll('[role="menuitem"]')).toHaveLength(8);
  await press(row("More views…"));
  expect(document.querySelectorAll('[role="menuitem"]')).toHaveLength(21);
  await press(row("Save this view…")); await name("One more"); await press(byText("Save view"));
  expect(h.toastError).toHaveBeenCalledWith("There are 20 saved views here, as many as Board keeps. Remove one first.");
  expect(stored()).toHaveLength(20);
});

it("keeps a view on this device for a personal board, search words too, and says nothing of a team", async () => {
  const store = new Map<string, unknown>();
  h.collab = device(net, mineScope(), store);
  await act(async () => render(<Board ctx={{ workspace: "local" } as Ctx} />, root)); await settle();
  const find = () => root.querySelector<HTMLInputElement>('input[aria-label="Search tasks"]');
  const type = async (value: string) => { const el = find(); if (el) await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
  await type("dentist"); await press(byText("Filters")); await press(views()); await name("Calls"); await press(byText("Save view"));
  expect(h.toast).toHaveBeenCalledWith("Saved “Calls”");
  expect(JSON.stringify([...store.values()])).toContain('"words":"dentist"');
  // The row stays while a view is on, though a search alone does not open it.
  await press(byText("Filters"));
  expect(root.querySelector("#tb-filters")?.hasAttribute("hidden")).toBe(false);
  await type("");
  expect(views()?.textContent).toBe("Saved views");
  await pick("Calls");
  expect(find()?.value).toBe("dentist");
  await press(views());
  expect(row("Remove")?.textContent).toBe("Remove");
});

it("shows nothing where this Mini has no rooms", async () => {
  h.collab = undefined;
  await mount();
  await press(byText("Filters")); await press(chip("Blocked"));
  expect(views()).toBeNull();
});

it("keeps how the table is set up, for a teammate who opens it; one that says nothing of it leaves theirs alone", async () => {
  await mount();
  await press(byText("Filters")); await press(byText("Table"));
  await vi.waitFor(() => expect(root.querySelector(".tv-bar")).toBeTruthy());
  await press(byText("Group")); await press(row("Assignee"));
  await press(root.querySelector('thead [data-h="due"] .tv-sort'));
  await press(views()); await name("By person"); await press(byText("Save view"));
  expect(stored()).toMatchObject([{ shows: { as: "table", table: { sorts: [{ key: "due", dir: "asc" }], setup: { group: "assignee" } } } }]);
  await keep({ name: "Stuck", shows: { quick: ["blocked"], as: "table" } }, "view.stuck1");
  await as(ASHA);
  await press(byText("Filters")); await pick("By person");
  await vi.waitFor(() => expect(root.querySelectorAll(".tv-group")).toHaveLength(3));
  expect(views()?.getAttribute("aria-label")).toBe("Saved view: By person");
  await press(byText("Grouped by Assignee")); await press(row("Status"));
  expect(views()?.textContent).toBe("By person· changed");
  await pick("Stuck");
  expect([views()?.textContent, byText("Grouped by Status")?.textContent, cards()]).toEqual(["Stuck", "Grouped by Status", "a b"]);
});
