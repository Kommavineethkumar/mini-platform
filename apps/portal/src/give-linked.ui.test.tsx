// @vitest-environment happy-dom
// "Give a task…" from Mini's search, on the teammate's sheet: the form opens with it once, for that person only, and only where a
// board is on offer. What the form itself does has its tests (give-task.ui.test.tsx).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Person } from "./types";

const fx = vi.hoisted(() => ({ request: vi.fn(), params: {} as Record<string, string>, workspaces: [] as unknown[] }));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), mini: { context: {}, portal: { request: fx.request }, ui: {} } }));
vi.mock("./session", async (orig) => ({ ...(await orig<typeof import("./session")>()), useSession: () => ({
  account: "acct", role: "member", isAdmin: false, isOperator: false, me: { user: { id: "me", name: "Asha" } }, nameOf: (id: string) => id, go: () => {}, nav: { section: "people", params: fx.params },
  org: { id: "org_1", name: "Acme", workspaces: fx.workspaces },
}) }));
const { BetweenYou } = await import("./sections/BetweenYou");
const { clearPortalGetCache, setAccount } = await import("./portal");

const root = document.body.appendChild(document.createElement("div"));
const person = (userId: string, name: string, teams = ["ws1"]): Person => ({ userId, name, email: `${userId}@x.test`, role: "member", teams: teams.map((workspaceId) => ({ workspaceId, name: "Design", role: "member", lead: false })) });
const ben = person("ben", "Ben");
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async (who = ben) => { await act(async () => { render(<BetweenYou person={who} onOpen={() => {}} />, root); }); await settle(); };
const form = () => document.querySelector(".mini-dialog")?.getAttribute("aria-label");
const press = async (name: string) => { await act(async () => { [...document.querySelectorAll("button")].find((b) => b.textContent === name)?.click(); }); await settle(); };

beforeEach(() => {
  setAccount("acct"); clearPortalGetCache(); fx.params = { person: "ben", give: "1" };
  fx.workspaces = [{ id: "ws1", name: "Design", role: "member", projects: [] }];
  fx.request.mockImplementation(async () => ({ tasks: [] }));
});
afterEach(async () => { render(null, root); await settle(); vi.clearAllMocks(); });

it("opens the form once and gives nothing by itself; the next link opens it again", async () => {
  await show();
  expect(form()).toBe("Give Ben a task");
  await press("Cancel");
  expect(form()).toBeUndefined();
  render(null, root);
  await show();
  expect(form()).toBeUndefined();
  fx.params = { ...fx.params };
  await show();
  expect(form()).toBe("Give Ben a task");
  expect(fx.request.mock.calls.every((c) => c[1] === "GET")).toBe(true);
});

it("opens nothing for another person, nor where no board is on offer, now or later", async () => {
  await show(person("sam", "Sam"));
  expect(form()).toBeUndefined();
  render(null, root);
  fx.params = { person: "ben", give: "1" };
  await show(person("ben", "Ben", []));
  expect(document.body.textContent).toContain("Between you two");
  expect(form()).toBeUndefined();
  await show(ben);
  expect(form()).toBeUndefined();
});

it("waits a moment for the teams a person is in, and does not need the tasks", async () => {
  let fail: (e: unknown) => void = () => {};
  fx.request.mockImplementation(() => new Promise((_, no) => { fail = no; }));
  await show(person("ben", "Ben", []));
  expect(form()).toBeUndefined();
  await show(ben);
  expect(form()).toBe("Give Ben a task");
  fail(new Error("offline"));
  await settle();
  expect(form()).toBe("Give Ben a task");
});
