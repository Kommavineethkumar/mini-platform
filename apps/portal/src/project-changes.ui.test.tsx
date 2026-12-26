// @vitest-environment happy-dom
// "What changed" on a project's Home, over a pretend portal: the rows, where each goes, and what a list that cannot be read says.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import { activityId } from "@mini/types/teamActivity";
import type { ProjectRow } from "./projects";
import type { OrgTask } from "./types";

const fx = vi.hoisted(() => ({ request: vi.fn(), appsAt: vi.fn(), openItem: vi.fn(), openView: vi.fn(), go: vi.fn(), active: new Set<(on: boolean) => void>() }));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()), appsAt: fx.appsAt,
  mini: { portal: { request: fx.request }, shared: { openItem: fx.openItem }, ui: { openView: fx.openView }, onActive: (f: (on: boolean) => void) => { fx.active.add(f); f(true); return () => { fx.active.delete(f); }; } },
}));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", role: "member", me: { user: { id: "me", name: "Asha" } }, nameOf: (id: string) => ({ priya: "Priya", ben: "Ben" })[id] ?? "Someone", org: { id: "org_1", name: "Acme", workspaces: [] }, go: fx.go,
}) }));
const { ProjectChanges } = await import("./sections/ProjectChanges");

const HOUR = 3_600_000, NOTES = "dev.mini.notes", BOARD = "dev.mini.teamboard", PORTAL = "dev.mini.portal";
const row = { kind: "project", key: "p1", projectId: "acct/p1", workspaceId: "acct/ws1", name: "Launch" } as ProjectRow;
const task = (id: string): OrgTask => ({ id, title: `Task ${id}`, workspaceId: "ws1", projectId: "p1", columnName: "To do", createdAt: 1 } as OrgTask);
const comment = (id: string, ago: number) => ({ type: "task.commented", at: Date.now() - ago, actorId: "priya", target: { kind: "task", id }, scope: { projectId: "p1" }, data: {} });
const told = (app: string, key: string, by: string, ago: number, did: string[]) => [activityId(app, key, by), { seq: 1, by, at: Date.now() - ago, value: { v: 1, app, key, title: key, by, byName: by === "ben" ? "Ben" : "Priya", did } }];

let room: unknown[] | Error = [], events: unknown[] | Error = [];
const onTab = vi.fn(), root = document.body.appendChild(document.createElement("div"));
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async (tasks: OrgTask[] = [], shared: never[] = []) => { await act(async () => { render(h(ProjectChanges, { row, tasks, shared, onTab }), root); }); await settle(); };
const rows = () => [...root.querySelectorAll("ul.portal-list > li")].map((l) => l.querySelector("button")?.getAttribute("aria-label") ?? `not to press: ${l.textContent}`);
const press = async (name: RegExp) => { const b = [...root.querySelectorAll("button")].find((x) => name.test(x.getAttribute("aria-label") ?? x.textContent ?? "")); if (!b) throw new Error(`no ${name}`); await act(async () => { b.click(); }); await settle(); };

beforeEach(() => {
  room = []; events = [];
  fx.request.mockImplementation(async (_a: string, _m: string, path: string) => {
    const from = path.includes("/core/activity") ? room : events;
    if (from instanceof Error) throw from;
    return from === room ? { head: 1, entries: Object.fromEntries(room as [string, unknown][]) } : { events, cursor: 9 };
  });
  fx.appsAt.mockResolvedValue([[BOARD, "Board"], [NOTES, "Notes"], [PORTAL, "Portal"]].map(([id, name]) => ({ id, name, enabled: true })));
});
afterEach(() => { render(null, root); vi.clearAllMocks(); });

describe("What changed", () => {
  it("is not there while nothing changed", async () => { await show([task("a")]); expect(root.textContent).toBe(""); });

  it("lists what people did in any app, and each row opens the thing", async () => {
    room = [told(NOTES, "note:1", "ben", 2 * HOUR, ["added a table"]), told(PORTAL, "project:p1", "ben", 3 * HOUR, ["posted a check-in"])];
    events = [comment("a", HOUR)];
    await show([task("a")]);
    expect(root.querySelector("ul")?.getAttribute("aria-label")).toBe("What changed in Launch");
    expect(rows()).toEqual(["Task a. Priya commented on it · Board. 1 h ago", "note:1. Ben added a table · Notes. 2 h ago", "Posted a check-in. Ben · Portal. 3 h ago"]);
    await press(/^Task a/);
    expect(fx.openView.mock.calls[0]?.[0]).toMatchObject({ app: BOARD, params: { project: "p1", task: "a" } });
    await press(/^note:1/);
    expect(fx.openItem.mock.calls[0]?.[0]).toMatchObject({ app: NOTES, key: "note:1", context: { project: "p1" } });
    await press(/^Posted/);
    expect(onTab).toHaveBeenCalledWith("updates");
  });

  it("shows five, then all", async () => {
    room = Array.from({ length: 7 }, (_, i) => told(NOTES, `note:${i}`, "ben", (i + 1) * HOUR, []));
    await show();
    expect(rows()).toHaveLength(5);
    await press(/^Show all \(7\)$/);
    expect(rows()).toHaveLength(7);
    await press(/^Show fewer$/);
    expect(rows()).toHaveLength(5);
  });

  it("says why a thing of an app that is off does not open", async () => {
    fx.appsAt.mockResolvedValue([{ id: NOTES, name: "Notes", enabled: false }]);
    room = [told(NOTES, "note:1", "ben", HOUR, [])];
    await show();
    expect(rows()).toEqual([expect.stringMatching(/^not to press: note:1Ben changed it · Notes/)]);
    // Why, once for the app, under the list.
    expect(root.textContent).toContain("Notes is turned off in this project, so what changed in it does not open from here.");
  });

  it("says so when a list cannot be read, keeps the rest, and tries again", async () => {
    room = new MiniApiError("internal", "no");
    events = [comment("a", HOUR)];
    await show([task("a")]);
    expect(rows()).toHaveLength(1);
    expect(root.textContent).toContain("Some of this could not be checked.");
    room = [told(NOTES, "note:1", "ben", 2 * HOUR, [])];
    await press(/^Try again$/);
    expect(rows()).toHaveLength(2);
    expect(root.textContent).not.toContain("could not be checked");
  });

  it("is quiet where the lists are not this person's to read", async () => {
    room = Object.assign(new MiniApiError("forbidden", "no"), { status: 403 }); events = Object.assign(new MiniApiError("not_found", "no route"), { status: 404 });
    await show();
    expect(root.textContent).toBe("");
  });

  it("reads again when a task changes", async () => {
    await show([task("a")]);
    events = [comment("a", 0)];
    await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks"] } })); });
    await settle();
    expect(rows()).toHaveLength(1);
  });
});
