// @vitest-environment happy-dom
// The welcome on Home, in the shell against a small stand-in for the Portal: for someone who joined lately, for someone added to a
// project, not for the maker of a place nor for someone who has been here for long, and how it goes. newHere.e2e.test.ts does the
// same against the real Portal with two people.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, contexts, handleEvent, layout, status } from "../state/store";
import { newHere, resetNewHereForTests } from "../state/newHereStore";
import { activeTeamScope } from "../state/itemDiscussions";
import { loadShelf, resetShelfForTests } from "../state/teamShelf";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { bundledApps, resetBundledAppsForTest } from "../state/bundledApps";
import { firstPos, shelfValue } from "../state/teamShelfLogic";
import { storySheet } from "../state/starters";
import { canDoSheet, closeCanDo } from "../state/canDoStore";
import { lookWrap, resetWrapForTests } from "../state/wrapUpStore";
import { closeWhoSees, seeSheet } from "../state/whoCanSeeStore";
import { resetActivityForTests } from "../state/teamActivity";
import { activityId } from "../state/teamActivityLogic";
import { resetOnNowForTests } from "../state/onNowStore";
import { resetMadeForTests } from "../state/teamMade";
import { teamSheet } from "../state/aboutStore";
import { NewHereCard } from "./NewHereCard";

const BOARD = "dev.mini.teamboard", NOTES = "dev.mini.notes", DAY = 864e5;
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
const portal = vi.hoisted(() => ({ calls: [] as string[], answers: {} as Record<string, unknown>, shelf: {} as Record<string, unknown>, activity: {} as Record<string, unknown>, events: {} as Record<string, unknown>, started: null as unknown, catalog: [] as object[], down: false }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (_method: string, path: string) => {
    await Promise.resolve();
    if (path.includes("/shelf?")) return { head: 1, entries: portal.shelf };
    if (path.includes("/activity?")) return { head: 9, entries: portal.activity };
    if (path.includes("/schedule?")) return { head: 9, entries: portal.events };
    if (path.includes("/starters?")) return { head: 1, entries: portal.started ? { place: portal.started } : {} };
    return {};
  };
  const api = async (_a: string, method: string, path: string) => {
    await Promise.resolve();
    portal.calls.push(`${method} ${path}`);
    if (portal.down) throw new m.HostError(502, { code: "upstream_error", message: "down" } as never);
    return portal.answers[path.split("?")[0]] ?? {};
  };
  return { ...m, req, api: { ...m.api, portal: api, catalog: async () => { await Promise.resolve(); return portal.catalog; } } };
});

let root: HTMLElement;
const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 30; i++) await Promise.resolve(); });
const card = () => root.querySelector<HTMLElement>(".new-here");
const texts = (sel: string) => [...must(card()).querySelectorAll(sel)].map((e) => e.textContent);
const press = (name: string) => act(async () => { must([...must(card()).querySelectorAll("button")].find((b) => b.textContent?.includes(name))).click(); });
const tree = (projects: string[] = [], active?: string) => ({
  active: { account: "acc", org: "org", workspace: "acc/ws", ...(active ? { project: active } : {}) }, local: [{ id: "local:me", name: "Mine" }],
  accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Sara" }, orgs: [{ id: "org", name: "Acme", role: "member", workspaces: [{ id: "acc/ws", name: "Design", role: "member", projects: projects.map((id) => ({ id, name: id === "p1" ? "Atlas" : id, role: "member" })) }] }] }],
}) as never;
const joined = (days: number) => { portal.answers["orgs/org/members"] = { members: [{ userId: "u_x", name: "Sarah", joinedAt: 1 }, { userId: "u_me", name: "Sara", joinedAt: Date.now() - days * DAY }] }; };
const show = async (quiet = false) => { await act(async () => { render(h(NewHereCard, { quiet }), root); }); await flush(5); };
const again = async () => { await act(async () => { render(null, root); }); resetNewHereForTests(); await show(); };

const board = (tasks: object[]) => ({ board: { id: "b", columns: [{ id: "todo" }, { id: "done" }] }, tasks });
const kept = { [discussionEntryId(NOTES, "n1")]: { value: shelfValue({ id: "", app: NOTES, key: "n1", title: "Atlas brief", pos: firstPos([]), by: { id: "u_asha", name: "Asha" }, at: 5, seq: 0 }), seq: 1, by: "u_asha", at: 5 } };

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  localStorage.clear(); resetNewHereForTests(); resetShelfForTests();
  resetActivityForTests(); resetOnNowForTests(); resetMadeForTests();
  Object.assign(portal, { calls: [], shelf: {}, activity: {}, events: {}, started: null, catalog: [], down: false });
  portal.answers = {
    "workspaces/ws": { workspace: { id: "ws", createdBy: "u_asha", description: "", leadUserId: "u_asha" } },
    "workspaces/ws/members": { members: [{ userId: "u_me", name: "Sara", role: "member" }, { userId: "u_ben", name: "Ben", role: "admin" }, { userId: "u_asha", name: "Asha", role: "admin" }] },
    "workspaces/ws/board": board([]),
  };
  status.value = "online" as never;
  layout.value = { mode: 1, items: [] } as never;
  apps.value = [BOARD, NOTES].map((id) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name: id === BOARD ? "Board" : "Notes", views: [{ id: "main", title: "Main", slots: ["pane"] }] } })) as never;
  contexts.value = tree();
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); vi.useRealTimers(); });

describe("who sees it", () => {
  it("is someone who joined lately: the place, the people, and their first task", async () => {
    joined(1);
    portal.answers["workspaces/ws/board"] = board([{ id: "t1", title: "Write the plan", column: "todo", due: "2027-01-04", assignee: "user:u_me" }, { id: "t2", title: "Spare", column: "todo", assignee: null }]);
    portal.shelf = kept;
    portal.started = { value: { set: "launch", name: "A launch", byName: "Asha", at: Date.now() }, seq: 1, by: "u_asha", at: 1 };
    await show();
    expect(must(card()).querySelector("h2")?.textContent).toBe("Welcome to Design");
    expect(texts(".new-here-sub")[0]).toMatch(/^A workspace at Acme.*Asha started it with “A launch” just now\.$/);
    expect(texts(".new-here-who")).toEqual(["AshaLeads it", "BenLooks after it"]);
    expect(texts(".home-row-title")).toEqual(["Write the plan", "Atlas brief"]);
    expect(texts(".new-here-first")).toEqual(["Start here"]);
    expect(must(card()).querySelectorAll(".mini-btn.primary, .btn.primary, [data-kind=primary]").length).toBeLessThanOrEqual(1);
    expect(texts(".new-here-acts button")).toEqual(["Open the first task", "Got it"]);
  });
  it("names who is here now when somebody joins or leaves while it is up", async () => {
    joined(1);
    await show();
    portal.answers["workspaces/ws/members"] = { members: [{ userId: "u_me", name: "Sara", role: "member" }, { userId: "u_cara", name: "Cara", role: "member" }, { userId: "u_asha", name: "Asha", role: "admin" }] };
    await act(async () => { handleEvent({ type: "portal.invalidate", account: "acc", orgId: "org", scopes: ["members", "tree"] } as never); });
    await flush(5);
    expect(texts(".new-here-who")).toEqual(["AshaLeads it", "Cara"]);
    // Nobody is left to welcome them.
    portal.answers["workspaces/ws/members"] = { members: [{ userId: "u_me", name: "Sara", role: "member" }] };
    await act(async () => { handleEvent({ type: "portal.invalidate", account: "acc", orgId: "org", scopes: ["members", "tree"] } as never); });
    await flush(5);
    expect(card()).toBeNull();
  });
  it("is nobody who has been here for long, until they are added to a project", async () => {
    joined(100);
    await show();
    expect(card()).toBeNull();
    expect(portal.calls).toEqual(["GET orgs/org/members?q=Sara"]);
    contexts.value = tree(["p1"], "p1");
    portal.answers["projects/p1"] = { project: { createdBy: "u_asha", description: "The spring release", leadUserId: null, createdAt: Date.now() - 30 * DAY } };
    portal.answers["projects/p1/board"] = board([]);
    await again();
    expect(must(card()).querySelector("h2")?.textContent).toBe("Welcome to Atlas");
    expect(texts(".new-here-sub")).toEqual(["The spring release"]);
    // Nobody is named in the project itself: it is open to the workspace, whose people are named.
    expect(texts(".new-here-who").length).toBe(2);
    // It has been going for a while, so there is a past to read, for them alone.
    expect(texts(".new-here-acts button")).toEqual(["Read the story so far", "Introduce yourself", "Got it"]);
    await act(async () => { must(card()).querySelector<HTMLElement>(".new-here-acts button")?.click(); });
    expect(storySheet.value?.label.project).toBe("Atlas");
    expect(portal.calls.filter((c) => c.startsWith("GET orgs/org/members")).length).toBe(1);
    // A finished project's own card, under this one, has that button.
    portal.answers["projects/p1/summary"] = { summary: { project: { status: "completed", createdAt: 1 } } };
    await act(async () => { await lookWrap(true); });
    expect(texts(".new-here-acts button")).toEqual(["Introduce yourself", "Got it"]);
    resetWrapForTests();
  });
  it("tells a guest and a viewer what they can do here and how to ask for more, and offers them nothing they cannot do", async () => {
    joined(1);
    portal.shelf = kept;
    const role = (org: string, ws: string) => { const t = structuredClone(tree()) as { accounts: { orgs: { role: string; workspaces: { role: string }[] }[] }[] }; t.accounts[0].orgs[0].role = org; t.accounts[0].orgs[0].workspaces[0].role = ws; contexts.value = t as never; };
    role("guest", "member");
    portal.answers["workspaces/ws/board"] = board([{ id: "t2", title: "Spare", column: "todo", assignee: null }]);
    await show();
    expect(texts(".look-only p")).toEqual(["You are a guest of Acme. You can open and read everything that is shared here, but not change it or write messages."]);
    expect(texts(".home-row-title")).toEqual(["Atlas brief"]);
    expect(texts(".new-here-acts button")).toEqual(["Read what the team keeps", "See what you can do here", "Got it"]);
    await press("Ask for access");
    expect(seeSheet.value).toMatchObject({ ask: true, scope: { label: { workspace: "Design" } } });
    closeWhoSees();
    role("member", "viewer");
    await again();
    expect(texts(".look-only p")).toEqual(["You can open and read everything that is shared here, but not change it."]);
    role("member", "member");
    await again();
    expect(texts(".look-only p")).toEqual([]);
  });
  it("is not whoever made the place, nor someone alone in it, and neither is asked about again", async () => {
    joined(1);
    portal.answers["workspaces/ws"] = { workspace: { createdBy: "u_me" } };
    await show();
    expect(card()).toBeNull();
    portal.calls = [];
    await again();
    expect(portal.calls).toEqual([]);
    localStorage.clear();
    portal.answers["workspaces/ws"] = { workspace: { createdBy: "u_gone" } };
    portal.answers["workspaces/ws/members"] = { members: [{ userId: "u_me", name: "Sara", role: "member" }] };
    await again();
    expect(card()).toBeNull();
  });
  it("is nobody while titles are held back or the Portal does not answer, and it comes when it does", async () => {
    joined(1);
    await show(true);
    expect(newHere.value).not.toBeNull();
    expect(card()).toBeNull();
    localStorage.clear(); portal.down = true;
    await again();
    expect(card()).toBeNull();
    portal.down = false;
    await again();
    expect(card()).not.toBeNull();
  });
});

describe("how it goes", () => {
  it("opening the first thing leads to the next one, and after the last it is done for good", async () => {
    joined(1);
    portal.answers["workspaces/ws/board"] = board([{ id: "t1", title: "Write the plan", column: "todo", assignee: "user:u_me" }]);
    portal.shelf = kept;
    await show();
    await press("Open the first task");
    // The Board app knows a task by this key and by no other (taskOfKey).
    expect(layout.value.items.find((p) => p.appId === BOARD)?.params).toEqual({ sharedItem: "task:t1" });
    expect(texts(".new-here-acts button")).toEqual(["Read what the team keeps", "Introduce yourself", "Got it"]);
    await press("Atlas brief");
    expect(card()).toBeNull();
    await again();
    expect(card()).toBeNull();
  });
  it("has today's meeting and what the team worked on last, and brings the app that is missing", async () => {
    const at = Date.now(), did = (app: string, key: string, title: string, what: string) => ({ [activityId(app, key, "u_asha")]: { value: { v: 1, app, key, title, by: "u_asha", byName: "Asha", did: [what] }, seq: 3, by: "u_asha", at } });
    joined(1);
    portal.activity = { ...did(NOTES, "n7", "How we water the garden", "started the note"), ...did(BOARD, "task:t9", "A finished task", "moved it"), ...did("dev.other.app", "x", "From an app nobody can have", "changed it") };
    portal.events = { ev: { value: { title: "Garden catch-up", start: at - 600_000, end: at + 600_000, kind: "meeting", color: "blue", host: { id: "u_asha", name: "Asha" }, attendees: [], notes: "" }, seq: 1, by: "u_asha", at } };
    bundledApps.value = new Map([["dev.mini.schedule", { packageId: "dev.mini.schedule", name: "Schedule" }]]) as never;
    await show(); await flush(30);
    expect(texts(".new-here-things .home-row-title")).toEqual(["Garden catch-up", "How we water the garden"]);
    expect(texts(".new-here-things .home-row-sub")).toEqual(["The team meets now", "Asha started the note"]);
    expect(texts(".new-here-first")).toEqual(["Start here"]);
    expect(must(card()).textContent).toContain("Your own workspace stays on this computer.");
    await press("Open what the team made last");
    expect(layout.value.items.find((p) => p.appId === NOTES)?.params).toEqual({ sharedItem: "n7" });
  });
  it("goes with Got it, and by itself after three days", async () => {
    joined(1);
    await show();
    await press("Got it");
    expect(card()).toBeNull();
    await again();
    expect(card()).toBeNull();

    localStorage.clear();
    await again();
    expect(card()).not.toBeNull();
    const stored = JSON.parse(must(localStorage.getItem("mini.newhere.v1")));
    for (const k of Object.keys(stored["acc|u_me"].since)) stored["acc|u_me"].since[k] -= 3 * DAY;
    localStorage.setItem("mini.newhere.v1", JSON.stringify(stored));
    await again();
    expect(card()).toBeNull();
  });
  it("offers the apps the team works in that are not here", async () => {
    joined(1);
    portal.shelf = kept;
    apps.value = apps.value.filter((a) => a.id !== NOTES);
    bundledApps.value = new Map([[NOTES, { packageId: NOTES, version: "1.0.0", source: "local", name: "Notes" }]]) as never;
    await show(); await act(async () => { await loadShelf(must(activeTeamScope.value)); });
    expect(texts(".new-here-acts button")).toEqual(["Add Notes, which your team uses", "Introduce yourself", "Got it"]);
    resetBundledAppsForTest();
  });
  it("a thing whose app is turned off is not offered", async () => {
    joined(1);
    portal.answers["workspaces/ws/board"] = board([{ id: "t1", title: "Write the plan", column: "todo", assignee: "user:u_me" }]);
    apps.value = [];
    await show();
    expect(texts(".new-here-acts button")).toEqual(["See what your team can do", "Introduce yourself", "Got it"]);
  });
  it("a place with nothing in it yet points to what a team can do, and that is all it adds", async () => {
    joined(1);
    await show();
    expect(texts(".home-row-title")).toEqual([]);
    expect(texts(".new-here-acts button")).toEqual(["See what your team can do", "Introduce yourself", "Got it"]);
    await press("See what your team can do");
    expect(canDoSheet.value?.label.workspace).toBe("Design");
    closeCanDo();
  });
});

describe("what the team is really on", () => {
  const task = (id: string, title: string, who: string, column = "doing") => ({ id, title, assignee: `user:${who}`, column, columnName: "Doing", done: false, updatedAt: Date.now() - 5000, scope: { workspace: { id: "ws", name: "Design" } } });
  const shared = (packageId: string, name: string) => ({ packageId, name, source: "portal:acc", scopeKind: "workspace", scopeId: "ws", publisher: "Asha" });
  it("stands beside each name, and a name says more about them", async () => {
    joined(1);
    portal.answers["orgs/org/tasks"] = { tasks: [task("t1", "Final copy", "u_asha")] };
    await show(); await flush(30);
    expect(texts(".new-here-who")).toEqual(["AshaWorking on “Final copy”", "BenLooks after it"]);
    // There is somebody to read about, and that begins with introducing oneself.
    expect(texts(".new-here-acts button")).toEqual(["Meet your team", "Got it"]);
    await press("Asha");
    expect(teamSheet.value).toMatchObject({ who: "u_asha" });
  });
  it("does not say again what a row says already", async () => {
    joined(1);
    portal.activity = { [activityId(NOTES, "n7", "u_asha")]: { value: { v: 1, app: NOTES, key: "n7", title: "Budget", by: "u_asha", byName: "Asha", did: ["added the costs"] }, seq: 3, by: "u_asha", at: Date.now() - 5000 } };
    await show(); await flush(30);
    expect(texts(".home-row-title")).toEqual(["Budget"]);
    expect(texts(".new-here-who")).toEqual(["AshaLeads it", "BenLooks after it"]);
  });
  it("has the apps the team made that are not here yet, in one row, and goes to them", async () => {
    joined(1);
    portal.catalog = [shared("app.snacks", "Snack Orders"), { ...shared("app.secret", "Secret"), scopeId: "other" }];
    await show(); await flush(30);
    expect([texts(".home-row-title"), texts(".new-here-acts button")[0]]).toEqual([["Snack Orders"], "Add Snack Orders"]);
    await press("Add Snack Orders");
    expect(layout.value.items.at(-1)).toMatchObject({ appId: "core", viewId: "library", params: { made: "app.snacks" } });
    // Once it is here there is nothing left to say about it.
    await act(async () => { apps.value = [...apps.value, { id: "app.snacks", enabled: true, scope: { kind: "local" }, manifest: { id: "app.snacks", name: "Snack Orders", views: [] } }] as never; });
    expect(texts(".home-row-title")).toEqual([]);
  });
});
