// @vitest-environment happy-dom
// Goals, in the shell against a small stand-in for the Portal: what Home and the dialog say, and what adding, changing, reaching and
// taking out a goal writes. state/goals.e2e.test.ts does the same with two people on the real Portal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { goalId, goalValue } from "../state/goals";
import { goalsChanged, goalsSheet, openGoals, resetGoalsForTests } from "../state/goalsStore";
import { resetGoalWordsForTests } from "../state/goalWords";
import { apps, contexts, layout, status, toasts } from "../state/store";
import { resetShelfForTests } from "../state/teamShelf";
import { shelfValue } from "../state/teamShelfLogic";
import { paletteCommands } from "./commands";
import { GoalsDialog } from "./GoalsDialog";
import { HomeGoals } from "./HomeGoals";

const NOTES = "dev.mini.notes", BOARD = "dev.mini.teamboard";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
type Entry = { value: unknown; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ answers: {} as Record<string, unknown>, rooms: {} as Record<string, Record<string, Entry>>, seq: 0, writes: 0, down: false, said: null as unknown }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  // A room, by its name, that takes ops as the Portal does.
  const req = async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown; ifSeq?: number }[] }) => {
    await Promise.resolve();
    if (portal.down) throw new m.HostError(502, { code: "upstream_error", message: "down" } as never);
    const name = /\/([a-z-]+)(?:\/ops)?(?:\?|$)/.exec(path)?.[1] ?? "";
    portal.rooms[name] ??= {};
    const room = portal.rooms[name];
    if (method === "GET") return { head: portal.seq, entries: structuredClone(room) };
    portal.writes++;
    const applied: object[] = [], rejected: object[] = [];
    (body?.ops ?? []).forEach((op, i) => {
      if (op.ifSeq !== undefined && op.ifSeq !== (room[op.id]?.seq ?? 0)) { rejected.push({ i, code: "conflict" }); return; }
      portal.seq++;
      if (op.op === "set") room[op.id] = { value: op.value, seq: portal.seq, by: "u_me", at: Date.now() }; else delete room[op.id];
      applied.push({ i, seq: portal.seq });
    });
    return { applied, rejected };
  };
  return { ...m, req, api: { ...m.api, invoke: async () => { await Promise.resolve(); return { status: "ok", output: portal.said }; }, portal: async (_a: string, _m: string, path: string) => { await Promise.resolve(); return structuredClone(portal.answers[path.split("?")[0]] ?? {}); } } };
});

let root: HTMLElement;
const flush = (ms = 8) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 40; i++) await Promise.resolve(); });
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const button = (name: string, from: ParentNode | null = dialog()) => [...must(from).querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const click = async (el: HTMLElement | null | undefined) => { await act(async () => { must(el).click(); }); await flush(); };
const type = async (el: HTMLInputElement | null | undefined, v: string) => { await act(async () => { must(el).value = v; must(el).dispatchEvent(new Event("input", { bubbles: true })); }); };
const box = (label: string) => [...must(dialog()).querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))?.querySelector("input");
const words = () => must(dialog()).querySelector<HTMLInputElement>(".goals-words input");
const rows = () => [...root.querySelectorAll<HTMLElement>("[data-home=goals] .home-row")].map((r) => [r.querySelector(".home-row-title")?.textContent, r.querySelector(".home-row-sub")?.textContent]);
const tree = (role = "member") => ({
  active: { account: "acc", org: "org", workspace: "acc/ws" }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }],
}) as never;
const show = async (quiet = false) => { await act(async () => { render(h("div", {}, h(HomeGoals, { quiet }), h(GoalsDialog, {})), root); }); await flush(); };
const open = async (at?: string) => { await act(async () => { openGoals(undefined, at); }); await flush(); };
const put = (room: string, id: string, value: unknown) => { portal.rooms[room] ??= {}; portal.rooms[room][id] = { value, seq: ++portal.seq, by: "u_asha", at: Date.now() }; };
const goal = (id: string, title: string, tasks: string[] = [], more: object = {}) => put("goals", goalId(id), goalValue({ title, tasks, milestones: [], shelf: [], pos: portal.seq, ...more }));
const kept = () => Object.values(portal.rooms.goals ?? {}).map((e) => e.value as Record<string, unknown>);
const heard = async (ev: object, ms = 8) => { await act(async () => { goalsChanged({ account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, ...ev } as never); }); await flush(ms); };
const task = (id: string, title: string, column = "todo") => ({ id, title, column });

/** The project "Launch" is in front, with Check-ins installed. */
function inProject(): void {
  const board = portal.answers["workspaces/ws/board"];
  contexts.value = { active: { account: "acc", org: "org", workspace: "acc/ws", project: "p1" }, local: [], accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Ben" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: [{ id: "p1", name: "Launch", role: "member" }] }] }] }] } as never;
  portal.answers = { "projects/p1/board": board, "projects/p1/milestones": { milestones: [] } };
  apps.value = [...apps.value, { id: "dev.mini.checkin", enabled: true, scope: { kind: "local" }, manifest: { id: "dev.mini.checkin", name: "Check-ins", views: [{ id: "main", title: "Check-ins", slots: ["pane"], default: "pane" }], actions: [{ id: "checkin.goals.list.v1" }] } }] as never;
}

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  localStorage.clear(); resetGoalsForTests(); resetGoalWordsForTests(); resetShelfForTests();
  Object.assign(portal, { rooms: {}, seq: 0, writes: 0, down: false, said: null });
  portal.answers = {
    "workspaces/ws/board": { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [task("t1", "Write the copy", "done"), task("t2", "Take the pictures"), task("t3", "Check it on phones")] },
    "workspaces/ws/milestones": { milestones: [] },
  };
  status.value = "online" as never; toasts.value = []; layout.value = { mode: 1, items: [] } as never;
  apps.value = [[NOTES, "Notes"], [BOARD, "Board"]].map(([id, name]) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, views: [{ id: "main", title: "Main", slots: ["pane"] }] } })) as never;
  contexts.value = tree();
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });

describe("on Home", () => {
  it("shows how far each goal is by its work, and nothing while there are none or titles are held back", async () => {
    await show();
    expect(root.querySelector("[data-home=goals]")).toBeNull();
    goal("a", "Open the beta", ["t1", "t2", "gone"]);
    await heard({ type: "portal.collab.ops", target: { id: "core/goals" } });
    expect(rows()).toEqual([["Open the beta", "1 of 2 done"]]);
    await show(true);
    expect(root.querySelector("[data-home=goals]")).toBeNull();
  });
  it("follows the board, and shows three of more", async () => {
    for (const x of ["a", "b", "c", "d"]) goal(x, `Goal ${x}`, ["t1", "t2"]);
    await show();
    expect(rows().length).toBe(3);
    expect(must(root.querySelector(".home-sec-head button")).textContent).toBe("See all 4");
    (portal.answers["workspaces/ws/board"] as { tasks: { column: string }[] }).tasks[1].column = "done";
    await heard({ type: "portal.event", action: "task.update" }, 1600);
    expect(rows()[0]).toEqual(["Goal a", "All 2 done"]);
  });
  it("shows beside the work what was said of a goal in check-ins, and leaves the goal as it is", async () => {
    goal("a", "Open the beta", ["t1", "t2"]); goal("b", "Win back Harbor");
    portal.said = { known: true, goals: [{ linkedTo: { app: "home", goal: "a" }, now: "55% of 100%", sure: "Likely", lastSaid: "Last talked about today" }, { linkedTo: { app: "home", goal: "b" }, now: "0% of 100%", lastSaid: "Added today, nothing said yet" }, { linkedTo: { app: "dashboard", goal: "b" }, now: "9", sure: "Likely", lastSaid: "x" }] };
    await show();
    expect(root.querySelector(".goal-words")).toBeNull();
    inProject();
    await show(); await open();
    expect([...root.querySelectorAll(".goal-words")].map((x) => x.textContent)).toEqual(["In check-ins: 55% of 100%, likely. Last talked about today"]);
    expect(dialog()?.querySelector("[data-goal=a]")?.textContent).toContain("1 of 2 doneIn check-ins: 55% of 100%, likely.");
    expect(portal.writes).toBe(0);
  });
  it("hands one goal over to Check-ins from a project, or opens it there when it is used already", async () => {
    inProject();
    goal("a", "Open the beta", [], { day: "2027-01-15" }); goal("b", "Win back Harbor");
    portal.said = { known: true, goals: [{ linkedTo: { app: "home", goal: "b" }, now: "0% of 100%", lastSaid: "Added today, nothing said yet" }] };
    await show(); await open();
    expect(button("Open “Win back Harbor” in check-ins")?.textContent).toBe("Open in check-ins");
    await click(button("Use “Open the beta” in check-ins"));
    expect(dialog()).toBeNull();
    expect((layout.value as unknown as { items: { appId: string; params?: unknown }[] }).items.find((i) => i.appId === "dev.mini.checkin")?.params).toEqual({ goalFromHome: { id: "a", title: "Open the beta", day: "2027-01-15" }, at: expect.any(Number) });
    expect(portal.writes).toBe(0);
  });
  it("opens the goal that was pressed, with its work", async () => {
    goal("a", "Open the beta", ["t1", "t2"]); goal("b", "Win back Harbor", ["t3"]);
    await show();
    await click(root.querySelectorAll<HTMLElement>("[data-home=goals] .home-row")[1]);
    expect(dialog()?.querySelector("[data-goal=b] .goals-work")?.textContent).toContain("Check it on phones");
    expect(dialog()?.querySelector("[data-goal=a] .goals-work")).toBeNull();
    expect((document.activeElement as HTMLElement | null)?.textContent).toBe("Win back Harbor");
  });
});

describe("the dialog", () => {
  it("adds a goal with its work, says how far that is, and takes it back", async () => {
    await show(); await open();
    expect(dialog()?.textContent).toContain("No goals yet");
    await click(button("Add a goal"));
    expect(button("Save goal")?.disabled).toBe(true);
    await type(words(), "Open the beta");
    await click(box("Write the copy")); await click(box("Take the pictures"));
    expect(must(dialog()).querySelector(".goals-pick > p[role=status]")?.textContent).toBe("1 of 2 done");
    expect(portal.writes).toBe(0);
    await click(button("Save goal"));
    expect(kept()).toEqual([{ v: 1, title: "Open the beta", tasks: ["t1", "t2"], milestones: [], shelf: [], pos: 1 }]);
    expect(rows()).toEqual([["Open the beta", "1 of 2 done"]]);
    await act(async () => { must(toasts.value.at(-1)?.onAction)(); }); await flush();
    expect(kept()).toEqual([]);
    expect(dialog()?.textContent).toContain("No goals yet");
  });
  it("says which agent added a goal, until a person gives it other words", async () => {
    goal("a", "Open the beta", ["t1", "t2"], { via: "Claude" });
    await show(); await open();
    expect(dialog()?.querySelector("[data-goal=a] .goals-far")?.textContent).toBe("1 of 2 doneAdded via Claude");
    await click(button("Change “Open the beta”"));
    await type(words(), "Open the beta to all"); await click(button("Save goal"));
    expect(kept()[0]).toMatchObject({ title: "Open the beta to all" });
    expect(kept()[0]).not.toHaveProperty("via");
  });
  it("offers what is on the team shelf by its id alone", async () => {
    const id = discussionEntryId(NOTES, "n1");
    put("shelf", id, shelfValue({ id, app: NOTES, view: "main", key: "n1", title: "Launch plan", by: { id: "u_asha", name: "Asha" }, at: Date.now(), pos: 1 } as never));
    goal("a", "Open the beta", ["t1"]);
    await show(); await open();
    await click(button("Change “Open the beta”"));
    await click(box("Launch plan"));
    await click(button("Save goal"));
    expect(JSON.stringify(kept())).not.toContain("Launch plan");
    await click(button("Show the work for “Open the beta”"));
    expect(dialog()?.querySelector(".goals-work")?.textContent).toContain("Launch plan");
    // Off the shelf, it is named nowhere.
    portal.rooms.shelf = {}; resetShelfForTests();
    await act(async () => { goalsSheet.value = null; }); await open("a");
    expect(dialog()?.textContent).not.toContain("Launch plan");
  });
  it("does not write over a teammate, says so, and puts it there the second time", async () => {
    goal("a", "Open the beta", ["t1"]);
    await show(); await open();
    await click(button("Change “Open the beta”"));
    await type(words(), "Open the beta to all");
    goal("a", "Open the beta in May", ["t1"]);
    await click(button("Save goal"));
    expect(must(dialog()).querySelector("[role=alert]")?.textContent).toContain("A teammate changed this goal");
    expect(kept()[0].title).toBe("Open the beta in May");
    await click(button("Save goal"));
    expect(kept()[0].title).toBe("Open the beta to all");
  });
  it("marks a goal as reached, opens it again, and takes one out", async () => {
    goal("a", "Open the beta", ["t1"]);
    await show(); await open();
    await click(button("Mark “Open the beta” as reached"));
    expect(typeof kept()[0].reached).toBe("number");
    expect(root.querySelector("[data-home=goals]")).toBeNull();
    expect(must(dialog()).querySelector(".goals-reached")?.textContent).toContain("Reached today");
    await click(button("Open “Open the beta” again"));
    expect(kept()[0].reached).toBeUndefined();
    await click(button("Change “Open the beta”"));
    await click(button("Take this goal out"));
    expect(kept()).toEqual([]);
    await act(async () => { must(toasts.value.at(-1)?.onAction)(); }); await flush();
    expect(kept()[0].title).toBe("Open the beta");
  });
  it("holds five at most", async () => {
    for (let i = 0; i < 5; i++) goal(`g${i}`, `Goal ${i}`);
    await show(); await open();
    expect(button("Add a goal")?.disabled).toBe(true);
    expect(dialog()?.textContent).toContain("5 goals are the most at one time.");
  });
  it("is only read by somebody who may not change the place, and says when it cannot be read", async () => {
    contexts.value = tree("viewer");
    goal("a", "Open the beta", ["t1"]);
    await show(); await open();
    expect(button("Add a goal")).toBeUndefined();
    expect(button("Change “Open the beta”")).toBeUndefined();
    expect(button("Show the work for “Open the beta”")).toBeDefined();
    await act(async () => { goalsSheet.value = null; }); portal.down = true; await open();
    expect(dialog()?.textContent).toContain("Mini could not read this workspace");
    portal.down = false; await click(button("Try again"));
    expect(dialog()?.textContent).toContain("Open the beta");
  });
});

it("is in the command bar", () => {
  expect(paletteCommands().some((c) => c.name === "goals")).toBe(true);
});
