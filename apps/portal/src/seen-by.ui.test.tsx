// @vitest-environment happy-dom
// Under your own check-in: who has seen it, with the names on a press.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import type { ProjectRow } from "./projects";

const fx = vi.hoisted(() => ({ request: vi.fn(), updates: [] as unknown[] }));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), mini: { portal: { request: fx.request } } }));
vi.mock("./portal", async (orig) => ({ ...(await orig<typeof import("./portal")>()), projectUpdates: async () => fx.updates, markProjectUpdateSeen: async () => ({}) }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", people: [], isAdmin: false, role: "member", nav: { section: "projects", params: {} }, me: { user: { id: "me", name: "Asha" } },
  org: { id: "org_1", name: "Acme", role: "member", workspaces: [] }, go: () => {}, nameOf: (id: string) => id,
}) }));
const { ProjectSheet } = await import("./sections/ProjectSheet");
const { rollupProjects } = await import("./projects");
const { seenWords } = await import("./seenBy");

const root = document.body.appendChild(document.createElement("div"));
const row = rollupProjects({ workspaces: [{ id: "ws_1", name: "Eng", role: "member", projects: [{ id: "p1", name: "Launch", role: "member" }] }], tasks: [], meId: "me", today: "2026-12-24" })[0] as ProjectRow;
const update = (id: string, who: string) => ({ id, title: id, body: id, health: "on_track", createdAt: 1, authorId: who, author: { id: who, name: who } });
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async () => { await act(async () => { render(h(ProjectSheet, { row, initialTab: "updates", tasks: [], today: "2026-12-24", onClose: () => {}, onChanged: async () => {} }), root); }); await settle(); };
const item = (id: string) => [...root.querySelectorAll("li")].find((l) => l.textContent?.includes(id));
const press = async (name: string, scope: ParentNode = root) => { const b = [...scope.querySelectorAll("button")].find((x) => x.textContent === name); if (!b) throw new Error(`no ${name}: ${root.textContent}`); await act(async () => { b.click(); }); await settle(); };
const reads = () => fx.request.mock.calls.map((c) => c[2]);
const seen = (...names: string[]) => ({ count: names.length, seen: names.map((name) => ({ userId: name, name, seenAt: 1 })) });

beforeEach(() => { fx.request.mockResolvedValue(seen("Ben", "Cara", "Dan")); });
afterEach(() => { render(null, root); vi.clearAllMocks(); });

it("says it in words", () => {
  expect([[], ["Ben"], ["Ben", "Cara"], ["Ben", "Cara", "Dan"]].map((names) => seenWords({ count: names.length, names }))).toEqual(["Not seen yet", "Seen by Ben", "Seen by Ben and Cara", "Seen by Ben and 2 others"]);
  expect(seenWords({ count: 3, names: null })).toBe("Seen by 3 people");
});

it("shows it under your own check-ins only, opens to the names, and reads an older one when asked", async () => {
  fx.updates = [update("one", "me"), update("theirs", "ben"), update("two", "me"), update("three", "me"), update("four", "me")];
  await show();
  expect(reads()).toEqual(["one", "two", "three"].map((id) => `/project-updates/${id}/seen`));
  expect(item("theirs")?.textContent).not.toMatch(/seen/i);
  await press("Seen by Ben and 2 others", item("one"));
  expect(item("one")?.textContent).toContain("Ben, Cara, Dan");
  await press("Who has seen this", item("four"));
  expect(item("four")?.textContent).toContain("Seen by Ben and 2 others");
});

it("says so when it cannot be checked, and nothing on a portal that keeps no views", async () => {
  fx.updates = [update("one", "me")];
  fx.request.mockRejectedValueOnce(new Error("offline"));
  await show();
  expect(item("one")?.textContent).toContain("Could not check who has seen this.");
  await press("Try again");
  expect(item("one")?.textContent).toContain("Seen by Ben and 2 others");
  render(null, root);
  fx.request.mockRejectedValue(Object.assign(new MiniApiError("not_found", "no route"), { status: 404 }));
  await show();
  expect(item("one")?.textContent).not.toMatch(/seen/i);
});
