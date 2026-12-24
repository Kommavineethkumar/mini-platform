// @vitest-environment happy-dom
// Alone in a team's workspace: nobody else is a member, so nothing of the team features shows in the top bar, the workspace menu, the
// command bar, on Home, in a pane's header or in its menu. The same places show them as soon as there is somebody, when the list of
// members cannot be read, and for what a teammate left behind. In a personal workspace there is nothing to ask and nothing to show.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { discussionEntryId, discussionTitle } from "@mini/types/itemDiscussion";
import { must } from "../testSupport";

const portal = vi.hoisted(() => ({ members: [] as { userId: string; name: string; role: string }[], down: false, asked: 0, rooms: {} as Record<string, { id: string; value: unknown; seq: number; by: string; at: number }[]> }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const ask = async (_a: string, _m: string, path: string) => {
    if (path === "orgs/org/conversations") return { conversation: { id: "c", org: "org", kind: "channel", title: discussionTitle(NOTES, "plan"), scope: { kind: "workspace", id: "ws" }, open: true, members: ["user:u_me"], createdBy: "u_me", createdAt: 1, head: 0, lastAt: 1, unread: 0, mine: [], names: {} } };
    if (!path.endsWith("/members")) return {};
    portal.asked++;
    if (portal.down) throw new m.HostError(502, { code: "upstream_error", message: "no answer" } as never);
    return { members: portal.members };
  };
  return { ...m, req: async () => ({}), api: { ...m.api, portal: ask, coreSettings: async () => ({}), saveCoreSettings: async () => ({}) } };
});
vi.mock("../state/coreRooms", async (orig) => ({ ...(await orig<Record<string, unknown>>()), readCoreRoom: vi.fn(async (_s: unknown, room: string) => ({ head: 9, entries: portal.rooms[room] ?? [], gone: [], whole: true })) }));
vi.mock("./Panes", () => ({ arrange: vi.fn(), arrangeOps: { can: () => ({ ok: true }) } }));

import { __resetPeopleHereForTests, peopleOpen, showOpen, wirePeopleHere } from "../state/peopleHere";
import { indexOf, openDiscussion, resetDiscussionsForTests, wireDiscussions, activeTeamScope } from "../state/itemDiscussions";
import { sharedForgot, sharedSaid, sharedViews } from "../state/sharedItems";
import { apps, connection, contexts, eventTaps, focusedId, layout, paletteOpen } from "../state/store";
import { resetActivityForTests, wireActivity } from "../state/teamActivity";
import { alone, resetAloneForTests, wireAlone } from "../state/teamSize";
import { openShelf, resetShelfForTests, wireShelf } from "../state/teamShelf";
import { resetStatusForTests, statusForm, wireStatus } from "../state/teamStatus";
import { shelfValue } from "../state/teamShelfLogic";
import { paletteCommands } from "./commands";
import { DiscussionButton } from "./DiscussionButton";
import { Home } from "./Home";
import { ItemDiscussion } from "./ItemDiscussion";
import { PEOPLE_COMMANDS } from "./peopleCommands";
import { PresenceStack } from "./PresenceStack";
import { TeamShelf } from "./TeamShelf";
import { WorkspaceMenu } from "./sidebar/WorkspaceMenu";
import { PaneMenu } from "./ViewActions";

const NOTES = "dev.mini.notes", ME = { userId: "u_me", name: "Ana", role: "owner" }, LEO = { userId: "u_leo", name: "Leo", role: "member" };
const tree = (active: object) => ({ active, local: [{ id: "mine", name: "Mine" }], accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Ana", email: "ana@example.com" }, orgs: [{ id: "org", name: "Org", role: "owner", workspaces: [{ id: "acc/ws", name: "Design", role: "manager", projects: [] }] }] }] }) as never;
const TEAM = { account: "acc", org: "org", workspace: "acc/ws" };
const pane = { id: "p", appId: NOTES, viewId: "main", slot: "pane" } as never;

let root: HTMLElement;
const settle = () => act(async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); });
const draw = async (what: Parameters<typeof render>[0]) => { await act(async () => { render(null, root); render(what, root); }); await settle(); };
const start = async (active: object = TEAM) => {
  await act(async () => { contexts.value = tree(active); wirePeopleHere(); wireDiscussions(); wireShelf(); wireActivity(); wireStatus(); wireAlone(); });
  await act(async () => { layout.value = { mode: 1, items: [pane] } as never; focusedId.value = "p"; sharedSaid("p", { appId: NOTES, viewId: "main", key: "plan", title: "Launch plan", bound: contexts.value?.active as never }); });
  await settle();
};
const beat = (id: string, name: string) => act(() => { for (const t of [...eventTaps]) t({ type: "portal.collab.presence", at: 1, account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, target: { kind: "room", id: "core/people" }, data: { session: `s_${id}`, peer: { id, name, live: { v: 1, since: 1 } } } } as never); });

/** Every command of the features that need a teammate. */
const TEAM_ROWS = ["openPeopleHere", "setStatus", "openDiscussions", "openTeamShelf", "openWhatChanged", "whoToAsk", "handWork", "goAway", "getStarted", "canDo", "whoCanSee", "meetTeam", "discuss.item", "discuss.handOver", "discuss.look", "discuss.copyLink", "shelf.keep"];
const palette = () => { const on = paletteCommands().filter((c) => c.available?.() ?? true).map((c) => c.name); return TEAM_ROWS.filter((n) => on.includes(n)); };
const menuRows = (label: string) => [...must(document.querySelector(`[role="menu"][aria-label="${label}"]`)).querySelectorAll('[role="menuitem"] .t')].map((x) => x.childNodes[0]?.textContent);
const TALK = ["Discuss", "Hand to a teammate…", "Keep for the team", "Copy link"];
const paneTeam = async () => { await draw(h(PaneMenu, { item: pane, x: 0, y: 0, onClose: () => {} })); return menuRows("View options").filter((r) => TALK.includes(String(r))); };
const workspaceTeam = async () => { await draw(h(WorkspaceMenu, { x: 0, y: 0, onClose: () => {} })); return menuRows("Switch workspace").filter((r) => r === "Team shelf"); };

beforeAll(() => { vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {}))); });
beforeEach(() => {
  Object.assign(portal, { members: [ME], down: false, asked: 0, rooms: {} });
  localStorage.clear(); connection.value = "online"; showOpen.value = true;
  apps.value = [{ id: NOTES, enabled: true, scope: { kind: "local" }, manifest: { id: NOTES, name: "Notes", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Notes", slots: ["pane"] }] } }] as never;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(async () => {
  await act(async () => { render(null, root); }); root.remove(); sharedForgot("p");
  await act(async () => { resetAloneForTests(); resetStatusForTests(); resetActivityForTests(); __resetPeopleHereForTests(); contexts.value = null; });
  await act(async () => { resetShelfForTests(); resetDiscussionsForTests(); layout.value = { mode: 1, items: [] } as never; focusedId.value = null; apps.value = []; paletteOpen.value = false; });
});

describe("with nobody else in the workspace", () => {
  it("the command bar has none of it", async () => { await start(); expect(alone.value).toBe(true); expect(palette()).toEqual([]); });
  it("the workspace menu has no shelf", async () => { await start(); expect(await workspaceTeam()).toEqual([]); });
  it("a pane's menu has no way to a teammate", async () => { await start(); expect(await paneTeam()).toEqual([]); });
  it("a pane's header and the top bar have no face, count or button", async () => {
    portal.rooms.status = [{ id: "u:u_me", value: { v: 1, at: Date.now(), text: "In a meeting" }, seq: 1, by: "u_me", at: 1 }];
    await start();
    await draw(h("div", {}, h(PresenceStack, {}), h(DiscussionButton, { itemId: "p" })));
    expect(root.querySelectorAll("button")).toHaveLength(0);
  });
  it("Home has neither what teammates did nor a shelf", async () => {
    await start(); await draw(h(Home as never, {}));
    expect(root.textContent).toContain("Ana"); // the page is there
    expect(root.querySelector('[data-home="team"], [data-home="shelf"]')).toBeNull();
  });
});

describe("company", () => {
  const ALL = TEAM_ROWS;
  it("is a second member, and then all of it is there", async () => {
    portal.members = [ME, LEO]; await start();
    expect(alone.value).toBe(false);
    expect(palette()).toEqual(ALL);
    expect(await workspaceTeam()).toEqual(["Team shelf"]);
    expect(await paneTeam()).toEqual(TALK);
  });
  it("is assumed while the list of members cannot be read, and when it leaves out the person", async () => {
    portal.down = true; await start();
    expect(portal.asked).toBeGreaterThan(0);
    expect([alone.value, palette()]).toEqual([false, ALL]);
    portal.down = false; portal.members = [];
    await act(async () => { connection.value = "offline" as never; }); await act(async () => { connection.value = "online"; }); await settle();
    expect(alone.value).toBe(false);
  });
  it("is somebody who comes online, also after they left", async () => {
    await start();
    expect(alone.value).toBe(true);
    beat("u_leo", "Leo");
    expect(alone.value).toBe(false);
    act(() => { __resetPeopleHereForTests(); });
    expect(alone.value).toBe(false);
  });
  it("is what a teammate left on the shelf; what the person kept opens only the shelf", async () => {
    const kept = (by: { id: string; name: string }) => [{ id: discussionEntryId(NOTES, "a"), seq: 1, by: by.id, at: 1, value: shelfValue({ id: "", app: NOTES, view: "main", key: "a", title: "Budget", by, at: 1, pos: 1, seq: 1 }) }];
    portal.rooms.shelf = kept({ id: "u_leo", name: "Leo" });
    await start();
    expect(palette()).toEqual(ALL);
    await act(async () => { resetAloneForTests(); resetShelfForTests(); contexts.value = null; });
    portal.rooms.shelf = kept({ id: "u_me", name: "Ana" });
    await start();
    expect(alone.value).toBe(true);
    expect(palette()).toEqual(["openTeamShelf"]);
    expect(await workspaceTeam()).toEqual(["Team shelf"]);
  });
  it("keeps the comments that are there in reach", async () => {
    portal.rooms.items = [{ id: discussionEntryId(NOTES, "plan"), seq: 1, by: "u_me", at: 1, value: { v: 1, app: NOTES, view: "main", key: "plan", title: "Launch plan", conversation: "c", count: 2, lastSeq: 2, lastAt: 1, lastBy: "u_me", lastByName: "Ana" } }];
    await start();
    expect(indexOf(must(activeTeamScope.peek()))?.entries.size).toBe(1);
    expect(palette()).toEqual(expect.arrayContaining(["openDiscussions", "discuss.item"]));
    await draw(h(DiscussionButton, { itemId: "p" }));
    expect(root.querySelector("button")?.getAttribute("aria-label")).toBe("Discussion, 2 comments");
  });
  it("with only the person's own comments offers nothing that needs somebody else, in the menu, the command bar or the sheet", async () => {
    portal.rooms.items = [{ id: discussionEntryId(NOTES, "plan"), seq: 1, by: "u_me", at: 1, value: { v: 1, app: NOTES, view: "main", key: "plan", title: "Launch plan", conversation: "c", count: 2, lastSeq: 2, lastAt: 1, lastBy: "u_me", lastByName: "Ana" } }];
    await start();
    expect(alone.value).toBe(true);
    expect(palette()).toEqual(["openDiscussions", "discuss.item"]);
    expect(await paneTeam()).toEqual(["Discuss"]);
    const words = () => [...must(document.querySelector(".idisc")).querySelectorAll("button")].map((b) => b.textContent);
    await draw(h(ItemDiscussion, {}));
    await act(async () => { openDiscussion(must(sharedViews.value.get("p"))); }); await settle(); await settle();
    expect(document.querySelector('.idisc textarea[aria-label="Comment"]')).not.toBeNull();
    for (const w of ["Hand to a teammate…", "Ask…", "Tell me what is new"]) expect(words()).not.toContain(w);
    // Somebody is there: the same sheet has them, without being opened again.
    beat("u_leo", "Leo"); await settle();
    for (const w of ["Hand to a teammate…", "Ask…", "Tell me what is new"]) expect(words()).toContain(w);
  });
  it("is waited for by a key for Here now or a status: nothing comes up by itself when somebody is there later", async () => {
    await start(); await draw(h(PresenceStack, {}));
    act(() => { PEOPLE_COMMANDS.openPeopleHere(); PEOPLE_COMMANDS.setStatus(); });
    beat("u_leo", "Leo"); await settle();
    expect(alone.value).toBe(false);
    expect([peopleOpen.value, statusForm.value]).toEqual([false, false]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
  it("is what the shelf asks for before it offers to keep more; what is on it can still be taken off", async () => {
    portal.rooms.shelf = [{ id: discussionEntryId(NOTES, "a"), seq: 1, by: "u_me", at: 1, value: shelfValue({ id: "", app: NOTES, view: "main", key: "a", title: "Budget", by: { id: "u_me", name: "Ana" }, at: 1, pos: 1, seq: 1 }) }];
    await start(); await draw(h(TeamShelf, {}));
    await act(async () => { openShelf(); }); await settle();
    const words = () => [...must(document.querySelector(".shelf")).querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(words()).toContain("Change Budget");
    expect(words()).not.toContain("Keep Launch plan for the team");
    beat("u_leo", "Leo"); await settle();
    expect(words()).toContain("Keep Launch plan for the team");
  });
});

it("a personal workspace has none of it, and nobody is asked about", async () => {
  await start({ workspace: "mine" });
  expect([alone.value, portal.asked, palette()]).toEqual([false, 0, []]);
  expect(await workspaceTeam()).toEqual([]);
  expect(await paneTeam()).toEqual([]);
  await draw(h(Home as never, {}));
  expect(root.querySelector('[data-home="team"], [data-home="shelf"]')).toBeNull();
});
