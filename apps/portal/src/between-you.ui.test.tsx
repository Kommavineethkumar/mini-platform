// @vitest-environment happy-dom
// "Between you two" on a person's sheet, over a pretend portal: the rows, opening one, what a failed read says, who does not
// get the section, and that it leaves a title being written alone.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Person } from "./types";

const fx = vi.hoisted(() => ({ tasks: [] as unknown[], request: vi.fn(), openView: vi.fn(), role: "member", me: "me", failing: undefined as RegExp | undefined }));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), mini: { portal: { request: fx.request }, ui: { openView: fx.openView } } }));
vi.mock("./session", async (orig) => ({ ...(await orig<typeof import("./session")>()), useSession: () => ({
  account: "acct", role: fx.role, isAdmin: fx.role === "admin", isOperator: false, me: { user: { id: fx.me, name: "Asha" } }, nameOf: (id: string) => id, go: () => {},
  org: { id: "acct/org_1", name: "Acme", workspaces: [{ id: "acct/ws_1", name: "Eng", role: "member", projects: [{ id: "p1", name: "Launch", role: "" }] }] },
}) }));
const { PersonSheet } = await import("./sections/PersonSheet");
const { clearPortalGetCache, setAccount } = await import("./portal");

const root = document.body.appendChild(document.createElement("div"));
const ben: Person = { userId: "ben", name: "Ben", email: "ben@acme.test", role: "member", teams: [{ workspaceId: "ws_1", name: "Eng", role: "member", lead: false }] };
const task = (id: string, o: Record<string, unknown> = {}) => ({ id, title: id, workspaceId: "ws_1", projectId: "p1", assignee: "user:ben", scope: { workspace: { id: "ws_1", name: "Eng" }, project: { id: "p1", name: "Launch" } }, ...o });
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async (person = ben) => { await act(async () => { render(h(PersonSheet, { person, people: [person], onOpen: () => {}, onClose: () => {}, onSaved: async () => {} }), root); }); await settle(); };
const change = async () => { await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks"] } })); }); await settle(); };
const button = (name: string | RegExp) => [...document.querySelectorAll("button")].find((b) => { const n = b.getAttribute("aria-label") ?? b.textContent ?? ""; return typeof name === "string" ? n === name : name.test(n); });
const press = async (name: string | RegExp) => { const b = button(name); if (!b) throw new Error(`missing ${name} in ${document.body.textContent}`); await act(async () => { b.click(); }); await settle(); };
const list = () => [...document.querySelectorAll('ul[aria-label="Open tasks you can both see"] > li')].map((li) => li.textContent);
const headings = () => [...document.querySelectorAll("h3")].map((e) => e.textContent);

beforeEach(() => {
  setAccount("acct"); clearPortalGetCache(); fx.role = "member"; fx.me = "me"; fx.tasks = [];
  fx.failing = undefined;
  fx.request.mockImplementation(async (_a: string, _m: string, path: string) => { if (fx.failing?.test(path)) throw new Error("offline"); return { tasks: fx.tasks }; });
});
afterEach(() => { act(() => render(null, root)); vi.clearAllMocks(); });

it("shows five rows above Teams, who gave each, and opens one on its board", async () => {
  fx.tasks = [task("a", { assignedBy: "user:me", due: "2020-01-01" }), task("b", { assignee: "user:me", assignedBy: "user:ben" }), ...["c", "d", "e", "f"].map((id) => task(id))];
  await show();
  expect(headings()).toEqual(expect.arrayContaining(["Between you two", "Teams"]));
  expect(headings().indexOf("Between you two")).toBeLessThan(headings().indexOf("Teams"));
  expect(document.body.textContent).toContain("6 open, 1 overdue");
  expect(list()).toHaveLength(5);
  expect(list()[0]).toMatch(/^aLaunch · You gave this\d+ days overdue$/);
  expect(list()[1]).toBe("bLaunch · They gave you this");
  expect(list()[2]).toBe("cLaunch");
  expect(document.body.textContent).toContain("You are both in Launch.");
  await press("Show all (6)");
  expect(list()).toHaveLength(6);
  await press(/^b\. Launch\. They gave you this\. Open on the board$/);
  expect(fx.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ params: expect.objectContaining({ workspace: "ws_1", project: "p1", task: "b" }) }));
  // One read of the tasks, one of what teammates say of themselves, one of their profile, one of who is away and one of what they were thanked for, and nothing on the board opens once the sheet was closed.
  expect(fx.request.mock.calls.map((c) => String(c[2]).split("?")[0]).sort()).toEqual(["/orgs/org_1/collab/workspace/ws_1/core/status", "/orgs/org_1/profiles/ben", "/orgs/org_1/tasks", "/orgs/org_1/thanks", "/orgs/org_1/time-away"]);
  const row = button(/^b\. /);
  await act(async () => { button("Close")?.click(); row?.click(); });
  expect(fx.openView).toHaveBeenCalledTimes(1);
});

it("says that there is nothing the reader can see, never that the teammate has nothing", async () => {
  await show();
  expect(document.body.textContent).toContain("No open tasks you can see.");
  expect(list()).toEqual([]);
});

it("says a read failed, keeps the rest of the sheet, and reads again when asked", async () => {
  fx.failing = /\/tasks/;
  await show();
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("Could not read tasks");
  expect(document.body.textContent).not.toContain("No open tasks");
  expect(button("Message")).toBeDefined();
  expect(document.querySelector(`ul[aria-label="Ben's teams"]`)).not.toBeNull();
  fx.failing = undefined; fx.tasks = [task("a")];
  await press("Try again");
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(list()).toHaveLength(1);
});

it("keeps the rows it had when a later read fails", async () => {
  fx.tasks = [task("a")];
  await show();
  fx.request.mockRejectedValue(new Error("offline"));
  await change();
  expect(document.body.textContent).toContain("Could not read tasks");
  expect(list()).toHaveLength(1);
});

it("is not on your own sheet, nor for a guest, and reads no tasks there", async () => {
  await show({ ...ben, userId: "me" });
  fx.role = "guest";
  await show();
  expect(headings()).not.toContain("Between you two");
  // Their own sheet reads their own time away, profile and thanks, and nothing else.
  expect(fx.request.mock.calls.map((c) => String(c[2]).split("?")[0]).sort()).toEqual(["/orgs/org_1/profiles/me", "/orgs/org_1/thanks", "/orgs/org_1/time-away"]);
});

it("follows a change to tasks without touching a title being written, and opening a task keeps it", async () => {
  fx.role = "admin"; fx.tasks = [task("a")];
  await show();
  const input = document.querySelector("input");
  if (!input) throw new Error("no title");
  await act(async () => { input.value = "Designer"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  fx.tasks = [task("a"), task("b", { title: "<b>x</b>" })];
  await change();
  expect(list()).toHaveLength(2);
  expect(document.querySelector("ul b")).toBeNull();
  await press(/^a\. /);
  expect(document.querySelector("input")?.value).toBe("Designer");
  expect(button("Save changes")?.disabled).toBe(false);
});
