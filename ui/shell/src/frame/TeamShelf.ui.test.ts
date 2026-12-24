// @vitest-environment happy-dom
// The team shelf end to end in the shell, against a small stand-in for the Portal's room: keeping, taking off with Undo, the line,
// the order, opening, live changes, two people at once, a viewer, no connection, a personal workspace, the menu and the command bar.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { launcher, launcherOpen } from "../state/launcher";
import { closeDiscussions, discussionSheet, openDiscussion, resetDiscussionsForTests, wireDiscussions } from "../state/itemDiscussions";
import { sharedForgot, sharedInfos, sharedSaid, sharedViews } from "../state/sharedItems";
import { apps, contexts, eventTaps, focusedId, layout, toasts } from "../state/store";
import { keepForTeam, openShelf, resetShelfForTests, shelfRows, shelfSheet, wireShelf } from "../state/teamShelf";
import { paletteCommands, runCommand } from "./commands";
import { WorkspaceMenu } from "./sidebar/WorkspaceMenu";
import { TeamShelf } from "./TeamShelf";
import { PaneMenu } from "./ViewActions";

const CANVAS = "dev.mini.canvas", NOTES = "dev.mini.notes";
const team = { account: "acc", org: "org", workspace: "acc/ws" };
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };

type Op = { op: string; id: string; value?: unknown; ifSeq?: number };
const portal = vi.hoisted(() => ({
  room: new Map<string, { value: Record<string, unknown>; seq: number }>(), head: 0, posts: 0, down: false, viewer: false, race: null as null | (() => void),
}));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const json = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
  const req = async (method: string, path: string, body?: { ops: Op[] }) => {
    if (!path.includes("/shelf")) return {};
    await Promise.resolve();
    if (portal.down) throw new m.HostError(502, { code: "upstream_error", message: "Could not reach the portal: tcp connect error" } as never);
    if (method === "GET") return json({ head: portal.head, entries: Object.fromEntries([...portal.room].map(([id, e]) => [id, { ...e, by: "u_priya", at: 1 }])) });
    portal.posts++;
    if (portal.viewer) throw new m.HostError(403, { code: "forbidden", message: "You have read-only access to this room.", detail: { code: "collab_forbidden", role: "viewer" } } as never);
    portal.race?.(); portal.race = null;
    const applied: object[] = [], rejected: object[] = [];
    (body?.ops ?? []).forEach((op, i) => {
      const now = portal.room.get(op.id);
      if ((now?.seq ?? 0) !== op.ifSeq) { rejected.push({ i, code: "conflict", current: now }); return; }
      if (op.op === "del") portal.room.delete(op.id); else portal.room.set(op.id, { value: json(op.value) as Record<string, unknown>, seq: portal.head + 1 });
      applied.push({ i, seq: ++portal.head });
    });
    return { applied, rejected };
  };
  return { ...m, req, api: { ...m.api, portal: async () => ({}) } };
});

const idOf = (key: string, app = CANVAS) => discussionEntryId(app, key);
/** A teammate's Mini writes the room. */
function mate(key: string, over: Record<string, unknown> = {}) {
  const app = (over.app as string) ?? CANVAS, id = idOf(key, app), was = portal.room.get(id)?.value;
  const value = { v: 1, app, view: "main", key, title: key, by: "u_priya", byName: "Priya", at: 5, pos: portal.room.size, ...was, ...over };
  portal.room.set(id, { value, seq: ++portal.head });
  return { head: portal.head, ops: [{ op: "set", id, value, seq: portal.head, by: "u_priya", at: 1 }] };
}
const emit = (type: string, more: object) => act(() => { for (const t of [...eventTaps]) t({ type, at: 1, account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, ...more } as never); });
const heard = (data: object) => emit("portal.collab.ops", { target: { kind: "room", id: "core/shelf" }, data });

let root: HTMLElement;
const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 12; i++) await Promise.resolve(); });
const tree = (role: string, status = "online", active: object = team) =>
  ({ active, local: [{ id: "local:me", name: "Mine" }], accounts: [{ id: "acc", status, user: { id: "u_me", name: "Sara" }, orgs: [{ id: "org", name: "Org", role, workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }] }) as never;
const show = async (role = "member") => {
  contexts.value = tree(role);
  await act(async () => { wireDiscussions(); wireShelf(); render(h("div", {}, h("button", { type: "button", id: "before" }, "Before"), h(TeamShelf, {})), root); });
  await flush();
};
const showing = (key: string, title: string) => act(() => sharedSaid("p", { appId: CANVAS, viewId: "main", key, title, bound: team as never }));
const open = async () => { await act(async () => { openShelf(); }); await flush(); };
const sheet = () => must(document.querySelector<HTMLElement>(".shelf"));
const titles = () => [...document.querySelectorAll(".shelf .mini-lr-title")].map((x) => x.textContent);
const row = (title: string) => must([...document.querySelectorAll<HTMLElement>(".shelf-list li")].find((li) => li.querySelector(".mini-lr-title")?.textContent === title));
const words = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim();
const button = (name: string, at: ParentNode = document) => [...at.querySelectorAll<HTMLButtonElement>("button")].find((b) => words(b) === name);
const item = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((b) => b.querySelector(".t")?.textContent === name);
const click = async (el: HTMLElement | undefined) => { const b = must(el); await act(async () => { b.focus(); b.click(); }); await flush(20); };
const choose = async (title: string, what: string) => { await click(button(`Change ${title}`)); await click(item(what)); };
const type = (el: HTMLInputElement, text: string) => act(() => { el.value = text; el.dispatchEvent(new InputEvent("input", { bubbles: true })); });
const press = async (el: Element, key: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); }); await flush(20); };
const said = () => toasts.value.map((t) => t.text);
const field = () => must(sheet().querySelector<HTMLInputElement>(".shelf-edit input"));

beforeEach(() => {
  Object.assign(portal, { room: new Map(), head: 0, posts: 0, down: false, viewer: false, race: null });
  localStorage.clear();
  root = document.createElement("div"); document.body.appendChild(root);
  layout.value = { mode: 1, items: [{ id: "p", appId: CANVAS, viewId: "main", slot: "pane" }] } as never;
  focusedId.value = "p";
  const app = (id: string, name: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"] }] } });
  apps.value = [app(CANVAS, "Canvas"), app(NOTES, "Notes", false)] as never;
  toasts.value = [];
});
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove(); sharedForgot("p"); sharedInfos.value = new Map(); launcher.hide();
  await act(async () => { closeDiscussions(); resetShelfForTests(); resetDiscussionsForTests(); contexts.value = null; });
  await flush();
});

describe("keeping something for the team", () => {
  it("starts empty with one sentence and one action, which keeps what is in front", async () => {
    await show(); showing("launch", "Launch plan"); await open();
    expect(sheet().getAttribute("role")).toBe("dialog");
    expect(must(document.getElementById(must(sheet().getAttribute("aria-labelledby")))).textContent).toBe("Team shelf");
    expect(sheet().querySelectorAll(".mini-empty button")).toHaveLength(1);
    expect(portal.posts).toBe(0);
    await click(button("Keep Launch plan for the team"));
    expect(titles()).toEqual(["Launch plan"]);
    expect(row("Launch plan").textContent).toContain("Canvas, kept by you");
    const v = must(portal.room.get(idOf("launch"))).value;
    expect(v).toMatchObject({ v: 1, app: CANVAS, view: "main", key: "launch", title: "Launch plan", by: "u_me", byName: "Sara", pos: 0 });
    expect(Object.keys(v).sort()).toEqual(["app", "at", "by", "byName", "key", "pos", "title", "v", "view"]);
    expect(button("Keep Launch plan for the team")).toBeUndefined();
  });

  it("with nothing in front that a team can open, the one action goes to the apps", async () => {
    await show(); await open();
    await click(button("Choose an app"));
    expect(launcherOpen.value).toBe(true);
    expect(shelfSheet.value).toBeNull();
  });

  it("puts the newest first and says when a teammate already keeps it", async () => {
    mate("old");
    await show(); showing("launch", "Launch plan"); await open();
    portal.race = () => { mate("launch", { title: "Launch plan", pos: -9 }); };
    await click(button("Keep Launch plan for the team"));
    expect(titles()).toEqual(["Launch plan", "old"]);
    expect(must(portal.room.get(idOf("launch"))).value.by).toBe("u_priya");
    expect(said()).toEqual(["It is on the team shelf already"]);
  });

  it("stops at the most a shelf holds, and says so", async () => {
    for (let i = 0; i < 26; i++) mate(`n${i}`);
    await show(); showing("launch", "Launch plan"); await open();
    expect(titles()).toHaveLength(24);
    expect(sheet().textContent).toContain("2 more are not shown. Take something off to make room.");
    await click(button("Keep Launch plan for the team"));
    expect(said()).toEqual(["Not kept. The team shelf holds 24 things. Take something off first."]);
    expect(portal.posts).toBe(0);
  });
});

describe("changing the shelf", () => {
  it("takes off with Undo, which puts back the same entry in its place, and keeps the keyboard in the list", async () => {
    mate("a", { note: "For Friday" }); mate("b"); mate("c");
    await show(); await open();
    const was = must(portal.room.get(idOf("b"))).value;
    await choose("b", "Take off the team shelf");
    expect(titles()).toEqual(["a", "c"]);
    expect(sheet().contains(document.activeElement)).toBe(true);
    const t = must(toasts.value.at(-1));
    expect([t.text, t.action]).toEqual(["b is off the team shelf", "Undo"]);
    await act(async () => { t.onAction?.(); }); await flush();
    expect(titles()).toEqual(["a", "b", "c"]);
    expect(must(portal.room.get(idOf("b"))).value).toEqual(was);
  });

  it("moves with the menu, offers no step past either end, and gives the keyboard back to the row's button", async () => {
    mate("a"); mate("b"); mate("c");
    await show(); await open();
    await click(button("Change a"));
    expect(item("Move up")).toBeUndefined();
    await click(item("Move down"));
    expect(titles()).toEqual(["b", "a", "c"]);
    expect(portal.posts).toBe(1);
    expect(document.activeElement).toBe(button("Change a"));
    await click(button("Change c"));
    expect(item("Move down")).toBeUndefined();
    await press(must(document.querySelector('[role="menu"]')), "Escape");
    expect(shelfSheet.value).not.toBeNull();
  });

  it("puts a move on top of a teammate's change that came first", async () => {
    mate("a"); mate("b");
    await show(); await open();
    portal.race = () => { mate("b", { note: "Read this first" }); };
    await choose("b", "Move up");
    expect(titles()).toEqual(["b", "a"]);
    expect(must(portal.room.get(idOf("b"))).value.note).toBe("Read this first");
  });

  it("adds a line and clears it; Escape leaves the line and not the sheet", async () => {
    mate("a");
    await show(); await open();
    await choose("a", "Add a line…");
    expect(document.activeElement).toBe(field());
    await press(field(), "Escape");
    expect(sheet().querySelector(".shelf-edit")).toBeNull();
    await flush(30);
    expect(document.activeElement).toBe(row("a").querySelector(".mini-lr-main"));
    await choose("a", "Add a line…");
    type(field(), "  For\u202e Friday ");
    await click(button("Save"));
    expect(row("a").querySelector(".shelf-note")?.textContent).toBe("For Friday");
    await choose("a", "Change the line…");
    expect(field().value).toBe("For Friday");
    type(field(), "");
    await click(button("Save"));
    expect(must(portal.room.get(idOf("a"))).value).not.toHaveProperty("note");
  });

  it("never writes over a teammate's newer line unseen: it says what they wrote and keeps the draft", async () => {
    mate("a", { note: "Old" });
    await show(); await open();
    await choose("a", "Change the line…");
    type(field(), "Mine");
    heard(mate("a", { note: "Theirs" }));
    await click(button("Save"));
    expect(sheet().querySelector('[role="alert"]')?.textContent).toBe("Not saved. A teammate changed this line to “Theirs”. Save again to use yours.");
    expect(field().value).toBe("Mine");
    expect(must(portal.room.get(idOf("a"))).value.note).toBe("Theirs");
    await click(button("Save"));
    expect(must(portal.room.get(idOf("a"))).value.note).toBe("Mine");
  });
});

describe("what teammates do", () => {
  it("shows and drops live, reads again after a gap, and draws their words as text", async () => {
    await show(); await open();
    heard(mate("a", { title: "<img src=x onerror=alert(1)>" }));
    expect(titles()).toEqual(["<img src=x onerror=alert(1)>"]);
    expect(sheet().querySelector("img[onerror]")).toBeNull();
    mate("b"); mate("c");
    heard({ head: portal.head });
    await flush();
    expect(titles()).toHaveLength(3);
    heard({ head: ++portal.head, ops: [{ op: "del", id: idOf("b"), seq: portal.head }] });
    expect(titles()).toHaveLength(2);
  });

  it("opens an item by its key alone, closes, and says plainly when its app is not here or is off", async () => {
    mate("a", { params: { url: "https://bad.example" } }); mate("b", { app: "dev.else.where" }); mate("c", { app: NOTES }); mate("d", { app: "core" });
    await show(); await open();
    expect(titles()).toEqual(["a", "b", "c"]);
    expect(row("b").textContent).toContain("Its app is not installed here.");
    await click(must(row("b").querySelector<HTMLElement>(".mini-lr-main")));
    await click(must(row("c").querySelector<HTMLElement>(".mini-lr-main")));
    expect(said()).toEqual(["b cannot be opened. Its app is not installed here.", "c cannot be opened. Notes is turned off here."]);
    expect(shelfSheet.value).not.toBeNull();
    await click(must(row("a").querySelector<HTMLElement>(".mini-lr-main")));
    expect(shelfSheet.value).toBeNull();
    expect(layout.value.items.find((i) => i.appId === CANVAS)?.params).toEqual({ sharedItem: "a" });
  });
});

describe("who may, and when it does not go through", () => {
  it("shows a viewer the shelf without any way to change it", async () => {
    mate("a");
    await show("viewer"); showing("launch", "Launch plan"); await open();
    expect(titles()).toEqual(["a"]);
    expect(button("Change a")).toBeUndefined();
    expect(button("Keep Launch plan for the team")).toBeUndefined();
    expect(sheet().textContent).toContain("You can open what is here but not change the shelf.");
    expect(paletteCommands().some((c) => c.name === "shelf.keep")).toBe(false);
  });

  it("says so in a plain sentence when the Portal refuses", async () => {
    portal.viewer = true;
    await show(); showing("launch", "Launch plan");
    await act(async () => { await keepForTeam(must(sharedViews.value.get("p"))); });
    expect(said()).toEqual(["Not kept. You can look at this shelf but not change it."]);
  });

  it("offline shows the last known shelf, says it may be old, tells of a change that did not go through, and catches up", async () => {
    mate("a"); mate("b");
    await show(); await open();
    portal.down = true;
    await act(async () => { contexts.value = tree("member", "offline"); });
    expect(titles()).toEqual(["a", "b"]);
    expect(sheet().querySelector(".shelf-old")?.textContent).toContain("Mini cannot reach your team right now.");
    await choose("a", "Take off the team shelf");
    expect(titles()).toEqual(["a", "b"]);
    expect(said()).toEqual(["Still on the shelf. Mini cannot reach your team right now. Try again when you are connected."]);
    portal.down = false; mate("c");
    await act(async () => { contexts.value = tree("member"); }); await flush();
    expect(titles()).toEqual(["a", "b", "c"]);
    expect(sheet().querySelector(".shelf-old")).toBeNull();
  });

  it("a window opened offline shows what this computer saw last, and forgets it with the account", async () => {
    mate("a");
    await show();
    await act(async () => { resetShelfForTests(); });
    portal.down = true;
    await act(async () => { contexts.value = tree("member", "offline"); }); await open();
    expect(titles()).toEqual(["a"]);
    await act(async () => { contexts.value = { active: { workspace: "local:me" }, local: [{ id: "local:me", name: "Mine" }], accounts: [] } as never; });
    expect(localStorage.getItem("mini.shelf.last.v1")).toBeNull();
  });

  it("forgets the shelf of a workspace the person is no longer in, once the account is online to say so", async () => {
    const kept = () => localStorage.getItem("mini.shelf.last.v1");
    const without = (status: string) => ({ active: { workspace: "local:me" }, local: [{ id: "local:me", name: "Mine" }], accounts: [{ id: "acc", status, user: { id: "u_me", name: "Sara" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: [] }] }] }) as never;
    mate("a");
    await show();
    await act(async () => { contexts.value = without("offline"); });
    expect(kept()).toContain('"a"');
    await act(async () => { contexts.value = without("online"); });
    expect(kept()).toBeNull();
  });

  it("is not there in a personal workspace", async () => {
    mate("a");
    await show();
    expect(shelfRows.value).toHaveLength(1);
    await open();
    await act(async () => { contexts.value = tree("member", "online", { workspace: "local:me" }); }); await flush();
    expect(shelfSheet.value).toBeNull();
    expect(shelfRows.value).toEqual([]);
    openShelf();
    expect(shelfSheet.value).toBeNull();
    const names = paletteCommands().filter((c) => c.available()).map((c) => c.name);
    expect(names.filter((n) => /shelf/i.test(n))).toEqual([]);
  });
});

describe("reaching it", () => {
  const palette = (name: string) => paletteCommands().find((c) => c.name === name && c.available());
  it("from the command bar: the shelf, keep and take off for what is in front, and each item by its name", async () => {
    mate("a", { title: "Budget", note: "For Friday" });
    await show(); showing("launch", "Launch plan"); await flush();
    expect(palette("openTeamShelf")?.title).toBe("Team shelf");
    expect(palette(`shelf.open:${idOf("a")}`)).toMatchObject({ title: "Budget", sub: "On the team shelf, in Canvas" });
    expect(palette("shelf.keep")?.title).toBe("Keep Launch plan for the team");
    expect(runCommand("shelf.keep")).toBe(true); await flush();
    expect(palette("shelf.keep")).toBeUndefined();
    expect(palette("shelf.takeOff")?.title).toBe("Take Launch plan off the team shelf");
    expect(must(toasts.value.at(-1))).toMatchObject({ text: "Launch plan is on the team shelf", action: "Show shelf" });
    expect(runCommand("shelf.takeOff")).toBe(true); await flush();
    expect(portal.room.has(idOf("launch"))).toBe(false);
    expect(runCommand(`shelf.open:${idOf("a")}`)).toBe(true);
    expect(layout.value.items.some((i) => (i.params as { sharedItem?: string } | undefined)?.sharedItem === "a")).toBe(true);
    expect(runCommand("shelf.open:gone")).toBe(false);
    expect(runCommand("openTeamShelf")).toBe(true);
    expect(shelfSheet.value).not.toBeNull();
  });

  it("from a view's own menu, next to Discuss", async () => {
    await show(); showing("launch", "Launch plan"); await flush();
    const menu = document.createElement("div"); document.body.appendChild(menu);
    const draw = () => act(async () => { render(h(PaneMenu, { item: layout.value.items[0] as never, x: 0, y: 0, onClose: () => { render(null, menu); } }), menu); });
    await draw();
    const names = [...document.querySelectorAll('[role="menuitem"] .t')].map((x) => x.textContent);
    expect(names.slice(0, 3)).toEqual(["Discuss", "Hand to a teammate…", "Keep for the team"]);
    await click(item("Keep for the team"));
    expect(portal.room.has(idOf("launch"))).toBe(true);
    await draw();
    await click(item("Take off the team shelf"));
    expect(portal.room.has(idOf("launch"))).toBe(false);
    menu.remove();
  });

  it("from the workspace menu, in a team's workspace only", async () => {
    await show();
    const menu = document.createElement("div"); document.body.appendChild(menu);
    const close = () => { render(null, menu); };
    const draw = () => act(async () => { render(h(WorkspaceMenu, { x: 0, y: 0, onClose: close }), menu); });
    const row = () => item("Team shelf, What people in Design are working from");
    await draw();
    await click(row());
    expect(menu.childElementCount).toBe(0);
    expect(sheet().contains(document.activeElement)).toBe(true);
    await act(async () => { contexts.value = tree("member", "online", { workspace: "local:me" }); });
    await draw();
    expect(document.querySelectorAll('[role="menuitem"]').length).toBeGreaterThan(0);
    expect(document.querySelector('[role="menu"]')?.textContent).not.toContain("Team shelf");
    await act(async () => { close(); });
    menu.remove();
  });

  it("closes on Escape and gives the keyboard back; a discussion takes its place at the window's edge", async () => {
    mate("a");
    await show(); showing("launch", "Launch plan");
    const before = must(document.getElementById("before")); before.focus();
    await open();
    expect(document.activeElement).toBe(row("a").querySelector(".mini-lr-main"));
    await press(must(document.activeElement), "Escape");
    expect(shelfSheet.value).toBeNull();
    await flush(30);
    expect(document.activeElement).toBe(before);
    await open();
    await act(async () => { openDiscussion(must(sharedViews.value.get("p"))); });
    expect(shelfSheet.value).toBeNull();
    await open();
    expect(discussionSheet.value).toBeNull();
  });
});
