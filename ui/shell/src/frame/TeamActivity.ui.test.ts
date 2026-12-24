// @vitest-environment happy-dom
// "What changed" in the shell, against a small stand-in for the Portal's room: what is written when, for whom not, the list with its
// line, opening an item, the mark that moves when the list was looked at, live changes, no connection, and the command bar.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { closeDiscussions, openDiscussion, resetDiscussionsForTests, tellMe, wireDiscussions, discussionSheet } from "../state/itemDiscussions";
import { showOpen } from "../state/peopleHere";
import { sharedDid, sharedForgot, sharedSaid } from "../state/sharedItems";
import { apps, connection, contexts, eventTaps, layout, toasts } from "../state/store";
import { EVERY_MS, SETTLE_MS, activityNews, activitySheet, closeActivity, loadActivity, openActivity, resetActivityForTests, wireActivity } from "../state/teamActivity";
import { ACTIVITY_MAX, activityId } from "../state/teamActivityLogic";
import { keepForTeam, openShelf, resetShelfForTests, shelfSheet, wireShelf } from "../state/teamShelf";
import { must } from "../testSupport";
import { paletteCommands, runCommand } from "./commands";
import { installFocusKeeper } from "./focusKeeper";
import { TeamActivity } from "./TeamActivity";

type Op = { op: string; id: string; value: Record<string, unknown>; ifSeq?: number };
type Stored = { value: Record<string, unknown>; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ rooms: {} as Record<string, Map<string, Stored>>, head: 0, writes: [] as { room: string; ops: Op[] }[], down: false, viewer: false, holds: Infinity, race: null as null | (() => void) }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const json = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
  const req = async (method: string, path: string, body?: { ops: Op[] }) => {
    const name = /\/(shelf|activity|items)(\/ops)?\?/.exec(path)?.[1];
    if (!name) return {};
    portal.rooms[name] ??= new Map();
    const room = portal.rooms[name];
    await Promise.resolve();
    if (portal.down) throw new m.HostError(502, { code: "upstream_error", message: "Could not reach the portal" } as never);
    if (method === "GET") return json({ head: portal.head, entries: Object.fromEntries(room) });
    const ops = body?.ops ?? [];
    portal.writes.push({ room: name, ops: json(ops) });
    if (portal.viewer) throw new m.HostError(403, { code: "forbidden", message: "You have read-only access to this room." } as never);
    portal.race?.(); portal.race = null;
    if (room.size + ops.filter((o) => o.op !== "del" && !room.has(o.id)).length > portal.holds) throw new m.HostError(413, { code: "too_large", message: "The room is full." } as never);
    const applied: object[] = [], rejected: object[] = [];
    ops.forEach((op, i) => {
      const now = room.get(op.id);
      if ((now?.seq ?? 0) !== op.ifSeq) { rejected.push({ i, code: "conflict", current: now }); return; }
      if (op.op === "del") room.delete(op.id); else room.set(op.id, { value: json(op.value), seq: portal.head + 1, by: "u_me", at: Date.now() });
      applied.push({ i, seq: ++portal.head });
    });
    return { applied, rejected };
  };
  return { ...m, req, api: { ...m.api, portal: async () => ({}) } };
});

const CANVAS = "dev.mini.canvas", NOTES = "dev.mini.notes", MIN = 60_000, NOW = new Date(2026, 11, 9, 9, 0).getTime();
const team = { account: "acc", org: "org", workspace: "acc/ws" };
const room = () => (portal.rooms.activity ??= new Map());
const NAMES: Record<string, string> = { u_priya: "Priya", u_leo: "Leo", u_sam: "Sam", u_me: "Sara" };
/** A teammate's Mini writes the room. */
function mate(key: string, who: string, did: string[] = [], over: { app?: string; title?: string; at?: number; stamp?: string } = {}) {
  const app = over.app ?? CANVAS, id = activityId(app, key, who);
  const e: Stored = { value: { v: 1, app, view: "main", key, title: over.title ?? key, by: who, byName: NAMES[who], ...(did.length ? { did } : {}) }, seq: ++portal.head, by: over.stamp ?? who, at: over.at ?? Date.now() };
  room().set(id, e);
  return { head: portal.head, ops: [{ op: "set", id, ...e }] };
}
const emit = (type: string, more: object) => act(() => { for (const t of [...eventTaps]) t({ type, at: 1, account: "acc", orgId: "org", scope: { kind: "workspace", workspaceId: "ws" }, ...more } as never); });
const heard = (data: object) => emit("portal.collab.ops", { target: { kind: "room", id: "core/activity" }, data });

let root: HTMLElement;
const pass = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const tree = (role: string, active: object = team, status = "online") =>
  ({ active, local: [{ id: "local:me", name: "Mine" }], accounts: [{ id: "acc", status, user: { id: "u_me", name: "Sara" }, orgs: [{ id: "org", name: "Org", role, workspaces: [{ id: "acc/ws", name: "Design", role, projects: [] }] }] }] }) as never;
const start = async (role = "member") => {
  contexts.value = tree(role);
  await act(async () => { wireDiscussions(); wireShelf(); wireActivity(); render(h("div", {}, h("button", { type: "button", id: "before" }, "Before"), h(TeamActivity, {})), root); });
  await pass();
};
const showing = (key = "launch", title = "Launch plan", bound: object = team) => act(() => sharedSaid("p", { appId: CANVAS, viewId: "main", key, title, bound: bound as never }));
const did = (words?: string) => act(() => sharedDid("p", words));
const open = async () => { await act(async () => { openActivity(); }); await pass(); };
const close = async () => { await act(async () => { closeActivity(); }); await pass(); };
const sheet = () => must(document.querySelector<HTMLElement>(".activity"));
const rows = (at: ParentNode = document) => [...at.querySelectorAll<HTMLElement>(".team-list li button")].map((b) => [b.querySelector(".mini-lr-title")?.textContent, b.querySelector(".mini-lr-sub")?.textContent]);
const parts = () => [...document.querySelectorAll(".activity-part")].map((p) => p.textContent);
const click = async (el: HTMLElement | undefined | null) => { await act(async () => { must(el).click(); }); await pass(20); };
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const wrote = (name = "activity") => portal.writes.filter((w) => w.room === name).flatMap((w) => w.ops);
const news = () => activityNews(() => false);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(NOW);
  Object.assign(portal, { rooms: {}, head: 0, writes: [], down: false, viewer: false, holds: Infinity, race: null });
  localStorage.clear(); resetActivityForTests(); showOpen.value = true; connection.value = "online"; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
  layout.value = { mode: 1, items: [] } as never;
  const app = (id: string, name: string, enabled = true) => ({ id, enabled, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"] }] } });
  apps.value = [app(CANVAS, "Canvas"), app(NOTES, "Notes", false)] as never;
});
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove(); sharedForgot("p");
  await act(async () => { closeDiscussions(); resetActivityForTests(); resetShelfForTests(); resetDiscussionsForTests(); contexts.value = null; showOpen.value = null; });
  vi.useRealTimers();
});

describe("telling the team", () => {
  it("writes one entry for changes that come together, then at most one a minute for the item", async () => {
    await start(); showing();
    did("added a task"); did("renamed it");
    await pass(SETTLE_MS - 1);
    expect(wrote()).toEqual([]);
    await pass(1);
    const id = activityId(CANVAS, "launch", "u_me");
    expect(wrote()).toEqual([{ op: "set", id, value: { v: 1, app: CANVAS, view: "main", key: "launch", title: "Launch plan", by: "u_me", byName: "Sara", did: ["added a task", "renamed it"] }, ifSeq: 0 }]);
    for (let i = 0; i < 20; i++) { did("moved a card"); await pass(1000); }
    expect(wrote()).toHaveLength(1);
    await pass(EVERY_MS);
    expect(wrote()).toHaveLength(2);
    expect(room().size).toBe(1);
    expect(room().get(id)?.value.did).toEqual(["renamed it", "moved a card"]);
    // Another item does not wait for this one.
    showing("budget", "Budget"); did();
    await pass(SETTLE_MS);
    expect(room().get(activityId(CANVAS, "budget", "u_me"))?.value).not.toHaveProperty("did");
  });

  it("a row that is named is told of, whatever is on show, and never in a personal place", async () => {
    await start(); showing();
    const row = (bound: object) => act(() => sharedDid("p", "took it", { appId: NOTES, viewId: "main", key: "camera", title: "Camera", bound: bound as never }));
    row({ workspace: "local:me" }); row(team);
    await pass(SETTLE_MS);
    expect(wrote().map((o) => (o as { value?: unknown }).value)).toEqual([{ v: 1, app: NOTES, view: "main", key: "camera", title: "Camera", by: "u_me", byName: "Sara", did: ["took it"] }]);
  });
  it("another window of the same person: both are kept", async () => {
    await start(); showing(); did("renamed it");
    portal.race = () => { mate("launch", "u_me", ["added a task"]); };
    await pass(SETTLE_MS);
    expect(room().get(activityId(CANVAS, "launch", "u_me"))?.value.did).toEqual(["added a task", "renamed it"]);
  });

  it("says nothing without a shared item, in a personal place, for someone who only looks, or who keeps it to themselves", async () => {
    await start(); did("changed something");
    showing("mine", "Mine", { workspace: "local:me" }); did("wrote a line");
    showing(); showOpen.value = null; did("renamed it"); showOpen.value = false; did("renamed it");
    await act(async () => { await keepForTeam({ scope: must(activeScope()), appId: CANVAS, viewId: "main", key: "launch", title: "Launch plan" }); });
    showOpen.value = true;
    contexts.value = tree("viewer"); did("renamed it");
    await pass(EVERY_MS * 2);
    expect(wrote()).toEqual([]);
    // Turned off before it went: it stays here.
    contexts.value = tree("member"); did("renamed it"); showOpen.value = false;
    await pass(EVERY_MS * 2);
    expect(wrote()).toEqual([]);
  });

  it("tells of what is kept on the shelf, once", async () => {
    await start();
    const item = { scope: must(activeScope()), appId: CANVAS, viewId: "main", key: "launch", title: "Launch plan" };
    await act(async () => { await keepForTeam(item); await keepForTeam(item); });
    await pass(SETTLE_MS);
    expect(wrote().map((o) => o.value.did)).toEqual([["put it on the team shelf"]]);
  });

  it("out of reach it tries again, a refusal ends it, and neither says a word", async () => {
    await start(); showing(); portal.down = true; did("added a task");
    await pass(SETTLE_MS);
    portal.down = false; did("renamed it");
    await pass(EVERY_MS);
    expect([...room().values()].map((e) => e.value.did)).toEqual([["added a task", "renamed it"]]);
    portal.viewer = true; did("moved a card");
    await pass(EVERY_MS);
    const tries = portal.writes.length;
    await pass(EVERY_MS * 3);
    expect(portal.writes).toHaveLength(tries);
    expect(toasts.value).toEqual([]);
  });

  it("keeps the room short", async () => {
    for (let i = 0; i < ACTIVITY_MAX; i++) mate(`k${i}`, "u_priya");
    room().set("junk", { value: { v: 99 }, seq: 0.5, by: "u_leo", at: 1 });
    await start(); showing(); did();
    await pass(SETTLE_MS);
    expect(room().size).toBeLessThan(ACTIVITY_MAX);
    expect(room().has("junk")).toBe(false);
    expect(room().has(activityId(CANVAS, "k0", "u_priya"))).toBe(false);
    expect(room().has(activityId(CANVAS, `k${ACTIVITY_MAX - 1}`, "u_priya"))).toBe(true);
  });
});

describe("an app that never stops, and a room with no place left", () => {
  const row = (appId: string, key: string) => sharedDid("p", "changed it", { appId, viewId: "main", key, title: key, bound: team as never });
  it("one app fills a part of the list at most, and takes no other app's place in it", async () => {
    await start();
    // A new item every second for five minutes.
    for (let i = 0; i < 300; i++) { act(() => row(CANVAS, `k${i}`)); await pass(1000); }
    act(() => row(NOTES, "spec"));
    await pass(SETTLE_MS);
    const by = (app: string) => wrote().filter((o) => o.value?.app === app).length;
    expect(by(CANVAS)).toBeLessThanOrEqual(40);
    expect(by(NOTES)).toBe(1);
    // One it told of already is still told of, and a quarter of an hour later it may go on.
    act(() => row(CANVAS, "k1")); await pass(SETTLE_MS);
    await pass(15 * MIN); act(() => row(CANVAS, "later")); await pass(SETTLE_MS);
    expect(wrote().slice(-2).map((o) => o.value.key)).toEqual(["k1", "later"]);
  });
  it("many at once from one app do not hold up another", async () => {
    await start();
    act(() => { for (let i = 0; i < 60; i++) row(CANVAS, `k${i}`); row(NOTES, "spec"); });
    await pass(SETTLE_MS);
    expect(wrote().filter((o) => o.value?.app === NOTES)).toHaveLength(1);
  });
  it("a room that somebody filled is made short, and then takes the change", async () => {
    for (let i = 0; i < 400; i++) mate(`k${i}`, "u_priya");
    portal.holds = 400;
    await start(); showing(); did("renamed it");
    await pass(SETTLE_MS);
    expect(room().get(activityId(CANVAS, "launch", "u_me"))?.value.did).toEqual(["renamed it"]);
  });
});

describe("reading it", () => {
  /** The person looked, went away, and this happened. */
  const away = async () => {
    mate("old", "u_leo", [], { title: "Old board", at: NOW - 60 * MIN });
    await start();
    mate("launch", "u_leo", [], { title: "Launch plan", at: NOW - 125 * MIN });
    mate("launch", "u_priya", ["added 3 tasks"], { title: "Launch plan", at: NOW - 120 * MIN });
    mate("mine", "u_me", ["drew a box"], { title: "My sketch", at: NOW - 30 * MIN });
    mate("spec", "u_sam", [], { app: NOTES, title: "Spec", at: NOW - 5 * MIN });
    mate("fake", "u_priya", ["deleted everything"], { stamp: "u_leo" });
    await emit("portal.resync", {}); await pass();
  };

  it("the first time in a place nothing is news, and from then on what teammates do is", async () => {
    mate("old", "u_leo");
    await start();
    expect(news()).toBeNull();
    await heard(mate("launch", "u_priya", ["added 3 tasks"], { title: "Launch plan" }));
    expect(news()).toBe("Priya changed Launch plan since you were here");
    await heard(mate("mine", "u_me"));
    expect(news()).toBe("Priya changed Launch plan since you were here");
  });

  it("lists what is new above the line and what was seen under it, with names, words and when", async () => {
    await away();
    expect(news()).toBe("Sam and 2 others changed 2 things since you were here");
    await open();
    expect(must(document.getElementById(must(sheet().getAttribute("aria-labelledby")))).textContent).toBe("What changed");
    expect(parts()).toEqual(["New since you were here", "Seen before"]);
    const [fresh, seen] = [...document.querySelectorAll<HTMLElement>(".activity section")];
    expect(rows(must(fresh))).toEqual([["Spec · Notes", "Sam changed it, 5 min ago Notes is turned off here."], ["Launch plan · Canvas", "Priya added 3 tasks, Leo changed it, 2 h ago"]]);
    expect(rows(must(seen))).toEqual([["My sketch · Canvas", "You drew a box, 30 min ago"], ["Old board · Canvas", "Leo changed it, 1 h ago"]]);
    expect(sheet().textContent).not.toContain("deleted everything");
    expect(must(seen).hasAttribute("data-line")).toBe(true);
  });

  it("puts what the person hears about first among the new, and says so", async () => {
    await start(); await pass();
    await heard(mate("launch", "u_priya", ["added a task"], { title: "Launch plan" })); await heard(mate("budget", "u_leo", [], { title: "Budget" }));
    act(() => tellMe({ scope: must(activeScope()), appId: CANVAS, key: "launch" }, true));
    expect(news()).toBe("Leo and Priya changed Launch plan and 1 other thing since you were here");
    await open();
    expect(rows().map((r) => r[0])).toEqual(["Launch plan · Canvas", "Budget · Canvas"]);
    expect([...sheet().querySelectorAll(".team-list li")].map((l) => l.querySelector(".activity-yours")?.textContent)).toEqual(["Yours", undefined]);
  });
  it("the line stays while it is read, and the mark moves when the list goes", async () => {
    await away(); await open();
    await heard(mate("old", "u_leo", ["renamed it"], { title: "Older board" }));
    expect(rows()[0]?.[0]).toBe("Older board · Canvas");
    expect(parts()).toHaveLength(2);
    expect(news()).not.toBeNull();
    await close();
    expect(news()).toBeNull();
    await open();
    expect(parts()).toEqual([]);
    expect(rows()).toHaveLength(4);
    await close();
    // Kept on this computer.
    await act(async () => { resetActivityForTests(); });
    await act(async () => { await loadActivity(must(activeScope())); });
    await heard(mate("old", "u_leo"));
    expect(news()).toBe("Leo changed old since you were here");
  });

  it("one press opens the item with its key alone; one that cannot open says why and stays", async () => {
    await away(); await open();
    await click(document.querySelector<HTMLElement>(".activity .team-list button"));
    expect(toasts.value.map((t) => t.text)).toEqual(["Spec cannot be opened. Notes is turned off here."]);
    expect(activitySheet.value).not.toBeNull();
    await click([...document.querySelectorAll<HTMLElement>(".activity .team-list button")][1]);
    expect(layout.value.items.at(-1)).toMatchObject({ appId: CANVAS, viewId: "main", params: { sharedItem: "launch" } });
    expect(activitySheet.value).toBeNull();
  });

  it("is empty with one sentence, says when the Portal does not answer, and keeps what it knew", async () => {
    await start(); await open();
    expect(sheet().textContent).toContain("Nothing has changed yet");
    await close();
    await act(async () => { resetActivityForTests(); }); portal.down = true;
    await open();
    expect(sheet().textContent).toContain("Mini cannot load what changed");
    portal.down = false; mate("launch", "u_priya");
    await click(button("Try again"));
    expect(rows()).toHaveLength(1);
    await act(async () => { connection.value = "offline" as never; });
    expect(sheet().textContent).toContain("There may be newer changes.");
    expect(rows()).toHaveLength(1);
  });

  it("someone who may only look has the same list", async () => {
    mate("launch", "u_priya", ["added 3 tasks"]);
    await start("viewer"); await open();
    expect(rows()).toHaveLength(1);
  });

  it("shows some of a long list, and the rest on request", async () => {
    for (let i = 0; i < 40; i++) mate(`k${i}`, "u_priya");
    await start(); await open();
    expect(rows()).toHaveLength(25);
    act(() => must(button("Show 15 more")).focus());
    await click(button("Show 15 more"));
    expect(rows()).toHaveLength(40);
    // The button went with its press: the keyboard is on the first row it brought, not in the app beside the sheet.
    const all = [...sheet().querySelectorAll<HTMLElement>(".team-list li button")];
    expect(all.indexOf(document.activeElement as HTMLElement)).toBe(25);
    // One stop for Tab in a list this long, and the arrows go through it.
    expect(all.filter((b) => b.tabIndex === 0)).toEqual([all[25]]);
    act(() => { all[25]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(all[26]);
  });

  it("Try again goes with its press, and the keyboard stays in the sheet", async () => {
    portal.down = true;
    // The window's own keeper (focusKeeper.ts) gives a lost keyboard to the view in front, else to the top bar.
    const stop = installFocusKeeper(), bar = document.createElement("div");
    bar.className = "topband"; bar.innerHTML = "<button>Top</button>"; document.body.appendChild(bar);
    await start(); await open();
    act(() => must(button("Try again")).focus());
    portal.down = false; mate("launch", "u_priya");
    await click(button("Try again"));
    expect(rows()).toHaveLength(1);
    await act(async () => { await new Promise((r) => requestAnimationFrame(r)); await new Promise((r) => requestAnimationFrame(r)); }); await pass(100);
    stop(); bar.remove();
    expect(sheet().contains(document.activeElement)).toBe(true);
  });
});

describe("around it", () => {
  it("is in the command bar in a team's place only", async () => {
    await start();
    const row = () => paletteCommands().find((c) => c.name === "openWhatChanged" && (c.available?.() ?? true));
    expect(row()?.title).toBe("What changed");
    await act(async () => { expect(runCommand("openWhatChanged")).toBe(true); }); await pass();
    expect(document.querySelector(".activity")).not.toBeNull();
    await act(async () => { contexts.value = tree("member", { workspace: "local:me" }); }); await pass();
    expect(activitySheet.value).toBeNull();
    expect(row()).toBeUndefined();
  });

  it("closes on Escape, and is the one sheet at the edge", async () => {
    await start(); await open();
    await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await pass(20);
    expect(activitySheet.value).toBeNull();
    await act(async () => { openShelf(); }); await open();
    expect(shelfSheet.value).toBeNull();
    expect(activitySheet.value).not.toBeNull();
    await act(async () => { openDiscussion({ appId: CANVAS, key: "launch", title: "Launch plan", scope: must(activeScope()) }); }); await pass();
    expect(activitySheet.value).toBeNull();
    expect(discussionSheet.value).not.toBeNull();
  });
});

function activeScope() { openActivity(); const s = activitySheet.peek(); closeActivity(); return s; }
