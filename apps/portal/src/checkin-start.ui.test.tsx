// @vitest-environment happy-dom
// The check-in dialog that starts from what happened: what it says it found, putting it in the box, taking it back, and the Agent.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import type { ProjectRow } from "./projects";
import type { OrgTask } from "./types";

const fx = vi.hoisted(() => ({ milestones: vi.fn(), snapshots: vi.fn(), post: vi.fn(), send: vi.fn(), toast: vi.fn(), updates: [] as unknown[] }));
vi.mock("./host", async (orig) => ({ ...(await orig<typeof import("./host")>()), mini: { portal: { request: async () => ({}) }, intents: { send: fx.send }, ui: { toast: fx.toast } } }));
vi.mock("./portal", async (orig) => ({ ...(await orig<typeof import("./portal")>()), projectUpdates: async () => fx.updates, markProjectUpdateSeen: async () => ({}), milestones: fx.milestones, snapshots: fx.snapshots, postProjectUpdate: fx.post }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", people: [], isAdmin: false, role: "member", nav: { section: "projects", params: {} }, me: { user: { id: "me", name: "Asha" } },
  org: { id: "org_1", name: "Acme", role: "member", workspaces: [] }, go: () => {}, nameOf: (id: string) => id,
}) }));
const { ProjectSheet } = await import("./sections/ProjectSheet");
const { rollupProjects } = await import("./projects");

const root = document.body.appendChild(document.createElement("div"));
const DAY = 86_400_000, TODAY = "2026-12-24";
const task = (title: string, o: object = {}) => ({ id: title, title, workspaceId: "ws_1", projectId: "p1", updatedAt: Date.now() - DAY, assignee: "user:ben", assigneeLabel: "Ben", columnName: "To do", ...o }) as OrgTask;
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name);
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`no ${name}: ${document.body.textContent}`); await act(async () => { b.click(); }); await settle(); };
const box = () => document.querySelector('textarea[aria-label="Update"]') as HTMLTextAreaElement;
const type = async (text: string) => { await act(async () => { box().value = text; box().dispatchEvent(new Event("input", { bubbles: true })); }); };
const dialog = () => document.querySelector('[role="dialog"][aria-label^="Check in"], .mini-dialog')?.textContent ?? "";
const open = async (tasks: OrgTask[] | undefined = [task("Fix login", { done: true }), task("Rename", { blocked: true })]) => {
  const row = rollupProjects({ workspaces: [{ id: "ws_1", name: "Eng", role: "member", projects: [{ id: "p1", name: "Launch", role: "member" }] }], tasks: tasks ?? [], meId: "me", today: TODAY })[0] as ProjectRow;
  await act(async () => { render(h(ProjectSheet, { row, initialTab: "updates", tasks, today: TODAY, onClose: () => {}, onChanged: async () => {} }), root); });
  await settle();
  expect(fx.milestones).not.toHaveBeenCalled();
  expect(fx.snapshots).not.toHaveBeenCalled();
  await press("Post the first check-in");
};
const TEXT = "What moved\n- Fix login (Ben)\n- Plan, shared by Ana\n\nWhat is in the way\n- Rename (Ben), blocked";

beforeEach(() => {
  fx.updates = []; fx.milestones.mockResolvedValue([]); fx.post.mockResolvedValue({});
  fx.snapshots.mockResolvedValue([{ id: "s1", kind: "page", title: "Plan", authorId: "ana", authorName: "Ana", projectId: "p1", createdAt: Date.now() - DAY }]);
  fx.send.mockResolvedValue({ ok: true, handler: "x" });
});
afterEach(async () => { render(null, root); await settle(); vi.clearAllMocks(); });

it("says what it found, puts it in the empty box, posts nothing, and takes it back", async () => {
  await open();
  expect(fx.milestones.mock.calls).toEqual([["p1"]]);
  expect(fx.snapshots.mock.calls).toEqual([["org_1", { project: "p1", limit: 100 }]]);
  expect(dialog()).toMatch(/1 finished, 1 shared since .*\. 1 blocked\./);
  await press("Start from what happened");
  expect(box().value).toBe(TEXT);
  expect(button("Start from what happened")).toBeUndefined();
  expect(fx.post).not.toHaveBeenCalled();
  await press("Undo");
  expect(box().value).toBe("");
  await press("Start from what happened");
  await press("Post check-in");
  expect(fx.post).toHaveBeenCalledExactlyOnceWith("p1", { health: "on_track", body: TEXT });
});

it("goes under words that are there, and cannot be taken back once the person typed", async () => {
  await open();
  await type("Good week.");
  await press("Start from what happened");
  expect(box().value).toBe(`Good week.\n\n${TEXT}`);
  await press("Undo");
  expect(box().value).toBe("Good week.");
  await press("Start from what happened");
  await type(`${box().value} Mine.`);
  expect(button("Undo")).toBeUndefined();
  expect(button("Start from what happened")).toBeUndefined();
  await type("");
  expect(button("Start from what happened")).toBeDefined();
});

it("counts from the latest check-in, and has no button when nothing happened since", async () => {
  await open([]);
  await press("Cancel");
  render(null, root); vi.clearAllMocks();
  fx.updates = [{ id: "u1", body: "b", health: "on_track", createdAt: Date.now() - 60_000, authorId: "me" }];
  const row = rollupProjects({ workspaces: [{ id: "ws_1", name: "Eng", role: "member", projects: [{ id: "p1", name: "Launch", role: "member" }] }], tasks: [], meId: "me", today: TODAY })[0] as ProjectRow;
  await act(async () => { render(h(ProjectSheet, { row, initialTab: "updates", tasks: [task("Fix login", { done: true })], today: TODAY, onClose: () => {}, onChanged: async () => {} }), root); });
  await settle();
  await press("Post check-in");
  expect(dialog()).toContain("Nothing recorded since");
  expect(button("Start from what happened")).toBeUndefined();
});

it("leaves out what could not be read and says so; a portal without milestones just has none", async () => {
  fx.snapshots.mockRejectedValue(new Error("offline"));
  fx.milestones.mockRejectedValue(Object.assign(new MiniApiError("not_found", "no route"), { status: 404 }));
  await open();
  expect(dialog()).toContain("Could not read what was shared.");
  await press("Start from what happened");
  expect(box().value).not.toContain("Plan");
  expect(box().value).toContain("Fix login");
});

it("does nothing to the box while the person is still composing a word", async () => {
  await open();
  await act(async () => { box().dispatchEvent(new Event("compositionstart", { bubbles: true })); });
  expect(button("Start from what happened")?.disabled).toBe(true);
});

it("hints at the health the open work points to and leaves the chosen one alone", async () => {
  await open([task("Late", { due: "2026-12-01" })]);
  expect(dialog()).not.toContain("point to");
  await act(async () => { [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === "On track")?.click(); });
  expect(dialog()).toContain("Overdue work and the target date point to: Off track.");
  await press("Start from what happened");
  expect([...document.querySelectorAll('[role="radio"][aria-checked="true"]')].map((b) => b.textContent)).toEqual(["On track"]);
});

it("hands the draft to the Agent as a question that is not sent, and keeps it", async () => {
  await open();
  expect(button("Ask the Agent to word it")).toBeUndefined();
  await type("Good week.");
  await press("Ask the Agent to word it");
  expect(fx.send).toHaveBeenCalledExactlyOnceWith({ intent: "ask.agent", data: { prompt: expect.stringContaining("project Launch."), attachments: [{ kind: "text", title: "Check-in draft", text: "Good week." }] } });
  expect(box().value).toBe("Good week.");
  fx.send.mockRejectedValueOnce(new Error("timeout"));
  await press("Ask the Agent to word it");
  expect(box().value).toBe("Good week.");
  await type("token ghp_0123456789abcdefghijABCDEFGHIJ012345");
  await press("Ask the Agent to word it");
  expect(fx.send).toHaveBeenCalledTimes(2);
  expect(dialog()).toContain("This looks like it contains a password, token or key.");
});
